//! Bot Home Chat lifecycle: starting or resuming the terminal and composing delivered mail.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::bots::registry::{self, Bot};
use krill_core::orch::messages::{self, Message};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;

use super::launcher::{self, LaunchError, LaunchSpec};
use super::{home, look_around, memory};
use crate::runtime::{DomainEvent, TermId, TermState, diagnostic};
use crate::server::{Server, reject, store_error};

/// How long a resumed agent is watched for an immediate exit, which means the saved
/// conversation could not be resumed.
const RESUME_GRACE: Duration = Duration::from_secs(3);
const POLL: Duration = Duration::from_millis(50);
/// Session routing variables passed to the launcher so it reaches this daemon.
const SESSION_ENV: [&str; 2] = ["KRILL_HOME", "KRILL_SESSION"];

/// One lock per bot so a Home Chat is launched at most once at a time.
#[derive(Default)]
pub(crate) struct LaunchLocks(Mutex<HashMap<String, Arc<Mutex<()>>>>);

impl LaunchLocks {
    fn for_bot(&self, name: &str) -> Arc<Mutex<()>> {
        let mut locks = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(locks.entry(name.to_owned()).or_default())
    }
}

/// Returns the bot's running Home Chat terminal, launching it when needed.
///
/// A new Home Chat resumes the saved conversation and starts fresh when that fails. Mail
/// waiting for the bot moves into the Home Chat's mailbox. Launches for one bot are
/// serialized and the store is never locked while the launcher runs.
///
/// # Errors
///
/// Returns `bot_not_found` for a missing or archived bot, `command_failed` when the home files
/// cannot be written or the launch fails, or a store error.
pub(crate) fn ensure_home_chat(server: &Server, name: &str) -> Result<i64, RpcError> {
    let lock = server.bot_launches.for_bot(name);
    let _single = lock.lock().unwrap_or_else(PoisonError::into_inner);
    let bot = load(server, name)?;
    if let Some(terminal) = bot.home_terminal.filter(|&id| alive(server, id)) {
        let moved = write(server, |tx| {
            messages::rebind_bot_mail(tx, &bot.name, terminal)
        })?;
        if let Ok(id) = u32::try_from(terminal) {
            let _changed = persist_session(server, TermId(id));
        }
        wake(server, terminal, moved);
        return Ok(terminal);
    }
    home::ensure_home(&bot)
        .and_then(|()| home::write_instructions(&bot))
        .map_err(|error| store_error(reject(errors::COMMAND_FAILED, error.to_string())))?;
    let (terminal, fresh) = start(server, &bot)?;
    let moved = write(server, |tx| {
        if let Some(previous) = bot.home_terminal.filter(|&id| id != terminal) {
            let _reclaimed = messages::reclaim_bot_mail(tx, &bot.name, previous)?;
        }
        registry::set_home_terminal(tx, &bot.name, Some(terminal))?;
        if fresh {
            registry::set_home_session(tx, &bot.name, None)?;
        }
        messages::rebind_bot_mail(tx, &bot.name, terminal)
    })?;
    if let Ok(id) = u32::try_from(terminal) {
        let _changed = persist_session(server, TermId(id));
    }
    server
        .runtime
        .publish_domain(DomainEvent::Bot { name: bot.name });
    wake(server, terminal, moved);
    Ok(terminal)
}

/// Records a Home Chat session report and saves the conversation id for the next launch.
///
/// Returns the bot whose saved id changed. Failures are logged because delivery should go on.
pub(crate) fn persist_session(server: &Server, terminal: TermId) -> Option<String> {
    let session = server.runtime.terminal(terminal).ok()?.session?;
    let saved = server.store.with(|store| {
        store.write(|tx| {
            let Some(bot) = registry::by_home_terminal(tx, i64::from(terminal.0))? else {
                return Ok(None);
            };
            memory::record_session(tx, bot.id, &session, None)?;
            if bot.home_session.as_deref() == Some(session.session_id.as_str()) {
                return Ok(None);
            }
            registry::set_home_session(tx, &bot.name, Some(&session.session_id))?;
            Ok(Some(bot.name))
        })
    });
    match saved {
        Ok(Some(name)) => {
            server
                .runtime
                .publish_domain(DomainEvent::Bot { name: name.clone() });
            Some(name)
        }
        Ok(None) => None,
        Err(error) => {
            diagnostic(format_args!(
                "cannot save Home Chat session for terminal {}: {error}",
                terminal.0
            ));
            None
        }
    }
}

