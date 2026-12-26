# Bots hand out work from their own folder

- Date: 2026-12-26
- Status: approved by the user on 2026-12-26, implemented on `feat/bot-workers`
- Related: [handing out tasks](2026-12-20-krill-cli-tasks-design.md), [main chat and tasks](2026-12-25-pitter-bot-main-session-design.md), [bot tools](2026-12-25-pitter-bot-tools-design.md)

## Intent

Bots in channels and DMs used to work directly in the linked worktree, and answered with text only when there was none. Now a bot stays in its own folder to talk, hands project work to a session in a worktree, checks the result, and reports it.

A **worker** is a session a bot opened in a worktree to do work. A session the user opened is not called a worker.

## Decisions

| Item | Decision |
| --- | --- |
| Where a bot lives | `~/.pitter/bots/<bot ID>` on the computer that runs Pitter, shared by channels and DMs |
| Chat session | One per thread and bot, as before. Only its location moves to the bot folder |
| Linked worktree | The default place to send workers, not where the bot runs |
| Handing out work | Uses the existing `pitter task`. No new command |
| Checking | The bot looks at the changes and test results. For a worktree on another device it sends a read-only review worker |
| Questions | Worker, then bot, then user |
| Workflows | Unchanged. They already open a session per step and review it |

## Bot folder

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`: managed by Pitter and rewritten on every request.
- `MEMORY.md`: the bot's notes. Created only when missing.
- `tasks/`: texts for workers.
- `.claude/settings.json`: what the bot may do without asking: its own memory and `tasks/`, `pitter task` and `skills`, and listing sessions and worktrees. Created only when missing.
- `.claude/settings.local.json`: opens the worktrees to check, managed by Pitter. It lists up to 50 of the most recent worktrees on this computer that were linked to a chat or received a worker. Only files in those folders and a fixed set of git reads (`status --short`, `log --oneline -20`, `diff`, `diff HEAD`, `show HEAD`, `show --stat HEAD`) run without asking. Allowing any option after `git diff` would let it write files with `--output`, so the command is not opened as a whole.

Both `.claude` files work only for Claude.

The folder is added to orca as a hidden folder project (`repo.add`, `kind: 'folder'`), so bot chats do not appear in session lists. Deleting a bot keeps its folder. When the orca app on this computer is not connected, the bot works directly in the linked worktree as before, or answers with text only when there is none.

## How a run proceeds

1. The bot's answer is posted in the thread.
2. While tasks from that chat remain, the run does not end. `phase` is `worker` while waiting for workers and `review` while the bot reads a report.
3. `TaskWatch` sends worker reports to the bot's chat, and the answer from that turn is posted in the thread. Reports already read are kept in the session's `heard` so they are not posted twice.
4. If the bot hands out more work, the run goes back to step 2. It ends when nothing remains.

- While waiting for workers, messages in the same thread are accepted at once. When that request starts it takes over the remaining workers and the earlier run ends.
- Another thread linked to the same worktree still waits its turn.
- After a server restart, the run continues from the step it was waiting on.
- File paths in an answer open in the worktree where the worker ran. If workers ran in several, the linked worktree is used.

## Permissions

- The permission given to a bot (`access`) applies to its chats and to workers in the linked worktree. Workers in other worktrees use the device default.
- Chats without a linked worktree always ask.
- Workers cannot run in a bot folder, and work cannot go to an agent that the usage settings block.
- "Do not edit the project yourself" is an instruction, not an enforced block.
- The Codex sandbox may block the connection `pitter` needs and ask for approval.

## Verification

`packages/server/scripts/bot-check.ts` runs against a real orca app with a scratch worktree and bot folder and cleans up afterwards. With a Claude bot and a Claude worker, handing out, working, checking, and reporting finished without an approval prompt. When a worker waits for approval, the run shows that the worker needs you.

Not checked live yet:

- Codex and Gemini bots
- Review workers sent to a worktree on another device
- The screens in the installed desktop and phone apps
