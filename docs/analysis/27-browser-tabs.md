# krill browser stage 1 (tabs and spaces) results

- Date: 2026-12-19
- Design: [krill browser design](../superpowers/specs/2026-12-19-krill-browser-design.md), plan: [stage 1 plan](../superpowers/plans/2026-12-19-krill-browser-1-tabs.md)
- Environment: macOS (Apple Silicon), Electron 45.8.2, temporary data folder

## Completion criteria

| Criterion | Result | How it was checked |
| --- | --- | --- |
| I can use the web in my tabs | Yes | In the built app, `⌘⇧B` menu command → enter an address → the page is placed exactly at its spot on the screen. `example.com` was opened and also checked by eye |
| A test space survives closing the window | Yes | After the window was closed, the values in the page were unchanged in the same process |
| Closing a space ends its page process | Yes | Checked by process number. The transparent window is hidden and reused (document 37) |

## Also confirmed

- Cookies and `localStorage` do not mix between spaces. Pages have no krill or Node features.
- The krill port is blocked for navigation, redirects, `fetch` and new windows.
- A new window becomes a tab that keeps its link to the original window (`opener`); if it closes itself, the tab disappears too.
- Registered phones have neither the list of my tabs nor a route to them.
- In my tabs a new window opens only within 5 seconds of a press, one per press. There is no indicator yet that a new window was blocked.
- Permissions are asked per site and kind (camera, microphone and so on) and remembered until krill quits. Opening other apps is asked every time.
- Downloaded files keep the downloaded-from-the-internet mark so that macOS checks them.
- `⌘R` reloads only the browser tab being viewed. `⌘⇧R` reloads the whole krill screen.
- When a menu opens the page changes to a still image, and it returns when the menu closes.

## Memory

One Wikipedia article was opened in each agent space, and the working sets of all app processes were added up (measured once). 669MB with 0 spaces and 1,128MB with 4, or about 115MB per space. The value for 1 space (672MB) does not fit the others and is not used. Shared memory may be counted more than once. The limit of 4 stays.

## Fixed along the way

Quitting the app with a window open could hang. The code before the browser was added did the same. The cause was that the second quit request was ignored when the server closed very quickly.

## Current limits

- My sign-ins disappear when krill quits. How to save them is decided before stage 3.
- Real Google sign-in was not checked.
- There is no search from the address bar, full screen for pages, or context menu.
- Sites that sign in with a client certificate cannot be used. Electron is prevented from automatically offering the first certificate.
- Things that can be checked only in a visible window (focus when pressing `⌘⇧B` while viewing a page, stopping repeated alert windows) could not be tested.
- Agent spaces can be opened only from tests. The command and screen, unloading after 30 minutes idle, and the "Interrupted" list are built in stage 2.
