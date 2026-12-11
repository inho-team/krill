use std::io::{self, BufReader, Read, Write};
use std::process::{ChildStdin, ChildStdout};
use std::sync::{
    Arc, PoisonError,
    atomic::{AtomicBool, Ordering},
};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::lsp::{client, jsonrpc};
use krill_protocol::{
    errors,
    lsp::{Lang, LspReplyError},
};
use rustix::event::PollFlags;
use serde_json::{Map, Value, json};

use super::document::Documents;
use super::{
    INITIALIZE_TIMEOUT, Instance, Job, Phase, StartSpec, cancelled, lsp_error, notification,
    rpc_error,
};
use crate::lsp::process::{ServerProcess, set_nonblocking, spawn, wait_pipe};

const HEALTH_INTERVAL: Duration = Duration::from_millis(100);
const PIPE_INTERVAL: Duration = Duration::from_millis(10);
const SHUTDOWN_WAIT: Duration = Duration::from_secs(5);
const EXIT_WAIT: Duration = Duration::from_secs(2);
const INIT_ID: i64 = 0;
const SHUTDOWN_ID: i64 = -1;
const TOO_LARGE: &str = "LSP message exceeds the 64 MiB limit";

pub(super) fn run(instance: &Arc<Instance>, spec: &StartSpec) -> io::Result<bool> {
    if instance.session().phase != Phase::Active {
        return Ok(false);
    }
    instance.hooks.starting(instance);
    let (mut process, stdin, stdout) = spawn(&spec.argv, &instance.key.root, &spec.env, &spec.log)?;
    set_nonblocking(&stdin)?;
    set_nonblocking(&stdout)?;
    let stop_reader = AtomicBool::new(false);
    thread::scope(|scope| {
        let _reader = thread::Builder::new()
            .name("lsp-reader".into())
            .spawn_scoped(scope, || receive(instance, stdout, &stop_reader))?;
        instance.session().pid = Some(process.pid());
        let mut output = Output {
            pipe: stdin,
            instance,
            process: &process,
        };
        let result = drive(&mut output, spec.init_options.as_ref());
        let (running, stopping) = {
            let state = instance.session();
            (
                state.caps.is_some(),
                state.phase == Phase::Stopping && !state.disconnected,
            )
        };
        if running && stopping {
            graceful_shutdown(&mut output);
        }
        drop(output);
        if stopping {
            wait_exit(&process, EXIT_WAIT);
        }
        process.terminate(EXIT_WAIT);
        instance.session().pid = None;
        stop_reader.store(true, Ordering::Release);
        result.map(|()| running)
    })
}

fn drive(output: &mut Output<'_>, options: Option<&Value>) -> io::Result<()> {
    let instance = output.instance;
    let Some(caps) = initialize(output, options)? else {
        return Ok(());
    };
    let mut documents = Documents::new(client::sync_kind(&caps));
    instance.session().caps = Some(caps);
    instance.hooks.ready(instance);
    loop {
        if output.process.try_exit()? {
            return Ok(());
        }
        if let Some(job) = instance.take_job() {
            output.job(&mut documents, job)?;
            continue;
        }
        let state = instance.session();
        if state.phase != Phase::Active || state.disconnected {
            return Ok(());
        }
        let _state = instance
            .wake
            .wait_timeout_while(state, HEALTH_INTERVAL, |state| {
                state.phase == Phase::Active
                    && !state.disconnected
                    && state.queue.is_empty()
                    && state.control.is_empty()
                    && !state.resync
            })
            .unwrap_or_else(PoisonError::into_inner);
    }
}

