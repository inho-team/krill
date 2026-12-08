use std::env;
use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{self, Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use krill_protocol::api::{
    self, DaemonMemoryResult, Empty, KillParams, LsResult, MemSample, RunParams, RunResult,
    SendParams, TermId, TermState,
};

use crate::paths::SessionPaths;
use crate::platform::{TERMINATE_SIGNAL, install_shutdown, private_dir_new};

use super::measure_client::{Client, TIMEOUT};

const TICK: Duration = Duration::from_millis(20);
const LIMIT_BYTES: u64 = 150_000_000;
const SHELL: &str = r#"
set -e -o pipefail
while [ -d "$PWD" ]; do
    if read -rt 1 command && [ "$command" = fill ]; then
        /bin/dd if=/dev/zero bs=1048576 count=2 2>/dev/null | /usr/bin/tr '\000' x
        : > "$1"
    fi
done
"#;

struct Settings {
    count: usize,
    idle: Duration,
    settle: Duration,
    interval: Duration,
}

/// Measures a temporary session through the local daemon RPC.
///
/// # Errors
///
/// Returns an error if the platform cannot sample memory, a session step fails, or the
/// footprint or PSS exceeds the acceptance limit.
#[doc(hidden)]
pub fn measure(mut args: impl Iterator<Item = OsString>) -> Result<(), Box<dyn std::error::Error>> {
    let settings = match (args.next(), args.next()) {
        (None, None) => Settings {
            count: 10,
            idle: Duration::from_secs(10),
            settle: Duration::from_secs(2),
            interval: Duration::from_millis(250),
        },
        (Some(flag), None) if flag == "--quick" => Settings {
            count: 2,
            idle: Duration::from_millis(100),
            settle: Duration::from_millis(150),
            interval: Duration::from_millis(40),
        },
        _ => return Err("usage: krill-daemon measure [--quick]".into()),
    };
    let _supported = super::sample(process::id())?;
    let stopping = Arc::new(AtomicBool::new(false));
    let _signals = install_shutdown(&stopping)?;
    let mut fixture = Fixture::start()?;
    let mut client = fixture.connect()?;
    let result = collect(&mut client, &fixture.home, &settings, &stopping);
    let cleanup = fixture.clean(&mut client);
    let (idle, full) = result?;
    cleanup?;
    Ok(report(settings.count, &idle, &full)?)
}

struct Fixture {
    home: PathBuf,
    paths: SessionPaths,
    core: Option<Child>,
}

impl Fixture {
    fn start() -> io::Result<Self> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?;
        // Unix socket paths must stay short even when the system's default temp path is long.
        let home = PathBuf::from(format!(
            "/tmp/krill-m-{}-{:x}",
            process::id(),
            stamp.as_nanos()
        ));
        private_dir_new(&home)?;
        let mut fixture = Self {
            paths: SessionPaths::at(home.clone(), "measure"),
            home,
            core: None,
        };
        let mut command = Command::new(env::current_exe()?);
        let _configured = command
            .args(["serve", "--build-id", "measure"])
            .env("KRILL_HOME", &fixture.home)
            .env("KRILL_SESSION", "measure")
            .env("KRILL_MANAGED", "1")
            .stdin(Stdio::null())
            .stderr(Stdio::null());
        // Keep the core available for graceful cleanup after a terminal interrupt.
        fixture.core =
            Some(krill_core::platform::spawn_detached(command).map_err(io::Error::other)?);
        Ok(fixture)
    }

    fn connect(&mut self) -> io::Result<Client> {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            match Client::connect(&self.paths.core_sock) {
                Ok(mut client) => {
                    client.hello()?;
                    return Ok(client);
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                    ) => {}
                Err(error) => return Err(error),
            }
            if let Some(core) = &mut self.core
                && let Some(status) = core.try_wait()?
            {
                return Err(io::Error::other(format!(
                    "measurement daemon stopped ({status})"
                )));
            }
            wait_tick(deadline, "measurement daemon did not listen")?;
        }
    }

    fn clean(&mut self, client: &mut Client) -> io::Result<()> {
        let terms: LsResult = client.call(api::LS, Empty {})?;
        for term in terms
            .terms
            .into_iter()
            .filter(|term| term.state != TermState::Exited)
        {
            let _: Empty = client.call(
                api::KILL,
                KillParams {
                    id: term.id,
                    signal: Some(TERMINATE_SIGNAL),
                },
            )?;
        }
        let deadline = Instant::now() + TIMEOUT;
        while fs::read_dir(&self.paths.holders_dir)?.next().is_some() {
            wait_tick(deadline, "measurement holders did not exit")?;
        }
        let _: Empty = client.call(api::DAEMON_STOP, Empty {})?;
        let deadline = Instant::now() + TIMEOUT;
        let Some(core) = &mut self.core else {
            return Ok(());
        };
        let status = loop {
            if let Some(status) = core.try_wait()? {
                break status;
            }
            wait_tick(deadline, "measurement daemon did not exit")?;
        };
        self.core = None;
        if status.success() {
            Ok(())
        } else {
            Err(io::Error::other(format!(
                "measurement daemon shutdown failed ({status})"
            )))
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        // Removing the private working directory also lets any orphaned measurement shell exit.
        drop(fs::remove_dir_all(&self.home));
        if let Some(mut core) = self.core.take() {
            drop(core.kill());
            drop(core.wait());
        }
    }
}

