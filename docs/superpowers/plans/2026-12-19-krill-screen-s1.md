# S1 screen module (remote Mac side) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install a screen-only krill daemon and the `krill Screen` app on the remote Mac, and have the screen program appear and disappear as it is turned on and off.

**Architecture:** The daemon is in charge of the on/off state and authentication and publishes the screen over the `/v1/screen` WebSocket. When someone wants to watch, it starts `krill Screen` (Swift) through launchd, and the app **connects back** to the daemon's local socket, gives H.264 frames and takes input. The app opens no port and ends by itself when the socket closes.

**Tech Stack:** TypeScript, Node 24, `ws`, zod, vitest / Swift, ScreenCaptureKit, VideoToolbox, CGEvent, launchd

**Spec:** `docs/superpowers/specs/2026-12-19-krill-screen-design.md` (sections 5–9), `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (section 7)

## Global Constraints

- Work in the branch `screen-s1`. Ask the user about pushing and merging.
- The web and `packages/server` do not change (S2). **Before S2, do not register the daemon of the remote Mac in the krill in real use**, because the current server sends new terminals of a device with a daemon attached to the daemon.
- Do not change the behavior of the Windows terminal daemon.
- **Order:** Tasks 1–4 can be done right away. Tasks 5 and 6 come after D3 (`d3-daemon-install`) is merged into `main`. D3 changes `daemon.ts`, `main.ts` and `connection.ts` too, so change only the lines needed in these files, and merge `main` before Task 5.
- The screen module is off by default. The screen program ends 60 seconds after the last screen closes.
- Video fits the main monitor inside 1920×1080 in proportion (even pixels) and is sent at up to 60fps, averaging 15Mbps.
- Screen content, pressed keys, tokens, device names, user names and tailnet addresses are not left in logs, results or commits. File permissions are 0600 and folders 0700.
- The user presses the permission dialogs. They are not pressed by automation.
- Processes are not ended by PID. The app is ended by closing the socket, and if it remains, only by its launchd label.
- On the remote Mac, write nothing outside `~/Library/Application Support/krill/`, `~/Applications/krill Screen.app` and `~/Library/LaunchAgents/dev.krill.*.plist`. Add only the TCP `47810` entry to `tailscale serve`. Do not change existing entries (web, DB). Do not use administrator rights.
- Do not use `rmSync` or `cpSync`. Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **Viewed from a phone or a slow network:** video must not lag by seconds; frames must be dropped to show the latest screen → Task 2
- **The network drops while a key is held:** Shift or Cmd must not stay pressed on the remote Mac → Tasks 2 and 4
- **Permission was not given, or an app update revoked it:** the missing permission must be reported instead of a black screen → Tasks 2 and 4
- **The screen app dies while being watched:** it must start again by itself, and if it keeps dying, stop and say why → Task 2
- **Turned off while being watched:** the screen must drop at once and no more input may go in → Task 3

## Facts checked beforehand (2026-12-19, remote Mac)

- An app started by launchd does not inherit Orca's permissions (`screen false ax false ppid 1`). The same file started from an Orca terminal does (`true true`). So **tests too must always start it through launchd.**
- A LaunchAgent without `RunAtLoad` does not run at `launchctl bootstrap` and runs only with `kickstart`.
- The designated requirement of an adhoc signature is the `cdhash`. If the executable changes by even one byte, permissions must be given again.
- `tailscale` is not on the PATH. It is at `/Applications/Tailscale.app/Contents/MacOS/Tailscale`.
- The system Node is 22. The daemon needs Node 24, so it is included: `node-v24.24.0-darwin-arm64.tar.gz`, SHA-256 `a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14`.
- With `tailscale serve`, `ws.bufferedAmount` shows only what is between the daemon and the local tailscaled. The real backlog is measured by the receiver's acknowledgement (`ack`).
- The web's H.264 player (`apps/web/src/device/device-stream.ts`) draws from a kind 3 after receiving kind 2 (SPS and PPS).

## Splitting work with D3

While making the installation for Windows, D3 makes the launcher that watches and rolls back the daemon (`runLauncher`) and the folder layout (`current.json`, `runtime/<id>/`, `app/<id>/`). The same things are not made again for the Mac.

| Work | Done by |
| --- | --- |
| launcher, `current.json`, remote update, log file | D3 code used as is |
| Automatic start on the Mac (LaunchAgent), installing `krill Screen.app`, Mac bundle | S1 Task 5 |

The D3 names below follow the D3 plan of 2026-12-19. If they differ from the merged code, follow the merged code.

## File structure

| File | Responsibility |
| --- | --- |
| `packages/protocol/src/screen.ts` | Screen state and input formats (also used by the server and web in S2) |
| `packages/daemon/src/screen-module/wire.ts` | Packet format of the daemon ↔ app socket |
| `packages/daemon/src/screen-module/hub.ts` | App lifetime, several viewing screens, dropping frames |
| `packages/daemon/src/screen-module/setting.ts` | Storing the on/off state |
| `packages/daemon/src/screen-module/launcher-mac.ts` | Starting and ending the app through launchd |
| `packages/daemon/src/install/mac.ts` | Installing and uninstalling on the Mac (the launcher is D3's) |
| `packages/screen-mac/` | Swift package: `KrillScreenCore` (pure logic), `krill-screen` (capture and input) |
| `packages/daemon/scripts/pack-mac.mjs` | Making the install bundle `out/krill-mac.zip` |

The existing `packages/daemon/src/screen.ts` is the terminal screen. To avoid confusion, new code goes in `screen-module/`.

---

### Task 1: screen formats and a daemon without terminals

**Files:**
- Create: `packages/protocol/src/screen.ts`, `packages/protocol/test/screen.test.ts`, `packages/daemon/src/no-terminals.ts`, `packages/daemon/test/screen-only.test.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/daemon/package.json`(`@krill/protocol: workspace:*`), `packages/daemon/src/{daemon,connection,main}.ts`

**Interfaces:**
- Produces:
  - `ScreenInput` (zod, told apart by `type`):
    - `{type:'pointer', x, y, buttons, clicks}`: x and y are 0..1, `buttons` 0..3 (1 left, 2 right), `clicks` 1..3
    - `{type:'wheel', dx, dy}`: pixels, -2000..2000
    - `{type:'key', code, down, mods}`: `KeyboardEvent.code` (up to 32 characters), `mods` 0..15 (1 Shift, 2 Ctrl, 4 Alt, 8 Cmd)
    - `{type:'text', text}`: up to 300 characters
    - `{type:'release'}`, `{type:'ack', frames}`: `frames` is the cumulative number of frames received on this connection
  - `ScreenStatus = {type:'status', state:'starting'|'live'|'error', code?, width?, height?, canControl?}`. `code` is `'no_screen_permission' | 'helper_failed'`
  - `SCREEN_CLOSE = {disabled: 4403} as const`
  - `type TerminalPort = Pick<SessionManager, 'list'|'onChange'|'create'|'attach'|'write'|'resize'|'close'|'destroy'>`, `noTerminals(): TerminalPort`
  - `DaemonOptions.binary?: string`. Without it, no terminal host is started and `noTerminals()` is used
  - CLI `serve --no-terminals`

- [ ] **Step 1: Write failing tests**

```ts
// packages/protocol/test/screen.test.ts
test('keeps screen input within range', () => {
  const ok = (v: unknown) => ScreenInput.safeParse(v).success
  expect(ok({ type: 'pointer', x: 0.5, y: 1, buttons: 1, clicks: 2 })).toBe(true)
  expect(ok({ type: 'pointer', x: 1.01, y: 0, buttons: 0, clicks: 1 })).toBe(false)
  expect(ok({ type: 'key', code: 'KeyA', down: true, mods: 15 })).toBe(true)
  expect(ok({ type: 'key', code: 'KeyA', down: true, mods: 16 })).toBe(false)
  expect(ok({ type: 'text', text: 'ㅎ'.repeat(301) })).toBe(false)
  expect(ok({ type: 'ack', frames: -1 })).toBe(false)
})

