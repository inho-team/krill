# krill simulator and emulator pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In krill's center pane (Mac window and phone), view the iOS simulators and Android emulators of an orca device in real time and operate them with taps, swipes, keyboard and buttons.

**Architecture:** The krill server opens an orca `network.portForward` tunnel. For iOS it brings through this tunnel the serve-sim port reported by orca `emulator.attach` (MJPEG and input WS), and for Android the adb of that device (5037). For the Android screen, krill runs scrcpy-server itself over adb. The server keeps one screen session per device, and a WebSocket just for devices sends video (binary) and state (JSON) to the screen and receives input (JSON). Slow screens are sent only the latest frame.

**Tech Stack:** bundle of orca (MIT) clone code (esbuild, `packages/orca-client/out/orca.mjs`), Node `net` and `stream`, ws, Hono, zod, React 19, Canvas and `createImageBitmap`, WebCodecs `VideoDecoder`, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-emulator-design.md` (probes: `spikes/emulator-probe/`, `spikes/emulator-tunnel/`)

## Global Constraints

- orca code is taken only from the clone at the pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` and bundled through `packages/orca-client/src/orca.ts` (single entry). No separate bundle is made (the E2EE host record state would split, confirmed by the probe). The list of files taken is added to `packages/orca-client/NOTICE.md`.
- Code that handles orca responses lives only in `packages/orca-client`. Unknown responses are raised as `UnexpectedOrcaResponse` (method name + value received).
- Tunnel client capabilities: `network.portForward.v1`, `network.browserTunnel.window.v2`.
- The only destinations opened through the tunnel are the serve-sim port returned by attach and the adb port `5037` (host `127.0.0.1`). The web cannot choose addresses or ports.
- `worktree` is not passed to `emulator.attach` (user decision). The server does not call `emulator.kill`.
- scrcpy-server is the v2.4 jar in `packages/orca-client/vendor/scrcpy-server-v2.4`, with its sha256 fixed in the code. The Apache-2.0 notice is added to NOTICE. The path on the device is `/data/local/tmp/krill-scrcpy-server-v2.4.jar`.
- scrcpy size and bitrate: `max_size=1024` if the first screen that opened the session is a phone, otherwise `1600`; `video_bit_rate=4000000`, `video_codec=h264`, `audio=false`.
- Idle end of a screen session: 60 seconds after the last screen leaves. Reconnect limit: 30 seconds.
- Names of test resources: iOS `krill-conf-sim-<random>`, Android AVD `krill-conf-avd-<random>`. Cleanup code prints targets before deleting and deletes only with these prefixes. Simulators and AVDs in real use are only read.
- The Android SDK path is looked for in the order `ANDROID_HOME`, then `/opt/homebrew/share/android-commandlinetools`, then `~/Library/Android/sdk` (for conformance tests).
- Code comments, documents and commits in Korean, commit format `area(scope): Korean summary`. `pnpm check` before committing.
- Tokens, pairing codes, device names and udids are not left in logs, commits or captures (masked in logs).

## Calls (at the planning stage)

