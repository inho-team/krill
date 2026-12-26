# B1c mobile screens, external access and phone-size terminal implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone browser attaches to krill through a Tailscale address (device registration with a one-time code) and uses the session list, terminals (phone size) and agent tabs, and the desktop can see the phone-size state and undo it.

**Architecture:** Beside the current local port (session token), the krill server opens one more port only for external access (device cookie), and `tailscale serve` publishes that port over https. Phone size is done by the krill server calling orca `terminal.resizeForClient` (`mobile-fit`/`restore`), and after the phone leaves the server restores with a timer according to the settings. At a width of 640 or less the web UI uses the mobile layout (tab screens and session screen).

**Tech Stack:** existing (Hono, ws, node:sqlite, React 19, xterm 6, Playwright) + `qrcode` (generating QR SVG, MIT).

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (5.3, 6.2, 6.4, B1 mobile in section 7), mockup `docs/analysis/01-design-mockup.md` sections 5.0, 5.2, 5.3, 5.6 and 5.8, B0 observations `docs/analysis/10-b0-orca-connection.md` section 3.

## Global Constraints

- The krill window on the local Mac has no authentication (local port, session token). Only the external port requires a device token (httpOnly, Secure, SameSite=Strict cookie `krill_device`) (design 6.2).
- External exposure is turned on and off in settings. When off, the external port is not opened. The external port too binds only to `127.0.0.1`, with only `tailscale serve` in front of it.
- `tailscale serve` adds and removes only the https port `47843` dedicated to krill. Other serve entries (443, 8443 and so on) are not touched.
- Device registration code: one-time, 8 characters (uppercase letters and digits without confusable ones), valid for 5 minutes. The token is 32 random bytes, and only its SHA-256 is stored in the DB. Codes and tokens are not left in logs, screenshots or commits.
- Phone size: when a phone screen looks at a terminal, `mobile-fit` (phone cols and rows); when it leaves, the default is "restore after 5 minutes" (with a setting to "Keep phone size"), and a `Restore` button on the desktop. Restoring is called by the krill server (B0: orca does not restore automatically).
- Phone output is the same JSON subscription relay as the desktop (design 6.4). The orca phone binary subscription is not used.
- Mobile screen size of the mockup 390×844, touch targets 44 or larger (mockup 5.0).
- The screen does not know orca formats. Unknown orca responses are raised as errors with the method name.

## Review Focus

- **Input refused while in phone size:** during phone size, orca passes the input right to the phone client (B0; some runs gave the opposite result). Input must get through whichever screen is typed on, phone or desktop → Task 2 conformance `input is accepted while phone-fit`, Task 3 `retries input with the other client type when rejected`.
- **Missing or duplicate restore after the phone leaves:** if there are two phone screens, or one leaves and comes back, the timer must be cancelled, and terminals in phone size must be restored when the server shuts down → Task 3 `restores after delay when last phone leaves`, `phone returning cancels restore`, `close restores phone-fit terminals`.
- **Bypassing authentication on the external port:** it must not be possible to get into the API or WebSocket on the external port with a session token (query or Bearer) or a forged Origin. The cookie of a revoked device is refused at once → Task 4 `external port rejects session token`, `revoked device is rejected`, `ws on external port needs device cookie and same origin`.
- **Code reuse and guessing:** a used code cannot be used again, and 5 wrong codes discard that code → Task 4 `code is single use`, `code dies after 5 wrong tries`.
- **Desktop in a narrow window:** shrinking the desktop window to 640 or less gives the mobile layout, but phone size (`mobile-fit`) is not applied (phone size only on external devices) → Task 5 `narrow desktop window uses mobile layout without phone fit`.

---

### Task 1: protocol — phone size and external access messages

**Files:** Modify `packages/protocol/src/terminal.ts`, Create `packages/protocol/src/remote.ts`, Modify `src/index.ts`; Test `packages/protocol/test/remote.test.ts`

