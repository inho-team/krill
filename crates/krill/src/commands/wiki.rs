//! `krill wiki`: notes, raw sources, reading, search and change batch review.
//!
//! Batches are approved or rejected only in the Krill app or on a paired device, so this command
//! has no `apply` or `reject`.

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use clap::{Args, Subcommand};
use krill_protocol::errors;
use krill_protocol::wiki::{
    self as wire, AddResult, BatchShowResult, BatchStatus, Branch, Decision, ListResult,
    MAX_NOTE_BYTES, MAX_RAW_BYTES, MaterialKind, NoteResult, ProposeResult, SearchResult,
    ShowResult,
};
use krill_protocol::wire::MAX_PAYLOAD;

use super::Error;
use super::request::{key, mutate, name, next, read, read_file};
use crate::output;

/// Bytes the RPC envelope (`id` and `method`) adds around the params.
const ENVELOPE_BYTES: usize = 64;
const APPROVE_IN_APP: &str = "앱이나 기기에서 승인하세요";

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(
        about = "위키에 남길 사실이나 지식을 노트로 남깁니다(16 KiB까지). 비서가 다음 정리 때 반영합니다."
    )]
    Note {
        #[arg(long, num_args = 0..=1, default_missing_value = "", help = "이 서버나 이름을 지정한 서버의 갈래에 남깁니다. 본문 뒤에 --host [이름]을 지정하세요.")]
        host: Option<String>,
        #[arg(allow_hyphen_values = true)]
        text: String,
    },
    #[command(
        about = "원본(파일, http(s) URL, 짧은 글)을 위키에 넣습니다. 파일은 12,000,000바이트(약 11.4 MiB)까지입니다."
    )]
    Add(Add),
    #[command(about = "위키 페이지 목록을 표시합니다.")]
    List {
        #[arg(long, help = "공용 위키 대신 지정한 호스트의 위키를 표시합니다.")]
        host: Option<String>,
    },
    #[command(about = "위키 페이지 하나를 표시합니다.")]
    Show {
        #[arg(help = "pages/로 시작하는 페이지 경로입니다.")]
        path: String,
        #[arg(long, help = "내용 대신 sha256 해시만 출력합니다.")]
        hash: bool,
        #[arg(long, help = "공용 위키 대신 지정한 호스트의 위키를 읽습니다.")]
        host: Option<String>,
    },
    #[command(about = "위키 페이지를 검색합니다.")]
    Search {
        query: String,
        #[arg(long, default_value_t = 20, help = "표시할 최대 결과 수입니다.")]
        limit: u32,
    },
    #[command(about = "변경 묶음 파일을 제안합니다. 비서만 쓸 수 있습니다.")]
    Propose {
        #[arg(long, help = "변경 묶음 JSON 파일입니다.")]
        file: PathBuf,
    },
    #[command(about = "변경 묶음을 확인합니다. 승인과 거절은 앱이나 기기에서 합니다.")]
    Batch {
        #[command(subcommand)]
        action: BatchAction,
    },
    #[command(about = "공유 위키를 시작하거나, 합류하거나, 나갑니다.")]
    Share {
        #[command(subcommand)]
        action: ShareAction,
    },
}

#[derive(Subcommand)]
pub(super) enum BatchAction {
    #[command(about = "변경 묶음의 변경별 diff를 표시합니다.")]
    Show { id: i64 },
}

#[derive(Clone, Copy, Subcommand)]
pub(super) enum ShareAction {
    #[command(about = "이 위키를 공용 위키로 시작합니다.")]
    Init,
    #[command(about = "페어링한 정리 담당의 공유 위키에 합류합니다.")]
    Join {
        #[arg(
            long,
            help = "위키를 바꾸기 전에 추가할 페이지와 합칠 페이지를 확인합니다."
        )]
        dry_run: bool,
        #[arg(long, help = "대기 중인 묶음을 닫고 그 근거를 대기열로 돌립니다.")]
        drop_pending: bool,
    },
    #[command(about = "현재 파일과 이력을 보존하고 동기화를 중지합니다.")]
    Leave,
    #[command(about = "공유 상태와 정리 담당을 표시합니다.")]
    Status,
}

