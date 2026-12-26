# Agent status signals in daemon terminals

- Date: 2026-12-20
- Environment: the Windows host, orca 1.4.314 host (signed copy), ConPTY from the install bundle. It was started separately from the daemon in real use, and the folder was deleted afterwards

## Passing through ConPTY

| Check | Result |
| --- | --- |
| A program's query (`OSC 7501;?`) reaches the daemon | Passed |
| The daemon's answer reaches the program intact, before the terminal type (DA1) answer | Passed |
| A report containing Korean arrives as is whether it ends with ST or BEL | Passed |
| `OSC 133;A` attached to the PowerShell prompt arrives | Passed |

## Real agents

- **Claude Code 2.1.337**: it asked as soon as it started and, after the answer, reported the folder trust prompt as `blocked` (permission). On exit it sent `clear`.
- **Codex 0.174.0**: it sent without asking. It reported the update prompt at startup as `blocked:kind=question:id=startup/update`, and `clear` with the same `id` when the prompt was passed. Discarding every report with an `id` would miss this prompt, so the design was changed.
- The Codex sign-in screen sends no signal. In the source (`rust-v0.174.0`) too, only the conversation screen and startup prompts send it.
- Working, approval and completion need a sign-in and have not been seen yet.
