# S2 screen tab (remote desktop) check results

- Date: 2026-12-20
- Design: [screen module design](../superpowers/specs/2026-12-19-krill-screen-design.md), plan: [S2 plan](../superpowers/plans/2026-12-20-krill-screen-s2.md), previous stage: [S1 results](38-s1-screen.md)
- Environment: the remote Mac (Apple Silicon, 4K monitor, Wi-Fi) was viewed and controlled from a test krill app started separately on the local Mac. The installed app and its data were not used.

## What was built

- **Screen tab:** opened with "Screen · device name" in the new tab menu. On a phone, with + on the worktree.
- **Screen viewing in settings:** turned on and off in Settings > Daemons · remote. When turning it on, it confirms once what becomes accessible, and if a permission is missing it says what to allow.
- **Screen-only daemon:** even with a Mac daemon registered, new terminals open in orca. The problem left from S1 is solved, so a Mac can now be registered.

## Confirmed

| Check | Criterion | Result |
| --- | --- | --- |
| Moving screen (60fps test window, three times for 10 seconds) | At least 30 frames per second | Passed. 57.2, 57.9 and 57.8 frames. 119ms at most between frames |
| Key → screen (16 times) | Median 0.15 seconds or less | Passed. Median 85ms, maximum 203ms. One gave no value. In a separate count of 60 presses, all 60 arrived |
| Replacing the S1 daemon with "Update daemon" | Both permissions kept | Passed. 5.3 seconds, and both stayed allowed |
| Turning on in settings and opening the tab | Opens | Passed. 1.4 seconds to the first screen |
| Turning off while viewing | Cut at once with the reason shown | Passed. 0.1 seconds. When turned on again, the tab resumes by itself |
| New terminal | Opens in orca | Passed. No new agent was started |
| Cmd+W, T, R, comma and Cmd+Shift+B, R in the desktop app | Go to the remote Mac | Passed. The krill menu did not react, so no code to block the menu was added |
| English and Korean input, Cmd+A, C, V, S, dragging, double click, right click, wheel | Work | Passed. Pressing V three times while holding Cmd pastes three times |
| Daemon does not answer for 18 seconds | Says so within 12 seconds and resumes by itself | Passed. "Reconnecting" appeared at about 12 seconds, and it resumed about 1 second after the daemon returned |
| SIGKILL of the screen app while viewing | Resumes | Passed. 0.8 seconds, measured from when the terminal that sent the command answered. The real freeze may be longer |
| Window loses focus while holding Shift | Shift does not stay down | Passed |
| Viewing together with a phone-size browser | Both can see | Passed. The local Mac keeps 57 frames per second, and it continues when the phone is closed |

Instead of turning off Wi-Fi, the daemon was paused to create a silent disconnect, because turning off Wi-Fi would also cut other work on the local Mac. The phone was a phone-size Chrome, not a real device.

## Switching between Korean and English

| Method | Times it worked |
| --- | --- |
| Korean/English button in the toolbar | 37/40. Once it switched late and only the first character came out in English |
| CapsLock (simulated key event) | 10/10 |
| Ctrl+Space, held 120ms | 8/10 |
| Ctrl+Space, held 90ms | 19/20 |
| Ctrl+Space, held 40ms | 29/40 |
| Ctrl+Space, released immediately | 11/30 |

On the local Mac, its own macOS takes Ctrl+Space and Cmd+Tab first, so they do not reach krill. On the local Mac, use the Korean/English button or CapsLock, and switch apps with the button. Ctrl+Space is for viewing from other operating systems, and it is missed more often the faster it is released. Why is unknown. A person has to try the real CapsLock key.

## Limits and not checked yet

- If a macro app types Cmd combinations by only adding the Cmd flag without key events, there is no signal that the letter key was released. It stays pressed on the remote Mac until the pane loses focus.
- On a phone held upright, the screen fits the width and looks small. There is no zoom.
- A real phone, the lock screen, after logging in to the remote Mac again, wired speed

## Checked again on the remote Mac on 2026-12-22

The installed Krill was placed in front and text was typed into a temporary AppKit document on the remote Mac. After pressing the Korean/English button, the R key was sent. It counted as a success only when the input source changed once and the first character came in the right language. 20 tries typing 15ms after the button, 29 at 240ms and 20 at 320ms all succeeded. When the window was covered, typing stopped and the measurement continued after bringing it back to the front.

When Ctrl was pressed and released separately, one press sometimes changed the input source twice. The Korean/English button puts the Ctrl flag on the Space press and releases right away. Keys that arrive within 210ms after switching are held in order. If the window loses focus, waiting input is cancelled. This does not receive a completion signal from the remote input method, so the switching time may differ in other environments.

During a drag, the release of the capture sometimes came before the last movement. When the capture is lost, it waits up to 100ms for the button release event. It sends the end coordinates of the drag first and the button release 40ms later. If the next click comes, it releases before it. Dragging 610px along one line in 10 steps selected all 95 characters in 10 of 10 tries at both 3.5ms and 40ms per step. When a separate background automation tool was tidying tabs, 89 characters were selected in some cases. That value is not included in the foreground test.