**Interfaces — Produces:**
- Optional field `phone?: true` on `terminal.attach` (a phone screen attaches → the server fits to phone size). The existing `cols`/`rows` are the phone size.
- Screen → server `terminal.restore {hostId, terminalId}` (the desktop Restore button).
- Server → screen `terminal.fit {hostId, terminalId, mode: 'phone' | 'desktop', cols?, rows?, restoreAt?: number}`.
- `remote.ts`: `RemoteStatus = {enabled, url?: string, port?: number, tailscale: 'ok' | 'missing' | 'error', error?: string, keepPhoneSize: boolean, restoreMinutes: number}`, `PairCode = {code, expiresAt, url}`, `DeviceSummary = {id, name, createdAt, lastSeenAt?}`, zod `RemoteSettingsPatch {enabled?, keepPhoneSize?, restoreMinutes?: 1..120}`, `ClaimRequest {code: /^[A-Z2-9]{8}$/, name: 1..60}`, server → screen (local) `devices.changed {devices}`. For external screens, the HTTP response `whoami {kind: 'local' | 'device', deviceName?}`.

- [ ] **Step 1: Tests** `parses phone attach and restore`, `rejects bad claim code`, `remote patch bounds restore minutes`.
- [ ] **Step 2: Confirm they fail → Step 3: Implement → Step 4: Pass** — `pnpm --filter @krill/protocol test`.
- [ ] **Step 5: Commit** — `feat(protocol): phone size and external access messages`

### Task 2: orca-client — phone size calls and conformance

**Files:** Modify `packages/orca-client/src/listing.ts`, `src/index.ts`; Test `test/listing.test.ts` (if present), `conformance/phone.conformance.test.ts`

**Interfaces — Produces:**
- `resizeForClient(conn, handle, clientId, size: {cols, rows} | 'restore'): Promise<{mode: string; cols?: number; rows?: number}>` — `terminal.resizeForClient {terminal, mode: 'mobile-fit'|'restore', cols?, rows?, clientId}`. The response shape follows B0's `ResizeShape`, and a different one is `UnexpectedOrcaResponse`.
- `sendInput(conn, handle, text, client: {id, type: 'desktop' | 'mobile'})` — the current `clientId` argument is changed to a client object (callers in Task 3).
- The subscription frame `fit-override-changed {mode, cols, rows}` is raised as `onFit?(fit)` of the terminal stream sink (check what happens now for an unknown frame, and if it was being dropped silently, handle just this frame explicitly).

- [ ] **Step 1: Unit tests** `resize sends mobile-fit with client id`, `restore sends restore mode`, `unexpected resize reply raises with method`.
- [ ] **Step 2: Conformance tests** (only test worktrees and terminals): `phone-fit shrinks then restore returns previous size` (checked by the fit frame of a desktop subscription or cols in the response), `input is accepted while phone-fit` (phone client → once more with the desktop client if refused; one of the two must accept to pass; prints which side accepted).
- [ ] **Step 3: Implement → pass** — `pnpm --filter @krill/orca-client test`, `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance phone` on three devices.
- [ ] **Step 4: Commit** — `feat(orca-client): phone size request and input by client type`

### Task 3: server — managing phone size

**Files:** Create `packages/server/src/phone-fit.ts`; Modify `src/ws.ts`, `src/terminal-relay.ts` (passing on fit frames if needed), `src/index.ts`, `src/store.ts` (setting keys); Test `test/phone-fit.test.ts`, `test/ws.test.ts`

**Interfaces — Produces:**
- `PhoneFit` class: `attach(viewer, hostId, terminalId, size)` (phone screen → `mobile-fit`, only the size is updated if already in phone size), `detach(viewer, …)` (when the last phone screen leaves, `restore` after `restoreMinutes` unless `keepPhoneSize`), `restore(hostId, terminalId)` (immediately), `inputClient(hostId, terminalId): {id, type}` (`{id: 'krill-phone', type: 'mobile'}` while in phone size, otherwise `{id: 'krill-desktop', type: 'desktop'}`), `closeAll()` (restores all phone-size terminals when the server shuts down), event `fit(hostId, terminalId, {mode, cols?, rows?, restoreAt?})` → `terminal.fit` to every screen.
- ws: if `terminal.attach` has `phone`, `phoneFit.attach` after the relay attach. Input goes through `phoneFit.inputClient`, and on `input_rejected` is sent once more with the other type. Handles `terminal.restore`. When a socket closes, all phone attaches of that screen are detached.
- The settings (`keepPhoneSize` default false, `restoreMinutes` default 5) are read from the settings table of the store (the same table as Task 4).

