use std::collections::BTreeMap;
use std::io::{self, PipeReader, PipeWriter};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::PathBuf;
use std::ptr::{NonNull, null, null_mut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Instant;

use windows_sys::Win32::Foundation::{HANDLE, HANDLE_FLAG_INHERIT, SetHandleInformation};
use windows_sys::Win32::System::JobObjects::{
    CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicAccountingInformation,
    JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
    TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DeleteProcThreadAttributeList,
    EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess, InitializeProcThreadAttributeList,
    LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
    PROC_THREAD_ATTRIBUTE_JOB_LIST, PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    UpdateProcThreadAttribute,
};

use super::{CommandResult, CommandSpec, POLL, collect, record_environment};

struct Launch {
    shell: Vec<u16>,
    args: Vec<u16>,
    cwd: Vec<u16>,
    env: Vec<u16>,
}

struct StdioHandles {
    input: std::fs::File,
    output: PipeWriter,
    error: PipeWriter,
}

impl StdioHandles {
    fn new(output: PipeWriter) -> io::Result<Self> {
        Ok(Self {
            input: std::fs::File::open(r"\\.\NUL")?,
            error: output.try_clone()?,
            output,
        })
    }

    fn handles(&self) -> [HANDLE; 3] {
        [
            self.input.as_raw_handle(),
            self.output.as_raw_handle(),
            self.error.as_raw_handle(),
        ]
    }
}

pub(super) fn run(
    spec: &CommandSpec<'_>,
    reader: PipeReader,
    writer: PipeWriter,
    started: Instant,
    cancelled: &AtomicBool,
) -> io::Result<CommandResult> {
    let shell = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .ok_or_else(|| io::Error::other("missing SystemRoot for cmd.exe"))?
        .join("System32")
        .join("cmd.exe");
    let launch = Launch {
        shell: nul_terminated(shell.as_os_str().encode_wide())?,
        args: nul_terminated(format!("cmd.exe /D /S /C \"{}\"", spec.command).encode_utf16())?,
        cwd: nul_terminated(spec.cwd.as_os_str().encode_wide())?,
        env: environment(spec)?,
    };
    launch_and_wait(launch, reader, writer, started, spec, cancelled)
}

fn environment(spec: &CommandSpec<'_>) -> io::Result<Vec<u16>> {
    let mut entries = BTreeMap::new();
    for (key, value) in record_environment(spec.env) {
        if key.is_empty() || key.contains('=') {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid environment key",
            ));
        }
        let _prior = entries.insert(key.to_uppercase(), format!("{key}={value}"));
    }
    let mut block = Vec::new();
    for entry in entries.into_values() {
        block.extend(nul_terminated(entry.encode_utf16())?);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    Ok(block)
}

fn nul_terminated(units: impl Iterator<Item = u16>) -> io::Result<Vec<u16>> {
    let mut value: Vec<_> = units.collect();
    if value.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "unexpected NUL in command",
        ));
    }
    value.push(0);
    Ok(value)
}