fn initialize(output: &mut Output<'_>, options: Option<&Value>) -> io::Result<Option<Value>> {
    let instance = output.instance;
    output.send(&json!({
        "jsonrpc": "2.0", "id": INIT_ID, "method": "initialize",
        "params": client::initialize_params(&instance.key.root, std::process::id(), options),
    }))?;
    let caps = loop {
        let mut state = instance.session();
        if state.phase != Phase::Active || state.disconnected || output.process.try_exit()? {
            return Ok(None);
        }
        if let Some(reply) = state.initialize.take() {
            let Some(caps) = reply
                .get("result")
                .and_then(|result| result.get("capabilities"))
            else {
                return Err(io::Error::other("LSP initialize was rejected"));
            };
            break caps.clone();
        }
        let left =
            (instance.started + INITIALIZE_TIMEOUT).saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "LSP initialize timed out",
            ));
        }
        let _state = instance
            .wake
            .wait_timeout(state, left.min(HEALTH_INTERVAL))
            .unwrap_or_else(PoisonError::into_inner);
    };
    output.send(&notification("initialized", json!({})))?;
    // Pyright waits for the initial configuration to initialize its workspace.
    if instance.settings.is_some() || instance.key.lang == Lang::Python {
        let empty_settings = json!({});
        let settings = instance.settings.as_ref().unwrap_or(&empty_settings);
        output.send_queued(&notification(
            "workspace/didChangeConfiguration",
            json!({"settings": settings}),
        ))?;
    }
    Ok(Some(caps))
}

fn receive(instance: &Arc<Instance>, stdout: ChildStdout, stop: &AtomicBool) {
    let mut reader = BufReader::new(Input { pipe: stdout, stop });
    while let Ok(Some(frame)) = jsonrpc::read_message(&mut reader) {
        match frame {
            jsonrpc::Frame::Message(message) => dispatch(instance, message),
            jsonrpc::Frame::Oversized {
                id: Some(id),
                request: true,
            } => {
                instance.respond(id, Err(too_large_reply()));
            }
            jsonrpc::Frame::Oversized {
                id: Some(id),
                request: false,
            } => {
                if let Some(id) = id.as_i64() {
                    reject_response(instance, id);
                }
            }
            jsonrpc::Frame::Oversized { id: None, .. } => {}
        }
    }
    instance.session().disconnected = true;
    instance.wake.notify_all();
}

fn too_large_reply() -> LspReplyError {
    LspReplyError {
        code: -32600,
        message: TOO_LARGE.into(),
    }
}

fn reject_response(instance: &Arc<Instance>, id: i64) {
    if matches!(id, INIT_ID | SHUTDOWN_ID) {
        dispatch(instance, json!({"id": id, "error": too_large_reply()}));
    } else {
        reject_pending(instance, id);
    }
}

fn reject_pending(instance: &Instance, id: i64) {
    let entry = instance.session().pending.remove(id);
    if let Some(entry) = entry {
        entry.reply.send(Err(lsp_error("message_too_large")));
    }
}

fn dispatch(instance: &Arc<Instance>, message: Value) {
    let Value::Object(mut object) = message else {
        return;
    };
    let id = object.remove("id");
    if let Some(Value::String(method)) = object.remove("method") {
        let params = object.remove("params").unwrap_or(Value::Null);
        if let Some(id) = id {
            instance.hooks.server_request(instance, id, &method, params);
        } else {
            instance
                .hooks
                .server_notification(instance, &method, params);
        }
        return;
    }
    let Some(id) = id.as_ref().and_then(Value::as_i64) else {
        return;
    };
    let mut state = instance.session();
    match id {
        INIT_ID => state.initialize = Some(Value::Object(object)),
        SHUTDOWN_ID => state.shutdown_ack = true,
        _ => {
            let entry = state.pending.remove(id);
            drop(state);
            if let Some(entry) = entry {
                let result = application_result(object);
                entry.reply.send(result);
            }
            return;
        }
    }
    instance.wake.notify_all();
}

fn application_result(
    mut object: Map<String, Value>,
) -> Result<Value, krill_protocol::rpc::RpcError> {
    match object.remove("error") {
        Some(error) if error.get("code").and_then(Value::as_i64) == Some(-32800) => {
            Err(cancelled())
        }
        Some(error) => Err(rpc_error(errors::LSP_ERROR, Some(json!({"lsp": error})))),
        None => Ok(Value::Object(Map::from_iter([(
            "result".into(),
            object.remove("result").unwrap_or(Value::Null),
        )]))),
    }
}

