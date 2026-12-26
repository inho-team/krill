# S2 screen tab (server and web) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** View and operate the remote Mac's screen in a tab of krill on the local Mac, and turn the screen module on and off in settings.

**Architecture:** For each viewing screen, the krill server opens one connection to the daemon's `/v1/screen` and relays frames and input as they are. Sharing between several screens, dropping frames and measuring backlog are already done by the S1 daemon (`ScreenHub`). The web takes the H.264 player out of the emulator pane to share it, and adds the tab kind `screen`.

**Tech Stack:** TypeScript, Node 24, `ws`, hono, zod, React, WebCodecs, vitest, Playwright

**Spec:** `docs/superpowers/specs/2026-12-19-krill-screen-design.md` (sections 5~9), S1 results `docs/analysis/38-s1-screen.md`

## Global Constraints

- Work in the branch `screen-s2`. Pushing, merging, replacing `/Applications/krill.app` and registering the remote Mac in the krill in real use are **asked of the user each time.**
- The Swift app (`packages/screen-mac`) does not change. If even one byte changes, the two permissions on the remote Mac must be allowed again. If it really must change, stop and ask.
- Turning on and off is done only in the krill window on the local Mac. The phone shows only the state. The daemon stores and decides the on state.
- Video uses a different connection from terminals.
- `frames` of `ack` is the cumulative number of kinds 3 and 4 received on this connection minus the number still inside the decoder. The server does not make or change `ack`.
- There are no periodic keyframes. **The web and server do not pick frames to drop.** If the decoder breaks, connect again. A new connection always gets the config and a keyframe first.
- Close codes sent to the web: `4401` phone device revoked (existing), `4403` screen off, `4404` cannot be viewed (no daemon, registration revoked, no screen module), `1012` briefly disconnected. The first three are not retried.
- Do not change the behavior of the Windows terminal daemon and the emulator pane.
- Screen content, pressed keys, characters, tokens, device names, user names and tailnet addresses are not left in logs, results, commits or captures.
- Texts go in both files of `apps/web/src/i18n/{ko,en}.ts`. Korean uses the polite 해요 style as before.
- Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **The local Mac is closed and opened, or the Wi-Fi changes:** a frozen picture must not look normal, and it must attach again by itself → Tasks 4, 6
- **Cmd+W, Cmd+T or Ctrl+\` is pressed with focus on the screen:** it must go to the remote Mac, without closing a krill tab or opening a new terminal → Tasks 6, 8
- **A new terminal is opened on a screen-only Mac, or the orca app is off:** it must behave exactly as before the daemon was registered → Task 2
- **Going to another tab or app while holding a key:** no key must stay pressed on the remote Mac → Tasks 5, 6
- **The local Mac and a phone watch together and one drops silently:** the other must keep seeing it, and the keys of the dropped side must be released → Task 3

## Differences from the design

| Design section 5 | This plan | Reason |
| --- | --- | --- |
| The server shares the emulator pane's screen session (shared viewing, dropping frames, reconnecting) | The server only relays one daemon connection per screen | The S1 daemon already does that work. If the server shares again, `ack` is broken and backlog cannot be measured, and a way to ask for a keyframe after dropping would also have to be made |

Cost: when the local Mac and a phone watch together, the same video flows twice between the remote Mac and the local Mac (at most about 30Mbps).

## Passed on to S3

On the phone, only opening the tab to view it and pressing and dragging with one finger work. Two-finger zoom and pan, long press for right click, phone keyboard text input and quality adjustment are S3.

## File structure

| File | Responsibility |
| --- | --- |
| `packages/daemon/src/protocol.ts`, `connection.ts`, `daemon.ts` | Telling its role and screen state, turning on and off remotely |
| `packages/server/src/screen-ws.ts` (new) | Relays one web screen and one daemon screen connection |
| `packages/server/src/{daemon-links,daemon-connection,daemon-routes,terminals,hosts-service,ws}.ts` | Passing on the state, on/off API, where terminals go |
| `apps/web/src/device/h264-player.ts` (new) | The decoder taken out of `device-stream.ts` |
| `apps/web/src/screen/screen-stream.ts` (new) | One screen WS: playback, `ack`, checking that it is alive |
| `apps/web/src/screen/screen-input.ts` (new) | Key, pointer and wheel events → `ScreenInput` |
| `apps/web/src/screen/ScreenPane.tsx` (new) | Screen pane, toolbar, notices |
| `apps/web/src/settings/ScreenSwitch.tsx` (new) | On/off and permission guidance in settings |

---

### Task 1: The daemon tells its role and is turned on and off remotely

**Files:**
- Modify: `packages/daemon/src/{protocol,connection,daemon,main}.ts`
- Test: `packages/daemon/test/{screen-server,screen-only,main}.test.ts`

**Interfaces:**
- Produces(`@krill/daemon/protocol`):
  - `ScreenInfo = {enabled: boolean, permission?: {screen: boolean, input: boolean}}` (zod). `permission` is the last checked value
  - `terminals?: boolean` (sends `false` only when it does not handle terminals) and `screen?: ScreenInfo` (only with a screen module) in `hello`
  - New message `{type: 'screen', screen: ScreenInfo}`. Sent to every `/v1/ws` connection when the on state or permissions change. Also sent when changed with the `screen` command
  - `PUT /v1/screen`, body `{enabled: boolean}`, Bearer token. 200 `ScreenInfo`, 400 wrong body, 401 wrong token, 403 has Origin, 404 no screen module

- [ ] **Step 1: Write failing tests**

```ts
// screen-server.test.ts
test('hello tells the screen state, and turning it on remotely tells every connection', async () => {
  expect(hello).toMatchObject({ screen: { enabled: false } })
  expect((await put({ enabled: true })).status).toBe(200)
  expect(await next(a, 'screen')).toEqual({ type: 'screen', screen: { enabled: true } })
  expect(await next(b, 'screen')).toEqual({ type: 'screen', screen: { enabled: true } })
  // comes once more when FakeHelper reports permissions through hello
  expect(await next(a, 'screen')).toMatchObject({ screen: { permission: { screen: true, input: true } } })
})
test('turning off remotely starts closing viewed screens with 4403 before answering, and new connections get 403')
test('the turn-on request checks token, body, Origin and screen module') // 401, 400, 403, 404. In all four cases screen.json is unchanged
// screen-only.test.ts
test('a screen-only daemon sends terminals: false, and a terminal daemon sends nothing')
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/daemon test screen-server screen-only` → FAIL
- [ ] **Step 3: Implement.** `PUT` calls `syncScreen()` right after `ScreenSetting.set` (it does not wait for the 1-second check). Sending the same value again is also 200 and sends no notification. `Connection` takes a function that reads `{terminals, screen}`.
- [ ] **Step 4: Change the Mac installation guidance.** In `MAC_INSTALLED` (`main.ts`), delete the "do not register" sentence and replace it with the text below. The test at `main.test.ts:123` is matched to the new guidance too.

```
Installed and running. It starts by itself at every login.
If this is the first time, make a registration code with the command below and paste it into krill under Settings > Devices.
  ./runtime/node daemon.mjs pair
