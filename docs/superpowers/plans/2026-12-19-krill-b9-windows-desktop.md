# krill B9 Windows desktop implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install the krill app on a Windows PC, attach to krill on the local Mac and use it with the same desktop screen as the Mac window.

**Architecture:** `apps/desktop` gains a remote mode. On Windows (or with `KRILL_REMOTE=1`) it does not start a server; at first it shows a connection screen asking for the external address of krill on the local Mac (`https://<mac>.ts.net:47843`), then opens that address in the window. Registration is one-time code pairing (device cookie) as on phones. For notifications, the server sends `alert` over WebSocket and the remote window shows them with Electron `Notification` (Windows toast).

**Tech Stack:** Electron 45, electron-builder 26(win zip·nsis x64), Playwright `_electron`, GitHub Actions `windows-latest`.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` section 3 ("the krill server runs on the local Mac", user decision), section 5 structure, section 6.2 authentication (external access needs device registration), section 7 later bundle "krill desktop for Windows".

## Calls (made without asking the user)

1. The Windows app is a remote window with no server inside — it follows the "server on the local Mac" decision of design section 3 and the external authentication of section 6.2 — if a server on Windows is decided later, only the remote mode branch is thrown away.
2. The same `apps/desktop` code chooses the mode by platform (win32 → remote, otherwise the embedded server). `KRILL_REMOTE=1` tests remote mode on a Mac too.
3. Only `https://` connection addresses are accepted. For tests, only `http://127.0.0.1` and `http://localhost` are exceptions. If the user writes something like `host:47843`, `https://` is added.
4. Closing the window hides it and leaves the app in the tray (the screen must stay alive to receive notifications). Quitting is from the tray or menu.
5. The title of the pairing screen changes to "Add this computer" on the remote desktop.
6. Notification text is made in the screen language (the server sends only the structure). It is not shown when the window is in front.
7. Packaging is an unsigned zip and nsis (x64). The icon is `build/icon.png` (256). CI gains a Windows job that builds and tests.
8. caffeinate (keeping the Mac awake) and the tray device list are left out in remote mode.

## Global Constraints

- Code comments, documents and commits in Korean. No personal paths, device names or tokens in commits or logs.
- Commit after `pnpm check` passes.

## Review Focus

- The stored address is off or wrong → it must be possible to go back to the connection screen instead of the web app's not-connected screen (no service worker) or an Electron error page (menu "Change krill server…").
- The remote window navigates out of the krill origin → blocked, and outside links open in the default browser.
- What preload gives the remote origin → only receiving commands, showing notifications and the version. There is no session token.
- Address input on the connection screen → a wrong value is not stored and the reason is shown.
- Notifications after the window is closed → the hidden window keeps receiving and showing them.

---

### Task 1: alert relay (server → screen)

- protocol `messages.ts`: `{ v: 1; type: 'alert'; alert: Alert }`.
- server `alerts.ts`: an `'alert'` event for every alert sent by `Alerter`. `ws.ts` sends it to every connection.
- web `store.ts`: `onAlert(cb): () => void`. `main.tsx`: if `window.krill?.notify` exists, it is called with `alertText(lang, a)`.
- Tests: whether alert comes over ws (server), whether the store calls the callback (web).

### Task 2: remote mode main, preload, connection screen

- `src/remote.ts`: `normalizeServerUrl(input): {url} | {error}`, `loadRemote(file)`, `saveRemote(file, url)`, `isRemoteMode(platform, env)`.
- `assets/connect.html` + `src/connect-preload.ts`: address input, storing over IPC `krill:connect`.
- `main.ts`: in remote mode, the connection screen or the stored address without a server. "Change krill server…" in the menu and tray. Closing hides. `notify` IPC → `desktopAlerts`.
- preload: `remote: true`, `notify(title, body, tag)`, no sessionToken.
- Tests: unit tests of `remote.ts`, an Electron test (start in remote mode, connection screen → store the address → pairing screen of the test server → enter the code → header).

### Task 3: packaging and CI

- `electron-builder.yml` win: zip and nsis x64, `build/icon.png`. `dist:win` script.
- `.github/workflows/ci.yml`: `windows` job — install, build web and desktop, remote mode tests, `electron-builder --win zip --x64 --publish never`, upload artifacts.

### Task 4: check

- `docs/analysis/20-b9-windows-desktop.md`, README line. Results of the CI Windows job.
