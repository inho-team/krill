# Pitter: stopping and closing other sessions, design and result

- Date: 2026-12-25
- Status: implemented. Assigned as work that does not wait for separate design approval
- Previous step: [stopping and cleaning up handed-out work](2026-12-25-pitter-task-stop-design.md), [its result](../../analysis/51-o1-task-stop.md)

## Intent

An agent stops and closes another agent's chat on the user's instruction. `pitter task stop` works only on work the agent itself handed out, so chats opened by the user could be stopped only on screen.

## Commands

```text
pitter session stop <session ID> [--host device] [--json]
pitter session close <session ID> [--stop] [--host device] [--json]
```

| Answer | Meaning | Exit code |
| --- | --- | --- |
| `stopped` | Confirmed that it stopped. The chat stays | 0 |
| `idle` | There was no turn to stop | 0 |
| `unstopped` | The stop was sent but could not be confirmed. With `close --stop`, it was not closed either | 1 |
| `closed` | Confirmed that it closed and is not open anywhere | 0 |
| `already` | orca knows the chat, but it is already closed | 0 |
| `unclosed` | The close was sent but could not be confirmed | 1 |

The answer includes whether the chat was waiting for a person, the number of queued messages, the number of running background tasks, and the number of background tasks that ended with the stop. Unknown numbers are `null` and are written as "unknown".

`close` refuses chats that are working, waiting for a person, or running background tasks. With `--stop`, it closes after confirming the stop. Refusing even chats that only have background tasks running was not in the original request. It was added because closing could lose those tasks.

## What the server refuses

| Target | How |
| --- | --- |
| Itself | Uses the same check as `session send`. A chat after `/clear` is compared by its first ID, and if this cannot be confirmed, nothing is done |
| The assistant's main conversation | Compared with the stored assistant session. The ID after `/clear` is checked too |
| Chats on another device | The current allow rule (`allow`) is used as is. It does not answer even whether the chat is already closed |
| Terminal agents | Answers with the reason. It does not end the process |
| Chats of unfinished work it handed out itself | Points to `pitter task stop` and `close`. That way no failure news arrives and the state of the task is right |
| Several sessions | The command and the path accept only one ID |

## How it was built

- **There is one stop confirmation.** What was in `TaskWatch` was taken out to `tasks/chat-halt.ts` and is shared with `task stop`. The code that sends stops and closes is in the same file.
- **What is pending is read without subscribing.** orca's `agentSession.history` gives queued messages, background tasks, questions to answer and the running turn. If the caller does not declare that it can stop background tasks, orca leaves some out, so that name is declared only in this call.
- **Chats that stopped while a state remains:** when Codex stops while waiting for a person, the waiting stays in the list. `agent.wait` cannot be used on the user's chats because the last request ID is unknown. A chat counts as stopped only when orca answers that there is no running turn and no question to answer.
- **If another session stops the chat of handed-out work,** `turn failed` news goes to the side that handed it out. If it closes the chat, the close is also recorded on the task so that `task send` does not reopen it.

## Records

The SQLite table `session_marks` (DB version 7) keeps the latest 500 entries of when and by whom which session was stopped or closed. It is written before sending and corrected after confirming, so unknown results also remain as "not confirmed". If it is certain that nothing was sent, the entry is deleted.

`pitter session show <session ID>` shows them. For a closed chat, the last record is attached to the "no such session" answer. The target chat is not told by message. Sending a message would make a stopped chat work again and reopen a closed one.

## Where the instructions are

No new skill was made; a section was added to `pitter-agents`. `session list`, `show` and `read`, which find the target, are already in those instructions, and they are commands that must be used before stopping. Every session always reads skill descriptions, so adding one costs everyone. Discovery was solved by putting `stop, interrupt, cancel, kill, end or close another agent` in the installed description.

## Checks

With `packages/server/scripts/session-check.ts`, stop and close were each done once on one newly opened Claude chat in a test repository on the local Mac. The test worktree is deleted at the end. Existing sessions were not used.

- In a working chat, targeting itself and closing without `--stop` were refused.
- The stop was confirmed, and it reported that one queued message remained. The chat stayed open.
- **When Claude's turn is stopped, its background commands end too.** This was checked down to the process being gone. orca's list empties a little late, so it waits up to 3 seconds before answering.
- After closing, the number of open places was 0, and closing again answered that it was already closed. The record was visible after closing too.

Not confirmed:

- **Codex:** could not actually be run because the weekly limit was used up. "Chats that stopped while a state remains" above was confirmed only by automated tests.
- Actually stopping a chat waiting for a person, a real chat on another device, and the installed app.

## Limits

- The caller is identified by the session ID the command reports. This prevents mistakes and is not proof of identity. If called from a terminal that does not know its session ID, it cannot tell whether the target is itself, and the record has only the device and branch.
- Stops and closes pressed on screen are not recorded.
- The rule to use this only when the user asked is only in the instructions. The server cannot know whether the user asked.
- The DB version goes up, so once this version has opened the DB, older apps cannot open it.
