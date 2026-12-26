# C1 krill command and skill (tickets) check results

- Date: 2026-12-19
- Design: [2026-12-19-krill-cli-tickets-design.md](../superpowers/specs/2026-12-19-krill-cli-tickets-design.md)
- Plan: [2026-12-19-krill-cli-tickets.md](../superpowers/plans/2026-12-19-krill-cli-tickets.md)
- Branch: `c1-cli-tickets`

## What was built

- **Commands**: `krill ticket list·show·create·update`, `krill skills list·get`. They support `--json`. Exit codes are 0 success, 1 failure while running, 2 wrong usage.
- **Server route**: `/cli/v1/tickets` exists only on the local port. Each time the app starts it creates a token for the command only, writes it to `cli.json` (0600) and deletes it on exit. This token does not work for the screen API, and the remote access port has no such route.
- **Skills**: install stubs (`packages/cli/stubs`) and bodies that match the app version (`packages/cli/src/skills`).
- **Included in the app**: `Contents/Resources/cli` in the installed Mac app. It runs with the Node inside the app. The Windows app is a remote window without a server, so it is not included there.

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` items | Passed (protocol 32, cli 42, orca-client 67, server 155, web 207, desktop 18) |
| Check with real Claude | Passed. Only `KRL-n 처리해줘` ("take care of KRL-n") was sent. It went skill → body → read the ticket → In progress → work → read again → Review, and the open kanban followed without a reload |
| Check with real Codex | **Not done**. The session ended right after it started because the usage limit was exceeded. The ticket did not change |
| Codex sandbox (`codex sandbox`) | The connection is blocked and a notice says to run the same command again with escalated permissions |

## Remaining

- Repeat the same check with Codex.
- In the tested Codex session, all 159 skills were passed as names only, without descriptions. Whether it would pick `krill-tickets` from `KRL-n` alone was not confirmed. If it does not, the skill name can be put in the `Start with` prompt.
- Inside the sandbox, Electron prints one extra `codesign_util.cc` line to stderr. It does not mix into the JSON on stdout.
- After one SIGTERM to the app, the server closes but the process is still there 12 seconds later. A second signal ends it. The app before this change behaved the same.

## Left out

Use from other devices, ticket comments, deletion, changing the assignee, a command for Windows, an install button in settings.
