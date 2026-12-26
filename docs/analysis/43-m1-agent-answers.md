# M1 answering agent questions and the message queue results

Checked on 2026-12-23 with orca 1.4.318. The design is [section 2 of the finishing work design](../superpowers/specs/2026-12-23-krill-finish-work-design.md), and the plan is the [M1 plan](../superpowers/plans/2026-12-23-krill-m1-agent-answers.md).

## What changed

| Before | Now |
| --- | --- |
| When an agent asked a question, only the text was shown | You choose an option or type your own answer. Multiple choice and groups of questions work too |
| There was no way to know whether an answer was delivered | Only a state received through the subscription is shown as answered. If the result is unknown, it says so and you can send again |
| What you sent while it was working was not visible | It appears in order above the input box. You can send now, edit or remove |
| There was no send button while it was working | It appears next to the stop button once you type |

## Confirmed

| Check | Method | Result |
| --- | --- | --- |
| One question, a group with a typed answer, rejecting a late answer | Conformance `question` (Claude) | Passed on the local Mac and the remote Mac |
| Only the edited text delivered, removed text not delivered, editing with an old version rejected | Conformance `queue` (Claude) | Passed on the local Mac and the remote Mac |
| Sending a follow-up after a stop, sending now | Conformance `queue` (Claude) | Passed on the local Mac and the remote Mac |
| Answering on one screen shows on another | e2e `agent-questions`, Chromium 1440 wide and WebKit 390 wide | Passed |
| Cutting the screen's connection right after sending an answer | Same e2e. The WebSocket is closed after the answer went to the server | It reconnects, the chosen answer is shown, and there is one answer from the agent |
| Approval card (check left from M0) | Same e2e. With permission set to `Always ask`, reject at phone width and allow in a wide window | The rejected command did not run and the allowed command ran |
| Answering and removing from the queue on Android | With finger taps in Chrome on an API 36 emulator (320×640) | The chosen answer was delivered and the removed message was not |

How to run it again:

- Conformance: `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance question queue`
- Screen: `KRILL_E2E_PORT=47990 KRILL_E2E_HOST=<device> KRILL_E2E_AGENT=1 pnpm --filter @krill/web e2e agent-questions`

The emulator check found one defect, which was fixed. At phone width, the stop and send buttons were squeezed or pushed outside the input box. The model name now shrinks instead, and screen tests at widths 320, 360 and 390 guard against it.

## Changes from the plan

- `agent.answered` was not added. Answer and queue requests end with the existing `agent.done` or an error with the same `reqId`. If the result is unknown, the error code is `outcome_unknown`.
- `QueuedMessage` has `files` (names) instead of `images`, plus `version`, which prevents edit conflicts, and `editable`, which says whether it can be edited.
- Only the server knows the attachment references. When the text is edited, the server attaches them again.

## Limits

- **Questions from Codex cannot be answered.** In its default mode, Codex leaves a question as a finished tool call, not an item that can be answered.
- **Windows could not be checked.** orca on the Windows host reports all the required capabilities, but Claude and Codex are not signed in.
- **The iOS simulator could not be checked.** Xcode on this Mac has no iOS runtime. WebKit 390 wide was used instead, so the iOS keyboard was not seen.
- This was checked on a test server started from the same code, not on the installed build.
- Reordering the queue and changing attachments are not available.
