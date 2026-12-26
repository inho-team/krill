# B7 workflow check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b7-workflows.md](../superpowers/plans/2026-12-19-krill-b7-workflows.md)
- Branch: `b7-workflows`

## What was built

- **Storing workflows**: `docs` table in the krill server SQLite (kinds `workflow`, `workflowRun`). One workflow per owner (team or member). It is created from a template when first opened (teams `release`, `review`, `blank`; members `routine`). REST `GET /api/v1/workflows`, `POST /ensure`, `PUT/DELETE /:id`, `POST /:id/on`, `POST /:id/run`, `POST /api/v1/runs/:id/decide|cancel`, WS `workflows.changed` and `workflow.notice`. Deleting a team or member deletes its workflow too.
- **20 node types** (five groups: triggers, agents, people, flow, actions). `trigger.pr` and `trigger.webhook`, which cannot run, are marked "Coming soon"; a workflow containing them cannot be turned on or test run.
- **Runner**: follows the lines from the trigger. Branches (`human.*`, Condition, Loop) take the line whose label equals the result; a join runs once, after all incoming paths have finished. An agent step is sent to the member's session (or a new one) and ends when the session has been seen `working` and then becomes `idle` (default limit 30 minutes). Steps for the same member run in turn. Git, PR and shell are given to the member of the preceding agent step. It also runs Wait, HTTP POST, phone alerts, ticket changes and human approval (Approve, Reject). When the server restarts, runs in progress are closed as failed. Only 20 finished runs are kept per workflow.
- **Desktop editor** (mockup section 4.8): palette (Nodes, Variables), canvas (dragging nodes, connecting by dragging ports, dropping from the palette, lines that bend with direction), properties pane (inputs per type, connections, branch labels, delete), scope segment, owner picker, On, Test run, Save, and Recent runs below (decision buttons, Cancel run).
- **Mobile** (section 5.9): step list, decision card, Test and On, `+ Add step` sheet.

## Left out

| Mockup element | Reason |
| --- | --- |
| PR opened and Webhook triggers | There is no channel to receive them yet (after the Cloudflare bundle) |
| Editing the canvas on mobile | Small screens only get the step list and adding steps |
| Progress animation on running nodes | Shown only by the step badge color |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 26, orca-client 67, server 123, web 181, desktop 7) |
| mock e2e | 21 passed (2 added for workflows: editor drag and drop and save, mobile steps and decisions) |
| Real e2e `workflows.spec` (local Mac) | Passed: create a member and a team → Manual → Assign (PONG) → Phone alert → Test run → alert and Done, PONG answer in the member session → cleanup |
| Full real e2e (local Mac) | 42 passed, 2 failed. The large output test in `terminal.spec` passes when run again (flaky). `git.spec` loses the end of the input and Enter and failed three times in a row, but it does the same on origin/main, so the problem predates this bundle |

## Fixed after measuring

- Agent steps ended immediately. The session status went from `working` → `undefined` (briefly missing from the watcher list), which wrongly matched "not working = finished". Only `idle` now counts as finished.
- "Manual run" also matched "Add Manual run" in the palette, so the selector now matches exactly. An editor with changes closes only after pressing Esc twice, so the cleanup step was fixed.

## Final review changes

| Finding | Fix | Test |
| --- | --- | --- |
| If one branch ended immediately, the run was closed before the other branch started | Whether the run has finished is checked only in the outermost `complete` | Review 1 |
| A join looked only at the immediately preceding node, so it ran before the longer branch, and ran twice | It waits until every ancestor on the incoming paths has finished | Review 2 |
| Two workflows changed a ticket's status back and forth forever | Chains of events caused by workflows are limited to 2 levels | Review 3 |
| Two steps for the same member went to one session at once and both ended at the first idle. Schedule runs overlapped | Steps for a member are sent in turn (the time limit starts when sent). Schedule is skipped if a run is in progress | Review 4, two tests |
| The retention limit deleted even waiting runs | The oldest finished runs are deleted first | Review 5 |
| Changing the owner or scope with unsaved changes discarded them without asking | It asks Discard changes first | Review 6 |

Minor findings deferred to the next bundle: an agent already working before the send may be waited on until the time limit; a race that can run a waiting node twice; if two human approval nodes wait together, a single `need` is overwritten; entering a Wait node again leaves the old timer; attention time counts toward the time limit; canvas dragging has no pointer capture; edits made while saving disappear when the save completes; mobile `+ Add step` can attach after an unreachable node.

Kept by decision: Cancel does not stop agent work already sent (the session belongs to the user). Daily uses the server's local time, and minutes missed while asleep are skipped. Branching does not depend on the shell exit code. A session that disappears is closed by the time limit. decide on a run that does not exist returns 400.