#[derive(Args)]
pub(super) struct Add {
    #[arg(
        required_unless_present = "text",
        conflicts_with = "text",
        help = "파일 경로나 http(s) URL입니다."
    )]
    source: Option<String>,
    #[arg(long, help = "파일 대신 넣을 짧은 글입니다.")]
    text: Option<String>,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    // Requests are built before connecting so that a bad or oversize source never starts a daemon.
    match action {
        Action::Note { text, host } => {
            if text.len() > MAX_NOTE_BYTES {
                return Err(Error {
                    kind: errors::WIKI_TOO_LARGE.into(),
                    ..Error::failure("노트가 16 KiB 상한을 넘어 보내지 않았습니다. 나눠서 남기세요")
                });
            }
            let request = wire::NoteParams {
                key: key(),
                body: text,
                host,
            };
            show_note(&mutate(wire::WIKI_NOTE, &request)?, json)
        }
        Action::Add(args) => {
            let request = add_request(args)?;
            show_added(&mutate(wire::WIKI_ADD, &request)?, json)
        }
        Action::List { host } => {
            let request = wire::ListParams {
                branch: branch_for(host),
            };
            show_list(&read(wire::WIKI_LIST, &request)?, json)
        }
        Action::Show { path, hash, host } => {
            let request = wire::ShowParams {
                path,
                hash_only: hash,
                branch: branch_for(host),
            };
            show_page(&read(wire::WIKI_SHOW, &request)?, hash, json)
        }
        Action::Search { query, limit } => {
            let request = wire::SearchParams { query, limit };
            show_hits(&read(wire::WIKI_SEARCH, &request)?, json)
        }
        Action::Propose { file } => {
            let request = wire::ProposeParams {
                key: key(),
                batch: read_file(&file)?,
            };
            show_proposed(&mutate(wire::WIKI_PROPOSE, &request)?, json)
        }
        Action::Batch {
            action: BatchAction::Show { id },
        } => show_batch(
            &read(wire::WIKI_BATCH_SHOW, &wire::BatchShowParams { id })?,
            json,
        ),
        Action::Share { action } => share(action, json),
    }
}

fn share(action: ShareAction, json: bool) -> Result<(), Error> {
    let status = match action {
        ShareAction::Status => read(wire::WIKI_SHARE_STATUS, &wire::ShareStatusParams {})?,
        ShareAction::Init => {
            let response: wire::ShareInitResult = share_call(
                wire::WIKI_SHARE_INIT,
                &wire::ShareInitParams {
                    caller: Some(key().caller),
                },
            )?;
            if json {
                return output::ok(&response, true);
            }
            show_listener(response.listener)?;
            response.status
        }
        ShareAction::Join {
            dry_run,
            drop_pending,
        } => {
            let response: wire::ShareJoinResult = share_call(
                wire::WIKI_SHARE_JOIN,
                &wire::ShareJoinParams {
                    dry_run,
                    drop_pending,
                    caller: Some(key().caller),
                },
            )?;
            if json {
                return output::ok(&response, true);
            }
            let mut out = io::stdout().lock();
            show_join_plan(&mut out, &response.plan)?;
            drop(out);
            show_listener(response.listener)?;
            if dry_run {
                return Ok(());
            }
            response.status
        }
        ShareAction::Leave => share_call(
            wire::WIKI_SHARE_LEAVE,
            &wire::ShareLeaveParams {
                caller: Some(key().caller),
            },
        )?,
    };
    if json {
        return output::ok(&status, true);
    }
    let mut out = io::stdout().lock();
    if status.enabled {
        writeln!(out, "공유 위키가 켜져 있습니다.")?;
        if let Some(curator) = status.curator_name {
            writeln!(out, "정리 담당은 {curator}입니다.")?;
        }
    } else {
        writeln!(out, "공유 위키가 꺼져 있습니다.")?;
    }
    Ok(())
}

fn share_call<P: serde::Serialize, R: serde::de::DeserializeOwned>(
    method: &str,
    params: &P,
) -> Result<R, Error> {
    let client = krill_client::Client::connect(&super::options()?)?;
    Ok(client.call_with_timeout(method, params, Duration::from_mins(8))?)
}