- **Path for sending video:** not mixed into the existing `/api/v1/ws` (JSON); there is a WebSocket just for devices, `/api/v1/device-ws?session=<id>`. Authentication and Origin checks use the same function as `/api/v1/ws` (`handleUpgrade` of `ws.ts` is split by path).
- **Binary frame format (server→screen):** 16-byte header = `u8 kind` (1 jpeg, 2 h264-config, 3 h264-key, 4 h264-delta) + `u8 0` + `u16 width` + `u16 height` + `u16 0` + `f64 ptsMs` (big-endian), followed by the data. JSON messages (state) are sent as string messages.
- **Dropping frames:** the queue per screen is "the latest 1" (JPEG) or "the last config + the deltas from the last keyframe, at most 2MB" (H.264). On overflow, deltas are dropped until the next keyframe. scrcpy has a keyframe interval of 2 seconds (`video_codec_options`, exact argument to be checked in the scrcpy 2.4 server options). If `ws.bufferedAmount > 1MB`, nothing is sent to that screen and only the queue is updated.
- **Refilling the tunnel window:** bytes read from a tunnel stream count as consumed as soon as the parser turns them into frames (default flow of Node `Duplex`, the same way as orca `pipeUpstreamToClient`). The queue absorbs the speed of the screen.
- **iOS input:** to the serve-sim input WS, `0x03` + JSON `{type:'begin'|'move'|'end', x, y}` (0..1) — confirmed by the probe. Keys and text go through `emulator.type`, buttons through `emulator.button` (`home`, `side_button`), rotation through `emulator.rotate`.
- **Android input:** orca `encodeInjectTouchEvent`, `encodeInjectKeycode` and `encodeInjectText` on the scrcpy control socket (`control=true`). Back and home are keycodes `4` and `3`, and rotation is `adb shell settings put system user_rotation` (the builder checks this in orca `android-input-commands`).
- **Turning on Android:** for an AVD that is off, `emulator.attach { device, backend: 'android' }` is tried once. If refused or failed, session state `error`, code `android_boot_refused`, text "Turn on the emulator in orca on that computer". If the adb port is closed (`destination_error`), code `adb_not_running` with the same text.
- **Device id:** krill device id = `<platform>:<orca device id>` (iOS udid, Android AVD name or adb serial). A running Android is matched between adb serial (`emulator-5554`) and AVD name with `adb -s <serial> emu avd name`.
- **Merging lists:** iOS is `backend:'ios'` of `emulator.listDevices`. Android is the `backend:'android'` entries (AVDs) + `host:devices` of tunnel adb (running serials). Windows devices have no iOS entries in the first place.
- **Drawing on the web:** JPEG is `createImageBitmap(blob)` → canvas. H.264 is `VideoDecoder` (the codec string is made from the SPS as `avc1.PPCCLL`, see orca `h264-sps-picture-size`). Without `VideoDecoder`, "This browser doesn't support Android screens".
- **Screen size:** the device pane fits inside the pane keeping the device's screen ratio (contain). Coordinates are position in the canvas ÷ size, 0..1.
- **`+` menu text:** en `New simulator`, ko `새 시뮬레이터`. Device picker title en `Choose a device`, ko `기기 고르기`. The builder writes the rest in the tone of the mockup.

## Review Focus

- Whether latency and fps are usable when a device on the remote Mac is opened in krill on the local Mac. → Measured in the real check of Task 9 (design §9 remote).
- When a phone and the Mac window watch the same device at the same time, the slow phone must not delay the screen of the Mac window. → Task 6 `slow viewer does not delay fast viewer`.
- When the orca app restarts or Tailscale drops and the tunnel dies and comes back, the screen must continue in the same tab (within 30 seconds). → Task 6 `reconnects after tunnel close`.
- If the user shuts down the simulator on the orca side (Shutdown), the krill tab must show `disconnected` and reopening, not a frozen screen. → Task 6 `stream end marks disconnected`.
- The device WS of a phone whose device cookie was revoked must drop at once. → Task 6 `revoked phone device-ws closes`.

---

### Task 1: orca-client — tunnel

**Files:**
- Modify: `packages/orca-client/src/orca.ts` (exporting the tunnel client surface), `src/orca-runtime.ts` (type declarations), `src/index.ts`, `NOTICE.md`
- Create: `packages/orca-client/src/tunnel.ts`
- Test: `packages/orca-client/test/tunnel.test.ts`, `test/bundle.test.ts` (adding existence checks), `conformance/tunnel.conformance.test.ts`

**Interfaces:**
- Produces:
  - `openTunnel(conn: OrcaConnection, opts?: { windowV2?: boolean; onClosed?(e: Error): void }): Promise<OrcaTunnel>`
  - `type OrcaTunnel = { generation: number; windowV2: boolean; open(port: number): Promise<Duplex>; close(): void; closed: boolean }` — `open` opens a stream to `127.0.0.1:<port>` on the host. A refusal is `TunnelOpenError { code: 'destination_blocked' | 'destination_error' | string }`.
  - `TUNNEL_CAPABILITIES = ['network.portForward.v1', 'network.browserTunnel.window.v2'] as const`

