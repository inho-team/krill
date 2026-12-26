# C3 krill command and skill (starting chats, messages) check results

- Date: 2026-12-19
- Design: [2026-12-19-krill-cli-messages-design.md](../superpowers/specs/2026-12-19-krill-cli-messages-design.md)
- Plan: [2026-12-19-krill-cli-messages.md](../superpowers/plans/2026-12-19-krill-cli-messages.md)
- Branch: `c3-cli-sessions`

## What was built

- **Commands**: `krill session start`, `send`, `wait`, `read`.
- **Sender mark**: the krill server puts two lines before every message.
- **Sending again**: the command chooses the request ID first. Even if the response is lost, `--retry` delivers it only once.
- **Skill**: `krill-agents` (stub and body).

## Tests

| Test | Result |
| --- | --- |
| Conformance of send, retry, wait and read (the local Mac, the remote Mac) | Passed. An empty chat received the message, sending the same request twice delivered it once, and different text was rejected |
| Same test (the Windows host) | Confirmed only up to send and retry. The agents could not answer (Claude `rejected_before_turn`, Codex turn failed) |
| `pnpm check` items | Passed (protocol 34, cli 114, orca-client 93, server 264, web 235, desktop 44, daemon 65) |
| Exchange with the installed app | Passed. Start, wait, send and read worked, and two messages called again with `--retry` each appeared only once. A retry with changed text and sending to itself were rejected |
| Sender mark | Passed. The receiving session answered that the message came from another agent, not the user |
| Blocked recipient | Passed. A session blocked on a question, and a message queued behind it, both showed `멈춤` ("blocked"). Not checked with an approval prompt |
| Check with real Claude | Passed. 2 of 2 new sessions picked `krill-agents`, asked using only `krill` and relayed the answer |
| Check with real Codex | Not yet (usage limit, after December 22 08:13) |

## Fixed in review

- When sending to a recipient already blocked on an approval or question, orca only says that it was queued. The status in the list is now read too, and it is reported as `멈춤` (confirmed with a real question prompt).
- `start` said that the first message could not be sent even when the result was unknown. It now says that it does not know whether it arrived.
- When a lookup was briefly slow, the sender mark changed and `--retry` was rejected. The server now remembers the mark it first used and uses it again.
- When `--retry` failed, the result of the first message was read as a failure too. It now says that it is still unknown.
- If no device was registered as this computer, a chat after `/clear` could send to itself.
- Waiting hid the real error from the device.

## Remaining

- If the last wait is as short as about 1 second, `알 수 없음` ("unknown") may appear instead of a timeout. How often this happens was not measured.
- If the command is killed before it gets an answer, the request ID is lost.
- Restarting the app loses the remembered sender marks. If the branch has changed since, `--retry` is rejected (it does not send twice).
