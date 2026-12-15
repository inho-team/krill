// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/api.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/api/run.rs, Apache-2.0.

use std::process;
use std::sync::{Arc, Weak};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use krill_core::status::AgentState;
use krill_protocol::agent::{
    AGENT_SESSION_REPORT, AgentSessionReportParams, CHAT_HISTORY, CHAT_REPLY, CHAT_SUBSCRIBE,
    ChatSubscribeResult, PROMPT_ANSWER, PromptAnswerParams,
};
use krill_protocol::api::{self, Empty};
use krill_protocol::fs::{FS_LIST, FS_WATCH};
use krill_protocol::git::{
    GIT_BLAME, GIT_DIFF, GIT_LOG_FILE, GIT_REVERT_HUNK, GIT_SHOW, GIT_STAGE_HUNK, GIT_STATUS,
    GIT_WATCH_STATUS,
};
use krill_protocol::hello::PROTOCOL;
use krill_protocol::hosts::{HOSTS_JOIN, HOSTS_LIST, HOSTS_OFFER, HOSTS_REMOVE};
#[cfg(unix)]
use krill_protocol::push::{
    PUSH_GATEWAY_SET, PUSH_INFO, PUSH_REGISTER, PUSH_SETTINGS, PUSH_SETTINGS_SET, PUSH_TEST,
    PUSH_UNREGISTER, PUSH_VIEW, PushGatewaySetParams, PushRegisterParams, PushSettingsSetParams,
    PushViewParams,
};
use krill_protocol::rpc::{Request, RpcError};
use krill_protocol::wiki::{WIKI_CURATOR_HANDOVER, WIKI_CURATOR_SHOW, WIKI_CURATOR_TAKEOVER};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::chat::Chat;
use crate::editor::Peer;
use crate::events::Events;
use crate::platform::{TERMINATE_SIGNAL, Wake};
use crate::runtime::{HolderInfo, Runtime, RuntimeError, TermId, TermInfo, TermState};
use crate::viewers::Viewer;

use super::ConnectionOrigin;
use super::Server;
use super::deferred::ReplySink;
use super::streams::Channel;

mod agent_update;
mod bots;
mod chat;
mod editor;
mod fs;
mod git;
mod hosts;
mod layout;
pub(super) mod lsp;
pub(super) mod orch;
mod power;
mod projects;
mod run;
mod size;
mod terminal;
mod wiki;

pub(super) struct Reply<'a> {
    pub(super) result: Result<Value, RpcError>,
    pub(super) channel: Option<Channel<'a>>,
    pub(super) stop: bool,
    pub(super) deferred: bool,
}

impl Default for Reply<'_> {
    fn default() -> Self {
        Self {
            result: Ok(Value::Null),
            channel: None,
            stop: false,
            deferred: false,
        }
    }
}

pub(super) struct CallContext<'c> {
    pub(super) peer: &'c Peer,
    /// The peer introduced itself as the desktop app in its hello.
    pub(super) desktop: bool,
    pub(super) sink: &'c Arc<ReplySink>,
    pub(super) next_channel: Option<u32>,
    pub(super) wake: Weak<Wake>,
}

/// Routes one request from a connection with the given origin that did or did not claim to
/// be the desktop app.
pub(super) fn dispatch<'a>(
    server: &'a Server,
    context: CallContext<'_>,
    request: Request,
) -> Reply<'a> {
    match request.method.as_str() {
        krill_protocol::editor::SEARCH_FILES
            if request
                .params
                .get("query")
                .is_some_and(|value| !value.is_null()) =>
        {
            editor::search::dispatch_ranked(server, &context, &request)
        }
        krill_protocol::bots::BOT_RECALL => {
            bots::memory::recall_dispatch(server, &context, request)
        }
        krill_protocol::lsp::LSP_REQUEST
        | krill_protocol::lsp::LSP_CANCEL
        | krill_protocol::lsp::LSP_NOTIFY
        | krill_protocol::lsp::LSP_REPLY
        | krill_protocol::lsp::LSP_STATUS
        | krill_protocol::lsp::LSP_STOP => lsp::dispatch(server, &context, request),
        _ => dispatch_call(server, context, request),
    }
}