- [ ] **Step 1: Tests** `phone attach calls mobile-fit with phone size`, `restores after delay when last phone leaves` (fake timer, 5 minutes), `phone returning cancels restore`, `keep phone size skips restore`, `desktop restore button restores now and broadcasts desktop fit`, `input uses mobile client while phone-fit`, `retries input with the other client type when rejected`, `close restores phone-fit terminals`.
- [ ] **Step 2: Fail → implement → pass** — `pnpm --filter @krill/server test`.
- [ ] **Step 3: Commit** — `feat(server): phone size fitting, restoring and the input path`

### Task 4: server — external access (device registration, external port, Tailscale)

**Files:** Create `packages/server/src/remote.ts` (settings, codes, devices), `src/tailscale.ts`, `src/external.ts` (external app and listener); Modify `src/store.ts` (tables `devices` and `settings`), `src/http.ts` (more local API), `src/ws.ts` (injecting the authentication method), `src/index.ts`; Test `test/remote.test.ts`, `test/external.test.ts`, `test/tailscale.test.ts`

**Interfaces — Produces:**
- Local API (session token): `GET /api/v1/remote` → `RemoteStatus`, `PATCH /api/v1/remote` `RemoteSettingsPatch` (changing enabled turns the external listener and tailscale serve on and off), `POST /api/v1/remote/code` → `PairCode` (url = `<tailscale https url>/pair?code=…`), `GET /api/v1/devices`, `DELETE /api/v1/devices/:id` (also closes the open WebSockets of that device).
- External port (default 47801, 127.0.0.1): `POST /api/v1/pair` `ClaimRequest` → issues a cookie (code checked, one-time), `GET /api/v1/whoami`; the rest of `/api/*` and `/api/v1/ws` require a device cookie (session tokens ignored), and the WebSocket Origin allows only the external https address. Web files (`webRoot`) are served without authentication (the `/pair` screen before login).
- `Tailscale` wrapper (runner injected): `status(): {ok, dnsName?}` (`Self.DNSName` of `tailscale status --json`), `serve(port)` (`tailscale serve --bg --https=47843 http://127.0.0.1:<port>`), `unserve()` (`tailscale serve --https=47843 off`). The CLI path is `/usr/local/bin/tailscale`, then `/Applications/Tailscale.app/Contents/MacOS/Tailscale`, and `missing` if neither exists.
- At startup, if settings.enabled, external access is opened again.

- [ ] **Step 1: Tests** `code is single use`, `code expires after 5 minutes`, `code dies after 5 wrong tries`, `claim sets httpOnly secure cookie and stores only hash`, `external port rejects session token`, `revoked device is rejected` (reusing the cookie gives 401, open ws closed), `ws on external port needs device cookie and same origin`, `enable runs tailscale serve on 47843 only`, `disable runs serve off`, `missing tailscale reports missing and keeps local working`.
- [ ] **Step 2: Fail → implement → pass** — `pnpm --filter @krill/server test`.
- [ ] **Step 3: Commit** — `feat(server): external access and device registration`

### Task 5: web — mobile layout, phone registration, desktop settings

**Files:** Create `apps/web/src/mobile/MobileApp.tsx`, `mobile/SpacesScreen.tsx`, `mobile/SessionScreen.tsx`, `mobile/NewTabSheet.tsx`, `mobile/ShortcutKeys.tsx`, `mobile/PairScreen.tsx`, `chrome/RemoteDialog.tsx`; Modify `src/main.tsx` (choosing the layout by width, `/pair` route), `src/api/client.ts` (cookie authentication and same-origin ws when external), `src/api/store.ts` (`phone` option of `connectPane`, `terminal.fit` state, remote and devices API), `src/terminal/TerminalPane.tsx` (phone size bar and Restore), `src/agent/*` (mobile variant: no avatar, bubble r14 82%, approval button h44), `src/i18n/en.ts` and `ko.ts`, `package.json` (`qrcode`); Test `test/mobile.test.tsx`, `test/remote-dialog.test.tsx`, `test/store-phone.test.ts`

