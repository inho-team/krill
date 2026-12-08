# JSON output and errors

Pass `--json` for machine-readable results. Successful commands emit a JSON line on stdout.

```json
{"ok":true,"result":{}}
```

Command failures emit a JSON line on stdout and exit with status 1. Use `error.code` for branching. `next` is a suggested recovery step or `null`. Human-readable messages may be localized.

```json
{"ok":false,"error":{"code":"terminal_required","message":"...","next":null}}
```

Command-line usage errors can exit with status 2 and write to stderr, even with `--json`. Interactive attach requires text mode. `terminal events --json` emits one envelope per event.

| Code | Meaning |
|---|---|
| `not_found` | A requested resource does not exist. |
| `timeout` | The operation exceeded its time limit. |
| `terminal_required` | Supply a terminal ID with `--terminal` or `KRILL_TERMINAL_ID`. |
| `selector_ambiguous` | Use a more specific selector. |
| `request_conflict` | A request identifier was reused with different input. |
| `request_unconfirmed` | The operation may have taken effect. Inspect state before retrying. |
| `worker_identity_changed` | The worker no longer matches its recorded identity. |
| `browser_unavailable` | The browser tool is unavailable. |
| `browser_error` | A browser operation failed. |
| `browser_stale_ref` | A browser element ref expired. Take a fresh snapshot. |
| `browser_dialog_open` | A browser dialog is blocking the operation. |
| `computer_unsupported` | Desktop app control requires macOS. |
| `computer_error` | A desktop app control operation failed. |
| `git_failed` | The Git command failed. |
| `invalid_params` | The arguments are invalid. |
| `command_failed` | The command failed without a more specific error code. |
| `terminal_active` | The terminal is still running. |
| `terminal_unavailable` | The terminal is temporarily unavailable. |
| `protocol_mismatch` | The client and daemon use different protocol versions. |