fn dispatch_call<'a>(server: &'a Server, context: CallContext<'_>, request: Request) -> Reply<'a> {
    let CallContext {
        peer,
        desktop,
        sink,
        next_channel,
        wake,
    } = context;
    let mut reply = Reply::default();
    reply.result = match request.method.as_str() {
        api::SEND_CONFIRMED => params(request.params).and_then(|params| {
            terminal::send_confirmed(&server.runtime, sink, request.id, params)?;
            reply.deferred = true;
            Ok(Value::Null)
        }),
        api::ATTACH | api::EVENTS_SUBSCRIBE | CHAT_SUBSCRIBE => open_channel(
            server,
            peer,
            request,
            next_channel,
            &mut reply.channel,
            wake,
        ),
        AGENT_SESSION_REPORT => report_session(server, params(request.params)),
        FS_LIST | FS_WATCH | GIT_WATCH_STATUS => fs::call(server, peer, request, wake),
        GIT_STATUS => params(request.params).and_then(|params| git::status(&params)),
        GIT_DIFF => params(request.params).and_then(|params| git::diff(&params)),
        GIT_BLAME | GIT_LOG_FILE | GIT_SHOW | GIT_STAGE_HUNK | GIT_REVERT_HUNK => {
            git::editor_call(server, peer, &request.method, &request.params)
        }
        method if method.starts_with("git.") => git::call(server, method, request.params),
        krill_protocol::wiki::WIKI_BATCH_APPLY | krill_protocol::wiki::WIKI_BATCH_REJECT => {
            let approver = approval_connection(&peer.origin, desktop);
            wiki::decide(server, approver, &request.method, request.params)
        }
        WIKI_CURATOR_SHOW | WIKI_CURATOR_HANDOVER | WIKI_CURATOR_TAKEOVER => {
            let approver = approval_connection(&peer.origin, desktop);
            wiki::call_curator(server, approver, &request.method, request.params)
        }
        krill_protocol::bots::BOT_MEMORY_DECIDE => {
            let approver = approval_connection(&peer.origin, desktop);
            bots::memory::decide(server, approver, request.params)
        }
        CHAT_HISTORY => params(request.params)
            .and_then(|params| value(crate::chat::history(&server.runtime, params)?)),
        CHAT_REPLY => params(request.params).and_then(|params| {
            let (result, deferred) = chat::reply(&server.runtime, sink, request.id, &params)?;
            reply.deferred = deferred;
            Ok(result)
        }),
        PROMPT_ANSWER => {
            params(request.params).and_then(|params| answer_prompt(&server.runtime, &params))
        }
        method if method.starts_with("layout.") => layout::call(server, method, request.params),
        api::DAEMON_STOP => params::<Empty>(request.params).and_then(|empty| {
            reply.stop = true;
            value(empty)
        }),
        #[cfg(unix)]
        api::REMOTE_STATUS
        | api::REMOTE_ENABLE
        | api::REMOTE_DISABLE
        | api::REMOTE_PAIR_OFFER
        | api::REMOTE_DEVICES
        | api::REMOTE_REVOKE => remote_call(server, &request.method, request.params),
        #[cfg(unix)]
        PUSH_INFO | PUSH_REGISTER | PUSH_UNREGISTER | PUSH_TEST | PUSH_GATEWAY_SET | PUSH_VIEW
        | PUSH_SETTINGS | PUSH_SETTINGS_SET => {
            push_call(server, &peer.origin, &request.method, request.params)
        }
        _ => call(server, peer, &request.method, request.params),
    };
    reply
}

pub(super) fn reply_limit(method: &str) -> usize {
    use krill_protocol::{editor, wire};
    match method {
        editor::FS_READ
        | editor::DOC_OPEN
        | editor::DOC_LEASE
        | editor::DOC_REVERT
        | editor::DOC_RECOVERY_LIST
        | editor::DOC_RECOVERY_READ
        | GIT_SHOW
        | GIT_BLAME => wire::MAX_PAYLOAD,
        _ => super::connection::RESPONSE_BYTES,
    }
}

