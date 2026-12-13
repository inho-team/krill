//! Starts and manages one computer-use helper connection per session.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::computer::{ComputerCall, ComputerResult, HelperError};
use krill_protocol::errors::{COMPUTER_ERROR, INVALID_PARAMS};
use krill_protocol::rpc::RpcError;
use serde_json::json;

mod link;
use link::{Link, launch, permission_status};

const IDLE: Duration = Duration::from_mins(2);
const PERMISSION_INTERVAL: Duration = Duration::from_secs(5);
const GRANTED_TTL: Duration = Duration::from_secs(3);
const INSTALL_NEXT: &str = "scripts/install.sh로 Krill과 컴퓨터 사용 앱을 설치하세요.";

pub(crate) struct Computer {
    directory: PathBuf,
    state: Arc<Shared>,
    idle: Duration,
    permissions: Mutex<PermissionChecks>,
}

type PermissionProbe = io::Result<ComputerResult>;

#[derive(Default)]
struct PermissionChecks {
    in_flight: Option<Arc<OnceLock<PermissionProbe>>>,
    next_start: Option<Instant>,
    granted: Option<(Instant, ComputerResult)>,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

#[derive(Default)]
struct State {
    link: Option<Link>,
    last_completed: Option<Instant>,
    watching: bool,
}

impl Computer {
    pub(crate) fn new(session: &Path) -> Self {
        Self {
            directory: session.join("computer"),
            state: Arc::default(),
            idle: IDLE,
            permissions: Mutex::default(),
        }
    }

    pub(crate) fn call(&self, call: &ComputerCall) -> Result<ComputerResult, RpcError> {
        if call.method == "permissionStatus" {
            return self.permissions_with(permission_status);
        }
        self.call_with(call, launch)
    }

    fn permissions_with(
        &self,
        probe: impl FnOnce() -> PermissionProbe,
    ) -> Result<ComputerResult, RpcError> {
        let mut checks = self
            .permissions
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        if let Some((expires_at, status)) = &checks.granted
            && now < *expires_at
        {
            return Ok(status.clone());
        }
        if let Some(pending) = checks.in_flight.clone() {
            drop(checks);
            return permission_reply(pending.wait());
        }
        let pending = Arc::new(OnceLock::new());
        let delay = checks
            .next_start
            .map_or(Duration::ZERO, |next| next.saturating_duration_since(now));
        checks.granted = None;
        checks.in_flight = Some(Arc::clone(&pending));
        drop(checks);

        // Register the flight before waiting for the cooldown so callers share the next run too.
        thread::sleep(delay);
        let started = Instant::now();
        let result = probe();
        let mut checks = self
            .permissions
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        checks.next_start = Some(started + PERMISSION_INTERVAL);
        checks.granted = result
            .as_ref()
            .ok()
            .filter(|status| fully_granted(status))
            .map(|status| (Instant::now() + GRANTED_TTL, status.clone()));
        checks.in_flight = None;
        drop(checks);
        permission_reply(pending.get_or_init(|| result))
    }

    fn call_with(
        &self,
        call: &ComputerCall,
        start: impl Fn(&Path, &Path) -> io::Result<()>,
    ) -> Result<ComputerResult, RpcError> {
        let replayable = match call.method.as_str() {
            "handshake" | "listApps" | "listWindows" | "getAppState" => true,
            "click" | "setValue" | "typeText" | "pressKey" | "hotkey" | "scroll" => false,
            _ => {
                return Err(RpcError::with_next(
                    -32003,
                    INVALID_PARAMS,
                    "krill computer --help",
                ));
            }
        };
        let mut state = self.state.lock();
        self.ensure_link(&mut state, &start)?;
        let response = exchange(&mut state, call);
        let response = if let Err(error) = response {
            state.link = None;
            self.state.changed.notify_one();
            self.reconnect(&mut state, call, &start, error, replayable)?
        } else {
            response
        };
        state.last_completed = Some(Instant::now());
        self.state.changed.notify_one();
        let mut result = response
            .map_err(|error| io_error(&error))?
            .map_err(|error| helper_error(&error))?;
        if call.method == "handshake" {
            limit_capabilities(&mut result);
        }
        bounded_result(result)
    }

    fn reconnect(
        &self,
        state: &mut State,
        call: &ComputerCall,
        start: &impl Fn(&Path, &Path) -> io::Result<()>,
        error: io::Error,
        replayable: bool,
    ) -> Result<io::Result<Result<ComputerResult, HelperError>>, RpcError> {
        if !disconnected(&error) {
            return Ok(Err(error));
        }
        self.ensure_link(state, start)?;
        // Input may already have reached the target when the response disappeared.
        if !replayable {
            return Ok(Err(error));
        }
        let result = exchange(state, call);
        if result.is_err() {
            state.link = None;
        }
        Ok(result)
    }