fn collect(
    client: &mut Client,
    home: &Path,
    settings: &Settings,
    stopping: &AtomicBool,
) -> io::Result<(DaemonMemoryResult, DaemonMemoryResult)> {
    let terminals = (0..settings.count)
        .map(|n| start_shell(client, home, n))
        .collect::<io::Result<Vec<_>>>()?;
    pause(settings.idle, stopping)?;
    let idle = median(client, settings.interval, stopping)?;
    fill_tails(client, &terminals, stopping)?;
    pause(settings.settle, stopping)?;
    let full = median(client, settings.interval, stopping)?;
    if idle.core.pid != full.core.pid || !same_holders(&idle, &full) {
        return Err(io::Error::other("processes changed during measurement"));
    }
    Ok((idle, full))
}

fn start_shell(client: &mut Client, home: &Path, n: usize) -> io::Result<(TermId, PathBuf)> {
    let marker = home.join(format!("filled-{n}"));
    let marker_arg = marker
        .to_str()
        .ok_or(io::ErrorKind::InvalidInput)?
        .to_owned();
    let result: RunResult = client.call(
        api::RUN,
        RunParams {
            request_id: None,
            argv: vec![
                "/bin/bash".into(),
                "--noprofile".into(),
                "--norc".into(),
                "-c".into(),
                SHELL.into(),
                "measure".into(),
                marker_arg,
            ],
            cwd: home.to_owned(),
            env: vec![("BASH_ENV".into(), "/dev/null".into())],
            label: None,
            agent: None,
            cols: 80,
            rows: 24,
        },
    )?;
    Ok((result.id, marker))
}

fn fill_tails(
    client: &mut Client,
    terminals: &[(TermId, PathBuf)],
    stopping: &AtomicBool,
) -> io::Result<()> {
    for (id, _) in terminals {
        let _: Empty = client.call(
            api::SEND,
            SendParams {
                id: *id,
                bytes_b64: STANDARD.encode("fill\n"),
            },
        )?;
    }
    let deadline = Instant::now() + TIMEOUT;
    for (_, marker) in terminals {
        while !marker.try_exists()? {
            check_interrupt(stopping)?;
            wait_tick(deadline, "measurement shell did not finish writing")?;
        }
    }
    Ok(())
}

fn check_interrupt(stopping: &AtomicBool) -> io::Result<()> {
    if stopping.load(Ordering::Acquire) {
        return Err(io::Error::new(
            io::ErrorKind::Interrupted,
            "measurement interrupted",
        ));
    }
    Ok(())
}