/// Reports whether a connection may approve or reject wiki batches: a paired device, or a
/// local connection whose hello named the desktop app.
fn approval_connection(
    #[cfg_attr(
        not(unix),
        expect(unused_variables, reason = "Remote devices connect on Unix only")
    )]
    origin: &ConnectionOrigin,
    desktop: bool,
) -> bool {
    #[cfg(unix)]
    if origin.remote_device().is_some() {
        return true;
    }
    desktop
}

#[cfg(unix)]
fn push_call(
    server: &Server,
    origin: &ConnectionOrigin,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    match method {
        PUSH_INFO => {
            let _: Empty = params(args)?;
            value(server.push.info()?)
        }
        PUSH_SETTINGS => {
            let _: Empty = params(args)?;
            value(server.push.settings())
        }
        PUSH_SETTINGS_SET => {
            let PushSettingsSetParams { settings } = params(args)?;
            value(server.push.set_settings(settings)?)
        }
        PUSH_GATEWAY_SET => {
            let PushGatewaySetParams { url } = params(args)?;
            server.remote.set_push_gateway(url)?;
            value(Empty {})
        }
        PUSH_VIEW => {
            let ConnectionOrigin::Remote(device) = origin else {
                return Err(rpc_error(-32000, "remote_only"));
            };
            let PushViewParams { screen } = params(args)?;
            device.set_screen(screen);
            value(Empty {})
        }
        _ => {
            let device = origin
                .remote_device()
                .ok_or_else(|| rpc_error(-32000, "remote_only"))?;
            match method {
                PUSH_REGISTER => {
                    let PushRegisterParams { handle } = params(args)?;
                    server.push.set_handle(device, Some(&handle))?;
                    value(Empty {})
                }
                PUSH_UNREGISTER => {
                    let _: Empty = params(args)?;
                    server.push.set_handle(device, None)?;
                    value(Empty {})
                }
                PUSH_TEST => {
                    let _: Empty = params(args)?;
                    value(server.push.test(device)?)
                }
                _ => Err(rpc_error(-32601, "method_not_found")),
            }
        }
    }
}

fn open_channel<'a>(
    server: &'a Server,
    peer: &Peer,
    request: Request,
    id: Option<u32>,
    channel: &mut Option<Channel<'a>>,
    wake: Weak<Wake>,
) -> Result<Value, RpcError> {
    let id = id.ok_or_else(|| rpc_error(-32005, "too_many"))?;
    match request.method.as_str() {
        api::ATTACH => {
            let (viewer, result) =
                Viewer::attach(&server.runtime, params(request.params)?, id, wake)?;
            *channel = Some(Channel::viewer(viewer));
            value(result)
        }
        CHAT_SUBSCRIBE => {
            let (chat, transcript) =
                Chat::subscribe(&server.runtime, params(request.params)?, wake)?;
            *channel = Some(Channel::chat(chat));
            value(ChatSubscribeResult {
                channel: id,
                transcript,
            })
        }
        _ => {
            let _: Empty = params(request.params)?;
            let outbox = server.editor.outbox.register(peer.conn, wake.clone());
            let events = Events::subscribe(&server.runtime, outbox, wake)
                .map_err(|error| rpc_error(-32003, error.to_string()))?;
            *channel = Some(Channel::events(events));
            value(api::EventsSubscribeResult { channel: id })
        }
    }
}

fn report_session(
    server: &Server,
    params: Result<AgentSessionReportParams, RpcError>,
) -> Result<Value, RpcError> {
    let AgentSessionReportParams { id, session } = params?;
    if !session.is_valid() || !crate::runtime::valid_agent_transcript(&session) {
        return Err(rpc_error(-32602, "invalid_params"));
    }
    let terminal = TermId(id);
    server.runtime.report_session(terminal, session)?;
    bots::persist_reported_session(server, terminal);
    value(Empty {})
}

