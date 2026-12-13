//! Wiki RPC handlers: notes, raw sources, reading and searching.

mod batch;
mod curator;
mod edits;
mod share;

pub(super) use curator::call as call_curator;

use std::fs::{self, OpenOptions};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use krill_ai::bots::Party;
use krill_ai::wiki::WikiError;
use krill_ai::wiki::apply::hash_file;
use krill_ai::wiki::index::{read_indexed_page, visit_page_paths};
use krill_ai::wiki::ledger::{self, RawKind};
use krill_ai::wiki::page::{parse, title_of};
use krill_core::store::StoreError;
use krill_ide::git::commit::commit_all;
use krill_protocol::errors;
use krill_protocol::paths::SessionPaths;
use krill_protocol::rpc::RpcError;
use krill_protocol::wiki::{self as wire, MAX_RAW_BYTES};
use serde_json::Value;

use super::bots::actor_of;
use super::orch::{Receipt, invalid, now, read, reject, store_error};
use super::{ConnectionOrigin, Server, params, rpc_error};
use crate::runtime::{TermId, diagnostic};
use crate::wiki::index_handle::{HostWorktree, host_worktrees};
use crate::wiki::{io_error, raw_month, readable, wiki_error};

#[cfg(unix)]
use crate::share::{
    curator_flow::{SharedWiki, may_share},
    ingest, outbox,
};
#[cfg(unix)]
use krill_ai::wiki::ledger::MaterialKind;
#[cfg(unix)]
use krill_ai::wiki::share::format::{OutboxNote, OutboxRaw};

/// Longest URL a link source may hold, in bytes.
const MAX_URL_BYTES: usize = 8 << 10;
/// Longest kept part of a raw source's file name.
const MAX_NAME_CHARS: usize = 100;
/// Most hits one search returns.
const MAX_HITS: u32 = 100;

