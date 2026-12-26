# Plan to bring Pitter's handing out of work to the level of orca `orchestration`

- Date: 2026-12-25
- Status: approved (user, 2026-12-25). The design of each bundle is approved separately
- Basis: `src/cli/specs/orchestration*.ts` of the orca reference source `stablyai/orca@2bff2a6317e7`, and Pitter `packages/cli/src/tasks.ts` and `packages/server/src/cli-tasks.ts`·`task-watch.ts`
- Related: [handing out work design](../specs/2026-12-20-krill-cli-tasks-design.md), [handing out work results](../../analysis/38-c7-cli-tasks.md), [remaining work ledger](2026-12-24-pitter-remaining-work.md)

## 1. Premises

- **The Pitter server holds the records.** Wrapping orca `orchestration.*` was ruled out in the handing out work design, and that stays.
- **What is matched is the features.** The side that takes the work reports, as now, with a mark in its last answer (`pitter: 끝냄`, "done"). orca's `worker_done` report command is not brought in.
- **orca methods are checked first in each bundle.** `packages/orca-client` already calls `agentSession.cancel`, `close`, `respondToApproval`, `respondToQuestion`, `setOption` and `worktree.rm`. They were used only on screen paths and have not been called on task paths. The first task of each bundle checks them with a test repository.

## 2. Gaps

| orca feature | orca command | Pitter now | Bundle |
| --- | --- | --- | --- |
| Stopping and reclaiming workers | `worker-stop`, `worker-abandon`, `worker-release`, `worker-keep-open` | `drop` (only stops waiting) | O1 |
| Handing out again, effort | `worker-start --retry-of`, `--effort` | None | O1 |
| Task order | `task-create --deps --parent`, `task-list --ready`, `task-update` | None | O2 |
| Groups by goal | `run-create`, `run-use`, `run-list`, `run-show` | Only lists per chat | O2 |
| Decision gates | `gate-create`, `gate-resolve`, `gate-list` | None | O3 |
| Answering permission requests | `approve`, `deny` | Only shown as `waiting for a person` | O3 |
| Questions with options | `ask --options`, `reply` | The `question` mark in the last answer | O3 |
| Sending to several, interrupting | `send --to @all`, `--interrupt`, `--delivery` | `send` to one task | O4 |
| Inbox, progress notes | `inbox`, `check`, `task-update --note` | One last piece of news | O4 |
| Handing work to terminal agents | `dispatch --to <terminal>`, `worker-start --terminal` | Only chat types | O5 |
| Workers handing work on | Nested runs | Blocked | O5 |
| Screen | Task display in the orca app | None | O6 |

## 3. Bundles

Each bundle goes in the order design approval, conformance test, implementation, real use of the installed app, result document (`docs/analysis/`). The next bundle starts after one has been used.

| Bundle | Content | Done when | Status |
| --- | --- | --- | --- |
| **O1** Stop and cleanup | `task stop`, `task close`, `task retry`, `--effort` | One of two handed-out tasks is stopped, handed out again and finished, without opening the orca window | Implemented and checked on the local Mac and the remote Mac. Before merging and replacing the installed app ([design](../specs/2026-12-25-pitter-task-stop-design.md), [results](../../analysis/51-o1-task-stop.md)) |
| **O2** Order and groups | `task start --after`, later work becomes `blocked` if earlier work fails, `task group`, waiting work stored in the DB | Three-step work (implement, review, fix) is handed out at once and the turn ends | After using O1 |
| **O3** Questions, decisions, approvals | `task gate`, telling the chat that handed out the work that it stopped at a permission request, questions with options | A worker's question comes to the main session first, and goes up to the user if it cannot be solved | Decided after use |
| **O4** Messages | Sending to a whole group, interrupting, viewing past news | Decided in the design | Decided after use |
| **O5** Terminal agents and nesting | Handing work to terminal agents, Windows daemon terminals, one level of nesting | Decided in the design | Decided after use |
| **O6** Screen | Task list, order and state on desktop and phone; stopping, closing and answering gates on screen; links to tickets and teammates | Decided in the design | Decided after use |

## 4. Decided (user, 2026-12-25)

- **Approving on behalf (O3):** the agent that handed out the work only gets a notice of a worker's permission request. Only the user allows it.
- **Nesting (O5):** only one level is opened. The limit of four tasks handed out by one chat at a time stays.
- **Order:** O1 and O2 come first. From O3 on it is decided after use.

## 5. Not brought in

`reset`, `run-use --takeover-legacy`, the `dispatch-capability` token and `bot:` addresses. They are tied to orca's internal structure.

## 6. Risks

| Risk | Response |
| --- | --- |
| An orca method behaves differently from what was read | The first task of each bundle calls it with a test repository. If it differs, stop and fix the design |
| Old commands installed on other devices cannot read new states | Use the current notice where the server tells the version difference (`pitter update`). Call once with an old command in each bundle |
| With order, the server starts work by itself | The O2 design first decides limits, stopping and behavior after the app restarts |