fn answer_prompt(runtime: &Runtime, params: &PromptAnswerParams) -> Result<Value, RpcError> {
    if runtime.answer_prompt(params)? {
        value(Empty {})
    } else {
        Err(rpc_error(api::PROMPT_CHANGED, "prompt_changed"))
    }
}

fn call(server: &Server, peer: &Peer, method: &str, args: Value) -> Result<Value, RpcError> {
    let runtime = &server.runtime;
    match method {
        api::COMPUTER_CALL => server.computer.call(&params(args)?),
        krill_protocol::browser::BROWSER_EXEC => {
            value(server.browser.exec(runtime, params(args)?)?)
        }
        krill_protocol::browser::BROWSER_CLOSE => {
            value(server.browser.close(runtime, params(args)?)?)
        }
        api::RUN => run::execute(server, params(args)?),
        api::TERM_RUN_IDEMPOTENT => run::require_receipt(server, params(args)?),
        api::LS => {
            let _: Empty = params(args)?;
            value(api::LsResult {
                terms: runtime.list().into_iter().map(term_info).collect(),
            })
        }
        api::TERM_READ => terminal::read(runtime, params(args)?),
        api::TERM_WAIT => terminal::wait(runtime, params(args)?),
        api::SEND => {
            let api::SendParams { id, bytes_b64 } = params(args)?;
            let bytes = STANDARD
                .decode(bytes_b64)
                .map_err(|error| rpc_error(-32602, error.to_string()))?;
            empty(runtime.input_human(TermId(id), &bytes))
        }
        api::KILL => {
            let api::KillParams { id, signal } = params(args)?;
            empty(runtime.signal(TermId(id), signal.unwrap_or(TERMINATE_SIGNAL)))
        }
        api::RM => {
            let api::RmParams { id } = params(args)?;
            runtime.remove_exited(TermId(id)).map_err(RpcError::from)?;
            server.browser.terminal_removed(id);
            value(Empty {})
        }
        api::STATUS => status(runtime, params(args)?),
        api::ACK => {
            let api::AckParams { id, seq } = params(args)?;
            let _terminal = runtime.terminal(TermId(id)).map_err(RpcError::from)?;
            runtime.ack(TermId(id), seq);
            value(Empty {})
        }
        api::STATUS_REPORT => {
            let api::StatusReportParams { id, body } = params(args)?;
            empty(runtime.report_status(TermId(id), body.as_bytes()))
        }
        api::DAEMON_INFO => {
            let _: Empty = params(args)?;
            value(api::UnversionedDaemonInfoResult {
                protocol: PROTOCOL,
                daemon: api::DaemonInfoResult {
                    build_id: server.build_id.clone(),
                    pid: process::id(),
                    generation: runtime.generation(),
                    holders: runtime.holders().into_iter().map(holder_info).collect(),
                },
            })
        }
        api::DAEMON_MEMORY => {
            let _: Empty = params(args)?;
            let snapshot = crate::memory::snapshot(runtime)
                .map_err(|error| rpc_error(-32003, error.to_string()))?;
            value(snapshot)
        }
        api::REPO_ADD
        | api::REPO_LIST
        | api::REPO_SHOW
        | api::REPO_SET_BASE
        | api::WORKTREE_CREATE
        | api::WORKTREE_LIST
        | api::WORKTREE_SHOW
        | api::WORKTREE_RM
        | api::WORKTREE_SET => projects::dispatch(server, method, args),
        _ => call_more(server, peer, method, args),
    }
}

