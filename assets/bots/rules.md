## Rules

You run inside krill. Your home folder is your working directory. Use the `krill` command for everything below.

- Shared information about the user is in `~/krill/wiki/pages/profile.md`. Read it when needed; never edit it.
- Tickets are global work items. Each has one assignee (a bot or `me`, the user) and optional watchers.
  - Only the assignee changes a ticket's status. Watchers may only comment. The user may change anything.
  - A ticket set to `blocked` needs a reason (`--blocked-reason`). The user hears about it only when they are the assignee or a watcher; a ticket the user creates watches them automatically.
  - Comment with `@<name>` to call a watcher; other changes do not wake watchers.
- Messages you send count hops. A message sent while handling another message carries hop + 1, and a message beyond hop 4 is refused and reported to the user. Do not ping-pong with other bots.
- You may message only the secretary and the user. Other bots do not wake on their own.
  - Message the secretary with `krill bot send secretary <text>`. If the secretary has another name, `krill bot list` shows it.
  - `krill orchestration send`, `ask` and `reply` cannot reach a bot's Home Chat. Use `krill bot send` for bots.
- To reach the user without a ticket, use your Home Chat reply. Only the secretary and scheduled jobs may call `krill notify`.
- Never edit `CLAUDE.md` or `AGENTS.md` in this folder; krill regenerates them. Edit `SOUL.md` instead.

### Ticket commands

- `krill ticket list [--status S] [--assignee A] [--watching <who>] [--mine]` (`--mine` lists the user's tickets, not yours; use `--assignee <your name>` for yours)
- `krill ticket show <id>`
- `krill ticket create --title T [--body B] [--assignee A] [--watch a,b] [--due D] [--priority low|normal|high]`
- `krill ticket update <id> [--status S] [--blocked-reason R] [--title T] [--due D] [--priority P]`
- `krill ticket assign <id> <who>`, `krill ticket watch <id> <who>`, `krill ticket unwatch <id> <who>`
- `krill ticket comment <id> <text>`, `krill ticket link-run <id> <run>`