    fn ensure_link(
        &self,
        state: &mut State,
        start: &impl Fn(&Path, &Path) -> io::Result<()>,
    ) -> Result<(), RpcError> {
        if state.link.is_some() {
            return Ok(());
        }
        let link = Link::start(&self.directory, start).map_err(|error| io_error(&error))?;
        if !state.watching {
            let shared = Arc::clone(&self.state);
            let idle = self.idle;
            let _timer = thread::Builder::new()
                .name("computer-idle".into())
                .spawn(move || shared.expire(idle))
                .map_err(|error| io_error(&error))?;
            state.watching = true;
        }
        state.link = Some(link);
        Ok(())
    }
}

impl Drop for Computer {
    fn drop(&mut self) {
        self.state.lock().link = None;
        self.state.changed.notify_one();
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn expire(&self, idle: Duration) {
        let mut state = self.lock();
        let expired = loop {
            if state.link.is_none() {
                break None;
            }
            let elapsed = state
                .last_completed
                .map_or(Duration::ZERO, |at| at.elapsed());
            let remaining = idle.saturating_sub(elapsed);
            if remaining.is_zero() {
                break state.link.take();
            }
            let (guard, _) = self
                .changed
                .wait_timeout(state, remaining)
                .unwrap_or_else(PoisonError::into_inner);
            state = guard;
        };
        if let Some(mut link) = expired {
            link.terminate();
        }
        state.watching = false;
    }
}

fn exchange(
    state: &mut State,
    call: &ComputerCall,
) -> io::Result<Result<ComputerResult, HelperError>> {
    state
        .link
        .as_mut()
        .ok_or(io::ErrorKind::NotConnected)?
        .exchange(call)
}

fn disconnected(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::BrokenPipe
            | io::ErrorKind::ConnectionReset
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::NotConnected
            | io::ErrorKind::UnexpectedEof
    )
}

fn fully_granted(status: &ComputerResult) -> bool {
    ["accessibility", "screenshots"]
        .iter()
        .all(|key| status.get(*key).and_then(ComputerResult::as_str) == Some("granted"))
}

fn permission_reply(result: &PermissionProbe) -> Result<ComputerResult, RpcError> {
    result.as_ref().cloned().map_err(io_error)
}

fn io_error(error: &io::Error) -> RpcError {
    let next = match error.kind() {
        io::ErrorKind::NotFound => INSTALL_NEXT,
        io::ErrorKind::PermissionDenied => {
            "scripts/install.sh로 데몬과 컴퓨터 사용 앱을 같은 방식으로 서명해 다시 설치하세요."
        }
        _ => "앱의 현재 상태를 확인한 뒤 필요한 요청을 다시 보내세요.",
    };
    RpcError {
        data: Some(json!({"detail": error.to_string(), "next": next})),
        ..RpcError::with_next(-32003, COMPUTER_ERROR, next)
    }
}

fn helper_error(error: &HelperError) -> RpcError {
    let next = match error.code.as_str() {
        "permission_denied" => "krill computer permissions로 권한 상태를 확인하세요.",
        _ => "krill computer list-apps 또는 list-windows로 대상을 확인하세요.",
    };
    RpcError {
        data: Some(json!({"helper_code": error.code, "detail": error.message, "next": next})),
        ..RpcError::with_next(-32003, COMPUTER_ERROR, next)
    }
}

fn bounded_result(result: ComputerResult) -> Result<ComputerResult, RpcError> {
    // Leave room for the framed RPC envelope in the connection's 1 MiB reply queue.
    if serde_json::to_vec(&result).is_ok_and(|bytes| bytes.len() < 1000 * 1024) {
        return Ok(result);
    }
    Err(RpcError::with_next(
        -32003,
        COMPUTER_ERROR,
        "--no-screenshot을 사용하거나 조회할 창의 크기를 줄이세요.",
    ))
}

fn limit_capabilities(result: &mut ComputerResult) {
    for pointer in [
        "/supports/apps/launch",
        "/supports/windows/targetByIndex",
        "/supports/actions/pasteText",
        "/supports/actions/drag",
        "/supports/actions/performAction",
    ] {
        if let Some(flag) = result.pointer_mut(pointer) {
            *flag = ComputerResult::Bool(false);
        }
    }
}

#[cfg(test)]
mod tests;