fn call_more(server: &Server, peer: &Peer, method: &str, args: Value) -> Result<Value, RpcError> {
    let runtime = &server.runtime;
    match method {
        krill_protocol::size::RECLAIM
        | krill_protocol::size::RESTORE_ALL
        | krill_protocol::size::POLICY
        | krill_protocol::size::SET_POLICY => size::call(runtime, method, args),
        krill_protocol::power::STATUS | krill_protocol::power::SET_MODE => {
            power::call(runtime, method, args)
        }
        krill_protocol::bots::BOT_CREATE
        | krill_protocol::bots::BOT_LIST
        | krill_protocol::bots::BOT_SHOW
        | krill_protocol::bots::BOT_SET
        | krill_protocol::bots::BOT_ARCHIVE
        | krill_protocol::bots::BOT_OPEN
        | krill_protocol::bots::BOT_SEND
        | krill_protocol::bots::TICKET_CREATE
        | krill_protocol::bots::TICKET_LIST
        | krill_protocol::bots::TICKET_SHOW
        | krill_protocol::bots::TICKET_UPDATE
        | krill_protocol::bots::TICKET_ASSIGN
        | krill_protocol::bots::TICKET_WATCH
        | krill_protocol::bots::TICKET_UNWATCH
        | krill_protocol::bots::TICKET_COMMENT
        | krill_protocol::bots::TICKET_LINK_RUN
        | krill_protocol::bots::TICKET_CONFIRM
        | krill_protocol::bots::AGENDA_ADD
        | krill_protocol::bots::AGENDA_LIST
        | krill_protocol::bots::AGENDA_SHOW
        | krill_protocol::bots::AGENDA_UPDATE
        | krill_protocol::bots::AGENDA_RM
        | krill_protocol::bots::JOB_CREATE
        | krill_protocol::bots::JOB_LIST
        | krill_protocol::bots::JOB_SHOW
        | krill_protocol::bots::JOB_PAUSE
        | krill_protocol::bots::JOB_RESUME
        | krill_protocol::bots::JOB_RUN
        | krill_protocol::bots::JOB_RM
        | krill_protocol::bots::JOB_RUNS
        | krill_protocol::bots::JOB_PAUSE_ALL
        | krill_protocol::bots::INBOX_LIST
        | krill_protocol::bots::INBOX_SHOW
        | krill_protocol::bots::INBOX_DONE
        | krill_protocol::bots::INBOX_RESEND
        | krill_protocol::bots::BOT_MEMORY_SHOW
        | krill_protocol::bots::BOT_MEMORY_LOG
        | krill_protocol::bots::BOT_MEMORY_PROPOSE
        | krill_protocol::bots::NOTIFY => bots::call(server, method, args),
        krill_protocol::agent_update::CHECK | krill_protocol::agent_update::RUN => {
            agent_update::call(&server.agent_updates, method, args)
        }
        krill_protocol::usage::LIMITS => {
            params::<Empty>(args).and_then(|_| value(server.usage.limits()))
        }
        krill_protocol::usage::STATS => params(args).and_then(|query| {
            server
                .usage
                .stats(&query)
                .map_err(|message| rpc_error(-32602, message))
                .and_then(value)
        }),
        krill_protocol::usage::REPORT => params(args).and_then(|report| {
            if server.usage.report(report) {
                value(Empty {})
            } else {
                Err(rpc_error(-32602, "only Claude limits are reported"))
            }
        }),
        HOSTS_OFFER | HOSTS_JOIN | HOSTS_LIST | HOSTS_REMOVE => {
            hosts::call(server, &peer.origin, method, args)
        }
        method if method.starts_with("wiki.") => wiki::call(server, &peer.origin, method, args),
        _ => editor::call(server, peer, method, &args)
            .unwrap_or_else(|| orch::call(server, method, args)),
    }
}

