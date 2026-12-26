# B9 Windows desktop check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b9-windows-desktop.md](../superpowers/plans/2026-12-19-krill-b9-windows-desktop.md)
- Branch: `b9-windows`

## What was built

- **Remote mode**: on Windows the krill app does not contain a server; it is a window that connects to krill on the local Mac (design section 3, "the server is on the local Mac"). It is the same `apps/desktop` code, in remote mode on win32 or with `KRILL_REMOTE=1`.
- **Connect screen**: on first start it asks for the remote access address of krill on the local Mac (the `https://<mac>.ts.net:47843` shown in Settings → Daemons · remote). If you enter something like `host:47843`, `https://` is added; anything other than https is rejected (except localhost for tests). If the address cannot be reached, it returns to this screen and shows why. "Change krill Server…" in the menu and tray opens it again.
- **Registration**: pairing with a one-time code, the same as a phone (device cookie). In the remote window it is called "Add this computer". The screen uses the same desktop layout as the Mac window.
- **Notifications**: the notifier on the server sends `alert` over WebSocket, and the remote window shows a Windows toast in the language of that screen (not when the window is in front). Closing the window hides it; it stays in the tray and keeps receiving.
- **preload boundary**: the remote window is not given the session token or sleep prevention. The connect screen (a file inside the app) is given only saving the address. Notification IPC is accepted only from the saved krill address.
- **Installer**: zip and nsis with electron-builder (x64, unsigned). The tray uses the colored mark (`assets/tray.png`) and the app icon is `build/icon.png`.
- **CI**: the `windows-latest` job builds the web and desktop packages, runs the remote mode tests, then builds and uploads the installer (kept for 14 days).

## Left out

| Item | Reason |
| --- | --- |
| A krill server on Windows | Design decision (the server is on the local Mac) |
| Code signing, automatic updates | There is no signing certificate (macOS is adhoc too) |
| Going to the session when a notification is pressed | Next bundle, as with web push |
| Windows terminal daemon | The `d0-daemon` work in another session |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` (Mac) | Passed (protocol 30, orca-client 67, server 146, web 207, desktop 14) |
| Remote mode Electron tests (Mac, `KRILL_REMOTE=1`) | 3 passed: connect screen → non-https address rejected → address of the test server (fake orca) → "Add this computer" → register with a code → desktop header. Server alert → OS notification. Closing the window → hidden, and restarting connects straight to the saved address |
| CI Windows job (`windows-latest`) | The same remote mode tests, 7 passed; built the installers `krill-0.1.0-win-x64.zip` and `krill-0.1.0-win-x64.exe` |

## Fixed after measuring

- The script that bundles the orca connector treated an entry point given as an absolute Windows path (`D:\…`) as an external package and produced an empty bundle. It now skips entry points and absolute paths, and fails if anything could not be bundled.
- On Windows, `npx vitest` looked in the wrong path. CI uses `pnpm exec`.
- On Windows, helper processes of the previous app release the single instance lock late, so the restart test ended while waiting for a window. The test now waits for the previous process to exit.
- The OS language of this Mac is Korean, so the connect screen test got Korean text. The test now starts with `--lang=en-US`.

## Final review changes

The review found no blocking defects (Critical), 2 important ones (Important) and 5 minor ones.

| Finding | Action |
| --- | --- |
| The service worker is registered in the remote window too, so when krill on the local Mac is off, a cached screen appears and you cannot return to the connect screen | Fixed. The registration condition now covers the remote window (`shouldRegister` test) |
| The AUMID needed for Windows toasts was not set | Fixed. On Windows it is set to `dev.krill.desktop` (the same value as `appId` of the installer; a test checks that they match) |

Decision: no code was added to remove a service worker that is already registered. The remote window installer has never been released, so there is no registration to remove. If that is wrong, a PC that used a pre-release build shows the cached screen once, and "Change krill Server…" gets out of it.

### Minor items deferred

- The origin check for notification IPC uses `startsWith`. Top-level navigation is blocked by origin so it cannot be abused now, but comparing `URL.origin` is better.
- `REMOTE_CONNECT` and `REMOTE_GET` do not check the sender (exposed only to the connect screen).
- On Windows shutdown or logoff, `before-quit` does not arrive, so closing may be treated as hiding (needs `session-end` handling and a check on a real device).
- When a device is removed, the remote window keeps retrying after 4401 and stays as a dead screen (the same existing behavior as on phones; reloading shows the registration screen).
- Entering an address with a registration code drops the code, so it has to be typed again.

### Follow-up (the deferred minor items)

All five deferred items were fixed. For each, a failing test was written first.

- Notification IPC and connection failure handling compare the origin exactly with `URL.origin`.
- `REMOTE_CONNECT` and `REMOTE_GET` accept only requests from the connect screen inside the app.
- On Windows shutdown or logoff (`session-end`), closing the window is no longer turned into hiding. This was confirmed on the Mac by firing the event directly, not on a real Windows device.
- When a device is removed (4401), it does not reconnect; it reloads and shows the registration screen.
- Pasting a registration link keeps the code and fills it in on the registration screen.
