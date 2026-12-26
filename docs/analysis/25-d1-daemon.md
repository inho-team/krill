# D1 daemon session engine check results

- Date: 2026-12-19
- Design: [Windows terminal daemon design](../superpowers/specs/2026-12-19-krill-daemon-design.md), plan: [D1 plan](../superpowers/plans/2026-12-19-krill-daemon-d1.md), earlier trial: [D0 results](24-d0-windows-daemon.md)
- Environment: Windows 11 build 26300 (x64), Smart App Control on, signed host from orca 1.4.314, bundled ConPTY 1.25.260303002, Node 24.11.0

## What was built

`SessionManager` in `packages/daemon`. It creates, writes to, resizes and closes terminals, lets several screens view one terminal, and reattaches after the daemon dies. There is no networking or installation, so it cannot be used from the krill screen yet (D2).

- **Records:** each session has a checkpoint and an output log. A record cut off by a crash while writing is discarded and the rest is restored. The initial size and size changes are recorded too, so each piece of output is redrawn at the width it had at the time.
- **Reattach:** it first takes the output queued in the host and compares it with the replay buffer. A live shell is restored up to about 4MiB (512KiB in D0). A shell that ended while disconnected is restored up to the latest 512KiB that the host keeps.
- **Marking missing output:** if it cannot prove that nothing is missing, it sets and saves `gap`. This happens when output during the disconnect exceeds 512KiB, the host died, or the record could not be written.
- **Recovery:** even if the saved information is corrupted or the folder is gone, live shells are recovered as the same sessions. If a record cannot be read, only that session starts with an empty screen and `gap`, and the file is not deleted.

## Windows checks

Smart App Control prevents running the test tool (vitest) as is, so the same scenarios were run from a bundle (`packages/daemon/scripts/pack-check.mjs`).

| Check | Result |
| --- | --- |
| Reattach after the daemon is killed | Passed. Same PID, output once, nothing missing |
| About 1.8MB and 6MB of output while disconnected | Passed. The last 5,000 lines remain in order, marked as possibly incomplete |
| Shell that ended while disconnected | Passed. Last output and exit code 9 |
| Reattaching three times to a shell that keeps printing | Passed. No number missing or repeated |
| Reattaching after a resize | Passed (after fixing the problem below) |
| Executable and data folders both on paths with Korean and spaces | Passed |
| Closing terminals 100 times (`cmd` 80, PowerShell 20) | Passed. 0 processes left |
| First prompt of the default shell with its profile | About 2.5 seconds the first time (including choosing the shell), then 1.3–1.5 seconds |

## Found and fixed

- **Input almost stopped after a resize.** After a size change, ConPTY asks for the cursor position (`CSI 6n`) on every character and waits for an answer. With no screen viewing, nothing could answer. The daemon's own screen now answers. It does not answer queries in restored old output, because a late answer would go into the shell as input.
- **`cpSync` also kills Node 24.11.0 on Korean paths.** Same exit code (0xC0000409) as `rmSync` in D0. Neither is used.

Problems found in the final review were also reproduced with a test and fixed.

- **When the disk was full, even the `gap` mark could not be saved.** The output log now keeps a place for what is missing, and the session information is saved again until it succeeds. Appending already recorded output once more on reattach was also stopped.
- **Restoring a resized session misaligned its beginning.** The initial size was not recorded, so it was drawn at the last size.
- **`gap` could be off even though output was missing.** With repeated characters, the record and replay buffer were joined at the wrong place. They now count as joined only when the whole overlap matches and there is only one possible place.
- **One unreadable file kept the whole daemon from starting.**
- **A screen attached at the moment a control sequence or Korean character was split across chunks was garbled.** It is not applied to the screen or snapshot until the rest arrives.

## Known and left as is

- If a screen's callback throws while attaching, that screen stays in the list.
- If the response to a request to start a shell takes more than 15 seconds, a shell that starts late is missing from the list until the daemon restarts.

## Not confirmed

- `pwsh` (not on this PC), Windows 10, ARM64
- The Windows tests in GitHub Actions (added to CI but not pushed yet)
- Reattaching with a real agent (Claude Code, Codex) running
- A full disk (write failures were simulated on the Mac)

## Handed to D2

- The daemon answers terminal queries, so the krill screen must not send the responses xterm.js produces in krill terminals. If both answer, the shell gets the input twice.
- Cutting off slow screens, who controls the size, the "Some output may be missing" text, networking and device registration.