fn pause(duration: Duration, stopping: &AtomicBool) -> io::Result<()> {
    let deadline = Instant::now() + duration;
    loop {
        check_interrupt(stopping)?;
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Ok(());
        }
        thread::sleep(TICK.min(remaining));
    }
}

fn wait_tick(deadline: Instant, message: &str) -> io::Result<()> {
    if Instant::now() >= deadline {
        return Err(io::Error::new(io::ErrorKind::TimedOut, message));
    }
    thread::sleep(TICK);
    Ok(())
}

fn same_holders(first: &DaemonMemoryResult, other: &DaemonMemoryResult) -> bool {
    first
        .holders
        .iter()
        .map(|holder| holder.process.pid)
        .eq(other.holders.iter().map(|holder| holder.process.pid))
}

fn median(
    client: &mut Client,
    interval: Duration,
    stopping: &AtomicBool,
) -> io::Result<DaemonMemoryResult> {
    let mut samples: Vec<(u64, DaemonMemoryResult)> = Vec::with_capacity(3);
    for i in 0..3 {
        if i != 0 {
            pause(interval, stopping)?;
        }
        let sample: DaemonMemoryResult = client.call(api::DAEMON_MEMORY, Empty {})?;
        if sample.holders.is_empty()
            || samples
                .first()
                .is_some_and(|(_, first)| !same_holders(first, &sample))
        {
            return Err(io::Error::other("holders changed during measurement"));
        }
        samples.push((total(&sample)?, sample));
    }
    // Keep the process rows from the median total so that the displayed counters add up.
    samples.sort_by_key(|(total, _)| *total);
    samples
        .into_iter()
        .nth(1)
        .map(|(_, sample)| sample)
        .ok_or_else(|| io::Error::other("missing median sample"))
}

fn total(sample: &DaemonMemoryResult) -> io::Result<u64> {
    sample
        .total_footprint_kib
        .or(sample.total_pss_kib)
        .ok_or_else(|| io::Error::other("no footprint or PSS total"))
}

fn report(count: usize, idle: &DaemonMemoryResult, full: &DaemonMemoryResult) -> io::Result<()> {
    let metric = if full.total_footprint_kib.is_some() {
        "Footprint"
    } else {
        "PSS"
    };
    let mut out = io::stdout().lock();
    writeln!(out, "{count} terminals | median of three samples per phase")?;
    writeln!(
        out,
        "{:<10} {:<12} {:>10} {:>15}",
        "Phase",
        "Process",
        "RSS (KiB)",
        format!("{metric} (KiB)")
    )?;
    for (phase, memory) in [("idle", idle), ("tail full", full)] {
        row(&mut out, phase, "core", memory.core.sample)?;
        for (index, holder) in memory.holders.iter().enumerate() {
            row(
                &mut out,
                phase,
                &format!("holder {}", index + 1),
                holder.process.sample,
            )?;
        }
        writeln!(
            out,
            "{phase:<10} {:<12} {:>10} {:>15}",
            "total",
            "-",
            total(memory)?
        )?;
    }
    let bytes = total(full)?.saturating_mul(1024);
    let verdict = if bytes <= LIMIT_BYTES { "PASS" } else { "FAIL" };
    writeln!(
        out,
        "tail full {metric}: {}.{:02} MB / 150 MB — {verdict}",
        bytes / 1_000_000,
        (bytes / 10_000) % 100
    )?;
    if bytes <= LIMIT_BYTES {
        Ok(())
    } else {
        Err(io::Error::other("memory limit exceeded"))
    }
}

fn row(out: &mut impl Write, phase: &str, name: &str, sample: MemSample) -> io::Result<()> {
    let usage = sample
        .footprint_kib
        .or(sample.pss_kib)
        .ok_or_else(|| io::Error::other("missing process memory counter"))?;
    writeln!(
        out,
        "{phase:<10} {name:<12} {:>10} {usage:>15}",
        sample.rss_kib
    )
}
