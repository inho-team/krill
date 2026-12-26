# Agent status in krill daemon terminals: design

- Date: 2026-12-20
- Status: the method and the look were approved by the user (2026-12-20). Items marked "builder's call" were decided in this document
- Sources: `src/shared/program-status/` and `src/main/agent-hooks/README.md` in orca `2bff2a6`, [daemon design](2026-12-19-krill-daemon-design.md)

## 1. Intent

Today only orca's agent chats show a status. Make it possible to see right away, on the local Mac and the phone, whether Claude Code and Codex running in krill daemon terminals are working, need attention or have finished.

## 2. Goals, non-goals, anti-goals

**Goals**
- Terminal tabs show the same colored dot as chat tabs.
- The Agents panel on the left and the phone list show the agent and what it is doing now, and pressing it opens that terminal.
- When it needs attention or finishes, krill notifies according to the current notification settings.
- When the agent ends, the mark disappears. The status continues across a daemon update.

**Non-goals**
- A chat view, a list of subagents, progress percentages
- Status of orca terminals, the agent list of the `krill` command
- Guessing the status of agents that send no signal (whether `agy` supports it was not confirmed)
- Completion notifications for commands that run once and end right away (`codex exec` and so on)

**Anti-goals**
- Changing the user's agent settings or orca hooks.
- An ended agent stays "Running".
- Meaningless characters are typed or shown in the terminal.

## 3. Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Read the terminal signal (OSC 7501) (chosen)** | Does not touch agent settings | Works only for agents that send the signal |
| B. Install hooks in the agent settings | Also knows the typed request and session id | Has to edit user settings and be managed alongside orca hooks |
| C. Guess from the text on screen | Works for agents without a signal | Breaks every time an agent's screen changes |

The user chose A. If the signal or the answer cannot get through Windows ConPTY, stop and ask the user whether to switch to B.

## 4. Flow

```
Claude Code ──OSC 7501──► ConPTY ► host ► daemon screen (parse, store)
     ◄──────answer: supported──────────────────────┘ │ agent in the session list
                                                 ▼
                           krill server (agent list, notifications) ► screens on the local Mac and phone
```

- **Query and answer:** Claude Code sends the signal only after the terminal answers that it supports it. The daemon screen answers through the same path as cursor queries. This answer must go out before the answer to the terminal type (DA1) query that follows. Queries in restored old output are not answered. Codex sends without asking.
- **Parsing:** one sequence is at most 4,096 bytes. Text is base64, and if it contains control characters the whole report is discarded. For reports with an `id`, only `blocked` is used, because the update and folder trust windows Codex shows at startup are sent with an `id` such as `id=startup/update` (confirmed on the Windows host). If even one such request remains, the status is "needs attention", and it is released when a `clear` or another status for that `id` arrives. Progress of subagents is ignored.
- **Changes on the screen side:** the web UI does not know the format of this signal. The server turns it into the existing agent summary.

## 5. Behavior rules

| Status sent by the agent | Status shown | Notification |
| --- | --- | --- |
| `working` | Running | |
| `blocked` | Needs you | Needs you |
| `error` | Needs you | Needs you |
| `done` | Idle | Finished, if it was running |
| `idle` | Idle | None |
| `clear` | Not shown | None |

- Treating `error` as "Needs you" is the builder's call, because the work has stopped and the user has to look.
- `idle` sends no completion notification (builder's call). Codex also sends `idle` when it has finished starting up, and it also becomes idle when the user stops the work.
- **How to know it ended:** the status is cleared when the agent sends `clear`, a new shell prompt (OSC 133;A) or a full reset (ESC c) arrives, or the terminal ends.
- **Prompt mark:** the daemon's shells do not send OSC 133 today. When PowerShell starts, after the user profile is loaded, the function that reads a new command (`PSConsoleHostReadLine`) is wrapped to send the mark. The `prompt` function is left alone, because merely wrapping it changes the error color and how an empty prompt looks. The look of the prompt and `$?` stay the same. `prompt` is wrapped only when there is no PSReadLine and so no input function. Nothing is added to `cmd`, used when no PowerShell works, because the `PROMPT` environment variable is passed to child programs and gets mixed into other output. Terminals opened before the update and shells reopened inside a terminal (`pwsh`, `wsl`, `ssh`) have no mark either. If an agent is force-killed there, the last status stays (builder's call).
- **Name and text:** the title is the one the agent gave, or the terminal title if there is none. The second line is the text the agent gave. `claude-code` is changed to `claude`.
- **Daemon restart:** the last status (including requests with an `id`) is saved in `session.json`, and signals in the later record and in output from the disconnected time are applied on top.
- **Disconnect:** when the daemon disconnects, that device's terminal agents are removed from the list. They come back on reconnection, and if the status is unchanged there is no new notification.
- **Floods:** status changes are saved and reported at most once every 0.1 seconds (builder's call).

## 6. Compatibility

The status is sent as the optional session field `agent`. An old krill ignores the field and an old daemon does not send it, so either side can be updated first. In `session.json` it is stored under another name (`status`), so that a stale status does not reach the screen after rolling back to an earlier daemon.

## 7. Security and licenses

- Any program in the terminal can send the signal. The status is used only for display and notifications and never triggers an action.
- The title and text of a status are terminal content, so they are not logged.
- It is based on orca's parser (MIT), with the source noted in `packages/daemon/NOTICE.md`.

## 8. Done when

With real Claude Code and Codex on the Windows host, the screen on the local Mac shows Running, Needs you and Idle in turn. The needs-you and finished notifications arrive, the mark disappears even when the agent is force-killed, and the status continues when the daemon is updated during work.
