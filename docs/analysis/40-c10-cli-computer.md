# Stage 6-2: computer control (`krill computer`) results

Design: [computer control](../superpowers/specs/2026-12-20-krill-cli-computer-design.md) · Plan: [implementation plan](../superpowers/plans/2026-12-20-krill-cli-computer.md)

## Confirmed in practice (2026-12-20, development run before installing)

Attached to a real chat in a test worktree, the path `krill` command → krill server → real app was checked (`apps/web/e2e/computer.spec.ts`). The commands were run by the test, not by an agent. The only apps used were TextEdit and Notepad with a test file open.

| Checked | Local Mac | Remote Mac | Windows host (Windows 11) |
| --- | --- | --- | --- |
| Refused with the switch off, app list with it on | Yes | Yes | Yes |
| Rejecting on the card, changing a rejection to an approval | Yes | Yes | Yes |
| Reading, capturing, changing values and typing in the background | Yes | Yes | Yes |
| Blocked apps (terminals, `cmd.exe`) | Refused | Refused | Refused |
| Allowing `--front` only once | Yes | Yes | Yes |
| Stopping and allowing on a phone-size screen | Yes | Yes | Yes |
| Turning the switch off ends it at once | Yes | Yes | Yes |

On the local Mac, the settings switch really created a pairing for control only. The remote Mac and the Windows host used control connections made beforehand. The three test control connections were revoked.

## Confirmed with the installed build (2026-12-20, local Mac)

The app was replaced with a build merged with remote main, the skill was installed, and a new Claude chat was instructed in everyday language. The installed app also contained the schedules feature, which was not in main yet.

- Told only "change the text in the text editor window and don't save", it read the skill and showed a card with the reason. After approval the text in the window changed and the file stayed the same.
- The switch was turned off after the check. To use it, turn it on in Settings > Daemons · remote.

## Found and fixed on real devices and in review

- **Revoked connections:** when a pairing is revoked in orca, it arrives as a transport error (`unauthorized`), not as an answer from orca. At first this was not recognized, so there was no message to turn it on again. The fix was confirmed on three devices.
- **Element numbers:** orca changes the number table every time the same session reads. If a number has come to mean another element while waiting for the card, nothing is sent, and `wait` reads with another session.
- **Judging sent actions:** after sending an action, orca may read the window again and answer that the window or app is gone. Treating that as not sent would send the same action twice. It now reports that it may have been sent and does not take back the approval.
- **Stopping:** a stop and a disconnected command are checked again right before sending. If it is asked again right after a stop, it first says that it was stopped before showing a card.
- **Executables to start (Windows):** the card shows the path received even for a running app, and a path that was not on the card is not started.

## Decisions added to the design

- Permission and authentication windows were added to the blocked apps.
- An agent running in a terminal cannot use it, because there is no chat to show the card in.
- The reason written by the agent is not put in the phone notification. It is read on the card.

## Not checked

- Turning it on by pasting another device's code on the settings screen (a real code). Only automated tests were done
- Push notifications on a real phone, and opening the chat by tapping one. Only opening the same address was checked
- Controlling an app with the command installed on another device

## Small remaining problems

- A `--front` card does not say which window, and approval of coordinates, keys and paste does not distinguish windows.
- `set` cannot empty a field.
- If the first check of `wait --enabled` fails, a raw error appears.
- The switch of a device that is off cannot be pressed while its status is being read (up to 20 seconds).
- The Zen and Orion browsers on the Mac do not show the notice that approval applies to all tabs.

## Take care when testing

Notepad on Windows 11 brings back unsaved tabs next time. If a test fails halfway, its tab remains, so close it in Notepad.
