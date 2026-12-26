# C4 krill command and skill (terminals) check results

- Date: 2026-12-19
- Design: [2026-12-19-krill-cli-terminals-design.md](../superpowers/specs/2026-12-19-krill-cli-terminals-design.md)
- Plan: [2026-12-19-krill-cli-terminals.md](../superpowers/plans/2026-12-19-krill-cli-terminals.md)
- Branch: `c4-cli-terminals`

## What was built

- **Commands**: `krill terminal list`, `create`, `read`, `send`, `close`.
- **Protection**: input and closing work only on terminals made with `krill terminal create`. They are blocked if an agent is running there or if that cannot be determined.
- **Creating again**: calling again with `--retry` returns the live terminal instead of making a new one.
- **Skill**: `krill-terminals` (stub and body).

## Learned from real orca

- `foregroundProcess` of an idle Mac shell is `null`. Blocking because there is no name would make ordinary shells unusable for input. The decision uses the evidence that the process table was read (`foregroundProcessEvidence`).
- When the local Mac was very busy, orca could not read the process table and answered `zsh` even though `sleep` was running. This is treated as unknown and checked again.
- `agentStatus` missed a Claude that had just started twice in a row, but the evidence from the same moment had it.
- With `node` running on the Mac, `agentStatus` took 6.5 seconds. If the process table was read, it waits only up to 2 seconds.
- Windows PowerShell sometimes dropped text sent right after Ctrl+C and received only Enter (3 of 6 conformance runs in this order). The skill says to type after the prompt returns.

## Fixed in review

- The program name from an orca that gives no evidence was trusted as "no agent". It is now treated as unknown and blocked. On Windows it is blocked if the name is an agent.
- If the agent check took long, input could go in after the command had given up. The check is limited to 15 seconds, and past that nothing is typed.
- If orca returned an error during creation, no request ID was printed, so creating again could make two.
- When the text went in but Enter failed, it was reported as if nothing had been typed.

## Tests

| Test | Result |
| --- | --- |
| Conformance of create, retry, read, input, Ctrl+C, close and agent check (the local Mac, the remote Mac, the Windows host) | Passed |
| `pnpm check` items | Passed. After merging main: protocol 42, cli 151, orca-client 169, server 376, web 316, desktop 64, browser 37, daemon 92 |
| Real check with the installed app (this computer) | Passed. Create, read, input, Ctrl+C and close worked, and creating twice with the same request ID gave one terminal. Input and closing were refused for a terminal opened in orca and one running `claude` |
| Restarting the app | Passed. After restarting the app, the created terminal still accepts input and the one opened in orca is refused |
| Check with real Claude | Passed. 2 of 2 new sessions picked `krill-terminals` and, using only `krill`, opened a terminal, checked its output and closed it. They did not touch each other's terminals or existing ones |
| Check with real Codex | Not yet (usage limit, after December 22 08:13) |

## Remaining

- If a long command wraps on screen, the first line may keep only its tail (`done` appeared as `one`). There may be no sign that the beginning is missing.
- An agent started in the short gap between the check and the input cannot be blocked.
- If the creation response was lost and that terminal has already closed, `--retry` makes a new one and runs the command again.
- An agent suspended with Ctrl+Z is not recognized.
- `--retry` with the same request ID answers "opened" even for a terminal that has already closed.
- `--json` output passes control characters U+0080–U+009F through as they are (ESC is escaped). Other lookup commands do the same.
- Windows terminals of the krill daemon do not appear in the list and cannot be used. The skill says so.
