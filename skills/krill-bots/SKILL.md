---
name: krill-bots
description: Use when you run as a Krill bot (a Home Chat in ~/krill/bots/<name>/ or a scheduled job session with KRILL_JOB_ID) or when you manage Krill tickets, agenda items, scheduled jobs, the user's Inbox, or the user's wiki. Covers the commands bots use and the rules the daemon enforces.
---

# Krill bots

A Krill bot is an agent session whose working directory is its home folder, `~/krill/bots/<name>/`. Its Home Chat terminal is labelled `bot:<name>`; a scheduled job session is labelled `job:<bot>:<job>` and has `KRILL_JOB_ID` set. The daemon decides who you are from `KRILL_TERMINAL_ID`, so run every `krill` command from your own terminal and never pass another terminal's ID. A terminal that is not a bot acts as the user, `me`.

Read `SOUL.md` for your role. Never edit `CLAUDE.md` or `AGENTS.md` in your home; krill regenerates them. Add `--json` before the subcommand to read `result`, `error`, and `next` reliably. Check `krill <command> --help` for the full flag list.

## Rules the daemon enforces

- **Assignees change status; watchers only comment.** A ticket has one assignee (a bot or `me`) and any number of watchers. Only the assignee may change the status. A watcher who wants a change comments, optionally with `@<name>` to wake someone. The user may change anything.
- **`blocked` needs a reason.** Pass `--blocked-reason`. A ticket assigned to `me` reaches the user's Inbox. A ticket that becomes `blocked` reaches it only when the user is its assignee or a watcher. A ticket the user creates has the user as a watcher automatically (unless the user is the assignee) until they `unwatch` it; a ticket a bot creates does not, so tell the user another way or add `--watch me` when you are allowed to.
- **Who wakes.** Assigning a bot or commenting on its ticket wakes the assignee. A watcher wakes only when the ticket becomes `blocked` or `done`, or a comment mentions `@<name>`. Other changes reach watchers later as a quiet summary prepended to their next message.
- **Hop limit.** Each message carries a hop count. A message from the user or a scheduled job starts at 0. A message you send, or a ticket change that wakes another bot, while you handle a message carries that message's hop + 1. Anything beyond hop 4 is refused and reported to the user's Inbox (`hop_refused`); the user can resend it from hop 0. Do not ping-pong with other bots.
- **Who you can message.** An ordinary bot may message only the secretary, with `krill bot send secretary <text>`. The secretary may message any bot. Reply to the user in your Home Chat. `krill orchestration send`, `ask` and `reply` refuse a bot (`bot:<name>` or a terminal that is a bot's Home Chat); use `krill bot send` instead.
- **Who notifies the user.** Only the secretary's Home Chat and scheduled job sessions may call `krill notify`. Any other caller gets `notify_forbidden`. An ordinary bot reaches the user through its Home Chat reply or a ticket (assignee `me`, or `blocked` on a ticket the user watches).
- **Jobs.** A bot may create and change only its own jobs; the secretary may manage any bot's jobs. A scheduled job session cannot create jobs.

## Scheduled job sessions and `[SILENT]`

A job prompt starts with a preamble that asks for a one-paragraph summary as the final message. Krill records the last assistant message as the run summary. If there is nothing worth reporting, reply with exactly `[SILENT]` and nothing else; krill then records the run without a Home Chat note or notification. Finish your turn after the summary. Krill stops the session about 30 seconds after the agent goes idle or done. If you need the user's input, stay blocked; krill keeps the session and tells the user.

## Commands

Times are read in the user's time zone (`[user] timezone` in `$KRILL_HOME/config.toml`, otherwise the system zone). Use an ISO time such as `2026-12-10T15:00`, or `today 15:00`, `tomorrow 9am`. Reminders also accept `-15m`, `-2h`, or `-1d` before the start.

### Tickets

```sh
krill ticket list [--status open|in-progress|blocked|done|cancelled] [--assignee <who>] [--watching <who>] [--mine] [--all]
krill ticket show <id>
krill ticket create --title <title> [--body <text> | --body-file <path>] [--assignee <who>] [--watch a,b] [--due <time>] [--priority low|normal|high]
krill ticket update <id> [--status <status>] [--blocked-reason <text>] [--title <title>] [--body <text>] [--due <time> | --no-due] [--priority <p>]
krill ticket assign <id> <who>
krill ticket watch <id> [<who>]
krill ticket unwatch <id> [<who>]
krill ticket comment <id> <text>
krill ticket link-run <id> <run>
```

Statuses run `open` → `in-progress` → `blocked` → `done` or `cancelled`; a closed ticket can be reopened as `open`. `watch` and `unwatch` default to yourself. Link an orchestration run you start for a ticket with `link-run`.

### Agenda

```sh
krill agenda list [--today | --from <time> --to <time>]
krill agenda show <id>
krill agenda add --title <title> --at <time> [--end <time>] [--kind event|deadline|reminder] [--remind <time|-15m>]... [--ticket <id>] [--note <text>] [--all-day]
krill agenda update <id> [--title ...] [--at ...] [--end ... | --no-end] [--remind ...]... [--no-remind] [--note ...]
krill agenda rm <id>
```

`list` shows the next 7 days by default and includes ticket due dates as deadlines. At a reminder time the daemon posts a `reminder` item to the user's Inbox; no agent runs.

### Scheduled jobs

```sh
krill job create [--bot <name>] --name <name> --schedule <schedule> --prompt <text> [--cwd <dir|worktree>] [--notify always|on-failure|never] [--no-catch-up]
krill job list [--bot <name>]
krill job show <id>
krill job pause <id> | resume <id> | run <id> | rm <id>
krill job runs <id> [--limit <n>]
```

Schedules are `every 30m`, `every 2h`, a five-field cron expression, an ISO time (once), or `in 30m` (once). `--bot` defaults to yourself in a bot session. `--notify` defaults to `on-failure`. Resuming a paused job skips the runs it missed while paused; use `job run` to run it now.

### Messages, notifications, Inbox

```sh
krill bot send <name> <text>
krill notify --title <title> [--body <text> | --body-file <path>] [--ticket <id>]
krill inbox list [--all]
krill inbox show <id>
```

`krill bot send` prints the message's hop; when it prints `inbox_id`, the message was refused at the hop limit. `inbox done` and `inbox resend` are for the user.

## Wiki

The user's wiki (`~/krill/wiki/`, or `KRILL_WIKI_DIR`) holds what krill knows about the user and their work. `pages/profile.md` is the user's profile. The generated `CLAUDE.md`/`AGENTS.md` in your home give the actual path.

```sh
krill wiki note <text>
krill wiki add <file|url> | --text <memo>
krill wiki list
krill wiki show <path> [--hash]
krill wiki search <query> [--limit <n>]
krill wiki batch show <id>
```

- **Read the index first.** Before you judge anything about the user, read `index.md` in the wiki folder, then open only the pages you need. Do not read the whole wiki.
- **Leave notes, not edits.** When you learn a fact about the user or knowledge worth keeping, run `krill wiki note "<text>"`: one fact per note, written to make sense on its own, at most 16 KiB. The secretary folds notes into the wiki at the daily curation.
- **Never touch wiki files.** Do not create, edit, move or delete anything in the wiki folder, `index.md` and `log.md` included. The daemon writes pages only after the user approves a batch, and it commits any other change as the user's own edit.
- **Bots cannot approve.** The user approves or rejects a change batch in the Krill desktop app or on a paired device. The CLI has no `apply` or `reject`, and the daemon refuses a decision from any agent terminal. Only the secretary may `krill wiki propose`.

## Secretary only

- During a look-around run, read `look-around.md` in your home first. It lists unassigned, stalled and blocked tickets, today's and tomorrow's agenda, bot states, and recent job results.
- Assign unassigned tickets and wake the assignee with `krill bot send`. Ask the assignee of a stalled ticket for its status.
- Send the daily briefing and anything that needs the user's decision with `krill notify`.
- During a `wiki-curate` run, read `wiki-curate.md` in your home first and follow the wiki curation rules in your `CLAUDE.md`/`AGENTS.md`. Submit at most one batch with `krill wiki propose --file <path>`.
