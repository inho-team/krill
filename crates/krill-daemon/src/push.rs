//! Signed push requests sent to the configured gateway.

mod settings;

use std::collections::{BTreeMap, btree_map::Entry};
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_core::push::{PushKey, load_or_create_push_key};
use krill_core::status::AgentState;
use krill_core::status::book::StatusEvent;
use krill_protocol::push::{PushInfoResult, PushScreen, PushSettings, PushTestResult};
use krill_protocol::rpc::RpcError;
use serde::Serialize;
use ureq::http::Uri;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

use crate::remote::{Remote, now};
use crate::runtime::diagnostic;
use crate::store_handle::StoreHandle;

const DEBOUNCE: Duration = Duration::from_secs(30);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const RETRY_DELAY: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Blocked,
    Decision,
    Done,
    Test,
    Inbox,
}

#[derive(Clone, Copy, Eq, Ord, PartialEq, PartialOrd)]
enum Notice {
    Term(u32, Kind),
    Decision(i64),
    Inbox(i64),
}

impl Notice {
    fn screen(self) -> PushScreen {
        match self {
            Self::Term(id, _) => PushScreen::Terminal(id),
            Self::Decision(id) => PushScreen::Decision(id),
            Self::Inbox(id) => PushScreen::Inbox(id),
        }
    }

    fn payload(self) -> (Kind, String) {
        match self {
            Self::Term(id, kind) => (kind, id.to_string()),
            Self::Decision(id) => (Kind::Decision, format!("d{id}")),
            Self::Inbox(id) => (Kind::Inbox, format!("i{id}")),
        }
    }
}

pub(crate) struct Push {
    remote: Arc<Remote>,
    store: Arc<StoreHandle>,
    key_path: PathBuf,
    settings: settings::Settings,
    recent: Mutex<BTreeMap<Notice, Option<Instant>>>,
}

impl Push {
    pub(crate) fn new(
        remote: Arc<Remote>,
        store: Arc<StoreHandle>,
        key_path: PathBuf,
        settings_path: PathBuf,
    ) -> Self {
        Self {
            remote,
            store,
            key_path,
            settings: settings::Settings::load(settings_path),
            recent: Mutex::default(),
        }
    }

    pub(crate) fn settings(&self) -> PushSettings {
        self.settings.get()
    }

    /// Saves and applies `settings`.
    ///
    /// # Errors
    ///
    /// Returns `invalid_push_settings` for a repeated muted kind or an empty or out-of-range
    /// quiet span, and a request
    /// failure when the file cannot be written.
    pub(crate) fn set_settings(&self, settings: PushSettings) -> Result<PushSettings, RpcError> {
        if !settings.is_valid() {
            return Err(error(-32602, "invalid_push_settings"));
        }
        self.settings.set(settings.clone()).map_err(failed)?;
        Ok(settings)
    }

    pub(crate) fn info(&self) -> Result<PushInfoResult, RpcError> {
        Ok(PushInfoResult {
            signing_key: load_or_create_push_key(&self.key_path)
                .map_err(failed)?
                .public_b64(),
            gateway: self.remote.push_gateway(),
        })
    }

    pub(crate) fn set_handle(&self, device: &str, handle: Option<&str>) -> Result<(), RpcError> {
        if handle.is_some_and(|value| !(1..=64).contains(&value.chars().count())) {
            return Err(error(-32602, "invalid_push_handle"));
        }
        if !self
            .store
            .with(|db| db.set_push_handle(device, handle))
            .map_err(failed)?
        {
            return Err(error(-32000, "unknown_device"));
        }
        Ok(())
    }

    pub(crate) fn test(&self, device: &str) -> Result<PushTestResult, RpcError> {
        let gateway = self
            .remote
            .push_gateway()
            .ok_or_else(|| error(-32000, "push_disabled"))?;
        let handle = self
            .store
            .with(|db| db.push_handle(device))
            .map_err(failed)?
            .ok_or_else(|| error(-32000, "push_unregistered"))?;
        let sender = Sender::new(&gateway, &self.key_path).map_err(failed)?;
        let status = self
            .deliver(&sender, device, &handle, Kind::Test, "test")
            .map_err(failed)?;
        Ok(PushTestResult { status })
    }