- [ ] **Step 1: Failing tests** — `tunnel.test.ts` (injecting a fake `subscribeRemoteRuntimeTransport`): `opens with both capabilities` (options.clientCapabilities of the subscription are exactly the two values), `ready event yields tunnel with generation and windowV2` (`{type:'ready', tunnelGeneration: 3, capabilities:['network.browserTunnel.window.v2']}` → generation 3, windowV2 true), `unknown response rejects with UnexpectedOrcaResponse` (`network.portForward` in the message), `closed event before ready rejects`, `socket close after ready calls onClosed and marks closed`. `bundle.test.ts`: `BrowserNetworkTunnelClient`, `pipeUpstreamToClient` and `BrowserNetworkTunnelEvent` are in the bundle.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/orca-client test -- tunnel bundle` → modules and exports missing.
- [ ] **Step 3: Implement** — move the exports of `spikes/emulator-tunnel/tunnel.ts` and `orca-tunnel-entry.ts` to `orca.ts`. `openTunnel` takes an injectable `subscribe` (default `orca.subscribeRemoteRuntimeTransport`). `open(port)` wraps the orca duplex returned by `client.open({host:'127.0.0.1', port})` in a Node `Duplex` (reading refills the window the way `pipeUpstreamToClient` does).
- [ ] **Step 4: Confirm it passes** — same command PASS, `pnpm --filter @krill/orca-client typecheck` PASS.
- [ ] **Step 5: Conformance** — `tunnel.conformance.test.ts` (only with `HOST=macbook`, possible because it is the same device): the test starts an echo TCP server on `127.0.0.1:<random>`, opens it through the tunnel and sends 1MB both ways. Opening the orca runtime port gives `destination_blocked`. `pnpm --filter @krill/orca-client conformance -- tunnel` PASS.
- [ ] **Step 6: Commit** — `orca-client(tunnel): orca port tunnel client`.

### Task 2: orca-client — emulator RPC

**Files:**
- Create: `packages/orca-client/src/emulator.ts`, `test/fixtures/emulator-*.json` (probe responses, names masked)
- Modify: `src/index.ts`
- Test: `test/emulator.test.ts`, `conformance/emulator.conformance.test.ts`

**Interfaces:**
- Produces: the `orcaEmulator` object (the same form as `OrcaUsage`):
  - `availability(conn): Promise<{ platform: string; iosReady: boolean; android: { sdkFound: boolean; message?: string } ; message: string }>`
  - `listDevices(conn): Promise<OrcaEmuDevice[]>`, `type OrcaEmuDevice = { backend: 'ios'|'android'; id: string; name: string; state: 'booted'|'shutdown'|string }`
  - `attach(conn, p: { device: string; backend: 'ios'|'android' }): Promise<{ backend; deviceId: string; streamPort: number; streamPath: string; inputPath: string; codec: 'mjpeg'|'h264' }>` — `UnexpectedOrcaResponse` if `streamUrl` and `wsUrl` are not `http(s)://127.0.0.1:<port>/…`.
  - `shutdown(conn, device)`, `button(conn, device, name)`, `rotate(conn, device, orientation)`, `type(conn, device, text)`
  - `type OrcaEmulator = typeof orcaEmulator`

