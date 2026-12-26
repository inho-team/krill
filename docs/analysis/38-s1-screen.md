# S1 macOS screen module check results

- Date: 2026-12-20
- Design: [screen module design](../superpowers/specs/2026-12-19-krill-screen-design.md), plan: [S1 plan](../superpowers/plans/2026-12-19-krill-screen-s1.md), previous stage: [D3 results](34-d3-daemon-install.md)
- Environment: the remote Mac (Apple Silicon, macOS 26.5.2, 4K monitor, Wi-Fi), Chrome on the local Mac, `tailscale serve` TCP path. Wired was not measured because there was no LAN cable.

## What was built

- **krill Screen app:** sends the main monitor as H.264, fitted within 1920×1080, and injects keyboard and mouse input. It opens no port and connects only to the daemon's socket.
- **Screen module in the daemon:** `screen on`, `screen off`, `screen status`. The app runs only while it is on and someone is viewing.
- **Installing the macOS daemon:** unpack the bundle (38MB) and run `./runtime/node daemon.mjs install`. Administrator rights are not needed. This daemon handles only the screen, not terminals.
- **Check tool:** `packages/daemon/scripts/screen-check.ts`. The screen tab in krill web is built in S2.

## Confirmed on the remote Mac

| Check | Criterion | Result |
| --- | --- | --- |
| Moving screen (60fps test window, twice for 8 seconds) | At least 30 frames per second | Passed. 48.7 and 48.1 frames |
| Key → screen (16 times) | Median 0.15 seconds or less | Passed. Median 71ms, maximum 145ms, 0 missed |
| Path limited to 2Mbps, 30 seconds | Delay 1 second or less | Passed. Median 244ms, p95 386ms, maximum 661ms. The build just before reached a maximum of 913ms and dropped to about 14 frames per second |
| No one viewing | App ends after 60 seconds | Passed |
| `screen off` while viewing | Ends immediately | Passed. The app is gone within 1 second and the screen is cut with 4403 |
| Connecting while off | 403 | Passed |
| SIGKILL of the app while viewing | Recovers within 5 seconds | Passed. The screen froze for 1.5–2.6 seconds; the daemon was unaffected |
| Cutting the connection while holding Shift | Shift does not stay down | Passed. Released after 0.1 seconds on an immediate cut and 12.9 seconds on a silent one |
| SIGKILL of the app while holding Shift | Shift does not stay down | Passed. Released when the app starts again |
| Korean keyboard, English, Cmd+A, C, V, S, dragging, right click, scrolling | Work | Passed |
| Monitor turns off while viewing | Record | The app wakes the monitor and the screen returns in 2.4 seconds |
| New connection to a monitor that is off | Record | The first screen appears in 1.1 seconds |
| Without permission | Says why | Passed. `no_screen_permission` instead of a black screen |
| Existing Tailscale serve entries | Unchanged | Passed. Only 47810 was added |

The delay at 2Mbps is the difference from the fastest frame. The base time for capture, compression and transfer is left out. Speed, keys, the slow network, forced stop, monitor off, and Shift with an immediate cut were measured on the last build. The rest were checked on the build before it.

## Found and fixed on the real device

1. **When the monitor turned off, it stopped with `helper_failed` and could not be woken remotely.** The app now wakes the monitor before sending the screen and waits until it is on. It keeps the monitor from turning off by itself while someone is viewing.
2. **At 2Mbps the delay reached 1.7 seconds.** It now pauses by backlog time instead of the number of queued frames, and the key frame sent every 10 seconds was removed.
3. **After reinstalling the app, the permission switch looked on but had no effect.** Turning the switch off and on did not help. The signature is adhoc, so when the app changes the old permission no longer matches. The installer deletes only the old permission records of krill Screen, so allowing it again in the permission window is enough. If you reinstall with the screen on, the permission window does not appear by itself. Run `screen off`, and a few seconds later `screen on`.
4. The setting name reported by `screen status` was matched to "Screen & System Audio Recording" in macOS 26.

## Limits

- **Both permissions have to be allowed again after every update that changes the app.** To be reviewed when using a Developer ID signature.
- **CapsLock cannot switch between Korean and English.** Ctrl+Space worked 8 of 9 times. Why it failed once is unknown. S2 decides which key the screen tab sends.
- At 2Mbps with a round trip of 150ms or more and large frames, the delay can slightly exceed 1 second (p95 about 1.0–1.2 seconds in simulation).
- With a round trip of 200ms and the decoder holding 2–3 frames, the simulation dropped to 13–32 frames per second.
- If someone at that computer turns the monitor off while it is being viewed, it turns on again.
- Opening the screen may release modifier keys or mouse buttons that a person at that computer is holding.

## Where to see why the app ended

It is recorded in `~/Library/Application Support/krill/daemon/screen.log`. Screen contents, input and tokens are not written. Above 1MB it is emptied the next time the app starts, and uninstalling deletes it too.

## Not checked yet

- What is visible and what works on the lock screen
- Whether the daemon starts by itself after logging out and in again
- Speed over a wired connection

## To solve before S2

**Do not register a Mac daemon with krill.** Once registered, the server gives that Mac's new terminals to the daemon (`packages/server/src/terminals.ts`), but the Mac daemon handles only the screen and refuses. New terminals on that Mac could then not be opened from krill. For a daemon that does not handle terminals, the server has to open new terminals in orca.

Screen input has no message to request a key frame. `device-stream.ts` in `apps/web` and `devices.ts` on the server discard until the next key frame when they fall behind, but there are no periodic key frames, so using them as they are would keep the screen from coming back.
