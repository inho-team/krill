use std::path::Path;

use serde_json::{Map, Value, json};

use super::command_hook;

pub(super) fn settings_json(krill_exe: &Path) -> Value {
    let hooks: Map<_, _> = [
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "Notification",
        "PermissionRequest",
        "Stop",
        "StopFailure",
        "SessionStart",
    ]
    .into_iter()
    .map(|event| {
        let command = command_hook(krill_exe, event);
        let group = if event == "Notification" {
            json!({"matcher": "permission_prompt", "hooks": [command]})
        } else {
            json!({"hooks": [command]})
        };
        (event.into(), json!([group]))
    })
    .collect();
    let quoted = krill_exe.to_string_lossy().replace('\'', "'\\''");
    // Claude passes subscription limits only to its status line; the command prints nothing.
    let status_line = json!({"type": "command", "command": format!("'{quoted}' hook statusline")});
    json!({"hooks": hooks, "statusLine": status_line})
}
