use serde_json::{Value, json};

use super::Error;
use crate::output;

const ACCESSIBILITY: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
const SCREEN_RECORDING: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

pub(super) fn permissions(status: &Value, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(
            &json!({
                "status": status,
                "settings": {"accessibility": ACCESSIBILITY, "screenRecording": SCREEN_RECORDING},
            }),
            true,
        );
    }
    output::line(format_args!("{status}"))?;
    output::line(format_args!("손쉬운 사용  {ACCESSIBILITY}"))?;
    output::line(format_args!("화면 기록  {SCREEN_RECORDING}"))
}

pub(super) fn display(result: &Value) -> Result<(), Error> {
    if let Some(tree) = tree_text(result) {
        output::line(format_args!("{tree}"))?;
        if let Some(path) = result.pointer("/screenshot/path").and_then(Value::as_str) {
            output::line(format_args!("스크린샷을 {path}에 저장했습니다."))?;
        }
        if let Some(action) = result.get("action") {
            output::line(format_args!("{action}"))?;
        }
        if let Some(reason) = result
            .pointer("/screenshotStatus/message")
            .and_then(Value::as_str)
        {
            output::line(format_args!("{reason}"))?;
        }
        return Ok(());
    }
    output::line(format_args!("{result:#}"))
}

pub(super) fn tree_matches(result: &Value, query: &str) -> bool {
    tree_text(result).is_some_and(|tree| {
        tree.lines()
            .any(|line| element_line(line) && line.to_lowercase().contains(query))
    })
}

pub(super) fn filter(result: &mut Value, query: Option<&str>, limit: Option<u32>) {
    if query.is_none() && limit.is_none() {
        return;
    }
    let Some(tree) = result.pointer_mut("/snapshot/treeText") else {
        return;
    };
    let Some(original) = tree.as_str() else {
        return;
    };
    let query = query.map(str::to_lowercase);
    let mut kept = 0;
    let filtered = original
        .lines()
        .filter(|line| {
            if !element_line(line) {
                return true;
            }
            if limit.is_some_and(|max| kept >= max)
                || query
                    .as_ref()
                    .is_some_and(|query| !line.to_lowercase().contains(query))
            {
                return false;
            }
            kept += 1;
            true
        })
        .collect::<Vec<_>>()
        .join("\n");
    *tree = Value::String(filtered);
}

fn tree_text(result: &Value) -> Option<&str> {
    result.pointer("/snapshot/treeText").and_then(Value::as_str)
}

fn element_line(line: &str) -> bool {
    line.trim_start()
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_digit)
}
