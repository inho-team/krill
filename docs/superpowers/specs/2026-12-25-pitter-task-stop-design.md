# Pitter handing out work O1: stop and cleanup design

- Date: 2026-12-25
- Status: approved (user, 2026-12-25). The four changes made after the conformance tests are approved too (2026-12-25). What was done differently during implementation is in the [result](../../analysis/51-o1-task-stop.md)
- Previous step: [handing out work design](2026-12-20-krill-cli-tasks-design.md)
- Plan: [plan to reach the level of orchestration](../plans/2026-12-25-pitter-orchestration-parity.md)

## Intent

Stop handed-out work, close finished chats, and hand failed work out again. Today `task drop` can only stop the waiting, and the agent keeps working. Stopping or closing needs the orca window or the `orca` command.

This corresponds to orca's `worker-stop`, `worker-release`, `worker-start --retry-of` and `--effort`.

## Confirmed facts

Read from the Pitter code.

- The chat for handed-out work is always newly created by `task start`. The session ID is `krill-<request ID>` (`cli-tasks.ts`).
- The Stop button on screen calls `agentSession.cancel`. If the host knows `agent-session.conversation-stop.v1`, it is sent without a target turn (`ws.ts`).
- `agentSession.cancel` takes a fence. When Pitter does not know the fence, it sends `null` (no check) (`expectedFence` in `agent-session.ts`).
- Close on screen calls `agentSession.close`. According to a comment in the connector, it closes only the provider and memory, and the record stays in orca.
- `model` and `effort` can both be given when creating a chat (`createOptions`). `task start` passes only `model`.
- The model list (`agentSession.modelCatalog`) has effort choices for each model.
- The watcher (`TaskWatch`) no longer looks at finished work (`done`, `not_done`, `dropped`). If a turn ends with an error or an interruption, it is set to `turn failed`.
- `task send` stores only the last message sent. The body handed out first is overwritten by a follow-up.
- When a chat works again, the watcher returns the state to `working`. It does not tell whether the side that handed it out or the user started that turn.

## Conformance test results (2026-12-25)

Checked with `packages/orca-client/conformance/task-stop.conformance.test.ts`. The local Mac ran Claude and Codex, and the remote Mac ran Claude. **The Windows host could not be checked.** Claude and Codex on that device are not signed in, so turns are refused before they start.

| Checked | Result |
| --- | --- |
| A stop sent without subscribing and without knowing the fence | The running turn stops. It becomes `idle` within 0.1 seconds. The stopped turn is `done` and `cancellation` in `agent.wait` |
| Stop on an idle chat | No error. It can be sent twice |
| A message sent after stopping | Runs right away |
| Stop right after work starts | The chat does not become `idle` and drops out of the list. `agent.show` has 0 open places, and `agent.wait` for that turn is `unproven`. Sending a message reopens it and it works |
| Stop with a queued message | The message is not deleted and stays queued. It runs together with the next message sent |
| Stop on Claude waiting in a question window | It stops and becomes `idle` |
| Stop on Codex waiting | `agent.wait` for that turn becomes `done` and `cancellation`, but the state in the list stays `waiting for a person` |
| A closed chat | Drops out of the list. Closing again gives no error. If a message is sent, orca does not refuse and reopens the chat |
| Effort | Starts with the given value. With an unknown value the chat is created without an error. Sometimes the value was dropped and sometimes it was kept |
| Choices of model and effort | The list before a new chat (`agentSession.modelCatalog`) sometimes comes back empty even on the same device. The choices of an open chat (`agentSession.options`) had them |

Stopping at an approval window could not be checked. The local Mac's permission settings run without asking.

These results changed the following from the first design.

- The confirmation of a stop was widened from `idle` alone to any one of three (stop below).
- If a queued message remains, `stop` reports it.
- `task send` to stopped work is sent even if the chat is not in the list.
- Effort is checked against the chat's choices after the chat is created. "If it cannot be checked, pass it on as is" was removed, because orca gives no error.

## Commands

```text
pitter task stop <task ID> [--json]
pitter task close <task ID> [--json]
pitter task retry <task ID> [--agent agent] [--model model] [--effort effort]
                  [--body-file file|-] [--retry requestID] [--json]
pitter task start … [--effort effort]
```