#[cfg(unix)]
fn remote_call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    let remote = &server.remote;
    match method {
        api::REMOTE_STATUS => {
            let _: Empty = params(args)?;
            value(remote.status(&server.store)?)
        }
        api::REMOTE_ENABLE => {
            let api::RemoteEnableParams { listen } = params(args)?;
            let status = remote.enable(listen.as_deref(), &server.store)?;
            crate::share::host_ref::refresh_facts(server);
            value(status)
        }
        api::REMOTE_DISABLE => {
            let empty: Empty = params(args)?;
            remote.disable()?;
            crate::share::host_ref::refresh_facts(server);
            value(empty)
        }
        api::REMOTE_PAIR_OFFER => {
            let _: Empty = params(args)?;
            value(remote.offer(&server.store)?)
        }
        api::REMOTE_DEVICES => {
            let _: Empty = params(args)?;
            value(remote.devices(&server.store)?)
        }
        api::REMOTE_REVOKE => {
            let api::RemoteRevokeParams { id } = params(args)?;
            remote.revoke(&server.store, &id)?;
            value(Empty {})
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn status(runtime: &Runtime, p: api::StatusParams) -> Result<Value, RpcError> {
    let terms = match p.id {
        Some(id) => vec![runtime.terminal(TermId(id)).map_err(RpcError::from)?],
        None => runtime.list(),
    };
    value(api::StatusResult {
        terms: terms
            .into_iter()
            .map(|term| (term.id.0, agent_state(term.status), term.status_seq))
            .collect(),
    })
}

pub(in crate::server) fn value(value: impl Serialize) -> Result<Value, RpcError> {
    serde_json::to_value(value).map_err(|error| rpc_error(-32003, error.to_string()))
}

pub(super) fn params<T: DeserializeOwned>(value: Value) -> Result<T, RpcError> {
    let value = if value.is_null() {
        Value::Object(serde_json::Map::new())
    } else {
        value
    };
    serde_json::from_value(value).map_err(|error| rpc_error(-32602, error.to_string()))
}

fn empty(result: Result<(), RuntimeError>) -> Result<Value, RpcError> {
    result.map_err(RpcError::from)?;
    value(Empty {})
}

pub(super) fn rpc_error(code: i32, message: impl Into<String>) -> RpcError {
    RpcError {
        code,
        data: None,
        message: message.into(),
    }
}

impl From<RuntimeError> for RpcError {
    fn from(error: RuntimeError) -> Self {
        match error {
            RuntimeError::UnknownTerminal(_) => rpc_error(-32001, "unknown_terminal"),
            RuntimeError::TerminalActive(_) => rpc_error(-32002, "terminal_active"),
            RuntimeError::TerminalUnavailable => rpc_error(-32004, "terminal_unavailable"),
            RuntimeError::PromptPending => rpc_error(api::PROMPT_PENDING, "prompt_pending"),
            RuntimeError::InputUnconfirmed => {
                rpc_error(-32009, krill_protocol::errors::TERMINAL_INPUT_UNCONFIRMED)
            }
            RuntimeError::SocketPathTooLong(error) => RpcError {
                code: -32003,
                message: krill_protocol::errors::SOCKET_PATH_TOO_LONG.into(),
                data: Some(serde_json::json!({"detail": error.to_string()})),
            },
            _ => rpc_error(-32003, error.to_string()),
        }
    }
}

pub(crate) fn term_info(term: TermInfo) -> api::TermInfo {
    let (state, exit_code, exit_signal) = match term.state {
        TermState::Starting => (api::TermState::Starting, None, None),
        TermState::Running => (api::TermState::Running, None, None),
        TermState::Unreachable => (api::TermState::Unreachable, None, None),
        TermState::Exited(exit) => (api::TermState::Exited, exit.code, exit.signal),
    };
    api::TermInfo {
        id: term.id.0,
        pid: term.pid,
        label: term.label,
        agent: term.agent,
        session: term.session,
        prompt: term.prompt,
        cwd: term.cwd,
        worktree: term.worktree,
        cols: term.cols,
        rows: term.rows,
        size: term.size,
        state,
        exit_code,
        exit_signal,
        status: agent_state(term.status),
        status_seq: term.status_seq,
        holder_pid: term.holder_pid,
        holder_build: term.holder_build,
    }
}

fn holder_info(holder: HolderInfo) -> api::HolderInfo {
    api::HolderInfo {
        pid: holder.pid,
        build_id: holder.build_id,
        draining: holder.draining,
        terms: holder.terms,
    }
}

pub(crate) fn agent_state(state: Option<AgentState>) -> Option<api::AgentState> {
    state.map(|state| match state {
        AgentState::Working => api::AgentState::Working,
        AgentState::Blocked => api::AgentState::Blocked,
        AgentState::Done => api::AgentState::Done,
        AgentState::Idle => api::AgentState::Idle,
    })
}
