mod args;
mod cmd;

use std::process::ExitCode;

use clap::Parser;

use args::{Cli, Cmd, DataCmd};
use cmd::frame::frame_cmd;
use cmd::misc::{data_fetch, data_imagery, schema_cmd};
use cmd::narration::narration_cmd;
use vengine_render::{Failure, check, render};

/// 명령행 요청을 실행하고 결과에 해당하는 종료 코드를 반환한다.
fn main() -> ExitCode {
    let cmd = Cli::parse().cmd;
    let json = matches!(
        cmd,
        Cmd::Check { json: true, .. } | Cmd::Frame { json: true, .. }
    );
    let result = match cmd {
        Cmd::Render {
            encoder,
            episode,
            audio,
            out,
            stills,
            stills_only,
            themes,
            page_numbers,
            progress,
        } => {
            vengine_core::render::report_progress(progress);
            vengine_core::encode::with_encoder(encoder, || {
                render(
                    &episode,
                    audio,
                    out,
                    stills,
                    stills_only,
                    themes,
                    page_numbers,
                )
            })
        }
        Cmd::Check {
            episode,
            audio,
            deep,
            themes,
            json,
        } => check::run(&episode, audio, deep, themes, json),
        Cmd::Frame {
            episode,
            at,
            out,
            audio,
            themes,
            page_numbers,
            json,
        } => frame_cmd(&episode, &at, &out, audio, themes, page_numbers, json),
        Cmd::Schema { kind, json } => schema_cmd(kind.as_deref(), json),
        Cmd::Narration { cmd } => narration_cmd(cmd),
        Cmd::Data {
            cmd: DataCmd::Fetch,
        } => data_fetch(),
        Cmd::Data {
            cmd: DataCmd::Imagery { episode, audio },
        } => data_imagery(&episode, audio),
    };
    if json {
        if let Err(f) = &result {
            if let Some(v) = failure_json(f) {
                println!("{v}");
            }
        }
    }
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(Failure::Reported(code)) => ExitCode::from(code),
        Err(Failure::Validation(errs)) => {
            for e in errs {
                eprintln!("{e}");
            }
            ExitCode::from(2)
        }
        Err(Failure::LowConfidence(lines)) => {
            eprintln!("일치도 0.8 미만 문장(파일은 썼다, 확인 필요):");
            for l in lines {
                eprintln!("  {l}");
            }
            ExitCode::from(3)
        }
        Err(Failure::Other(m)) => {
            eprintln!("오류: {m}");
            ExitCode::from(1)
        }
    }
}

/// `--json` 실패 객체. 이미 결과를 쓴 경우(`Reported`)는 None.
fn failure_json(f: &Failure) -> Option<serde_json::Value> {
    let (verdict, errors): (&str, Vec<serde_json::Value>) = match f {
        Failure::Reported(_) => return None,
        Failure::Validation(v) => (
            "invalid",
            v.iter()
                .map(|m| serde_json::json!({"code": "validation", "message": m}))
                .collect(),
        ),
        Failure::LowConfidence(v) => (
            "low_confidence",
            v.iter()
                .map(|m| serde_json::json!({"code": "low_confidence", "message": m}))
                .collect(),
        ),
        Failure::Other(m) => (
            "error",
            vec![serde_json::json!({"code": "error", "message": m})],
        ),
    };
    Some(serde_json::json!({"ok": false, "verdict": verdict, "errors": errors}))
}