    pub(crate) fn schedule(self: &Arc<Self>, event: StatusEvent) {
        let kind = match event.display {
            Some(AgentState::Blocked) => Kind::Blocked,
            Some(AgentState::Done) => Kind::Done,
            _ => return,
        };
        self.schedule_notice(Notice::Term(event.term, kind));
    }

    /// Schedules delivery for a newly committed orchestration decision.
    pub(crate) fn schedule_decision(self: &Arc<Self>, id: i64) {
        self.schedule_notice(Notice::Decision(id));
    }

    /// Schedules delivery for a newly committed Inbox item.
    pub(crate) fn schedule_inbox(self: &Arc<Self>, item: i64) {
        self.schedule_notice(Notice::Inbox(item));
    }

    fn schedule_notice(self: &Arc<Self>, notice: Notice) {
        let (kind, _) = notice.payload();
        if !settings::allows(&self.settings.get(), kind, settings::local_minute()) {
            return;
        }
        let Some(gateway) = self.remote.push_gateway() else {
            return;
        };
        let mut recent = self.recent();
        recent.retain(|_, sent| sent.is_none_or(|at| at.elapsed() < DEBOUNCE));
        let Entry::Vacant(entry) = recent.entry(notice) else {
            return;
        };
        let _pending = entry.insert(None);
        let push = Arc::clone(self);
        if let Err(error) = thread::Builder::new()
            .name("krill-push".into())
            .spawn(move || {
                let sent = match push.send_notice(notice, &gateway) {
                    Ok(sent) => sent,
                    Err(error) => {
                        diagnostic(format_args!("cannot prepare push delivery: {error}"));
                        None
                    }
                };
                let mut recent = push.recent();
                if let Some(at) = sent {
                    let _pending = recent.insert(notice, Some(at));
                } else {
                    let _pending = recent.remove(&notice);
                }
            })
        {
            let _pending = recent.remove(&notice);
            diagnostic(format_args!("cannot start push delivery: {error}"));
        }
    }

    fn send_notice(&self, notice: Notice, gateway: &str) -> io::Result<Option<Instant>> {
        let screen = notice.screen();
        let targets = self
            .store
            .with(|db| db.push_handles())
            .map_err(io::Error::other)?;
        let mut unseen = targets
            .into_iter()
            .filter(|(id, _)| !self.remote.is_viewing(id, screen))
            .peekable();
        if unseen.peek().is_none() {
            return Ok(None);
        }
        let sender = Sender::new(gateway, &self.key_path)?;
        let (kind, term) = notice.payload();
        let mut last_accepted = None;
        for (id, handle) in unseen {
            let Some(result) = send_with_retry(|| {
                (self.remote.push_gateway().as_deref() == Some(gateway)
                    && self.still_unseen(&id, &handle, screen))
                .then(|| self.deliver(&sender, &id, &handle, kind, &term))
            }) else {
                continue;
            };
            match result {
                Ok(202) => last_accepted = Some(Instant::now()),
                Ok(403 | 404 | 410) => {}
                Ok(status) => diagnostic(format_args!("push gateway returned HTTP {status}")),
                Err(error) => diagnostic(format_args!("push delivery failed: {error}")),
            }
        }
        Ok(last_accepted)
    }

    fn still_unseen(&self, id: &str, handle: &str, screen: PushScreen) -> bool {
        match self.store.with(|db| db.push_handle(id)) {
            Ok(current) => {
                current.as_deref() == Some(handle) && !self.remote.is_viewing(id, screen)
            }
            Err(error) => {
                diagnostic(format_args!("cannot confirm push target: {error}"));
                false
            }
        }
    }

    fn deliver(
        &self,
        sender: &Sender,
        device: &str,
        handle: &str,
        kind: Kind,
        term: &str,
    ) -> io::Result<u16> {
        let status = sender.send(handle, kind, term)?;
        if status == 403 {
            diagnostic(format_args!(
                "Push signing key changed for device {device}. Register push again."
            ));
        }
        if matches!(status, 403 | 404 | 410) {
            self.store
                .with(|db| db.clear_push_handle_if(device, handle))
                .map_err(io::Error::other)?;
        }
        Ok(status)
    }