fn graceful_shutdown(output: &mut Output<'_>) {
    let instance = output.instance;
    let deadline = Instant::now() + SHUTDOWN_WAIT;
    if output
        .write(
            &json!({"jsonrpc": "2.0", "id": SHUTDOWN_ID, "method": "shutdown"}),
            WriteMode::Shutdown(deadline),
        )
        .is_ok()
    {
        let _state = instance
            .wake
            .wait_timeout_while(
                instance.session(),
                deadline.saturating_duration_since(Instant::now()),
                |state| !state.shutdown_ack && !state.disconnected,
            )
            .unwrap_or_else(PoisonError::into_inner);
    }
    drop(output.write(
        &json!({"jsonrpc": "2.0", "method": "exit"}),
        WriteMode::Shutdown(Instant::now() + PIPE_INTERVAL),
    ));
}

fn wait_exit(process: &ServerProcess, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline && !process.try_exit().unwrap_or(true) {
        thread::sleep(PIPE_INTERVAL);
    }
}

struct Input<'a> {
    pipe: ChildStdout,
    stop: &'a AtomicBool,
}

impl Read for Input<'_> {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        loop {
            if self.stop.load(Ordering::Acquire) {
                return Ok(0);
            }
            match self.pipe.read(bytes) {
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    wait_pipe(&self.pipe, PollFlags::IN, HEALTH_INTERVAL)?;
                }
                result => return result,
            }
        }
    }
}

struct Output<'a> {
    pipe: ChildStdin,
    instance: &'a Instance,
    process: &'a ServerProcess,
}

impl Output<'_> {
    fn job(&mut self, documents: &mut Documents, job: Job) -> io::Result<()> {
        match job {
            Job::Message(message) => self.send_queued(&message),
            Job::Document(document) => {
                if let Some(message) = documents.message(document) {
                    self.send_queued(&message)?;
                }
                Ok(())
            }
            Job::Resync => {
                for message in documents.close_all() {
                    self.send_queued(&message)?;
                }
                for snapshot in self.instance.hooks.documents(self.instance) {
                    self.job(documents, Job::Document(snapshot.into_job()))?;
                }
                Ok(())
            }
            Job::Request(..) => Err(io::Error::other("unexpected queued LSP request")),
        }
    }

    fn send(&mut self, message: &Value) -> io::Result<()> {
        self.write(message, WriteMode::Active)
    }

    fn send_queued(&mut self, message: &Value) -> io::Result<()> {
        match self.send(message) {
            Err(error) if error.kind() == io::ErrorKind::FileTooLarge => {}
            result => return result,
        }
        let Some(id) = message.get("id") else {
            return Ok(());
        };
        if message.get("method").is_some() {
            if let Some(id) = id.as_i64() {
                reject_pending(self.instance, id);
            }
            return Ok(());
        }
        let fallback = json!({"jsonrpc": "2.0", "id": id, "error": too_large_reply()});
        match self.send(&fallback) {
            Err(error) if error.kind() == io::ErrorKind::FileTooLarge => Ok(()),
            result => result,
        }
    }

    fn write(&mut self, message: &Value, mode: WriteMode) -> io::Result<()> {
        let mut pipe = OutputPipe {
            pipe: &mut self.pipe,
            mode,
            instance: self.instance,
            process: self.process,
        };
        jsonrpc::write_message(&mut pipe, message)
    }
}

#[derive(Clone, Copy)]
enum WriteMode {
    Active,
    Shutdown(Instant),
}

struct OutputPipe<'a> {
    pipe: &'a mut ChildStdin,
    mode: WriteMode,
    instance: &'a Instance,
    process: &'a ServerProcess,
}

impl OutputPipe<'_> {
    fn poll_interval(&self) -> io::Result<Duration> {
        match self.mode {
            WriteMode::Active => {
                let state = self.instance.session();
                if state.phase != Phase::Active || state.disconnected || self.process.try_exit()? {
                    return Err(io::ErrorKind::BrokenPipe.into());
                }
                Ok(HEALTH_INTERVAL)
            }
            WriteMode::Shutdown(deadline) => {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(io::ErrorKind::TimedOut.into());
                }
                Ok(HEALTH_INTERVAL.min(left))
            }
        }
    }
}

impl Write for OutputPipe<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        loop {
            let interval = self.poll_interval()?;
            match self.pipe.write(bytes) {
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    wait_pipe(self.pipe, PollFlags::OUT, interval)?;
                }
                result => return result,
            }
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        self.pipe.flush()
    }
}