// packages/daemon/test/screen-only.test.ts — startDaemon without binary, attach to /v1/ws with a registered token
test('a daemon without terminals gives an empty list and refuses new terminals', async () => {
  expect(hello.sessions).toEqual([])
  expect(reply).toMatchObject({ ok: false, message: 'This daemon does not handle terminals' })
  expect(existsSync(hostAddress(dir).tokenPath)).toBe(false) // no host was started
})
```

- [ ] **Step 2: Confirm failure.** `pnpm --filter @krill/protocol test && pnpm --filter @krill/daemon test screen-only` → no `ScreenInput`
- [ ] **Step 3: Implement the formats above and `noTerminals`.** `Connection` and `startDaemon` take `TerminalPort` instead of `SessionManager`.
- [ ] **Step 4: Confirm it passes.** The same command and all of `pnpm --filter @krill/daemon test` → PASS
- [ ] **Step 5: Commit.** `daemon(screen): screen formats and a daemon without terminals`

### Task 2: app socket and sharing the screen

**Files:**
- Create: `packages/daemon/src/screen-module/{wire,hub}.ts`, `packages/daemon/test/{screen-wire,screen-hub}.test.ts`, `packages/daemon/test/fake-helper.ts`

**Interfaces:**
- Consumes: `ScreenInput`, `ScreenStatus`(Task 1), `decodeDeviceFrame`(`@krill/protocol`)
- Produces:
  - Socket packet: `u32 length (big-endian, number of bytes that follow) | u8 kind | content`. Kind 1 is JSON, 2 a frame (a krill device frame as is, kinds 2, 3 and 4). One packet is at most 8 MiB
  - `encodeWire(kind: 1|2, body: Uint8Array): Buffer`, `class WireReader { push(chunk: Buffer): {kind: 1|2; body: Buffer}[] }`. Throws if the length is 0 or over the limit, or the kind is unknown
  - App → daemon JSON: `{type:'auth', token}` (first packet), `{type:'hello', v:1, screen: boolean, input: boolean, width, height}`
  - Daemon → app JSON: `ScreenInput` (except `ack`), `{type:'start'}`, `{type:'keyframe'}`, `{type:'hold', on: boolean}`, `{type:'request'}` (ask macOS for the missing permission)
  - `screenEndpoint(dir): string`. A named pipe with the folder hash on Windows, `<dir>/screen.sock` (0600) elsewhere
  - `type ScreenLauncher = { start(): Promise<void>; stop(): Promise<void> }`
  - `type Viewer = { send(data: Uint8Array | ScreenStatus): void; close(code: number): void }`
  - `class ScreenHub { constructor(o: {dir; launcher; log; idleMs?; restartMs?}); listen(): Promise<void>; add(v: Viewer): {input(i: ScreenInput): void; remove(): void}; askPermission(): Promise<{screen: boolean; input: boolean}>; stop(code: number): Promise<void>; close(): Promise<void> }`

**Rules decided**
- Each time the app is started, 32 random bytes are written to `<dir>/screen-token`, and deleted once authentication is done. If the token differs or does not come within 2 seconds, the connection is cut. Only one app is accepted at a time.
- A screen that newly joins is first given the last kind 2, and a `keyframe` is requested. Sending starts from kind 3.
- `frames sent - ack` is counted per screen. If the fastest screen passes 15, `hold on` (dropped before encoding) is sent to the app, and `hold off` at 5 or less. If only one screen passes 45, only that screen stops, and when it comes to 5 or less a `keyframe` is requested and it continues from kind 3. Only kinds 3 and 4 count as frames.
- `keyframe` requests are merged into one per 500ms.
- If the app dies, it starts again after 1 second. If it dies three times within 60 seconds, `error/helper_failed` is reported and it stops. It tries again when a new screen joins.
- When a screen leaves, `release` is sent to the app.

- [ ] **Step 1: Write failing tests.** `fake-helper.ts` reads the token file and attaches to the socket, collects the JSON it receives, and sends the frames it is told to. `launcher.start` starts it.

```ts
test('restores packets that arrive split or joined', () => {
  const all = Buffer.concat([encodeWire(1, Buffer.from('{}')), encodeWire(2, Buffer.alloc(70_000, 7))])
  const r = new WireReader()
  const got = [...all].flatMap((b) => r.push(Buffer.from([b])))
  expect(got.map((g) => [g.kind, g.body.length])).toEqual([[1, 2], [2, 70_000]])
  expect(() => new WireReader().push(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]))).toThrow()
})
test('the app runs only while someone is watching')          // start 0 times before add, once even with two watching, socket closes after idleMs when all leave
test('watching again within the idle time keeps using the app')    // start still once
test('drops a connection with a wrong token, and deletes the token file when right')
test('a screen that comes late gets the config and a keyframe first')   // kinds received are [2, 3, 4]
test('when even the fastest screen falls behind the app pauses, and continues when it catches up') // 16 frames without ack → hold on, ack 11 → hold off
test('only the slow screen skips and the fast one gets everything')   // 100 frames: 100 on the fast side, 46 or fewer on the slow side, restarting with kind 3
test('without permission, tells the reason and does not start the screen') // hello screen:false → error/no_screen_permission, no start message
test('without only the input permission, it is view only')          // live, canControl false, pointer not sent to the app
test('when a screen leaves, pressed keys are released')          // after remove the app receives {type:'release'}
test('starts the app again when it dies, and stops after three deaths') // start 3 times, last state error/helper_failed
```

- [ ] **Step 2: Confirm failure.** `pnpm --filter @krill/daemon test screen-` → modules missing
- [ ] **Step 3: Implement `wire.ts` and `hub.ts`.** Logs have only state changes and error codes.
- [ ] **Step 4: Confirm it passes.** Repeat the same command three times → all PASS
- [ ] **Step 5: Commit.** `daemon(screen): app socket and sharing with several screens`

### Task 3: `/v1/screen` and turning on and off

**Files:**
- Create: `packages/daemon/src/screen-module/setting.ts`, `packages/daemon/test/screen-server.test.ts`
- Modify: `packages/daemon/src/{daemon,main}.ts`, `packages/daemon/test/main.test.ts`

**Interfaces:**
- Consumes: `ScreenHub`, `ScreenLauncher`(Task 2)
- Produces:
  - `class ScreenSetting { constructor(dir: string); get(): boolean; set(on: boolean): void }`. File `<dir>/screen.json` `{"enabled": boolean}`. Off if missing, and **if broken it is taken as off and logged**
  - `DaemonOptions.screen?: ScreenLauncher`
  - WebSocket `/v1/screen`: daemon → client is `ScreenStatus` text and frame binaries, the other way `ScreenInput` text
  - CLI `screen on | off | status`

**Rules decided**
- Authentication, Origin refusal, ping and revocation checks use the same code as `/v1/ws`. A daemon without `screen` gives 404, and 403 when off.
- The CLI and the daemon communicate through files (the same way as `revoke`, checked every second). When turned off, every screen closes with 4403, is `terminate`d after 500ms, and the app ends. Input is dropped from the moment turning off is noticed.
- Changing from off to on calls `askPermission()` once and writes the result to `<dir>/screen-status.json`. `screen status` shows whether it is on and the two permissions, in Korean.

- [ ] **Step 1: Write failing tests**

```ts
test('is off by default and refuses with 403')         // launcher.start 0 times
test('gives 401 without a token and 403 with an Origin')
test('when turned on, frames arrive and input reaches the app')      // binaries are readable with decodeDeviceFrame
test('turning off while watching closes with 4403 within 2 seconds and closes the app socket too')
test('input sent after turning off does not reach the app')
test('ignores unknown input and keeps the connection')
test('a broken settings file is taken as off')
test('revoking a registration drops the screen with 4401 too')
test('the screen on, status and off commands reach a running daemon') // main.test.ts
```

- [ ] **Step 2: Confirm failure.** `pnpm --filter @krill/daemon test screen-server main`
- [ ] **Step 3: Implement.** Add the kind of route to `open` in `daemon.ts` so that ping and revocation are shared.
- [ ] **Step 4: Confirm it passes.** All of `pnpm --filter @krill/daemon test` → PASS
- [ ] **Step 5: Commit.** `daemon(screen): screen connection and turning on and off`

### Task 4: the `krill Screen` app

**Files:**
- Create: `packages/screen-mac/Package.swift` (macOS 15 or later), `Sources/KrillScreenCore/{Wire,Keys,InputState,Fit,AnnexB}.swift`, `Sources/krill-screen/{main,Capture,Link}.swift`, `Info.plist`, `Tests/KrillScreenCoreTests/*.swift`
- Modify: `.github/workflows/ci.yml` (`swift test --package-path packages/screen-mac` in `check`), `.prettierignore` (`.build`), `.gitignore` (`.build/`)

**Interfaces:**
- Consumes: the socket format and JSON of Task 2, `ScreenInput` of Task 1
- Produces: the run arguments `krill-screen --dir <data folder>`. Bundle id `dev.krill.screen`, `LSUIElement` true
- Core:
  - `Wire.encode(kind: UInt8, body: Data) -> Data`, `WireReader.push(_: Data) throws -> [(kind: UInt8, body: Data)]`
  - `Keys.virtualKey(_ code: String) -> CGKeyCode?`
  - `fit(width: Int, height: Int, maxWidth: Int, maxHeight: Int) -> (Int, Int)`
  - `annexB(avcc: Data) -> Data?`
  - `struct InputState { mutating func apply(_: Input) -> [Action]; mutating func releaseAll() -> [Action] }`. `Action` is the value just before it is turned into a CGEvent

The starting point is the test code `spikes/remote-desktop-probe/screen.swift` (an uncommitted file, in the main checkout). What differs from the test code:
- It opens no port and connects to `<dir>/screen.sock`. When the socket closes it runs `releaseAll()` and ends.
- On start it sends the results of `CGPreflightScreenCaptureAccess` and `AXIsProcessTrusted` in `hello`, and **captures only after receiving `start`.** On `request` it calls `CGRequestScreenCaptureAccess` and `AXIsProcessTrustedWithOptions` (the prompt).
- For each keyframe it sends kind 2 (SPS and PPS) and kind 3 separately.
- On `hold on` it drops frames without encoding. On `hold off` it sends the last screen once, so that a still screen does not stay in its old state.
- F1–F12, Delete, Home, End, PageUp, PageDown, the number pad, left and right Shift, Ctrl, Alt and Meta, CapsLock, `Lang1` (Korean/English) and `Lang2` are added to the key table. Keys not in the table are dropped.
- `text` is entered with `CGEventKeyboardSetUnicodeString`.
- It ends when the monitor layout changes or capture is interrupted. The daemon starts it again.

- [ ] **Step 1: Write failing tests**

```swift
func testFit() {
  XCTAssertTrue(fit(width: 3840, height: 2160, maxWidth: 1920, maxHeight: 1080) == (1920, 1080))
  XCTAssertTrue(fit(width: 3456, height: 2234, maxWidth: 1920, maxHeight: 1080) == (1670, 1080)) // rounded down to even
  XCTAssertTrue(fit(width: 1280, height: 720, maxWidth: 1920, maxHeight: 1080) == (1280, 720))   // not enlarged
}
func testReleaseAll() // after pressing KeyA, ShiftLeft and the left button, releaseAll → releases all three, and the second call gives an empty array
func testDrag()       // moving with button 1 held gives down then dragged, releasing gives up
func testWire()       // the same bytes as Task 2 (the same result one byte at a time), throws over the limit
func testAnnexB()     // two NALs → two start codes, nil if the length is larger than the remaining bytes
func testKeys()       // KeyA=0, Enter=36, MetaLeft=55, Lang1=104, nil for a missing code
```

- [ ] **Step 2: Confirm failure.** `swift test --package-path packages/screen-mac` → compilation fails
- [ ] **Step 3: Implement Core and make the tests pass.**
- [ ] **Step 4: Implement the app.** Check: `swift build -c release --package-path packages/screen-mac` finishes without warnings.
- [ ] **Step 5: Run `pnpm check` and commit.** `screen(mac): screen capture and input app`

### Task 5: Mac installation and launchd

**Start after D3 is merged into `main`.** First merge `main` and make `pnpm check` pass.

**Files:**
- Create: `packages/daemon/src/screen-module/launcher-mac.ts`, `packages/daemon/src/install/mac.ts`, `packages/daemon/scripts/pack-mac.mjs`, `packages/daemon/test/mac-install.test.ts`
- Modify: `packages/daemon/src/main.ts` (`install` and `uninstall` on macOS, the `tailscale` path)

**Interfaces:**
- Consumes: `ScreenLauncher` (Task 2), `serve --no-terminals` (Task 1), D3's `runLauncher({root, dataDir, args})`, `readCurrent`, `writeCurrent`, `out/app/launcher.mjs`
- Produces:
  - `type Exec = (file: string, args: string[]) => Promise<string>`
  - `macLauncher(exec: Exec): ScreenLauncher`. `start` is `launchctl kickstart gui/<uid>/dev.krill.screen`, and `stop` is `launchctl kill SIGTERM gui/<uid>/dev.krill.screen` only if it still remains 3 seconds after the socket closed
  - `agentPlists(p: {home: string; runtime: string}): {daemon: string; screen: string}`
  - `installMac(o: {from: string; home: string; exec: Exec}): Promise<{appChanged: boolean}>`, `uninstallMac(o: {home: string; exec: Exec}): Promise<void>`
  - Bundle `out/krill-mac.zip`: `runtime/` (`node`, `launcher.mjs`, notice files), `daemon.mjs`, `krill Screen.app`

**Rules decided**
- D3's folder layout is placed as is in `~/Library/Application Support/krill/daemon/`. The data is `~/Library/Application Support/krill/daemon-data/`, and the default folder of `serve` on macOS changes to this too.
- `dev.krill.daemon` starts the launcher: `RunAtLoad`, `KeepAlive {SuccessfulExit: false}`, `LimitLoadToSessionType Aqua`. The launcher passes `--no-terminals` to the daemon.
- `dev.krill.screen` starts the app: no `RunAtLoad`, no `KeepAlive`, `ProcessType Interactive`.
- **If the hash of the app executable is the same, the app is not replaced.** If it changes, it prints that permissions must be allowed again. A remote update changes only the daemon file, so permissions are not affected.
- `uninstallMac` closes the daemon with D3's `stopped`, unloads the two agents and deletes only krill files at the paths above. It prints the targets before deleting. The data folder stays. The 47810 entry of `tailscale serve` is turned off only when it points to `127.0.0.1:47810`.
- `pack-mac.mjs` checks the SHA-256 of the Node archive against the value above and signs the app with `codesign --force --sign - --identifier dev.krill.screen`.

- [ ] **Step 1: Write failing tests.** Uses a temporary home folder and a fake `exec`. Skipped if not on macOS.

```ts
test('makes two agents that pass the plutil check')  // screen has no RunAtLoad
test('the plist is right even if the home path has Hangul, spaces and &')
test('does not replace the app if it is the same, appChanged if it differs')
test('registrations and the on/off state remain after installing again')
test("uninstall deletes only krill files and keeps the data folder and others' serve entries")
test('launcher.stop does not call kill if the app has already ended')
```

- [ ] **Step 2: Confirm failure.** `pnpm --filter @krill/daemon test mac-install`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm it passes and make the bundle.** `pnpm --filter @krill/daemon test`, `node packages/daemon/scripts/pack-mac.mjs` → `out/krill-mac.zip`
- [ ] **Step 5: Commit.** `daemon(mac): installation and automatic start at login`

### Task 6: check on the remote Mac and results

**Files:**
- Create: `packages/daemon/scripts/screen-check.ts` (a checking tool run on the local Mac), `docs/analysis/32-s1-screen.md`
- Modify: `docs/analysis/README.md`, the design document (if checked facts differ)

**Interfaces:**
- Consumes: all earlier Tasks
- Produces: `screen-check.ts <registration code>`. It opens a check page on `127.0.0.1` (WebCodecs playback, input, measuring) and sends `ack` for every frame received. The token is kept only in memory, and at the end the registration is revoked with `DELETE /v1/self`

- [ ] **Step 1: Make the checking tool and commit.** The playback page is based on the test code `page2.html`.
- [ ] **Step 2: Tell the user about the installation on the remote Mac and install.** `install` → `screen on`.
- [ ] **Step 3: The user gives permissions.** In System Settings → Privacy & Security, turn on **Screen Recording** and **Accessibility** for `krill Screen`. See that `screen status` shows both as allowed. Also check that `no_screen_permission` appears before permission is given.
- [ ] **Step 4: Fill in the check table.**

| Check | Pass criterion |
| --- | --- |
| Moving screen (60fps test window, 10 seconds three times) | 30 frames per second or more |
| Key → screen median (16 times) | 0.15 seconds or less |
| The two values above measured through `tailscale serve`. If wired, written together with Wi-Fi | Values recorded |
| With nobody watching, the app disappears after 60 seconds, and at once when turned off | No running process in `launchctl print` |
| Connecting while off | 403 |
| Ending the app with `launchctl kill` while watching | The screen comes back within 5 seconds and the daemon is unchanged |
| Dropping the connection with Shift held | The next input is not uppercase |
| Korean, English, Cmd+A, C and V, drag, right click, scroll | Works |
| A path narrowed to 2Mbps (local proxy on the local Mac) | Screen latency is not over 1 second even after 30 seconds |
| Locked screen, monitor off | Record what is visible and which operations work |
| Logging in again | The daemon starts by itself. Ask the user when to do it |

- [ ] **Step 5: Write the result document.** Fix items that miss the criteria and measure again. If they cannot be fixed, write that as is.
- [ ] **Step 6: Clean up and commit.** Remove the test window and the registration for checking, and turn off the screen module. The installation stays for S2. `docs(screen): S1 check results`