    fn recent(&self) -> MutexGuard<'_, BTreeMap<Notice, Option<Instant>>> {
        self.recent.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn send_with_retry(send: impl Fn() -> Option<io::Result<u16>>) -> Option<io::Result<u16>> {
    let result = send()?;
    if retryable(&result) {
        thread::sleep(RETRY_DELAY);
        send()
    } else {
        Some(result)
    }
}

fn retryable(result: &io::Result<u16>) -> bool {
    match result {
        Ok(status) => (500..=599).contains(status),
        Err(error) => match error
            .get_ref()
            .and_then(|source| source.downcast_ref::<ureq::Error>())
        {
            Some(
                ureq::Error::ConnectionFailed | ureq::Error::HostNotFound | ureq::Error::Timeout(_),
            ) => true,
            Some(ureq::Error::Io(error)) => matches!(
                error.kind(),
                io::ErrorKind::ConnectionAborted
                    | io::ErrorKind::ConnectionRefused
                    | io::ErrorKind::ConnectionReset
                    | io::ErrorKind::HostUnreachable
                    | io::ErrorKind::NetworkUnreachable
                    | io::ErrorKind::BrokenPipe
                    | io::ErrorKind::TimedOut
                    | io::ErrorKind::UnexpectedEof
            ),
            _ => false,
        },
    }
}

struct Sender {
    gateway: String,
    agent: ureq::Agent,
    key: PushKey,
}

#[derive(Serialize)]
struct Payload<'a> {
    handle: &'a str,
    kind: Kind,
    term: &'a str,
}

impl Sender {
    fn new(gateway: &str, path: &std::path::Path) -> io::Result<Self> {
        let key = load_or_create_push_key(path)?;
        let agent = ureq::Agent::config_builder()
            .timeout_global(Some(REQUEST_TIMEOUT))
            .max_redirects(0)
            .http_status_as_error(false)
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build()
            .new_agent();
        Ok(Self {
            gateway: format!("{}/v1/send", gateway.trim_end_matches('/')),
            agent,
            key,
        })
    }

    fn send(&self, handle: &str, kind: Kind, term: &str) -> io::Result<u16> {
        let body = serde_json::to_vec(&Payload { handle, kind, term })?;
        let time = now();
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).map_err(|error| io::Error::other(error.to_string()))?;
        let response = self
            .agent
            .post(&self.gateway)
            .header("Content-Type", "application/json")
            .header("X-Krill-Key", self.key.public_b64())
            .header("X-Krill-Time", time.to_string())
            .header("X-Krill-Nonce", URL_SAFE_NO_PAD.encode(nonce))
            .header(
                "X-Krill-Signature",
                self.key.sign_request(time, &nonce, &body),
            )
            .send(body.as_slice())
            .map_err(io::Error::other)?;
        Ok(response.status().as_u16())
    }
}

pub(crate) fn valid_gateway(url: &str) -> bool {
    let Ok(uri) = url.parse::<Uri>() else {
        return false;
    };
    let authority_ok = uri
        .authority()
        .is_some_and(|authority| !authority.host().is_empty() && !authority.as_str().contains('@'));
    authority_ok
        && uri.query().is_none()
        && !url.contains('#')
        && (uri.scheme_str() == Some("https") || debug_http(&uri))
}

#[cfg(debug_assertions)]
fn debug_http(uri: &Uri) -> bool {
    uri.scheme_str() == Some("http")
        && uri.host() == Some("127.0.0.1")
        && std::env::var("KRILL_PUSH_ALLOW_HTTP").as_deref() == Ok("1")
}

#[cfg(not(debug_assertions))]
fn debug_http(_: &Uri) -> bool {
    false
}

fn failed(_error: impl std::fmt::Display) -> RpcError {
    error(-32000, "push_failed")
}

fn error(code: i32, message: &str) -> RpcError {
    RpcError {
        code,
        message: message.into(),
        data: None,
    }
}