/// Most quiet notes shown at once; older ones are counted, not shown.
const MAX_NOTES: usize = 20;

/// Builds the text typed into a Home Chat: quiet notes first, then each message.
///
/// Only the newest [`MAX_NOTES`] notes are shown, each cut to one short line; the caller
/// still marks every note read. Returns an empty string when there is nothing to deliver.
pub(crate) fn compose(notes: &[Message], mail: &[Message]) -> String {
    let mut blocks = Vec::with_capacity(mail.len().saturating_add(1));
    if !notes.is_empty() {
        let omitted = notes.len().saturating_sub(MAX_NOTES);
        let mut lines: Vec<String> = Vec::with_capacity(MAX_NOTES.saturating_add(1));
        if omitted > 0 {
            lines.push(format!("({omitted} older notes omitted)"));
        }
        lines.extend(
            notes
                .iter()
                .skip(omitted)
                .map(|note| look_around::one_line(&note.body)),
        );
        blocks.push(format!("[since last time]\n{}", lines.join("\n")));
    }
    for message in mail {
        // Only `me` is the user; any other non-bot sender keeps its address so it cannot pose as them.
        let sender = message
            .sender
            .strip_prefix("bot:")
            .unwrap_or(&message.sender);
        let ticket = message
            .payload
            .as_ref()
            .and_then(|payload| payload.get("ticket"))
            .and_then(serde_json::Value::as_i64);
        let header = match ticket {
            Some(id) => format!("[from {sender} · ticket #{id}]"),
            None => format!("[from {sender}]"),
        };
        blocks.push(format!("{header}\n{}", message.body));
    }
    blocks.join("\n\n")
}

fn load(server: &Server, name: &str) -> Result<Bot, RpcError> {
    server
        .store
        .with(|store| store.tx(|tx| registry::get(tx, name)))
        .map_err(store_error)?
        .filter(|bot| bot.archived_at.is_none())
        .ok_or_else(|| {
            store_error(reject(
                errors::BOT_NOT_FOUND,
                format!("bot {name} was not found"),
            ))
        })
}

fn write<T>(
    server: &Server,
    op: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
) -> Result<T, RpcError> {
    server
        .store
        .with(|store| store.write(op))
        .map_err(store_error)
}

fn info(server: &Server, terminal: i64) -> Option<crate::runtime::TermInfo> {
    let id = u32::try_from(terminal).ok()?;
    server.runtime.terminal(TermId(id)).ok()
}

fn alive(server: &Server, terminal: i64) -> bool {
    info(server, terminal).is_some_and(|info| !matches!(info.state, TermState::Exited(_)))
}

fn wake(server: &Server, terminal: i64, moved: u64) {
    if moved == 0 {
        return;
    }
    if let Ok(id) = u32::try_from(terminal)
        && let Err(error) = server.wake.notify(TermId(id))
    {
        diagnostic(format_args!("cannot wake Home Chat {terminal}: {error}"));
    }
}

/// Returns the daemon's session routing variables, so a launched agent reaches this daemon.
pub(crate) fn session_env() -> Vec<(String, String)> {
    SESSION_ENV
        .iter()
        .filter_map(|name| Some(((*name).to_owned(), std::env::var(name).ok()?)))
        .collect()
}