fn checked(result: i32) -> io::Result<()> {
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn dword_size<T>(value: &T) -> io::Result<u32> {
    u32::try_from(size_of_val(value)).map_err(io::Error::other)
}

fn startup(
    list: LPPROC_THREAD_ATTRIBUTE_LIST,
    [input, output, error]: [HANDLE; 3],
) -> STARTUPINFOEXW {
    let mut startup = STARTUPINFOEXW {
        lpAttributeList: list,
        ..Default::default()
    };
    startup.StartupInfo.cb = u32::try_from(size_of_val(&startup)).unwrap_or_default();
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input;
    startup.StartupInfo.hStdOutput = output;
    startup.StartupInfo.hStdError = error;
    startup
}

fn wait_for_job(
    deadline: Instant,
    cancelled: &AtomicBool,
    mut get_exit: impl FnMut() -> io::Result<Option<i32>>,
    terminate: impl FnOnce() -> io::Result<()>,
) -> io::Result<(Option<i32>, bool)> {
    loop {
        if let Some(code) = get_exit()? {
            return Ok((Some(code), false));
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || cancelled.load(Ordering::Acquire) {
            terminate()?;
            return Ok((None, true));
        }
        thread::sleep(POLL.min(remaining));
    }
}

fn exit_code(active: u32, get: impl FnOnce(&mut u32) -> i32) -> io::Result<Option<i32>> {
    if active != 0 {
        return Ok(None);
    }
    let mut code = 0;
    checked(get(&mut code))?;
    Ok(Some(i32::from_ne_bytes(code.to_ne_bytes())))
}

fn inherit(handles: &[HANDLE], mark: impl Fn(HANDLE) -> i32) -> io::Result<()> {
    handles.iter().try_for_each(|&handle| checked(mark(handle)))
}

fn process_limits() -> JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    limits
}

fn with_attributes(
    initialize: impl Fn(LPPROC_THREAD_ATTRIBUTE_LIST, &mut usize) -> i32,
    create: impl FnOnce(LPPROC_THREAD_ATTRIBUTE_LIST) -> io::Result<()>,
) -> io::Result<()> {
    let mut size = 0;
    let _size_query = initialize(null_mut(), &mut size);
    let mut storage = vec![0usize; size.div_ceil(size_of::<usize>())];
    let list = storage.as_mut_ptr().cast();
    checked(initialize(list, &mut size))?;
    create(list)
}

#[expect(
    unsafe_code,
    reason = "std cannot assign a Windows Job Object at process creation"
)]
fn launch_and_wait(
    mut launch: Launch,
    reader: PipeReader,
    writer: PipeWriter,
    started: Instant,
    spec: &CommandSpec<'_>,
    cancelled: &AtomicBool,
) -> io::Result<CommandResult> {
    let streams = StdioHandles::new(writer)?;
    let inherited = streams.handles();
    let limits = process_limits();
    let mut info = PROCESS_INFORMATION::default();
    // SAFETY: All handles and attribute values live through process creation. The
    // Win32 calls receive aligned buffers with their actual sizes.
    unsafe {
        let raw = NonNull::new(CreateJobObjectW(null(), null()))
            .ok_or_else(io::Error::last_os_error)?
            .as_ptr();
        let job = OwnedHandle::from_raw_handle(raw);
        checked(SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            dword_size(&limits)?,
        ))?;
        inherit(&inherited, |handle| {
            SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)
        })?;
        let jobs = [raw];
        with_attributes(
            |list, size| InitializeProcThreadAttributeList(list, 2, 0, size),
            |list| {
                let set = |attribute, handles: &[HANDLE]| {
                    checked(UpdateProcThreadAttribute(
                        list,
                        0,
                        attribute,
                        handles.as_ptr().cast(),
                        size_of_val(handles),
                        null_mut(),
                        null(),
                    ))
                };
                let boot = startup(list, inherited);
                let result = set(PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize, &inherited)
                    .and_then(|()| set(PROC_THREAD_ATTRIBUTE_JOB_LIST as usize, &jobs))
                    .and_then(|()| {
                        checked(CreateProcessW(
                            launch.shell.as_ptr(),
                            launch.args.as_mut_ptr(),
                            null(),
                            null(),
                            1,
                            CREATE_NO_WINDOW
                                | CREATE_UNICODE_ENVIRONMENT
                                | EXTENDED_STARTUPINFO_PRESENT,
                            launch.env.as_ptr().cast(),
                            launch.cwd.as_ptr(),
                            &raw const boot.StartupInfo,
                            &raw mut info,
                        ))
                    });
                DeleteProcThreadAttributeList(list);
                result
            },
        )?;
        drop(OwnedHandle::from_raw_handle(info.hThread));
        let process = OwnedHandle::from_raw_handle(info.hProcess);
        drop(streams);
        collect(reader, started, spec.timeout, move |deadline| {
            wait_for_job(
                deadline,
                cancelled,
                || {
                    let mut accounting = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
                    checked(QueryInformationJobObject(
                        job.as_raw_handle(),
                        JobObjectBasicAccountingInformation,
                        (&raw mut accounting).cast(),
                        dword_size(&accounting)?,
                        null_mut(),
                    ))?;
                    exit_code(accounting.ActiveProcesses, |code| {
                        GetExitCodeProcess(process.as_raw_handle(), &raw mut *code)
                    })
                },
                || checked(TerminateJobObject(job.as_raw_handle(), 1)),
            )
        })
    }
}