- [ ] **Step 1: Failing tests** — with fixtures: `parses availability` (macbook: iosReady true, android.sdkFound false), `parses windows availability` (platform win32, iosReady false), `parses device list`, `attach maps urls to port and paths` (`http://127.0.0.1:3100/helper/X/stream.mjpeg` → port 3100, streamPath `/helper/X/stream.mjpeg`, inputPath `/helper/X/ws`, codec mjpeg), `attach rejects non-loopback url`, `unknown attach shape throws with method name`.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/orca-client test -- emulator` → module missing.
- [ ] **Step 3: Implement** — zod `.passthrough()` shapes, using `callOrca`.
- [ ] **Step 4: Confirm it passes** — PASS.
- [ ] **Step 5: Conformance** — `emulator.conformance.test.ts` (Mac devices only): `xcrun simctl create krill-conf-sim-<random> "iPhone 17 Pro" <latest iOS runtime>` → `attach` → at least 3 JPEGs from the MJPEG at `streamPort` through the tunnel of Task 1 → a swipe over the input WS → `shutdown` → `simctl delete` (after printing the target). On the remote one (`remote-mac`) `simctl` cannot be used, so it runs only if the existing device list has a device with the prefix `krill-conf-sim-`, and is skipped otherwise (printing the reason).
- [ ] **Step 6: Commit** — `orca-client(emulator): emulator RPC and conformance tests`.

### Task 3: orca-client — adb client

**Files:**
- Create: `packages/orca-client/src/adb.ts`
- Test: `test/adb.test.ts` (fake adb server: a TCP server in the same process answers with the smart socket protocol)

**Interfaces:**
- Consumes: the stream factory `open: () => Promise<Duplex>` (passed as a wrapper of `tunnel.open(5037)` of Task 1).
- Produces: `class AdbClient { constructor(open: () => Promise<Duplex>); version(): Promise<number>; devices(): Promise<{ serial: string; state: string }[]>; shell(serial: string, cmd: string): Promise<string>; push(serial: string, path: string, data: Uint8Array, mode?: number): Promise<void>; openService(serial: string, service: string): Promise<Duplex>; avdName(serial: string): Promise<string> }`, `class AdbError extends Error { status: 'FAIL' | 'closed' }`

- [ ] **Step 1: Failing tests** — `version parses hex` (server `OKAY0004` + `0029` → 41), `devices parses lines` (`emulator-5554\tdevice\nX\toffline` → two entries), `shell collects output until close`, `push sends SEND/DATA/DONE and checks OKAY` (data over 64KiB is split into two DATA, default mode `33188`), `FAIL surfaces message` (`FAIL0005nope!` → `AdbError` message `nope!`), `openService returns stream after transport` (the fake server receives `host:transport:S` → `localabstract:x` in that order).
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/orca-client test -- adb` → module missing.
- [ ] **Step 3: Implement** — tidy up `AdbSock` of the probe `q2-adb.ts`. One stream per request. `avdName` is `shell(serial, 'getprop ro.boot.qemu.avd_name')`.
- [ ] **Step 4: Confirm it passes** — PASS.
- [ ] **Step 5: Commit** — `orca-client(adb): adb client over a stream`.

### Task 4: orca-client — scrcpy session

**Files:**
- Create: `packages/orca-client/src/scrcpy.ts`, `packages/orca-client/vendor/scrcpy-server-v2.4`
- Modify: `src/orca.ts`(orca `scrcpy-video-frame-parser`, `scrcpy-control-protocol` export), `NOTICE.md`(scrcpy Apache-2.0)
- Test: `test/scrcpy.test.ts`, `conformance/android.conformance.test.ts`

**Interfaces:**
- Consumes: Task 3 `AdbClient`.
- Produces:
  - `startScrcpy(adb: AdbClient, serial: string, opts: { maxSize: number; bitRate: number }): Promise<ScrcpySession>`
  - `type ScrcpySession = { width: number; height: number; onPacket(cb: (p: { kind: 'config'|'key'|'delta'; ptsMs: number; data: Uint8Array }) => void): void; onEnd(cb: (e?: Error) => void): void; touch(action: 'down'|'move'|'up', x: number, y: number): void; key(keycode: number): void; text(text: string): void; close(): void }` — coordinates x, y are 0..1 (the session converts them to the screen size).
  - `SCRCPY_JAR_SHA256: string`