fn show_listener(listener: krill_protocol::hosts::ListenerState) -> io::Result<()> {
    if listener == krill_protocol::hosts::ListenerState::Disabled {
        writeln!(
            io::stdout().lock(),
            "원격 리스너가 꺼져 있습니다. 이 호스트에서 연결을 받으려면 krill remote enable을 실행하세요."
        )?;
    }
    Ok(())
}

fn show_join_plan(out: &mut impl Write, plan: &wire::JoinPlan) -> io::Result<()> {
    for (label, paths) in [
        ("추가할 페이지", &plan.add),
        ("같은 페이지", &plan.same),
        ("합칠 페이지", &plan.merge),
        ("보낼 원본", &plan.raw_to_outbox),
    ] {
        writeln!(out, "{label} {}개", paths.len())?;
        for path in paths {
            writeln!(out, "  {path}")?;
        }
    }
    writeln!(out, "보낼 노트 {}개", plan.notes_to_outbox)
}

fn branch_for(host: Option<String>) -> Branch {
    host.map_or(Branch::Shared, |name| Branch::Host { name })
}

fn add_request(args: Add) -> Result<wire::AddParams, Error> {
    let mut request = wire::AddParams {
        key: key(),
        kind: wire::RawKind::Text,
        name: "memo".into(),
        content_b64: None,
        url: None,
        text: None,
    };
    match (args.source, args.text) {
        (_, Some(text)) => {
            if text.len() > MAX_RAW_BYTES {
                return Err(too_large("--text"));
            }
            request.text = Some(text);
        }
        (Some(url), None) if url.starts_with("http://") || url.starts_with("https://") => {
            request.kind = wire::RawKind::Url;
            request.name.clone_from(&url);
            request.url = Some(url);
        }
        (Some(path), None) => {
            let path = Path::new(&path);
            request.kind = wire::RawKind::File;
            request.name = path.file_name().map_or_else(
                || "source".into(),
                |name| name.to_string_lossy().into_owned(),
            );
            request.content_b64 = Some(STANDARD.encode(read_source(path)?));
        }
        (None, None) => {
            return Err(Error::usage("파일 경로, URL 또는 --text를 지정하세요"));
        }
    }
    // The limit keeps base64 within one RPC frame; this guards the rest of the request,
    // such as JSON escapes in a text memo, so it fails here rather than inside the client.
    if encoded_len(&request) + ENVELOPE_BYTES > MAX_PAYLOAD {
        return Err(Error {
            kind: errors::WIKI_TOO_LARGE.into(),
            ..Error::failure("요청이 RPC 프레임 상한 16 MiB를 넘어 보내지 않았습니다")
        });
    }
    Ok(request)
}

/// Reads a source file, refusing it once it passes the limit without reading the rest.
fn read_source(path: &Path) -> Result<Vec<u8>, Error> {
    let failed = |error: io::Error| {
        Error::failure(format!(
            "파일을 읽지 못했습니다 ({}: {error})",
            path.display()
        ))
    };
    let file = File::open(path).map_err(failed)?;
    let mut bytes = Vec::new();
    let _read = file
        .take(u64::try_from(MAX_RAW_BYTES + 1).unwrap_or(u64::MAX))
        .read_to_end(&mut bytes)
        .map_err(failed)?;
    if bytes.len() > MAX_RAW_BYTES {
        return Err(too_large(&path.display().to_string()));
    }
    Ok(bytes)
}

/// Returns the JSON length of `request` without building the JSON in memory.
fn encoded_len(request: &wire::AddParams) -> usize {
    struct Count(usize);
    impl Write for Count {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0 = self.0.saturating_add(buf.len());
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    match serde_json::to_writer(&mut count, request) {
        Ok(()) => count.0,
        Err(_) => usize::MAX,
    }
}

fn too_large(what: &str) -> Error {
    Error {
        kind: errors::WIKI_TOO_LARGE.into(),
        ..Error::failure(format!(
            "원본이 12,000,000바이트 상한을 넘어 보내지 않았습니다 ({what})"
        ))
    }
}

fn show_note(result: &NoteResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "id={}", result.id)?;
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_added(result: &AddResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "id={}", result.id)?;
    writeln!(out, "path={}", result.path)?;
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_list(result: &ListResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "경로\t제목\t요약")?;
    for page in &result.pages {
        writeln!(out, "{}\t{}\t{}", page.path, page.title, page.summary)?;
    }
    let review = result
        .pending_batch
        .map(|id| format!("krill wiki batch show {id}"));
    next(&mut out, review.as_deref().or(result.next.as_deref()))?;
    Ok(())
}