pub(super) fn call(
    server: &Server,
    origin: &ConnectionOrigin,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    match method {
        wire::WIKI_NOTE => note(server, &params(args)?),
        wire::WIKI_ADD => add(server, &params(args)?),
        wire::WIKI_LIST => list(server, &params(args)?),
        wire::WIKI_SHOW => show(server, &params(args)?),
        wire::WIKI_SEARCH => search(server, &params(args)?),
        wire::WIKI_PROPOSE => batch::propose(server, &params(args)?),
        wire::WIKI_BATCH_SHOW => batch::show(server, &params(args)?),
        wire::WIKI_SHARE_STATUS
        | wire::WIKI_SHARE_INIT
        | wire::WIKI_SHARE_JOIN
        | wire::WIKI_SHARE_LEAVE => share::call(server, origin, method, args),
        wire::WIKI_EDIT_RESOLVE => edits::resolve(server, origin, args),
        // Approvals arrive only through `decide`, which knows the connection.
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

/// Applies or rejects a wiki batch for a connection that may or may not approve.
///
/// Only a paired device or a local connection whose hello named the desktop app may decide;
/// the CLI can only look. This is a weak block: the client kind is self-declared, so a local
/// process that deliberately claims to be the desktop app is not stopped. The caller terminal
/// must also pass [`caller_class`] as a person.
///
/// # Errors
///
/// Returns `wiki_forbidden` for other connections or callers, or the handler's error.
pub(super) fn decide(
    server: &Server,
    approver: bool,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    if !approver {
        return Err(forbidden(
            "approve or reject wiki batches in the Krill app or on a paired device",
        ));
    }
    match method {
        wire::WIKI_BATCH_APPLY => batch::apply(server, &params(args)?),
        wire::WIKI_BATCH_REJECT => batch::reject_batch(server, &params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

/// Who is calling a wiki method, as far as the daemon can tell.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Caller {
    /// Terminal `0`, or a known terminal with no agent in it.
    Human,
    /// A bot's Home Chat or one of its scheduled job sessions.
    Bot(String),
    /// Any other terminal running an agent, or a terminal the daemon does not know.
    OtherAgent,
}

/// Classifies the caller terminal for the wiki's permission rules.
///
/// # Errors
///
/// Returns a store error when the bot registry cannot be read.
pub(crate) fn caller_class(server: &Server, caller: TermId) -> Result<Caller, RpcError> {
    if caller.0 == 0 {
        return Ok(Caller::Human);
    }
    if let Party::Bot(name) = actor_of(server, caller)? {
        return Ok(Caller::Bot(name));
    }
    // Fail closed: an unknown terminal ID may be made up, so it gets no person's rights.
    let Ok(terminal) = server.runtime.terminal(caller) else {
        return Ok(Caller::OtherAgent);
    };
    // A launched agent, or one whose hook reported a session, both count as agents.
    Ok(if terminal.agent.is_some() || terminal.session.is_some() {
        Caller::OtherAgent
    } else {
        Caller::Human
    })
}

fn forbidden(message: &str) -> RpcError {
    store_error(reject(errors::WIKI_FORBIDDEN, message))
}

fn to_value(value: impl serde::Serialize) -> Result<Value, StoreError> {
    serde_json::to_value(value).map_err(StoreError::from)
}

fn note(server: &Server, request: &wire::NoteParams) -> Result<Value, RpcError> {
    let caller = request.key.caller.terminal;
    let actor = match caller_class(server, TermId(caller))? {
        Caller::Human => Party::Me,
        Caller::Bot(name) => Party::Bot(name),
        Caller::OtherAgent => {
            return Err(forbidden(
                "only bots and the user may leave wiki notes, not other agent sessions",
            ));
        }
    };
    let source = (caller != 0).then(|| format!("term:{caller}"));
    let receipt = Receipt::for_user(wire::WIKI_NOTE, &request.key, request)?;
    #[cfg(unix)]
    if may_share()? {
        let wiki = server.wiki.open()?;
        if let Some(shared) = SharedWiki::for_wiki(&wiki)? {
            let result = shared_note(server, &shared, request, &receipt, actor, source)?;
            ingest::local_outbox(server, &shared);
            drop(wiki);
            server.notify_local_host_ref();
            return Ok(result);
        }
    }
    if request.host.is_some() {
        return Err(store_error(reject(
            errors::WIKI_SHARE_OFF,
            "host notes require sharing",
        )));
    }
    receipt.mutate(server, |tx| {
        let id = ledger::add_note(tx, &actor, source.as_deref(), &request.body, now())?;
        to_value(wire::NoteResult {
            id: id.to_string(),
            next: Some("The secretary folds it into the wiki at the next curation.".into()),
        })
    })
}

#[cfg(unix)]
fn shared_note(
    server: &Server,
    wiki: &SharedWiki,
    request: &wire::NoteParams,
    receipt: &Receipt,
    actor: Party,
    source: Option<String>,
) -> Result<Value, RpcError> {
    if let Some(existing) = receipt.peek(server)? {
        return Ok(existing);
    }
    let target_host = wiki.note_target(request.host.as_deref())?;
    let at = now();
    let floor = outbox::origin_floor(wiki, MaterialKind::Note)?;
    receipt.mutate(server, |tx| {
        ledger::reserve_origin_floor(tx, MaterialKind::Note, floor)?;
        let id = ledger::add_note(tx, &actor, source.as_deref(), &request.body, at)?;
        let note = OutboxNote {
            id,
            at,
            actor,
            source,
            body: request.body.clone(),
            host_hint: target_host.is_some(),
            target_host,
        };
        outbox::stage_note(wiki, &note).map_err(|error| shared_store_error(&error))?;
        ledger::mark_forwarded(tx, MaterialKind::Note, id, &wiki.local)?;
        to_value(wire::NoteResult {
            id: id.to_string(),
            next: Some("The curator will see this note in the next curation.".into()),
        })
    })
}

#[cfg(unix)]
fn shared_store_error(error: &RpcError) -> StoreError {
    let detail = error
        .data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(Value::as_str);
    reject(errors::WIKI_IO, detail.unwrap_or(&error.message))
}

/// A raw source ready to be written: its kind, file name suffix and bytes.
struct RawFile {
    kind: RawKind,
    name: String,
    bytes: Vec<u8>,
}

fn add(server: &Server, request: &wire::AddParams) -> Result<Value, RpcError> {
    if caller_class(server, TermId(request.key.caller.terminal))? == Caller::OtherAgent {
        return Err(forbidden(
            "only bots and the user may add wiki sources, not other agent sessions",
        ));
    }
    let raw = raw_file(request)?;
    let receipt = Receipt::for_user(wire::WIKI_ADD, &request.key, request)?;
    let tz = server.jobs.config().timezone;
    let wiki = server.wiki.open()?;
    #[cfg(unix)]
    if let Some(shared) = SharedWiki::for_wiki(&wiki)? {
        let result = shared_raw(server, &shared, request, &receipt, &raw)?;
        ingest::local_outbox(server, &shared);
        drop(wiki);
        server.notify_local_host_ref();
        return Ok(result);
    }
    let now = now();
    let _synced = wiki.sync_direct_edits(now, &tz)?;
    let folder = raw_month(now, &tz);
    let mut written = None;
    let outcome = receipt.mutate(server, |tx| {
        let id = ledger::add_raw(tx, raw.kind, &request.name, now)?;
        let path = format!("{folder}/{id}-{}", raw.name);
        write_new(&wiki.root.join(&path), &raw.bytes).map_err(|error| io_error(&error))?;
        written = Some(path.clone());
        ledger::set_raw_path(tx, id, &path)?;
        to_value(wire::AddResult {
            id: id.to_string(),
            path,
            next: Some("The secretary folds it into the wiki at the next curation.".into()),
        })
    });
    let result = match outcome {
        Ok(result) => result,
        Err(error) => {
            // The transaction rolled the row back, so the file it was written for goes too.
            if let Some(path) = written {
                drop(fs::remove_file(wiki.root.join(path)));
            }
            return Err(error);
        }
    };
    if let Some(path) = written
        && let Err(error) = commit_all(&wiki.root, &format!("원본 추가: {path}"))
    {
        // The source is stored either way; the next direct-edit sync commits it.
        diagnostic(format_args!("cannot commit wiki source {path}: {error}"));
    }
    Ok(result)
}

#[cfg(unix)]
fn shared_raw(
    server: &Server,
    wiki: &SharedWiki,
    request: &wire::AddParams,
    receipt: &Receipt,
    file: &RawFile,
) -> Result<Value, RpcError> {
    if let Some(existing) = receipt.peek(server)? {
        return Ok(existing);
    }
    let added_at = now();
    let floor = outbox::origin_floor(wiki, MaterialKind::Raw)?;
    receipt.mutate(server, |tx| {
        ledger::reserve_origin_floor(tx, MaterialKind::Raw, floor)?;
        let id = ledger::add_raw(tx, file.kind, &request.name, added_at)?;
        let raw = OutboxRaw {
            id,
            kind: file.kind,
            name: ledger::one_line_name(&request.name),
            added_at,
        };
        outbox::stage_raw(wiki, &raw, &file.name, &file.bytes)
            .map_err(|error| shared_store_error(&error))?;
        ledger::mark_forwarded(tx, MaterialKind::Raw, id, &wiki.local)?;
        let path = format!("{}/{id}/{}", outbox::RAW, file.name);
        ledger::set_raw_path(tx, id, &path)?;
        to_value(wire::AddResult {
            id: id.to_string(),
            path,
            next: Some("The curator will see this source in the next curation.".into()),
        })
    })
}

fn raw_file(request: &wire::AddParams) -> Result<RawFile, RpcError> {
    let missing = |field: &str| store_error(invalid(format!("{field} is required")));
    match request.kind {
        wire::RawKind::File => {
            let encoded = request
                .content_b64
                .as_deref()
                .ok_or_else(|| missing("content_b64"))?;
            Ok(RawFile {
                kind: RawKind::File,
                name: safe_name(&request.name),
                bytes: decode_limited(encoded, MAX_RAW_BYTES).map_err(wiki_error)?,
            })
        }
        wire::RawKind::Url => {
            let url = request.url.as_deref().ok_or_else(|| missing("url"))?;
            if url.len() > MAX_URL_BYTES {
                return Err(wiki_error(WikiError::TooLarge));
            }
            let web = url.starts_with("http://") || url.starts_with("https://");
            if !web || url.chars().any(char::is_control) {
                return Err(store_error(reject(
                    errors::WIKI_SOURCE_INVALID,
                    "url must be an http or https address",
                )));
            }
            // A JSON string literal is also a valid TOML basic string.
            let quoted =
                serde_json::to_string(url).map_err(|error| store_error(StoreError::from(error)))?;
            Ok(RawFile {
                kind: RawKind::Url,
                name: "link.md".into(),
                bytes: format!("url = {quoted}\n").into_bytes(),
            })
        }
        wire::RawKind::Text => {
            let text = request.text.as_deref().ok_or_else(|| missing("text"))?;
            if text.len() > MAX_RAW_BYTES {
                return Err(wiki_error(WikiError::TooLarge));
            }
            Ok(RawFile {
                kind: RawKind::Text,
                name: "memo.md".into(),
                bytes: text.as_bytes().to_vec(),
            })
        }
    }
}

/// Decodes base64 `encoded`, refusing results larger than `limit` bytes.
fn decode_limited(encoded: &str, limit: usize) -> Result<Vec<u8>, WikiError> {
    // Four base64 characters carry three bytes, so oversize input is refused before decoding.
    if encoded.len() / 4 > limit / 3 + 1 {
        return Err(WikiError::TooLarge);
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|error| WikiError::PathInvalid(format!("content_b64: {error}")))?;
    if bytes.len() > limit {
        return Err(WikiError::TooLarge);
    }
    Ok(bytes)
}

/// Keeps `[A-Za-z0-9._-]` of a source name and turns every other character into `_`.
fn safe_name(name: &str) -> String {
    let kept: String = name
        .chars()
        .take(MAX_NAME_CHARS)
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if kept.is_empty() {
        "source".into()
    } else {
        kept
    }
}

/// Writes a new file, creating its folder; an existing file is never replaced.
fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)
}

fn wiki_hosts(root: &Path) -> Result<Vec<HostWorktree>, RpcError> {
    let paths =
        SessionPaths::resolve().map_err(|error| wiki_error(io::Error::other(error).into()))?;
    host_worktrees(root, &paths)
        .map(Option::unwrap_or_default)
        .map_err(|error| wiki_error(error.into()))
}

fn branch_root(root: &Path, branch: &wire::Branch) -> Result<PathBuf, RpcError> {
    let wire::Branch::Host { name } = branch else {
        return Ok(root.to_path_buf());
    };
    wiki_hosts(root)?
        .into_iter()
        .find(|host| host.branch == *branch)
        .map(|host| host.root)
        .ok_or_else(|| {
            store_error(reject(
                errors::HOST_NOT_FOUND,
                format!("host wiki {name:?} is unavailable"),
            ))
        })
}

fn list(server: &Server, request: &wire::ListParams) -> Result<Value, RpcError> {
    let wiki = server.wiki.open()?;
    let root = branch_root(&wiki.root, &request.branch)?;
    let mut pages = Vec::new();
    visit_page_paths(&root, |path| {
        let page = read_indexed_page(&root, path)?.unwrap_or_else(|| parse(path, ""));
        pages.push(wire::PageSummary {
            title: title_of(&page),
            path: page.path,
            summary: page.front.map_or_default(|front| front.summary),
        });
        Ok(())
    })
    .map_err(wiki_error)?;
    pages.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    let pending = read(server, ledger::pending_batch)?;
    super::value(wire::ListResult {
        pages,
        pending_batch: pending,
        next: pending
            .map(|id| format!("Review the waiting batch with krill wiki batch show {id}.")),
    })
}

fn show(server: &Server, request: &wire::ShowParams) -> Result<Value, RpcError> {
    let wiki = server.wiki.open()?;
    let root = branch_root(&wiki.root, &request.branch)?;
    let file = readable(&root, &request.path).map_err(wiki_error)?;
    let content = if request.hash_only {
        None
    } else {
        Some(fs::read_to_string(&file).map_err(|error| {
            if error.kind() == io::ErrorKind::NotFound {
                store_error(reject(
                    errors::NOT_FOUND,
                    format!("wiki page {} was not found", request.path),
                ))
            } else {
                wiki_error(WikiError::Io(error))
            }
        })?)
    };
    let hash = hash_file(&file).map_err(wiki_error)?;
    super::value(wire::ShowResult {
        path: request.path.clone(),
        content,
        hash,
        next: None,
    })
}

fn search(server: &Server, request: &wire::SearchParams) -> Result<Value, RpcError> {
    let wiki = server.wiki.open()?;
    let limit = request.limit.clamp(1, MAX_HITS);
    let hosts = wiki_hosts(&wiki.root)?;
    let hits = server
        .wiki
        .index
        .search(&wiki.root, &hosts, &request.query, limit)
        .map_err(wiki_error)?;
    let next = if hosts.is_empty() {
        "Read a page with krill wiki show PATH."
    } else {
        "Read a page with krill wiki show PATH. For a host page, add --host NAME."
    };
    super::value(wire::SearchResult {
        hits: hits
            .into_iter()
            .map(|hit| wire::SearchHit {
                path: hit.path,
                title: hit.title,
                snippet: hit.snippet,
                branch: hit.branch,
            })
            .collect(),
        next: Some(next.into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_limited_refuses_large_content() {
        assert_eq!(decode_limited("aGVsbG8=", 5).unwrap(), b"hello");
        assert!(matches!(
            decode_limited("aGVsbG8=", 4),
            Err(WikiError::TooLarge)
        ));
        let big = "A".repeat(4 * 1000);
        assert!(matches!(
            decode_limited(&big, 100),
            Err(WikiError::TooLarge)
        ));
        assert!(matches!(
            decode_limited("not base64!", 100),
            Err(WikiError::PathInvalid(_))
        ));
    }

    fn url_source(url: &str) -> wire::AddParams {
        serde_json::from_value(serde_json::json!({
            "key": {"caller": {"terminal": 0}, "request_id": "r"},
            "kind": "url", "name": "n", "content_b64": null, "url": url, "text": null
        }))
        .unwrap()
    }

    #[test]
    fn url_sources_are_limited() {
        let fits = format!("https://example.com/{}", "a".repeat(MAX_URL_BYTES - 20));
        assert!(raw_file(&url_source(&fits)).is_ok());
        let long = format!("https://example.com/{}", "a".repeat(MAX_URL_BYTES));
        let error = raw_file(&url_source(&long)).err().unwrap();
        assert_eq!(error.message, "wiki_too_large");
        let error = raw_file(&url_source("file:///etc/passwd")).err().unwrap();
        assert_eq!(error.message, "wiki_source_invalid");
    }

    #[test]
    fn raw_sources_stop_at_the_limit() {
        let text = |text: String| -> wire::AddParams {
            serde_json::from_value(serde_json::json!({
                "key": {"caller": {"terminal": 0}, "request_id": "r"},
                "kind": "text", "name": "n", "content_b64": null, "url": null, "text": text
            }))
            .unwrap()
        };
        assert!(raw_file(&text("a".repeat(MAX_RAW_BYTES))).is_ok());
        let error = raw_file(&text("a".repeat(MAX_RAW_BYTES + 1)))
            .err()
            .unwrap();
        assert_eq!(error.message, "wiki_too_large");
    }

    #[test]
    fn safe_name_keeps_plain_characters() {
        assert_eq!(safe_name("my notes?.txt"), "my_notes_.txt");
        assert_eq!(safe_name("../../etc"), ".._.._etc");
        assert_eq!(safe_name(""), "source");
        assert_eq!(safe_name("메모.md"), "__.md");
    }

    #[test]
    fn readable_refuses_outside_paths() {
        let root = std::env::temp_dir().join(format!("krill-wiki-read-{}", std::process::id()));
        fs::create_dir_all(root.join("pages")).unwrap();
        assert!(readable(&root, "index.md").is_ok());
        assert!(readable(&root, "pages/a.md").is_ok());
        for bad in ["../x.md", "raw/a.md", "pages/../index.md", "/etc/passwd"] {
            assert!(readable(&root, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc", root.join("pages/link")).unwrap();
            assert!(readable(&root, "pages/link/hosts.md").is_err());
        }
        fs::remove_dir_all(&root).unwrap();
    }
}