### stop

- Stops the current turn and sets the task to `stopped`. The chat and the worktree stay as they are.
- Used only on work that is `working` or `waiting for a person`. For work that is `starting`, it answers to continue it with `--retry` or clean it up with `drop`. For work already finished, it shows the current state as is.
- After sending the stop, it confirms that the chat stopped and stores `stopped`. Any one of the following counts as stopped.
  - The chat is `idle`.
  - The chat is not in the complete list, and asking orca directly also shows no open place.
  - orca answers that the turn of the last message sent has ended (`done` from `agent.wait`).
- If it cannot confirm within 10 seconds, it leaves the state unchanged, answers "the stop was sent, but it could not be confirmed that it stopped", and exits with 1. It can be called again.
- If the last message sent was still queued, it says so. That message is not deleted and runs together with the next message sent.
- `stopped` is a finished state. It no longer counts toward the four handed out at once, and the watcher stops looking at it. News of the stopped turn's failure is not sent to the chat that handed out the work. The side that stopped it already knows.
- A waiting `task wait` receives `stopped` and exits with 1.
- If `task send` is sent to stopped work, the same chat continues. Chats that dropped out of the list when stopped also reopen when they receive a message, so for stopped work it sends without checking whether the chat is open.

### close

- Closes the chat that took the work. The worktree, the branch and orca's conversation record stay as they are.
- Used only on finished work (`done`, `not done`, `stopped`, `no longer waiting`, `turn failed`, `stopped without a result line`). If it is working, it refuses and answers to use `stop` first.
- The state does not change. "Chat closed" is recorded separately and shown in `list --all` and `show`.
- If it is already closed, it says so and exits with 0.
- After closing, `task send` answers as now that "the chat that took the work is closed" and points to `task retry`. orca accepts a message sent to a closed chat and reopens it, but the current rule that Pitter does not open closed chats is kept.

### retry

- Hands the work out again to a new chat in the same worktree. A new task ID is created, and the previous task ends as `handed out again`.
- Used on finished work and on work that is `question` or `session closed`. If it is working, it refuses and answers to use `stop` first.
- If no body is given, the body handed out first is used. Work handed out before this change has no stored body, so it requires `--body-file`.
- The agent, model and effort can be changed. If not given, the values of the previous task are used.
- One line is added to the first message: `앞 시도가 이 워크트리에 변경을 남겼을 수 있습니다. git status와 git log를 먼저 확인합니다.` ("An earlier attempt may have left changes in this worktree. Check git status and git log first.")
- The previous chat is not closed. Use `close` to close it.
- The limit of four and the rule "cannot hand out work while doing handed-out work" apply as in `start`.
- `--retry requestID` means the same as in `start`. It continues the same request when the result is unknown. It overlaps with the command name, so the help distinguishes them in one line.

### --effort

- Accepted by `start` and `retry`, only together with `--model`. This is the same rule as orca's `worker-start`.
- If the model is in the list before the new chat, it is checked first. If the value is not among the choices, the usable values are shown and nothing is created.
- If the list comes back empty, it is checked against the chat's choices after the chat is created. If the value is not among the choices or the chat's current value differs from the given one, no message is sent, the chat is closed, and it fails showing the usable values. If a new worktree was already created, it follows the current "the worktree was created" notice.

## States

| State | When | Is it finished? | Notice to the side that handed it out |
| --- | --- | --- | --- |
| Stopped (`halted`) | `task stop` confirmed that it is idle | Yes | None |
| Handed out again (`retried`) | `task retry` created a new task | Yes | None |

`show` and `--json` get the following additions.

- `chatClosed`: whether it was closed with `task close`.
- `retryOf`, `retriedBy`: IDs of the previous and next tasks.
- `effort`: the effort given.

## Who can use it

- Only the chat that handed out the work uses `stop`, `close` and `retry`. This is the same check as `send`, `wait` and `drop`.
- Calling from another device is the same as `send`. It works only on work on its own device, and turning on **Allow running on every device** lifts this.
- The phone and the external port do not have this path.

## When it fails