fn show_page(result: &ShowResult, hash_only: bool, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    if hash_only && result.hash.is_none() {
        return Err(Error {
            kind: errors::NOT_FOUND.into(),
            ..Error::failure(format!(
                "위키 페이지가 없습니다 ({}). 새 페이지는 base_hash 없이 create로 제안하세요",
                result.path
            ))
        });
    }
    let mut out = io::stdout().lock();
    if hash_only {
        writeln!(out, "{}", result.hash.as_deref().unwrap_or_default())?;
        out.flush()?;
        return Ok(());
    }
    let content = result.content.as_deref().unwrap_or_default();
    write!(out, "{content}")?;
    if !content.is_empty() && !content.ends_with('\n') {
        writeln!(out)?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_hits(result: &SearchResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "경로\t제목\t발췌\t갈래")?;
    for hit in &result.hits {
        let snippet = hit.snippet.replace(['\n', '\t'], " ");
        let branch = match &hit.branch {
            Branch::Shared => "공용",
            Branch::Host { name } => name,
        };
        writeln!(out, "{}\t{}\t{snippet}\t{branch}", hit.path, hit.title)?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_proposed(result: &ProposeResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "batch={}", result.batch)?;
    writeln!(out, "changes={}", result.changes)?;
    writeln!(out, "dismissed={}", result.dismissed)?;
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_batch(result: &BatchShowResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(
        out,
        "묶음 {} · {} · 변경 {}건 · 버릴 노트 {}건",
        result.id,
        batch_status(result.status),
        result.changes.len(),
        result.dismiss.len()
    )?;
    for change in &result.changes {
        writeln!(
            out,
            "\n== {} {} · {}",
            name(&change.op),
            change.path,
            decision(change.decision)
        )?;
        writeln!(out, "이유: {}", change.reason)?;
        write!(out, "{}", change.diff)?;
        if !change.diff.is_empty() && !change.diff.ends_with('\n') {
            writeln!(out)?;
        }
    }
    if !result.dismiss.is_empty() {
        writeln!(
            out,
            "\n== 버릴 노트 · 승인하면 모두 버리고, 거절하면 다음 정리로 돌아갑니다"
        )?;
        for item in &result.dismiss {
            let kind = match item.kind {
                MaterialKind::Note => "note",
                MaterialKind::Raw => "raw",
            };
            writeln!(out, "- {kind}:{}\t{}", item.id, item.first_line)?;
        }
    }
    // Approval happens only in the app or on a paired device, so the CLI points there.
    let guide = (result.status == BatchStatus::Pending).then_some(APPROVE_IN_APP);
    next(&mut out, guide.or(result.next.as_deref()))?;
    Ok(())
}

const fn decision(decision: Decision) -> &'static str {
    match decision {
        Decision::Pending => "대기",
        Decision::Applied => "적용",
        Decision::Excluded => "제외",
        Decision::Conflict => "충돌",
        Decision::Forwarded => "넘김",
    }
}

const fn batch_status(status: BatchStatus) -> &'static str {
    match status {
        BatchStatus::Pending => "승인 대기",
        BatchStatus::Applied => "적용",
        BatchStatus::Partial => "일부 적용",
        BatchStatus::Rejected => "거절",
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn source_limit_is_twelve_million_bytes() {
        let dir = std::env::temp_dir().join(format!("krill-wiki-limit-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let exact = dir.join("exact.bin");
        File::create(&exact).unwrap().set_len(12_000_000).unwrap();
        assert_eq!(
            read_source(&exact).ok().map(|bytes| bytes.len()),
            Some(MAX_RAW_BYTES)
        );
        let over = dir.join("over.bin");
        File::create(&over).unwrap().set_len(12_000_001).unwrap();
        let error = read_source(&over).err().unwrap();
        assert_eq!(error.kind, errors::WIKI_TOO_LARGE);
        assert!(error.message.contains("12,000,000바이트"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