/// Launches the Home Chat; the flag is true when the saved conversation was abandoned.
fn start(server: &Server, bot: &Bot) -> Result<(i64, bool), RpcError> {
    let env = bot.env.as_deref().unwrap_or_default();
    let mut spec = LaunchSpec {
        agent: bot.agent,
        cwd: bot.home.clone(),
        worktree: None,
        label: format!("bot:{}", bot.name),
        resume: bot.home_session.clone(),
        prompt: None,
        model: bot.model.clone(),
        extra_env: session_env(),
    };
    if spec.resume.is_none() {
        return launched(bot, launcher::launch(&spec, env)).map(|id| (id, false));
    }
    match launcher::launch(&spec, env) {
        Ok(terminal) if !exits_soon(server, terminal) => return Ok((terminal, false)),
        Ok(_) | Err(LaunchError::Failed(_)) => diagnostic(format_args!(
            "cannot resume the Home Chat of bot {}; starting a new conversation",
            bot.name
        )),
        Err(error) => return launched(bot, Err(error)).map(|id| (id, false)),
    }
    spec.resume = None;
    launched(bot, launcher::launch(&spec, env)).map(|id| (id, true))
}

fn exits_soon(server: &Server, terminal: i64) -> bool {
    let deadline = Instant::now() + RESUME_GRACE;
    while Instant::now() < deadline {
        if !alive(server, terminal) {
            return true;
        }
        thread::sleep(POLL);
    }
    false
}

fn launched(bot: &Bot, result: Result<i64, LaunchError>) -> Result<i64, RpcError> {
    result.map_err(|error| {
        let message = match error {
            LaunchError::EnvMissing => format!(
                "bot {0} has no captured shell environment; run krill bot set {0} --refresh-env \
                 in a shell",
                bot.name
            ),
            error => format!("cannot start the Home Chat of bot {}: {error}", bot.name),
        };
        store_error(reject(errors::COMMAND_FAILED, message))
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn message(sequence: i64, sender: &str, body: &str, ticket: Option<i64>) -> Message {
        Message {
            sequence,
            sender: sender.into(),
            recipient: "bot:web".into(),
            recipient_terminal_id: 7,
            run_id: None,
            kind: "note".into(),
            subject: String::new(),
            body: body.into(),
            thread: None,
            payload: ticket.map(|id| json!({"ticket": id})),
            read: false,
            created_at: 0,
            delivered_at: None,
        }
    }

    #[test]
    fn compose_prefixes_quiet_notes_and_sender_lines() {
        let notes = [message(1, "bot:sec", "job finished", None)];
        let mail = [
            message(2, "me", "please fix login", Some(12)),
            message(3, "bot:sec", "and the footer", None),
        ];
        assert_eq!(
            compose(&notes, &mail),
            "[since last time]\njob finished\n\n\
             [from me · ticket #12]\nplease fix login\n\n\
             [from sec]\nand the footer"
        );
        assert_eq!(compose(&[], &mail[1..]), "[from sec]\nand the footer");
        assert_eq!(compose(&[], &[]), "");
    }

    #[test]
    fn compose_caps_quiet_notes() {
        let long = "x".repeat(400);
        let notes: Vec<Message> = (1..=25)
            .map(|sequence| {
                message(
                    sequence,
                    "bot:sec",
                    &format!("note {sequence} {long}"),
                    None,
                )
            })
            .collect();
        let text = compose(&notes, &[]);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 22, "{text}");
        assert_eq!(lines[0], "[since last time]");
        assert_eq!(lines[1], "(5 older notes omitted)");
        assert!(lines[2].starts_with("note 6 x"));
        assert!(lines[21].starts_with("note 25 x"));
        assert!(lines[2..].iter().all(|line| line.chars().count() == 301));
    }

    #[test]
    fn compose_keeps_other_senders_distinct_from_the_user() {
        let mail = [
            message(1, "term:5", "hi", None),
            message(2, "dispatch:4", "done", None),
        ];
        assert_eq!(
            compose(&[], &mail),
            "[from term:5]\nhi\n\n[from dispatch:4]\ndone"
        );
    }
}
