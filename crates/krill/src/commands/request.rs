//! Request plumbing shared by the ticket, agenda, job, Inbox and notify commands.

use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::Path;

use krill_client::{Client, ClientError};
use krill_protocol::api::TermId;
use krill_protocol::orch::{Caller, RequestKey};
use serde::Serialize;
use serde::de::DeserializeOwned;
use uuid::Uuid;

use super::{Error, RPC_TIMEOUT, options};

/// Builds a fresh mutation key; inside a Krill terminal the caller is that terminal, otherwise
/// terminal `0`, the user.
pub(super) fn key() -> RequestKey {
    let terminal = env::var("KRILL_TERMINAL_ID")
        .ok()
        .and_then(|id| id.parse::<TermId>().ok())
        .unwrap_or(0);
    RequestKey {
        caller: Caller { terminal },
        request_id: Uuid::new_v4().to_string(),
        replay_only: false,
    }
}

/// Sends a read-only request.
pub(super) fn read<P: Serialize, R: DeserializeOwned>(
    method: &str,
    params: &P,
) -> Result<R, Error> {
    let client = Client::connect(&options()?)?;
    Ok(client.call_with_timeout(method, params, RPC_TIMEOUT)?)
}

/// Sends a mutation, retrying once on a connection error.
///
/// The retry carries the same request id, so the daemon's receipt replays a change that already
/// committed instead of applying it twice.
pub(super) fn mutate<P: Serialize, R: DeserializeOwned>(
    method: &str,
    params: &P,
) -> Result<R, Error> {
    let options = options()?;
    let call = || Client::connect(&options)?.call_with_timeout(method, params, RPC_TIMEOUT);
    match call() {
        Err(ClientError::Io(_) | ClientError::Timeout | ClientError::DaemonExited) => call(),
        result => result,
    }
    .map_err(Error::from)
}

/// Writes the `Next:` line that ends a human-readable result.
///
/// Writes nothing when there is no hint or it is empty, so no bare `Next: ` line appears.
pub(super) fn next(out: &mut impl Write, next: Option<&str>) -> io::Result<()> {
    if let Some(next) = next.filter(|next| !next.is_empty()) {
        writeln!(out, "Next: {next}")?;
    }
    out.flush()
}

/// Formats an optional value, or `-` when absent.
pub(super) fn optional(value: Option<impl ToString>) -> String {
    value.map_or_else(|| "-".into(), |value| value.to_string())
}

/// Returns the wire name of a `snake_case` enum such as a ticket status.
pub(super) fn name(value: &impl Serialize) -> String {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::String(name)) => name,
        _ => "-".into(),
    }
}

/// Reads a text file argument such as `--body-file`.
pub(super) fn read_file(path: &Path) -> Result<String, Error> {
    fs::read_to_string(path).map_err(|error| {
        Error::failure(format!(
            "파일을 읽지 못했습니다 ({}: {error})",
            path.display()
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::next;

    fn written(hint: Option<&str>) -> String {
        let mut out = Vec::new();
        next(&mut out, hint).unwrap();
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn next_line_only_with_a_hint() {
        assert_eq!(
            written(Some("krill inbox list")),
            "Next: krill inbox list\n"
        );
        assert_eq!(written(None), "");
        assert_eq!(written(Some("")), "");
    }
}