Screen viewing is off. Turn it on in krill under Settings > Devices, and if a permission prompt appears on this Mac, allow it.
```

- [ ] **Step 5: Confirm it passes and commit.** `pnpm --filter @krill/daemon test` → PASS. `daemon(screen): tell its role and turn on and off remotely`

### Task 2: Screen state on the server and where terminals go

**Files:**
- Modify: `packages/protocol/src/hosts.ts`, `packages/server/src/{daemon-connection,daemon-links,daemon-routes,hosts-service,terminals}.ts`, `packages/server/test/fake-daemon.ts`
- Test: `packages/server/test/{terminals,daemon-links,external}.test.ts`

**Interfaces:**
- Consumes: `hello`, the `screen` message and `PUT /v1/screen` of Task 1
- Produces:
  - `DaemonConnection.terminals: boolean` (default `true`), `DaemonConnection.screen: ScreenInfo | undefined`. Emits `'state'` when they change
  - `terminals?: false` and `screen?: {enabled: boolean, permission?: {screen: boolean, input: boolean}}` in `HostSummary.daemon`
  - `DaemonLinks.setScreen(hostId: string, enabled: boolean): Promise<void>`. Throws `ScreenFailed` on failure
  - `PUT /api/v1/hosts/:id/daemon/screen`, body `{enabled: boolean}` → `{ok: true}`. 400 `bad_request` for a wrong body, 400 `daemon_screen_failed` if the daemon cannot be reached. It is only in `mountDaemonRoutes`, so the phone-side listener does not have it
  - `fakeDaemon({platform?, terminals?, screen?})`

- [ ] **Step 1: Write failing tests**

```ts
// terminals.test.ts — fakeDaemon({ platform: 'darwin', terminals: false, screen: { enabled: false } })
test('orca creates new terminals on a device with a screen-only daemon', async () => {
  expect(await terminals.open(hostId, 'wt-1')).toBe('orca-handle')
  expect(daemon.got).toEqual([]) // did not send create
})
test('orca creates new terminals even if the screen-only daemon is disconnected') // attach once, receive hello, then disconnect
test('with only a screen-only daemon and orca off, gives the same error as without a daemon') // hosts.tree does not give an empty list
// daemon-links.test.ts
test('turning the screen on in the local window changes daemon.screen in the device state')
test('if the daemon cannot be reached, does not change the screen state and gives daemon_screen_failed')
// external.test.ts
test('a phone cannot turn the screen on or off') // PUT → 404, the daemon receives no request
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/server test terminals daemon-links external` → FAIL
- [ ] **Step 3: Implement.** `Terminals.open` and `HostsService.tree` take the daemon path only when `daemon && daemon.terminals`. So that this is right even just after the server starts and before hello arrives, `terminals: false` is stored in the registration document (`Link`) as `terminals: z.boolean().optional()` and read at startup.
- [ ] **Step 4: Add a test for the stored value.** `'orca creates new terminals on a screen-only device even if the daemon cannot be reached right after the server restarts'`
- [ ] **Step 5: Confirm it passes and commit.** `pnpm --filter @krill/server test && pnpm --filter @krill/protocol test` → PASS. `server(screen): tell the screen state, and open terminals of screen-only devices with orca`

### Task 3: Relaying the screen WebSocket

**Files:**
- Create: `packages/server/src/screen-ws.ts`, `packages/server/test/screen-ws.test.ts`
- Modify: `packages/server/src/{daemon-links,ws,index}.ts`, `packages/protocol/src/screen.ts`

**Interfaces:**
- Consumes: `ScreenInput`, `ScreenStatus`(`@krill/protocol`)
- Produces:
  - `SCREEN_CLOSE = {disabled: 4403, unavailable: 4404, retry: 1012} as const`
  - `DaemonLinks.openScreen(hostId: string): WebSocket | undefined`. Attaches to the daemon's `/v1/screen` (`handshakeTimeout` 10 seconds, `perMessageDeflate: false`). `undefined` without a registration. Revoking the registration also `terminate`s open ones
  - `screenSocket(ws: WebSocket, open: () => WebSocket | undefined, isRevoked: () => boolean, pingMs = 5000): void`
  - `/api/v1/screen-ws?host=<id>`. Authentication, Origin and phone revocation take the same path as `device-ws`

Rules:
- Daemon → web: text and binary are sent unchanged. On receiving a ping from the daemon, **the last state is sent again.** The browser cannot see pings, so this is how the web knows that everything up to the daemon is alive.
- Web → daemon: only what can be read as `ScreenInput` is sent. The rest, and input from before attaching to the daemon, is discarded and not logged.
- The server pings the web every `pingMs` and cuts it after two unanswered in a row. What the daemon measures reaches only the server, so without this the keys of a phone that vanished silently would stay pressed.
- When the web disconnects, the daemon connection is `terminate`d at once. The daemon releases pressed keys.
- Close codes: connection 403 or close 4403 → `4403`. No registration, connection 401 or 404, close 4401 → `4404`. The rest → `1012`. If the daemon's 4401 were passed on as is, a phone would think its own registration was revoked.

- [ ] **Step 1: Write failing tests.** Attach the `FakeLauncher` of S1 (`packages/daemon/test/fake-helper.ts`) to a real `startDaemon`.

```ts
test('frames and state reach the web, and input and ack reach the app and daemon')
test('when two screens watch together and one stops its ack, the other keeps receiving') // sends 60 frames, and the side that acks receives all 60
test('when one drops silently, release reaches the app and the other keeps receiving') // pingMs 50, a client that does not answer
test('sends the last state again at every ping of the daemon')
test('4403 when off, and 4403 when turned off while watching')
test('4404 without a daemon or with a revoked registration, 1012 when the daemon goes off')
test('revoking the phone device cuts with 4401, and later input does not reach the app')
test('401 without a token, 403 from another origin')
test('discards unknown input and does not log it') // the log does not have the characters sent
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/server test screen-ws` → FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm it passes.** `pnpm --filter @krill/server test` → PASS
- [ ] **Step 5: Change the "krill server" row in section 5 of the design document to this structure and commit.** `server(screen): relay one daemon connection per screen`

### Task 4: Taking out the player and the screen stream

**Files:**
- Create: `apps/web/src/device/h264-player.ts`, `apps/web/src/screen/screen-stream.ts`, `apps/web/test/screen-stream.test.ts`
- Modify: `apps/web/src/device/device-stream.ts`, `apps/web/src/api/client.ts`

**Interfaces:**
- Produces:
  - `createH264Player(opts: {deps: DeviceStreamDeps; maxQueue?: number; onImage(image: DeviceImage, width: number, height: number): void; onError(): void}): {config(data: Uint8Array): void; packet(key: boolean, data: Uint8Array, ptsMs: number): void; readonly decoding: number; close(): void}`. Without `maxQueue` nothing is dropped. `decoding` is the number of frames put in and not yet out
  - `client.screen.connect(hostId: string, h: {status(s: ScreenStatus): void; frame(b: ArrayBuffer): void; closed(code: number): void}): {send(i: ScreenInput): void; close(): void}`
  - `createScreenStream(opts: {connect(h): Connection; deps: DeviceStreamDeps; sink: ScreenSink; aliveMs?: number}): {send(i: ScreenInput): void; close(): void}`
  - `ScreenSink = {status(s: ScreenStatus): void; draw(image, width, height): void; lost(why: {code: number} | 'silent' | 'decode_failed'): void}`. `lost` is called only once, and after calling it the stream closes itself
- The default `aliveMs` is 12000. If no state or frame comes for that long, it is `lost('silent')`. The daemon pings every 5 seconds.

- [ ] **Step 1: Write failing tests**

```ts
test('sends ack after a frame comes out of the decoder', () => {
  h.frame(config); h.frame(key); h.frame(delta)
  expect(sent).toEqual([])
  decoder.output(); expect(sent.at(-1)).toEqual({ type: 'ack', frames: 1 })
  decoder.output(); expect(sent.at(-1)).toEqual({ type: 'ack', frames: 2 })
})
test('a delta before the keyframe is not drawn but is counted in ack')
test('does not drop frames even if the decoder falls behind') // calls decode even at decodeQueueSize 20
test('a decoder error is one lost(decode_failed) and closes the connection')
test('lost(silent) if nothing comes for 12 seconds, and alive if only the state comes') // fake clock
test('a picture that comes out after closing is not drawn but closed')
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/web test screen-stream` → FAIL
- [ ] **Step 3: Take out the player.** `device-stream.ts` uses it with `maxQueue: 8`, and setting it up again at the next keyframe after an error and counting failures stay in `device-stream.ts` as now. `device-stream.test.ts` must pass without changes.
- [ ] **Step 4: Implement the screen stream and `client.screen`.**
- [ ] **Step 5: Confirm it passes and commit.** `pnpm --filter @krill/web test screen-stream device-stream device-pane` → PASS. `web(screen): split out the H.264 player and make the screen stream`

### Task 5: Keys and pointer

**Files:**
- Create: `apps/web/src/screen/screen-input.ts`, `apps/web/test/screen-input.test.ts`

**Interfaces:**
- Produces:
  - `class ScreenKeys { constructor(send: (i: ScreenInput) => void, mac: boolean); down(e: KeyLike): void; up(e: KeyLike): void; press(codes: string[]): void; release(): void }`. `KeyLike = Pick<KeyboardEvent, 'code'|'key'|'shiftKey'|'ctrlKey'|'altKey'|'metaKey'>`
  - `class ScreenPointer { constructor(send); move(e, box: DOMRect): void; down(e, box): void; wheel(e): void }`
  - `SHORTCUTS: {id: 'hangul'|'switchApp'|'spotlight'|'missionControl'; codes: string[]}[]` = `['ControlLeft','Space']`, `['MetaLeft','Tab']`, `['MetaLeft','Space']`, `['ControlLeft','ArrowUp']`
- Values: modifier bits 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd. Repeated clicks are counted up to 3 when within 500ms and 5px and with the same button. The wheel converts a line to 16px and a page to 400px. It follows the existing implementation `packages/daemon/scripts/screen-check.html`.

- [ ] **Step 1: Write failing tests**

```ts
test('sends the key position, not the character, even in Korean input mode') // key 'ㅁ', code 'KeyA' → {type:'key',code:'KeyA',down:true,mods:0}
test('releasing Cmd on a Mac also releases letter keys whose release was not known') // Mac browsers give no keyup while Cmd is held
test('a shortcut button presses in order and releases in reverse', () => {
  keys.press(['MetaLeft', 'Tab'])
  expect(sent).toEqual([
    { type: 'key', code: 'MetaLeft', down: true, mods: 8 }, { type: 'key', code: 'Tab', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: false, mods: 8 }, { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
})
test('CapsLock is sent as Ctrl+Space') // Mac: keydown and keyup are each one press. Elsewhere: keydown only
test('does not send keys without a code or longer than 32 characters')
test('collects small wheel movements, sends when they reach 1px and keeps the rest') // 0.4 three times → dy 1 once. When the direction changes the rest is discarded
test('one wheel event does not exceed ±2000')
test('dragging outside the pane sticks to the 0..1 edge')
test('changing buttons or pressing far away counts as a single click again')
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/web test screen-input` → FAIL
- [ ] **Step 3: Implement and confirm it passes.** Keep it as pure code tested without React. Same command → PASS
- [ ] **Step 4: Commit.** `web(screen): turn keys and pointer into screen input`

### Task 6: Screen tab

**Files:**
- Create: `apps/web/src/screen/ScreenPane.tsx`, `apps/web/test/screen-pane.test.tsx`, `apps/web/e2e/screen-mock.spec.ts`, `apps/web/src/api/mock-screen.ts`
- Modify: `apps/web/src/api/{store,mock}.ts`, `apps/web/src/{main,App}.tsx`, `apps/web/src/chrome/TabRow.tsx`, `apps/web/src/terminal/NewTabMenu.tsx`, `apps/web/src/mobile/{NewTabSheet,MobileApp,SessionScreen}.tsx`, `apps/web/src/theme/icons.tsx`, `apps/web/src/i18n/{ko,en}.ts`

**Interfaces:**
- Consumes: `createScreenStream`(Task 4), `ScreenKeys`, `ScreenPointer`, `SHORTCUTS`(Task 5), `HostSummary.daemon.screen`(Task 2)
- Produces:
  - `ScreenTab = {id: string; kind: 'screen'; hostId: string; title: string}`, `store.openScreen(hostId: string): void` (goes to the tab of the same device if there is one)
  - `<ScreenPane store tab active mobile? deps? />`
  - `screens?: {hostId: string; name: string}[]` and `onScreen?(hostId: string): void` of `NewTabMenu` and `NewTabSheet`. One row "Screen · <device name>" for each device with `daemon.screen.enabled`

Behavior:
- **Connecting:** connects only when the tab and the document are visible (`document.visibilityState`). Reconnect intervals are 0.5, 1, 2 and 5 seconds, then every 5 seconds. After one picture comes, counting starts over. If `decode_failed` happens three times in a row without a picture, it stops and shows "Reopen".
- **Display:** looks normal only after the first picture of this connection is drawn. When it drops, the last picture is dimmed and covered with "Reconnecting…".
- **Focus:** when the pane (`tabIndex=0`) has focus, every key gets `preventDefault` and `stopPropagation`. The border changes to the accent color and the bar shows "Typing goes to this computer". Pressing outside the pane releases it.
- **Release:** `release()` is called on `blur` of the pane, `blur` of the window, tab switches and `pointercancel`.
- **Cursor:** the video contains the remote Mac's cursor, so the local Mac's cursor is hidden when operation is possible (`cursor: none`).
- **View only:** with `canControl: false`, only `ack` is sent, the buttons are disabled and the bar shows the reason.

Texts (the Korean originals are in the i18n files; English shown here):

| When | Text |
| --- | --- |
| `starting` | Opening the screen… |
| Reconnecting | Reconnecting… |
| `4403` | This computer's screen is turned off. Turn it on in krill on your MacBook, in Settings > Devices. |
| `4404` | Can't view this computer's screen. Check the krill daemon connection in Settings > Devices. |
| `no_screen_permission` | Screen recording must be allowed on that computer. Turn on krill Screen in System Settings > Privacy & Security > Screen & System Audio Recording. |
| `helper_failed` | The screen app on that computer keeps stopping. |
| `canControl: false` | View only. To control it, turn on krill Screen on that computer in System Settings > Privacy & Security > Accessibility. |
| No WebCodecs | This browser can't show computer screens. |
| Buttons | Input source, Switch app, Spotlight, Mission Control |

- [ ] **Step 1: Write failing tests**

```tsx
test('only devices with the screen on appear in the new tab menu, with one tab per device')
test('does not look normal before the first picture is drawn or after a drop') // data-screen-state: starting → live → reconnecting
test('reconnects after 12 quiet seconds, and is normal once it draws again')
test('4403 and 4404 are not retried and show the reason')
test('with focus on the screen, Cmd+W and Ctrl+` go only to the remote side', () => {
  fireEvent.keyDown(pane, { key: '`', code: 'Backquote', ctrlKey: true })
  expect(openTerminal).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(pane, { key: 'w', code: 'KeyW', metaKey: true })).toBe(false) // preventDefault
  expect(sent).toContainEqual({ type: 'key', code: 'KeyW', down: true, mods: 8 })
})
test('sends release when focus is lost, the tab changes or the window is hidden while a key is held')
test('view only sends no input, only ack')
test('without screen permission, shows the name of the setting instead of a black screen')
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/web test screen-pane` → FAIL
- [ ] **Step 3: Implement the tab kind, menu and pane.** Find every place that branches on `tab.kind` with `grep -rn "kind === 'device'" apps/web/src` and decide how to handle `screen`. `defaultDeviceHost` and `tabHost` use `hostId` as is.
- [ ] **Step 4: Confirm it passes.** Same command → PASS
- [ ] **Step 5: Check in a browser with the mock screen.** `mock-screen.ts` gives a moving picture like `mock-device.ts`. `screen-mock.spec.ts` looks at opening a tab from the menu, pressing, the disconnected display and opening at phone size. `pnpm --filter @krill/web e2e screen-mock` → PASS
- [ ] **Step 6: Commit.** `web(screen): computer screen tab`

### Task 7: Turning on and off in settings

**Files:**
- Create: `apps/web/src/settings/ScreenSwitch.tsx`, `apps/web/test/screen-switch.test.tsx`
- Modify: `apps/web/src/settings/{SettingsDialog,DaemonLink}.tsx`, `apps/web/src/mobile/SettingsScreen.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/test/daemon-link.test.tsx`

**Interfaces:**
- Consumes: `PUT /api/v1/hosts/:id/daemon/screen`(Task 2)
- Produces: `client.daemon.setScreen(hostId: string, enabled: boolean): Promise<void>`, `<ScreenSwitch host api? />`. Without `api` (phone) only the state shows. Without `daemon.screen` nothing is drawn

Texts (the Korean originals are in the i18n files; English shown here):

| When | Text |
| --- | --- |
| Name and state | Screen viewing · on / off |
| Confirming to turn on | Once on, anyone who gets into krill can use this computer as if sitting in front of it. So can your registered phones. |
| Confirm button | Turn on screen |
| Permission missing | On that computer, allow krill Screen: <missing names>. If no permission prompt appears, turn the screen off, wait a few seconds and turn it on again. |
| Missing names | Screen & System Audio Recording / Accessibility |
| `daemon_screen_failed` | Couldn't change it. Check that the krill daemon is running on that computer. |

On a device with `terminals: false`, "krill terminals connected" of `DaemonLink` changes to "krill daemon connected", and the disconnect confirmation to "Disconnect the krill daemon? You won't be able to view this computer's screen." The button before registration, "Connect krill terminals", changes to "Connect krill daemon" because it is not known which kind it is.

- [ ] **Step 1: Write failing tests**

```tsx
test('turning on needs reading the warning and one more press, and turning off is immediate')
test('does not show as on before the daemon says it is on')
test('shows only the names of missing permissions') // {screen: true, input: false} → only "Accessibility"
test('on the phone only the state shows, without buttons')
test('disables the button when the daemon is disconnected')
test('does not use terminal texts on a screen-only device')
```

- [ ] **Step 2: Confirm it fails.** `pnpm --filter @krill/web test screen-switch daemon-link` → FAIL
- [ ] **Step 3: Implement and confirm it passes.** Same command and `pnpm check` → PASS
- [ ] **Step 4: Commit.** `web(settings): turn screen viewing on and off`

### Task 8: Trying it on the remote Mac

**Files:**
- Create: `-s2-screen.md` with the next number in `docs/analysis/`
- Modify: `docs/analysis/README.md`, the design document (if checked facts differ)

- [ ] **Step 1: Start a separate test krill.** Start the desktop app built from `screen-s2` with `KRILL_USER_DATA=<new temporary folder>`. Do not touch the app in real use and its data folder. Do not turn on external access (Tailscale, Cloudflare) in the test app. It could overwrite the serve entries of the app in real use.
- [ ] **Step 2: Update the daemon of the remote Mac.** Register it in the test krill and raise it with "Update daemon" in settings. `krill Screen.app` does not change, so check with `screen status` that the two permissions remain. If they do not, tell the user and get them allowed again.
- [ ] **Step 3: Fill in the check table.**

| Check | Pass criterion |
| --- | --- |
| Moving screen (60fps test window, 10 seconds three times) | 30 frames per second or more |
| Key → screen median (16 times), in a krill tab | 0.15 seconds or less |
| Turn on in settings → open a tab → turn off while watching | Drops at once and the reason shows |
| New terminals and agents on the remote Mac | Open with orca |
| Cmd+W, T, R and , in the desktop app with focus on the screen | Go to the remote Mac, not the krill menu |
| Input source button, CapsLock and Ctrl+Space, 10 times each | Record how many times they worked |
| Korean and English, Cmd+A, C and V, drag, right click, trackpad scroll | Works |
| Turning the local Mac's Wi-Fi off and on | "Reconnecting" within 12 seconds, and it continues by itself when the network returns |
| Going to another app while holding a key | The next input is normal |
| Watching together with a browser screen opened at phone size | Both show, and the local Mac keeps showing after the phone closes |

If Cmd shortcuts go to the krill menu, add IPC to `apps/desktop` so that `webContents.setIgnoreMenuShortcuts` changes when the screen pane gains and loses focus, and commit it separately with tests.

- [ ] **Step 4: Write the result document and commit.** Fix items that miss the criteria and measure again. If they cannot be fixed, write that as is. `docs(screen): S2 check results`
- [ ] **Step 5: Ask the user.** Ask together about pushing and a PR, replacing the krill app in real use and registering the remote Mac. After installation the user tries it, and **S2 ends only after getting feedback.** Ask especially about the feel of the cursor, switching between Korean and English, wheel speed and key repeat.
- [ ] **Step 6: Clean up.** Clean up the test krill's registration, the test data folder and the test window. Show the targets before deleting.
