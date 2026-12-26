# C2 krill command and skill (looking up devices, worktrees and sessions) check results

- Date: 2026-12-19
- Design: [2026-12-19-krill-cli-lookup-design.md](../superpowers/specs/2026-12-19-krill-cli-lookup-design.md)
- Plan: [2026-12-19-krill-cli-lookup.md](../superpowers/plans/2026-12-19-krill-cli-lookup.md)
- Branch: `c2-cli-lookup`

## What was built

- **Commands**: `krill host list`, `krill worktree list·current`, `krill session list·show`. Lookup only.
- **orca lookup**: `agent.list` reads chat and terminal agents together.
- **Several devices**: read at the same time, waiting up to 7 seconds for each. A device that could not be read stays in the result with the reason.
- **Skill**: `krill-workspaces` (stub and body).

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` items | Passed (protocol 34, cli 70, orca-client 73, server 200, web 214, desktop 22) |
| `agent.list` conformance (the local Mac, the remote Mac, the Windows host) | Passed (read only) |
| Comparison with the orca list | Passed. `krill session list` and `orca agent list` were compared three times with the command from the built app and a temporary server. There were 64 each time, with 0 differences in ID, status and worktree |
| Looking up three devices together | Passed (64, 0 and 2 sessions, 103 worktrees). `(나)` ("me") was attached to one line only |
| `worktree current` | Answered correctly in subfolders of the main checkout and linked worktrees, and failed in `/` |
| Installed build compared with the orca list | Passed. 64 all three times, 0 differences |
| Check with real Claude | Passed after the description was fixed. With the first description, a new session picked another lookup skill and the `orca` command. After the description said to use it before `orca` lookups, 2 of 2 new sessions picked `krill-workspaces` and correctly answered their own location and the other sessions using only `krill` |
| Hidden worktrees | Passed. Inside a real `.claude/worktrees` it failed instead of answering with the outer worktree |
| Check with real Codex | Not yet (usage limit, after December 22 08:13) |

## Fixed in review

- When called inside a worktree that orca hides from the list (`.claude/worktrees` and so on), it answered with the outer checkout as the current location. It now fails and says why.
- Hidden repositories were read as `hidden`, but the value orca returns is `hiddenAt`. The repository list on screen uses the same code, so repositories hidden in orca now disappear from the screen too.
- A chat after `/clear` appears in the list with its first ID, so `(나)` was not attached. It now asks orca `agent.show` for the first ID and compares.
- Titles and answers could imitate other lines or columns. An empty `--worktree` returned the whole list.

## Remaining

- Confirm that `(나)` is attached in a real chat after `/clear`. `/clear` could not be sent as a command to the test session (`agent_unavailable`).
- Passing a `--repo` or `--worktree` that does not exist just ends with "none". It cannot be told apart from a list that is really empty.
- Worktrees that orca opened over SSH are also shown as belonging to the device that orca runs on.
