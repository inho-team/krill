use std::path::PathBuf;

use clap::Args;
use krill_protocol::orch as wire;
use serde_json::Value;

use super::{Session, read_text};
use crate::commands::{Error, RPC_TIMEOUT};

#[derive(Args)]
pub(super) struct Decide {
    #[arg(long, required_unless_present = "cancel")]
    file: Option<PathBuf>,
    #[arg(long, requires = "file")]
    append: Option<i64>,
    #[arg(long, conflicts_with_all = ["file", "append"])]
    cancel: Option<i64>,
}

#[derive(Args)]
#[command(group(clap::ArgGroup::new("answers").args(["recommended", "pick", "text"]).required(true).multiple(true)))]
pub(super) struct Answer {
    #[arg(long)]
    id: i64,
    #[arg(long, help = "decision-show에서 읽은 결정 묶음 버전입니다.")]
    version: i64,
    #[arg(long, requires = "items", conflicts_with_all = ["pick", "text"])]
    recommended: bool,
    #[arg(
        long,
        value_delimiter = ',',
        requires = "recommended",
        help = "추천안을 적용할 항목 번호를 쉼표로 구분합니다."
    )]
    items: Vec<u32>,
    #[arg(long, value_parser = selection, value_name = "N=K")]
    pick: Vec<Selection>,
    #[arg(long, value_parser = selection, value_name = "N=TEXT")]
    text: Vec<Selection>,
}

#[derive(Clone)]
struct Selection {
    item: u32,
    value: String,
}

#[derive(Args)]
pub(super) struct List {
    #[arg(long = "run")]
    run_id: Option<i64>,
    #[arg(long)]
    include_closed: bool,
    #[arg(long)]
    before: Option<i64>,
    #[arg(long)]
    limit: Option<u32>,
}

pub(super) fn decide(session: &Session, args: Decide) -> Result<Value, Error> {
    let key = session.key()?;
    let draft = read_text(None, args.file)?
        .map(|text| serde_json::from_str::<wire::DecisionDraft>(&text))
        .transpose()
        .map_err(|error| {
            Error::usage(format!(
                "결정 파일의 JSON 형식이 올바르지 않습니다 ({error})"
            ))
        })?;
    session.mutation(
        wire::DECIDE,
        &wire::Decide {
            key: key.clone(),
            draft,
            append_to: args.append,
            cancel: args.cancel,
        },
        &key,
    )
}

pub(super) fn answer(session: &Session, args: Answer) -> Result<Value, Error> {
    let key = session.key()?;
    require_terminal(&key.caller)?;
    let choices = args
        .pick
        .into_iter()
        .map(|pick| wire::DecisionPick::Choice {
            item: pick.item,
            key: pick.value,
        });
    let texts = args.text.into_iter().map(|text| wire::DecisionPick::Text {
        item: text.item,
        text: text.value,
    });
    session
        .mutation(
            wire::DECISION_ANSWER,
            &wire::DecisionAnswer {
                key: Some(key.clone()),
                request_id: key.request_id.clone(),
                id: args.id,
                expected_version: Some(args.version),
                recommended_items: args.items,
                recommended: args.recommended,
                picks: choices.chain(texts).collect(),
            },
            &key,
        )
        .map_err(|mut error| {
            if error.kind == krill_protocol::errors::DECISION_CONFLICT {
                error.next = Some(format!(
                    "krill orchestration decision-show --terminal {} --id {}",
                    key.caller.terminal, args.id
                ));
            }
            error
        })
}

fn selection(text: &str) -> Result<Selection, &'static str> {
    let (item, value) = text.split_once('=').ok_or("N=값 형식으로 입력하세요")?;
    let item = item
        .parse::<u32>()
        .ok()
        .filter(|item| *item > 0)
        .ok_or("항목 번호는 1 이상의 정수여야 합니다")?;
    Ok(Selection {
        item,
        value: value.into(),
    })
}

pub(super) fn show(session: &Session, id: i64) -> Result<Value, Error> {
    let caller = session.caller()?;
    require_terminal(&caller)?;
    session.read(
        wire::DECISION_SHOW,
        &wire::DecisionShow {
            caller: Some(caller),
            id,
        },
        RPC_TIMEOUT,
    )
}

fn require_terminal(caller: &wire::Caller) -> Result<(), Error> {
    if caller.terminal == 0 {
        return Err(Error::usage("터미널 ID는 1 이상이어야 합니다"));
    }
    Ok(())
}

pub(super) fn list(session: &Session, args: &List) -> Result<Value, Error> {
    let request = wire::DecisionList {
        caller: session.caller()?,
        run_id: args.run_id,
        include_closed: args.include_closed,
        before: args.before,
        limit: args.limit,
    };
    let mut result: Value = session.read(wire::DECISION_LIST, &request, RPC_TIMEOUT)?;
    if let Some(cursor) = result.get("next_before").and_then(Value::as_i64)
        && let Some(fields) = result.as_object_mut()
    {
        let _previous = fields.insert("next".into(), Value::String(next_page(&request, cursor)));
    }
    Ok(result)
}

fn next_page(request: &wire::DecisionList, cursor: i64) -> String {
    use std::fmt::Write;

    let mut next = format!(
        "krill orchestration decision-list --terminal {} --before {cursor}",
        request.caller.terminal,
    );
    if let Some(run) = request.run_id {
        let _result = write!(next, " --run {run}");
    }
    if request.include_closed {
        next.push_str(" --include-closed");
    }
    if let Some(limit) = request.limit {
        let _result = write!(next, " --limit {limit}");
    }
    next
}
