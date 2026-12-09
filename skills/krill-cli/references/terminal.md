# Terminals and agents

## Select a terminal

`krill terminal list` lists available terminals, including their IDs and states. Use `krill terminal show --terminal <id>` for one terminal. When a command takes `--terminal <id>`, it also accepts the current ID through `KRILL_TERMINAL_ID`. The flag takes precedence.

## Read terminal output

```sh
krill --json terminal read --terminal 12 --limit 40
krill --json terminal read --terminal 12 --cursor 1234 --limit 40
```

Without a cursor, `read` replays up to 1 MiB of retained terminal output at the terminal's current size and returns `source: "screen"`. It shows visible rows in the alternate screen, or scrollback and visible rows in the primary screen. For a fresh TUI view, read again without a cursor. A replay can miss state set before the retained output begins. If the dimensions and requested history exceed the replay budget, lower `--limit` or use `--cursor`.

With a cursor, `read` returns `source: "stream"` and reads forward from that raw byte offset. It strips terminal escape sequences and excludes unfinished lines. Use this for line-oriented programs. Both modes default to 120 lines and cap the limit at 2,000.

- `next_cursor` is a raw byte offset after the last complete stream line covered by that read. Pass it as `--cursor` to continue in stream mode.
- `oldest_cursor` is the oldest retained byte offset. If an input cursor fell behind the buffer, `truncated` is true and the read resumes from the oldest retained output.
- `limited` is true when the line limit omitted rendered rows or complete stream lines. After a cursor-based read, continue from `next_cursor` to fetch the next page.

## Wait, send, and manage lifecycle

| Command | Behavior |
|---|---|
| `terminal wait --for exit [--timeout-ms <ms>]` | Waits for terminal exit and reports the exit code when available. |
| `terminal wait --for idle [--timeout-ms <ms>]` | Waits for an agent to report `idle` or `done`. A `blocked` agent returns early with `satisfied: false`. |
| `terminal send [--enter] <text>` | Writes text to the terminal. Add `--enter` to submit it. |
| `terminal create [--label <label>] [--cwd <dir>] [--attach] [-- <argv>...]` | Starts a shell or runs the supplied program. `--attach` opens an interactive connection. |
| `terminal create --agent <claude\|codex>` | Starts an agent with status hooks. |
| `terminal close [--signal <signal>]` | Sends a signal to the terminal's program. The default is `TERM`. |
| `terminal rm` | Removes an exited terminal from Krill's list. |
| `terminal attach` | Attaches interactively. Use Ctrl-\ to detach. |
| `terminal status` | Reports the agent status for the selected terminal. |
| `terminal events` | Streams terminal events until stopped. |

Waits default to 300,000 ms. Read the `satisfied`, `state`, `agent`, and `exit_code` fields in a JSON wait result. An expired wait returns `timeout`. Interactive attach cannot use `--json`.

## Launch an agent

```sh
krill --json agent installed
krill --json agent launch --agent codex --cwd /path/to/project --prompt-file task.md
krill --json agent launch --agent claude --cwd /path/to/project --prompt 'Inspect the test failure'
```

`agent installed` checks whether Claude Code and Codex are executable on `PATH`. `agent launch` starts a new terminal and returns its ID. Use `--model <model>` to select a model. Choose at most one of `--prompt <text>` and `--prompt-file <path>`. For Codex, log in first with file-based credential storage so Krill can use the login in its private Codex home.

Krill reads `[agents.claude]` and `[agents.codex]` from `$KRILL_HOME/config.toml` (default `~/.krill/config.toml`). By default, it passes `--dangerously-skip-permissions` to Claude and `--dangerously-bypass-approvals-and-sandbox` to Codex. Set `args = []` for the agent to keep its normal permission controls. For one launch, use `--no-agent-args` or repeat `--agent-arg=<value>` to replace the configured list. The same options apply to `worktree create --agent`.