- [ ] **Step 1: Failing tests** — with a fake `AdbClient`: `pushes jar once per serial when hash differs` (no push if the device's `sha256sum` result is equal), `starts server with expected args` (the shell command has `tunnel_forward=true`, `video_codec=h264`, `audio=false`, `control=true`, `max_size=1024`, `video_bit_rate=4000000`, `scid=`), `parses meta and packets` (recorded header bytes: a 64-byte name + `h264` + 576×1280, then config, key and delta packets → kind order `config,key,delta`), `touch maps 0..1 to pixels` (0.5,0.5 → 288,640 passed to `encodeInjectTouchEvent`), `close kills server stream and ends`.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/orca-client test -- scrcpy` → module missing.
- [ ] **Step 3: Implement** — follow the arguments and order of orca `scrcpy-server-deploy` and `scrcpy-stream-session`. `localabstract:scrcpy_<scid>` is opened in the order video socket → control socket (retrying the ready byte for up to 10 seconds). The jar is read from `vendor/` and its sha256 checked.
- [ ] **Step 4: Confirm it passes** — PASS.
- [ ] **Step 5: Conformance** — `android.conformance.test.ts` (only on a device with an SDK system image; otherwise skipped after printing the reason): `avdmanager create avd -n krill-conf-avd-<random>` → run `emulator -avd … -no-window -no-audio` (record the PID) → `adb start-server` → wait until it appears in `devices` of tunnel adb → `startScrcpy` → at least 1 key packet in 5 seconds → `touch` → end (SIGTERM only to the recorded PID, `adb emu kill` first) → delete the AVD (after printing the target). `pnpm --filter @krill/orca-client conformance -- android` PASS.
- [ ] **Step 6: Commit** — `orca-client(scrcpy): Android screen and control session`.

### Task 5: protocol — device types

**Files:**
- Create: `packages/protocol/src/device.ts`
- Modify: `packages/protocol/src/index.ts`, `src/hosts.ts` (if needed)
- Test: `packages/protocol/test/device.test.ts`

**Interfaces:**
- Produces:
  - `DeviceSummary = z.object({ hostId: z.string(), id: z.string() /* '<platform>:<orca id>' */, platform: z.enum(['ios','android']), name: z.string(), state: z.enum(['booted','shutdown']) })`
  - `DeviceListResponse = z.object({ devices: z.array(DeviceSummary), ios: z.object({ available: z.boolean(), message: z.string().optional() }), android: z.object({ available: z.boolean(), message: z.string().optional() }) })`
  - `DeviceOpenResponse = z.object({ session: z.string() })`
  - `DeviceStatus = z.object({ type: z.literal('status'), state: z.enum(['starting','live','reconnecting','disconnected','error']), code: z.string().optional(), message: z.string().optional(), width: z.number().optional(), height: z.number().optional() })`
  - `DeviceInput = z.discriminatedUnion('type', [ touch{phase:'begin'|'move'|'end', x:0..1, y:0..1}, text{text: max 300}, key{key: 'enter'|'backspace'|'escape'|'tab'|'arrowUp'|'arrowDown'|'arrowLeft'|'arrowRight'}, button{name:'home'|'back'|'lock'}, rotate{} ])`
  - `encodeDeviceFrame(kind: 1|2|3|4, w: number, h: number, ptsMs: number, data: Uint8Array): Uint8Array`, `decodeDeviceFrame(b: ArrayBuffer): { kind; width; height; ptsMs; data }` (format of the Calls section)

- [ ] **Step 1: Failing tests** — input boundaries (x 1.01 refused, text of 301 characters refused, unknown type refused), frame header round trip (kind 3, 576×1280, pts 1234.5, 3 bytes of data), a decode error if shorter than 16 bytes.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/protocol test -- device` → module missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm it passes** — PASS.
- [ ] **Step 5: Commit** — `protocol(device): device list, input and frame format`.

### Task 6: server — device service, REST, device WS

**Files:**
- Create: `packages/server/src/devices.ts`(DeviceService), `src/device-routes.ts`, `src/device-ws.ts`
- Modify: `src/orca-deps.ts` (injecting `openTunnel`, `emulator`, `AdbClient`, `startScrcpy`), `src/index.ts`, `src/external.ts` (mounted on the external listener too), `src/ws.ts` (branching the upgrade path)
- Test: `packages/server/test/devices.test.ts`, `test/device-ws.test.ts`

**Interfaces:**
- Consumes: Task 1–5.
- Produces:
  - `GET /api/v1/hosts/:id/devices` → `DeviceListResponse`
  - `POST /api/v1/hosts/:id/devices/:deviceId/open` body `{ phone?: boolean }` → `DeviceOpenResponse`
  - `POST /api/v1/hosts/:id/devices/:deviceId/shutdown` → 204
  - WS `/api/v1/device-ws?session=<id>`: server→screen `DeviceStatus` (text) + frames (binary), screen→server `DeviceInput` (text).
  - `class DeviceService { list(hostId); open(hostId, deviceId, phone): Promise<string>; attachViewer(session, viewer): () => void; input(session, DeviceInput); shutdown(hostId, deviceId) }` — one session per device, one tunnel per host (created lazily, closed when the last session closes).

- [ ] **Step 1: Failing tests** — with fake deps (fake tunnel, emulator, adb, scrcpy):
  - `list merges ios and android` (1 iOS + 1 AVD + 1 running serial, serial↔AVD names matched → 2 entries, android state booted)
  - `list on windows host hides ios`
  - `open ios attaches without worktree and streams jpeg` (no `worktree` in the attach params, tunnel open port = attach port, MJPEG boundary parsing → kind 1 frames)
  - `open android starts scrcpy with phone size`(phone true → maxSize 1024)
  - `same device shares one session` (open twice → same session id, one attach)
  - `slow viewer does not delay fast viewer` (viewer A `bufferedAmount` 2MB → nothing sent to A while B gets every frame; when A clears, only 1 latest JPEG)
  - `h264 drops deltas until next key when backlog exceeds 2MB`
  - `idle session closes 60s after last viewer` (fake clock)
  - `reconnects after tunnel close` (tunnel onClosed → state reconnecting → new tunnel and attach → live; disconnected after 30 seconds)
  - `stream end marks disconnected`
  - `adb refused maps to adb_not_running`, `android attach refused maps to android_boot_refused`
  - `ios touch goes to serve-sim ws as 0x03+json`, `ios home uses emulator.button`, `android back uses keycode 4`
  - `shutdown calls emulator.shutdown for ios`
  - `device-ws.test.ts`: `requires auth like api ws` (401 without token or cookie), `revoked phone device-ws closes` (device revoked → 4401), `unknown session closes with 4404`, `invalid input is ignored with error status`.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/server test -- devices device-ws` → modules missing.
- [ ] **Step 3: Implement** — as in the Calls section. MJPEG is cut into JPEGs at the `multipart/x-mixed-replace` boundary. One input WS (serve-sim) per session, a `ws` client over a tunnel stream (using the tunnel Duplex through the `createConnection` option).
- [ ] **Step 4: Confirm it passes** — `pnpm --filter @krill/server test` PASS.
- [ ] **Step 5: Commit** — `server(device): device list, screen sessions, device WS`.

### Task 7: web — device tab (Mac window)

**Files:**
- Create: `apps/web/src/device/DevicePicker.tsx`, `apps/web/src/device/DevicePane.tsx`, `apps/web/src/device/device-stream.ts` (WS and decoder), `apps/web/src/device/device-input.ts` (mouse and keys → `DeviceInput`)
- Modify: `apps/web/src/api/store.ts` (`DeviceTab = { id; kind: 'device'; hostId; deviceId; title; platform }`, `openDevice`), `api/client.ts` and `api/mock.ts` (list, open, shut down, fake frames), `terminal/NewTabMenu.tsx` (`New simulator`), `main.tsx` (renderTab), `i18n/ko.ts` and `en.ts`, `chrome/TabRow.tsx` (icon)
- Test: `apps/web/test/device-input.test.ts`, `test/device-pane.test.tsx`, `test/device-picker.test.tsx`

**Interfaces:**
- Consumes: formats of Task 5, REST and WS of Task 6.
- Produces: `openDevice(hostId, device: DeviceSummary): Promise<void>`(store), `DevicePane({ store, tab, active, mobile? })`.

- [ ] **Step 1: Failing tests**
  - `device-input.test.ts`: `mouse drag becomes touch begin/move/end in 0..1` (canvas 200×400, contain at the device ratio, click (100,200) → 0.5,0.5), `click outside device image is ignored` (letterbox area), `wheel becomes swipe`, `typing sends text and special keys` (Enter → key enter, 'ab' → text).
  - `device-pane.test.tsx` (fake stream): `shows starting then draws jpeg` (createImageBitmap called), `shows reconnecting and disconnected with reopen button`, `error code android_boot_refused shows message`, `copy device id button copies orca id`, `shutdown asks confirm twice`, `no VideoDecoder shows unsupported message for android`.
  - `device-picker.test.tsx`: `groups by platform with state`, `defaults to tab worktree host`, `shows availability message when ios unavailable`.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/web test -- device` → modules missing.
- [ ] **Step 3: Implement** — the device frame and toolbar use the mockup tokens, with orca `emulator-pane/frame/*` and `devices/emulator-pane-toolbar.tsx` as references. H.264 uses `VideoDecoder` in `device-stream.ts` (`configure` on the config frame, decoding from key).
- [ ] **Step 4: Confirm it passes** — `pnpm --filter @krill/web test` PASS.
- [ ] **Step 5: Commit** — `web(device): device picker and device tab`.

### Task 8: web — phone device tab

**Files:**
- Modify: `apps/web/src/mobile/NewTabSheet.tsx` (simulator item), `apps/web/src/main.tsx` (device in the mobile renderTab), `apps/web/src/device/DevicePane.tsx` (`mobile` layout: fit to screen width, toolbar folded below), `api/store.ts` (`phone: true` in the open body on a phone)
- Test: `apps/web/test/mobile-device.test.tsx`

- [ ] **Step 1: Failing tests** — `new tab sheet lists devices of worktree host`, `phone open sends phone true`, `touch events map to touch input` (pointer touch → begin/move/end), `toolbar collapses below screen`.
- [ ] **Step 2: Confirm failure** — `pnpm --filter @krill/web test -- mobile-device` → fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm it passes** — PASS.
- [ ] **Step 5: Commit** — `web(device): phone device tab`.

### Task 9: e2e, real check, documents

**Files:**
- Create: `apps/web/e2e/device-mock.spec.ts`, `apps/web/e2e/device.spec.ts` (real, `KRILL_E2E_HOST`+`KRILL_E2E_DEVICE=1`), `docs/analysis/31-emulator.md`
- Modify: `apps/web/e2e/real-server.ts` (the device list is filtered to show only devices with the `krill-conf-` prefix), `docs/analysis/README.md`, section 7 of the parent design (link to the results in the bundle list)

- [ ] **Step 1: Fake e2e** — `device-mock.spec.ts` (1440×900, 390×844): `+` → New simulator → choose a device → a tab opens, fake JPEG frames are drawn on the canvas (pixel check), click → input message sent to the server (recorded by the fake API), the tab does not stop even when imitating a slow screen, toolbar position on the phone screen.
- [ ] **Step 2: Real e2e (local Mac)** — create a test simulator `krill-conf-sim-*` and open it in a krill tab, tap where the Settings icon is → the screen changes (frame hash changes) → home button → clean up. If there is an Android system image, the same check with `krill-conf-avd-*`.
- [ ] **Step 3: Remote measurement** — if the remote Mac has `krill-conf-sim-*` (otherwise create it in an orca terminal on the remote Mac and delete it at the end), open it in krill on the local Mac, measure fps and tap→screen change latency 10 times and record the medians.
- [ ] **Step 4: Confirm the runs** — `pnpm --filter @krill/web e2e -- device-mock` PASS, `KRILL_E2E_HOST=macbook KRILL_E2E_DEVICE=1 pnpm --filter @krill/web e2e -- device` PASS, `pnpm check` PASS.
- [ ] **Step 5: Documents** — `docs/analysis/31-emulator.md`: what was built, how to use it (Mac and phone), measurements (local and remote), what shows on Windows and without the Android SDK, remaining risks.
- [ ] **Step 6: Commit** — `docs(device): simulator and emulator pane results and e2e`.