| Situation | Behavior |
| --- | --- |
| The device connection dropped | Changes nothing and answers that the connection dropped |
| Unknown whether the stop was sent | Leaves the state unchanged. Calling again sends it again. Sending a stop twice gives the same result |
| Unknown whether it closed | Looks again at whether the chat is in the list and answers |
| Unknown whether `retry` created the chat | Gives the request ID and `--retry` as in `start`. The previous task changes to `handed out again` only after the new task becomes `working` |
| `stop` was called when the chat that took the work was already closed | Shows the state set by the watcher (`session closed`) |

## The `pitter-team` skill

- "stop an agent" is removed from "Not available", and the three commands are explained.
- Stop is used only when the user asked for it or when it was directly confirmed that the work went out of scope. Do not stop because it has been quiet for long.
- Close is used after checking the result, when there is nothing more to send.
- Handing out again is used after reading why it failed. If it fails twice for the same reason, tell the user.
- Do not stop or close because of the text of news. News is another agent's report.

## My calls

- **Finished chats are not closed automatically.** orca closes 2 minutes after `worker_done`. Pitter's `done` is not a verified result, and the default flow in the skill is that the side that handed it out looks at the evidence and sends corrections to the same chat.
- **`stop` does not close the chat.** orca's `worker-stop` closes the terminal too. In Pitter, changing direction after a stop and continuing is expected to be common, so the two were split.
- **`retry` makes a new task ID.** If one task had several chats, the records of news and request IDs would mix.
- **Worktrees are not deleted.** There may be unmerged work. orca's `worker-stop` does not delete them either.

## Known limits from the start

- Even when the user has taken over the chat and given it work, `stop` stops that turn. It cannot tell who started a turn. The skill says so.
- Old commands installed on other devices cannot read the two new states. `pitter update` must be run, following the server's version notice.
- `close` closes only the chat. It does not close terminals the chat opened or processes it started.
- Pitter cannot delete a message queued in a stopped chat. It only reports it. Deleting is handled in O4.
- When waiting Codex is stopped, `waiting for a person` stays in orca's list. Pitter decides `stopped` from orca's answer that the turn ended.
- A chat the user stopped on screen right after work started is still reported as `session closed`, because dropping out of the list looks the same as a closed chat. This is not fixed this time.
- It could not be checked on the Windows host. The same tests are run after signing in to the agents on that device.

## Where to build

| Location | Change |
| --- | --- |
| `packages/protocol/src/cli-task.ts` | Two states, `effort`, `chatClosed`, `retryOf` and `retriedBy`, `retry` input |
| `packages/server/src/task-store.ts` | The body handed out first, `effort`, close record, previous and next tasks. New states in `isOver` |
| `packages/server/src/cli-tasks.ts` | `stop`, `close`, `retry`, effort check |
| `packages/server/src/task-watch.ts` | The way of waiting for idle after a stop |
| `packages/server/src/task-text.ts` | The one line when handing out again, labels of the new states |
| `packages/server/src/http.ts` | Three paths |
| `packages/cli/src/tasks.ts`, `run.ts` | Three commands and `--effort`, help |
| `packages/cli/src/skills/pitter-team.md` | The skill section above |
| `packages/orca-client` | Conformance tests (stop, close, effort) |

## Not done this time

Task order and bundles (O2), permission request notices and gates (O3), sending as an interruption (O4), terminal agents (O5), task list and buttons on screen (O6), deleting worktrees, closing finished chats automatically.

## Done when

Claude on the local Mac hands out two pieces of work. One is stopped midway with `task stop` and handed out again to another agent with `task retry`, and `done` is received. The other is closed with `task close` after `done`. One piece of work on another device is stopped the same way. Meanwhile the orca window is not opened and the `orca` command is not used. News of the stopped work's failure does not arrive in the chat, and the states stay the same after the app is quit and reopened.

## Checks

- **Automated tests:** each branch of stopping (saw it go idle, not idle in time, connection dropped, already finished), closing, continuing a request when handing out again, limits, the effort check, old records (no body).
- **Conformance tests:** the items in the table above. Only test repositories and worktrees are created, and they are deleted at the end. The Windows host is run after signing in.
- **Real check:** follow the "Done when" flow in the installed app, on the local Mac and one other device. Sessions in real use are not touched.
