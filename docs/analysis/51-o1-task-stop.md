# O1 stopping and cleaning up handed-over tasks: results

Checked on 2026-12-25 with orca 1.4.321. The design is the [O1 design](../superpowers/specs/2026-12-25-pitter-task-stop-design.md), and the plans are the [O1 plan](../superpowers/plans/2026-12-25-pitter-task-stop.md) and the [plan to match orchestration](../superpowers/plans/2026-12-25-pitter-orchestration-parity.md).

## What changed

| Before | Now |
| --- | --- |
| A task handed over could not be stopped. `task drop` only stopped waiting | `pitter task stop` stops the current turn, confirms that it stopped and sets the status to `멈춤` ("stopped") |
| Closing the chat of a finished task meant opening the orca window | `pitter task close` closes only the chat. The worktree and conversation record stay |
| Handing a task over again meant writing the text again as a new task | `pitter task retry` hands it over again with the original text in a new chat in the same worktree. The agent, model and effort can be changed |
| The reasoning effort could not be set | `task start --model … --effort …`. An effort the model does not accept is rejected before handing over |

There are two more statuses: `멈춤` ("stopped", `halted`) and `다시 맡김` ("handed over again", `retried`). Both are final, so they do not count toward the four tasks that can be open at once.

## orca behavior to know

Confirmed with a conformance test (`packages/orca-client/conformance/task-stop.conformance.test.ts`) with Claude and Codex on the local Mac and Claude on the remote Mac.

| Action | Result |
| --- | --- |
| `agentSession.cancel` without knowing the fence and turn | Stops within 0.1 seconds. `agent.wait` answers `done` and `cancellation` |
| Stop on an idle chat | Accepted without an error |
| Sending text to a stopped chat | It runs |
| Stop right after starting | The chat drops out of the list (0 open places in `agent.show`). Sending text opens it again |
| Stop while text is queued | The text stays and runs together with the next text |
| Stop on Claude showing a question prompt | It stops |
| Stop on Codex waiting for a person | Only the turn ends, and it stays `attention` in the list |
| `agent.send` to a closed chat | orca opens the chat again. Pitter does not send to a closed chat and points to `task retry` |
| Creating a chat with an unknown effort | Created without an error. Pitter therefore checks with `agentSession.options` after creating it and, if it differs, closes the chat and answers with a failure |

For this reason a stop is confirmed by one of three things: the chat is idle, it is not in the list and has 0 open places, or orca answers that the turn of the last text has ended.

## Real checks

A server was started with a temporary data folder, and `pitter` commands were run only in test worktrees of the test repository (`packages/server/scripts/o1-check.ts`). Sessions in real use were not touched, and the test worktrees were deleted afterwards. On the local Mac a new test pairing was made and revoked afterwards; on the remote Mac the pairing of the conformance tests was used.

| Check | Local Mac | Remote Mac |
| --- | --- | --- |
| Stop a task in progress | Passed | Passed |
| No failure news arrives after a stop | Passed | Passed |
| Sending a follow-up to a stopped task finishes it in the same chat | Passed | Passed |
| Close the chat of a finished task | Passed | Passed |
| Does not send to a closed chat and points to `retry` | Passed | Passed |
| Handing over again makes a new task and the earlier one becomes `retried` | Passed | Passed |
| Codex given the task again finishes it | Passed | Passed |
| An unknown effort is rejected and leaves no task | Passed | Passed |
| Starts with a known effort | Passed | Passed |
| Stopping right after starting is also confirmed as `halted` | Passed | Passed |
| A task stopped right away does not change to "session closed" even after 15 seconds | Passed | Passed |
| A stopped chat missing from the list also receives text and answers | Passed | Passed |
| The status is the same after restarting the server | Passed | Passed |

Automated tests passed: 901 for the server, 339 for the command (`packages/cli`) and 65 for `packages/protocol`.

## Done differently from the design

- The answer of `task stop` has two more cases. If the turn had already ended and the result was decided before the stop was sent, it answers with that result (`settled`); if the task is not in progress, it answers with the current status (`idle`). It ends with 1 only when it could not be confirmed (`unconfirmed`).
- `task close` refuses only tasks that are starting or in progress. It also closes tasks with a question, with the session closed, or handed over again, which were not in the design's list.
- While stopping, the watcher does not look at that task. This prevents the watcher from deciding first that the stopped turn failed and sending news.

## Not confirmed

- **Windows host:** neither Claude nor Codex is signed in, so chats do not start. The conformance tests and real checks will be run after signing in.
- **Stopping a chat showing an approval prompt:** the test could not bring up an approval prompt.
- **Version notice for old commands:** it appears only in a command installed on another device. To be checked when the installed build is replaced. An old command cannot read the two new statuses, so `pitter update` has to be run.
- **Installed build:** checked only with a development run.

## Limits

- A stop ends only the current turn. It does not close processes or terminals started by that chat.
- If the stop cannot be confirmed within 10 seconds, the status does not change. Call it again.
- A task handed over before this change has no saved text, so `task retry` needs `--body-file`.
