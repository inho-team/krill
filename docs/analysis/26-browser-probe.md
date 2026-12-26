# krill browser stage 0 trial results (interim)

- Date: 2026-12-19
- Design: [krill browser design](../superpowers/specs/2026-12-19-krill-browser-design.md), plan: [stage 0 trial plan](../superpowers/plans/2026-12-19-krill-browser-0-probe.md)
- Environment: macOS (Apple Silicon), Electron 45.8.2. The trial code is `spikes/browser-probe/` (not used in the product)
- Status: real Google sign-in and telling Codex sessions apart remain. By the user's decision (2026-12-19), Google sign-in is checked before stage 3 and stage 1 starts first

## Results

| Item | Verdict | Measured or observed | Effect on the design |
| --- | --- | --- | --- |
| 1. Hidden pages | Passed | With no window attached, or in a window that is not shown, only reading and capture work and screen streaming gives 0 frames. In a window shown as transparent, clicking, reading, capture and streaming all work. Input values and clicks survive closing the original window and moving to a hidden one. Closing ends the renderer | Attach unseen pages to a transparent window |
| 2. Reading pages | Passed | Clicked each of these exactly once: same-origin and cross-origin iframes, shadow DOM, buttons with the same name, off-screen buttons. Told apart identical node numbers in different frames. Read 1,000 buttons in a median of 71ms. Changed documents and vanished elements give `stale_ref` | Build it with standard CDP |
| 3. Sign-in | Partly confirmed | Table below | Real Google sign-in must be checked |
| 4. Memory | Measured | Two measurements with 0, 1 and 4 spaces gave 304, 387, 642MB and 226, 446, 712MB. About 85–90MB for each added space. This is for simple pages, and shared memory may be counted more than once | Keep the limit of 4 and measure again with real sites in stage 1 |
| 5. Read-only `evaluate` | Passed | Rejected 7 kinds of code without leaving a trace: timers, input listeners, `fetch`, title changes, storage, clicks, global variables. Allowed 6 kinds of ordinary reads | Keep `evaluate` |
| 6. Telling sessions apart | Partly confirmed | The shell of a structured Claude session has `ORCA_AGENT_SESSION_ID`. In the orca source this value is the orca session id. It was not compared with the id krill knows. Codex could not be run because of its usage limit | Keep the design of showing the ticket or name when it is not found |
| Cookie encryption | Blocked after reinstall | With the fuse off, cookie values stay on disk in plain text; with it on, they do not (both the fake and the real keychain). Restarting the same app can read them. **With the real keychain, after the app was re-signed adhoc, reading cookies did not finish for more than 75 seconds.** It seems to have been waiting for a macOS confirmation window, but the window was not seen directly | Decide the method with the user before saving my sign-ins to disk. In stage 1 they stay in memory only |

A click sent before the first paint disappears without an error. After opening a page, capture it once to make it paint, and then send input.

## Confirmed about sign-in

| Check | Result |
| --- | --- |
| Google email step (nonexistent account) | With the default User-Agent, one without the app name, and with a debugger attached, all showed "Couldn't find your account" without a rejection screen |
| "Sign in with Google" popup (Notion) | The popup opens the Google sign-in screen and keeps its link to the original window (`opener`) |
| GitHub, Naver, Kakao | Opened up to the password field |
| Copying a sign-in (fake site) | The attributes of 3 cookies and `localStorage` were copied identically, and nothing from other sites was copied |

This used a nonexistent account, so it is not evidence that Google does not reject a real one.

## Remaining checks

1. Real Google sign-in (including two-step verification and "Sign in with Google") and whether a copied sign-in lasts. The user does this in person.
2. Whether the hang with the real keychain was caused by the confirmation window, and whether the sign-in continues once allowed. To be looked at when deciding how to save sign-ins.
3. The session variable in the Codex shell (after 2026-12-22 because of the usage limit), and comparing its value with the krill session id.