**Interfaces — Consumes:** messages of Task 1, API of Task 4.

- Layout: `matchMedia('(max-width: 640px)')`. Terminals attach with `phone: true` only on an external device (`whoami.kind === 'device'`) in the mobile layout.
- Tab screens (5.0.1): title `Spaces`; the body is device → repository card (5.6) → terminal and agent session rows under worktree rows. At the top, a group of agents that need help or are in progress. Bottom tabs `Teams`, `Tickets` (next bundle, a notice when pressed) and `Spaces` (active). Settings button → only language and the keep phone size setting.
- Session screen (5.0.2): a 2-line header (back, title, subtitle `device / worktree`, ⋮), tab row (open tabs, state dots), `+` → new tab sheet (5.8: Terminal, Start agent, Attach). Above the terminal body `Phone size · restores N min after you leave` (muted), below it a row of shortcut keys (`esc ctrl alt tab ↑ ↓ ⏎`; ctrl applies Ctrl to the next character once). The agent body has the dimensions of 5.3.
- Phone registration screen `/pair?code=`: the code (filled in) and an input for this device's name → `POST /api/v1/pair` → into the app. Opened externally without a cookie, it goes to this screen.
- Desktop settings (header ⚙) → `RemoteDialog`: turn external access on/off, Tailscale state and address, `Add phone` (QR + code + time left), list of registered devices and revoking, keep phone size / minutes to restore. Other settings items are "next bundle".
- Desktop terminal: if `terminal.fit` mode is `phone`, a bar above the pane `Phone size 40×20` + a `Restore` button.

- [ ] **Step 1: Tests** store: `phone pane attaches with phone flag and phone size`, `fit message updates pane fit state`, `narrow desktop window uses mobile layout without phone fit`. Screens: `spaces screen lists worktrees with sessions`, `session screen tab strip switches tabs`, `shortcut keys send escape and ctrl sequences`, `pair screen claims code and enters app`, `remote dialog shows qr and revokes device`, `desktop pane shows restore when phone-fit`.
- [ ] **Step 2: Fail → implement → pass** — `pnpm --filter @krill/web test`, `pnpm check`.
- [ ] **Step 3: Commit** — `feat(web): mobile screens, phone registration, external access settings`

### Task 6: real-use check, e2e, result document

**Files:** Create `apps/web/e2e/mobile.spec.ts`, `docs/analysis/13-b1c-mobile-remote.md`; Modify `apps/web/e2e/real-server.ts` (external port, fake tailscale), `docs/analysis/README.md`, `README.md` (how to connect a phone)

- e2e (390×844, external port of the real server + test worktree in orca on the device, tailscale is a fake runner): `phone pairs with code`, `phone opens scratch terminal at phone size` (`stty size` is the phone size), `leaving restores after delay` (short restoreMinutes for the test: a `restoreSeconds` test option in the server settings), `desktop restore button restores`, `phone agent tab answers` (when KRILL_E2E_AGENT=1).
- Mockup comparison (390×844): bottom tabs y 762–828, heights of the session header and shortcut key row, bubble r14.
- Check on a real phone: open the Tailscale address of the local Mac in Safari on the iOS simulator and check registration, terminal and agent (in place of the user's device, memory rule). The real Tailscale serve is turned on only for this and turned off at the end.
- Reinstall in /Applications after `pnpm --filter @krill/desktop dist` (check if it is running).
- Result document: phone size conformance per device (which client accepted the input), e2e, mockup comparison, remaining risks, calls made.

- [ ] **Step 1** e2e on three devices (terminal only on the Windows host), simulator check.
- [ ] **Step 2** Result document and README.
- [ ] **Step 3: Commit** — `test(web): mobile and external access e2e`, `docs(b1c): results of the real-use check of mobile and external access`
