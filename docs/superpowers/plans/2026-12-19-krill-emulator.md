# krill 시뮬레이터·에뮬레이터 칸 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** krill 가운데 칸(맥 창·폰)에서 orca 기기의 iOS 시뮬레이터와 Android 에뮬레이터를 실시간으로 보고 탭·스와이프·키보드·버튼으로 조작한다.

**Architecture:** krill 서버가 orca `network.portForward` 터널을 연다. iOS는 orca `emulator.attach`가 알려 준 serve-sim 포트(MJPEG·입력 WS)를, Android는 그 기기의 adb(5037)를 이 터널로 가져온다. Android 화면은 krill이 adb 위에서 scrcpy-server를 직접 돌려 받는다. 서버는 기기마다 화면 세션 하나를 두고, 기기 전용 WebSocket으로 화면에 영상(바이너리)과 상태(JSON)를 보내고 입력(JSON)을 받는다. 느린 화면에는 최신 프레임만 보낸다.

**Tech Stack:** orca(MIT) 클론 코드 묶음(esbuild, `packages/orca-client/out/orca.mjs`), Node `net`·`stream`, ws, Hono, zod, React 19, Canvas·`createImageBitmap`, WebCodecs `VideoDecoder`, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-emulator-design.md`(탐사: `spikes/emulator-probe/`, `spikes/emulator-tunnel/`)

## Global Constraints

- orca 코드는 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e` 클론에서만 가져오고 `packages/orca-client/src/orca.ts`(단일 입구)로 묶는다. 묶음을 따로 만들지 않는다(E2EE 호스트 기록 상태가 갈라진다, 탐사 확인). 가져온 파일 목록을 `packages/orca-client/NOTICE.md`에 더한다.
- orca 응답을 다루는 코드는 `packages/orca-client`에만 둔다. 모르는 응답은 `UnexpectedOrcaResponse`(메서드 이름 + 받은 값)로 올린다.
- 터널 client capability: `network.portForward.v1`, `network.browserTunnel.window.v2`.
- 터널로 여는 목적지는 attach가 돌려준 serve-sim 포트와 adb 포트 `5037`뿐이다(호스트 `127.0.0.1`). 웹은 주소·포트를 정하지 못한다.
- `emulator.attach`에 `worktree`를 넘기지 않는다(사용자 결정). 서버는 `emulator.kill`을 부르지 않는다.
- scrcpy-server는 v2.4 jar를 `packages/orca-client/vendor/scrcpy-server-v2.4`로 넣고 sha256을 코드에 고정한다. NOTICE에 Apache-2.0 고지를 더한다. 기기 안 경로는 `/data/local/tmp/krill-scrcpy-server-v2.4.jar`.
- scrcpy 크기·비트레이트: 세션을 연 첫 화면이 폰이면 `max_size=1024`, 아니면 `1600`, `video_bit_rate=4000000`, `video_codec=h264`, `audio=false`.
- 화면 세션 유휴 종료: 마지막 화면이 떠나고 60초. 끊김 재연결 한도: 30초.
- 시험 자원 이름: iOS `krill-conf-sim-<임의>`, Android AVD `krill-conf-avd-<임의>`. 정리 코드는 지우기 전에 대상을 출력하고 이 접두어일 때만 지운다. 실사용 시뮬레이터·AVD는 읽기만 한다.
- Android SDK 경로는 `ANDROID_HOME`, 없으면 `/opt/homebrew/share/android-commandlinetools`, `~/Library/Android/sdk` 순서로 찾는다(적합성 시험용).
- 코드 주석·문서·커밋은 한국어, 커밋 형식 `영역(범위): 한국어 요약`. 커밋 전 `pnpm check`.
- 토큰·페어링 코드·기기 이름·udid를 로그·커밋·캡처에 남기지 않는다(로그에서는 가린다).

## 판단(계획 단계)

- **영상 전송 경로:** 기존 `/api/v1/ws`(JSON)에 섞지 않고 기기 전용 WebSocket `/api/v1/device-ws?session=<id>`를 둔다. 인증·Origin 확인은 `/api/v1/ws`와 같은 함수를 쓴다(`ws.ts`의 `handleUpgrade`를 경로별로 나눈다).
- **바이너리 프레임 형식(서버→화면):** 머리 16바이트 = `u8 kind`(1 jpeg, 2 h264-config, 3 h264-key, 4 h264-delta) + `u8 0` + `u16 width` + `u16 height` + `u16 0` + `f64 ptsMs`(빅엔디언), 뒤에 데이터. JSON 메시지(상태)는 문자열 메시지로 보낸다.
- **프레임 버리기:** 화면별 대기열은 "최신 1개"(JPEG) 또는 "마지막 config + 마지막 키프레임부터의 delta들, 최대 2MB"(H.264). 넘치면 다음 키프레임까지 delta를 버린다. scrcpy는 키프레임 주기를 2초로 둔다(`video_codec_options`, 정확한 인자는 scrcpy 2.4 서버 옵션에서 확인). `ws.bufferedAmount > 1MB`면 그 화면에는 보내지 않고 대기열만 갱신한다.
- **터널 창 보충:** 터널 스트림에서 읽은 바이트는 파서가 프레임으로 만든 즉시 소비한 것으로 본다(Node `Duplex` 기본 흐름, orca `pipeUpstreamToClient`와 같은 방식). 화면 속도는 대기열이 흡수한다.
- **iOS 입력:** serve-sim 입력 WS에 `0x03` + JSON `{type:'begin'|'move'|'end', x, y}`(0..1) — 탐사로 확인. 키·글자는 `emulator.type`, 버튼은 `emulator.button`(`home`, `side_button`), 회전은 `emulator.rotate`.
- **Android 입력:** scrcpy 제어 소켓(`control=true`)에 orca `encodeInjectTouchEvent`, `encodeInjectKeycode`, `encodeInjectText`. 뒤로·홈은 keycode `4`·`3`, 회전은 `adb shell settings put system user_rotation`(빌더가 orca `android-input-commands`에서 확인).
- **Android 켜기:** 꺼진 AVD는 `emulator.attach { device, backend: 'android' }`를 한 번 시도한다. 거절·실패면 세션 상태 `error`, 코드 `android_boot_refused`, 문구 "그 기기의 orca에서 에뮬레이터를 켜 주세요". adb 포트가 닫혀 있으면(`destination_error`) 코드 `adb_not_running`, 같은 문구.
- **기기 id:** krill 기기 id = `<platform>:<orca device id>`(iOS udid, Android AVD 이름 또는 adb serial). 켜진 Android는 adb serial(`emulator-5554`)과 AVD 이름을 `adb -s <serial> emu avd name`으로 맞춘다.
- **목록 합치기:** iOS는 `emulator.listDevices`의 `backend:'ios'`. Android는 `backend:'android'` 항목(AVD) + 터널 adb `host:devices`(켜진 serial). Windows 기기는 iOS 항목이 원래 없다.
- **웹 그리기:** JPEG는 `createImageBitmap(blob)` → 캔버스. H.264는 `VideoDecoder`(codec 문자열은 SPS에서 `avc1.PPCCLL`로 만든다, orca `h264-sps-picture-size` 참고). `VideoDecoder`가 없으면 "이 브라우저는 Android 화면을 지원하지 않습니다".
- **화면 크기:** 기기 칸은 기기 화면 비율을 지키며 칸 안에 맞춘다(contain). 좌표는 캔버스 안 위치 ÷ 크기로 0..1.
- **`+` 메뉴 문구:** en `New simulator`, ko `새 시뮬레이터`. 기기 고르기 제목 en `Choose a device`, ko `기기 고르기`. 나머지 문구는 빌더가 시안 어조로.

## Review Focus

- 맥미니(원격) 기기를 맥북 krill에서 열 때 지연·fps가 쓸 만한지. → Task 9 실제 확인에서 잰다(설계 §9 원격).
- 폰과 맥 창이 같은 기기를 동시에 볼 때, 느린 폰 때문에 맥 창 화면이 늦어지지 않아야 한다. → Task 6 `slow viewer does not delay fast viewer`.
- orca 앱이 재시작되거나 Tailscale이 끊겨 터널이 죽었다가 돌아오면 같은 탭에서 화면이 다시 이어져야 한다(30초 안). → Task 6 `reconnects after tunnel close`.
- 사용자가 orca 쪽에서 시뮬레이터를 끄면(Shutdown) krill 탭은 멈춘 화면이 아니라 `disconnected`와 다시 열기를 보여야 한다. → Task 6 `stream end marks disconnected`.
- 기기 쿠키를 해제한 폰의 기기 WS는 바로 끊겨야 한다. → Task 6 `revoked phone device-ws closes`.

---

### Task 1: orca-client — 터널

**Files:**
- Modify: `packages/orca-client/src/orca.ts`(터널 클라이언트 표면 export), `src/orca-runtime.ts`(타입 선언), `src/index.ts`, `NOTICE.md`
- Create: `packages/orca-client/src/tunnel.ts`
- Test: `packages/orca-client/test/tunnel.test.ts`, `test/bundle.test.ts`(존재 확인 추가), `conformance/tunnel.conformance.test.ts`

**Interfaces:**
- Produces:
  - `openTunnel(conn: OrcaConnection, opts?: { windowV2?: boolean; onClosed?(e: Error): void }): Promise<OrcaTunnel>`
  - `type OrcaTunnel = { generation: number; windowV2: boolean; open(port: number): Promise<Duplex>; close(): void; closed: boolean }` — `open`은 호스트 `127.0.0.1:<port>`로 스트림을 연다. 거절은 `TunnelOpenError { code: 'destination_blocked' | 'destination_error' | string }`.
  - `TUNNEL_CAPABILITIES = ['network.portForward.v1', 'network.browserTunnel.window.v2'] as const`

- [ ] **Step 1: 실패하는 시험** — `tunnel.test.ts`(가짜 `subscribeRemoteRuntimeTransport` 주입): `opens with both capabilities`(구독 options.clientCapabilities가 정확히 두 값), `ready event yields tunnel with generation and windowV2`(`{type:'ready', tunnelGeneration: 3, capabilities:['network.browserTunnel.window.v2']}` → generation 3, windowV2 true), `unknown response rejects with UnexpectedOrcaResponse`(메시지에 `network.portForward`), `closed event before ready rejects`, `socket close after ready calls onClosed and marks closed`. `bundle.test.ts`: `BrowserNetworkTunnelClient`, `pipeUpstreamToClient`, `BrowserNetworkTunnelEvent`가 묶음에 있다.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/orca-client test -- tunnel bundle` → 모듈·export 없음.
- [ ] **Step 3: 구현** — `spikes/emulator-tunnel/tunnel.ts`·`orca-tunnel-entry.ts`의 export를 `orca.ts`로 옮긴다. `openTunnel`은 주입 가능한 `subscribe`(기본 `orca.subscribeRemoteRuntimeTransport`)를 받는다. `open(port)`는 `client.open({host:'127.0.0.1', port})`가 돌려준 orca duplex를 Node `Duplex`로 감싼다(읽기는 `pipeUpstreamToClient` 방식으로 창 보충).
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `pnpm --filter @krill/orca-client typecheck` PASS.
- [ ] **Step 5: 적합성** — `tunnel.conformance.test.ts`(`HOST=macbook`에서만, 같은 기기라 가능): 시험이 `127.0.0.1:<임의>`에 에코 TCP 서버를 띄우고 터널로 열어 1MB를 왕복한다. orca 런타임 포트를 열면 `destination_blocked`. `pnpm --filter @krill/orca-client conformance -- tunnel` PASS.
- [ ] **Step 6: 커밋** — `orca-client(tunnel): orca 포트 터널 클라이언트`.

### Task 2: orca-client — 에뮬레이터 RPC

**Files:**
- Create: `packages/orca-client/src/emulator.ts`, `test/fixtures/emulator-*.json`(탐사 응답, 이름 가림)
- Modify: `src/index.ts`
- Test: `test/emulator.test.ts`, `conformance/emulator.conformance.test.ts`

**Interfaces:**
- Produces: `orcaEmulator` 객체(`OrcaUsage`와 같은 모양):
  - `availability(conn): Promise<{ platform: string; iosReady: boolean; android: { sdkFound: boolean; message?: string } ; message: string }>`
  - `listDevices(conn): Promise<OrcaEmuDevice[]>`, `type OrcaEmuDevice = { backend: 'ios'|'android'; id: string; name: string; state: 'booted'|'shutdown'|string }`
  - `attach(conn, p: { device: string; backend: 'ios'|'android' }): Promise<{ backend; deviceId: string; streamPort: number; streamPath: string; inputPath: string; codec: 'mjpeg'|'h264' }>` — `streamUrl`·`wsUrl`이 `http(s)://127.0.0.1:<port>/…`가 아니면 `UnexpectedOrcaResponse`.
  - `shutdown(conn, device)`, `button(conn, device, name)`, `rotate(conn, device, orientation)`, `type(conn, device, text)`
  - `type OrcaEmulator = typeof orcaEmulator`

- [ ] **Step 1: 실패하는 시험** — fixture로: `parses availability`(macbook: iosReady true, android.sdkFound false), `parses windows availability`(platform win32, iosReady false), `parses device list`, `attach maps urls to port and paths`(`http://127.0.0.1:3100/helper/X/stream.mjpeg` → port 3100, streamPath `/helper/X/stream.mjpeg`, inputPath `/helper/X/ws`, codec mjpeg), `attach rejects non-loopback url`, `unknown attach shape throws with method name`.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/orca-client test -- emulator` → 모듈 없음.
- [ ] **Step 3: 구현** — zod `.passthrough()` 모양, `callOrca` 사용.
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: 적합성** — `emulator.conformance.test.ts`(맥 기기만): `xcrun simctl create krill-conf-sim-<임의> "iPhone 17 Pro" <최신 iOS 런타임>` → `attach` → Task 1 터널로 `streamPort` MJPEG에서 JPEG 3장 이상 → 입력 WS 스와이프 → `shutdown` → `simctl delete`(대상 출력 뒤). 원격(macmini)은 `simctl`을 쓸 수 없으므로 기존 기기 목록에서 `krill-conf-sim-` 접두어 기기가 있을 때만 실행하고 없으면 건너뛴다(사유 출력).
- [ ] **Step 6: 커밋** — `orca-client(emulator): 에뮬레이터 RPC와 적합성 시험`.

### Task 3: orca-client — adb 클라이언트

**Files:**
- Create: `packages/orca-client/src/adb.ts`
- Test: `test/adb.test.ts`(가짜 adb 서버: 같은 프로세스 TCP 서버가 스마트 소켓 프로토콜로 답함)

**Interfaces:**
- Consumes: 스트림 공장 `open: () => Promise<Duplex>`(Task 1 `tunnel.open(5037)`을 감싸 넘긴다).
- Produces: `class AdbClient { constructor(open: () => Promise<Duplex>); version(): Promise<number>; devices(): Promise<{ serial: string; state: string }[]>; shell(serial: string, cmd: string): Promise<string>; push(serial: string, path: string, data: Uint8Array, mode?: number): Promise<void>; openService(serial: string, service: string): Promise<Duplex>; avdName(serial: string): Promise<string> }`, `class AdbError extends Error { status: 'FAIL' | 'closed' }`

- [ ] **Step 1: 실패하는 시험** — `version parses hex`(서버 `OKAY0004` + `0029` → 41), `devices parses lines`(`emulator-5554\tdevice\nX\toffline` → 두 항목), `shell collects output until close`, `push sends SEND/DATA/DONE and checks OKAY`(64KiB 넘는 데이터가 DATA 두 개로 나뉨, mode 기본 `33188`), `FAIL surfaces message`(`FAIL0005nope!` → `AdbError` 메시지 `nope!`), `openService returns stream after transport`(가짜 서버가 `host:transport:S` → `localabstract:x` 순서로 받음).
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/orca-client test -- adb` → 모듈 없음.
- [ ] **Step 3: 구현** — 탐사 `q2-adb.ts`의 `AdbSock`을 정리. 요청 하나에 스트림 하나. `avdName`은 `shell(serial, 'getprop ro.boot.qemu.avd_name')`.
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: 커밋** — `orca-client(adb): 스트림 위 adb 클라이언트`.

### Task 4: orca-client — scrcpy 세션

**Files:**
- Create: `packages/orca-client/src/scrcpy.ts`, `packages/orca-client/vendor/scrcpy-server-v2.4`
- Modify: `src/orca.ts`(orca `scrcpy-video-frame-parser`, `scrcpy-control-protocol` export), `NOTICE.md`(scrcpy Apache-2.0)
- Test: `test/scrcpy.test.ts`, `conformance/android.conformance.test.ts`

**Interfaces:**
- Consumes: Task 3 `AdbClient`.
- Produces:
  - `startScrcpy(adb: AdbClient, serial: string, opts: { maxSize: number; bitRate: number }): Promise<ScrcpySession>`
  - `type ScrcpySession = { width: number; height: number; onPacket(cb: (p: { kind: 'config'|'key'|'delta'; ptsMs: number; data: Uint8Array }) => void): void; onEnd(cb: (e?: Error) => void): void; touch(action: 'down'|'move'|'up', x: number, y: number): void; key(keycode: number): void; text(text: string): void; close(): void }` — 좌표 x, y는 0..1(세션이 화면 크기로 바꾼다).
  - `SCRCPY_JAR_SHA256: string`

- [ ] **Step 1: 실패하는 시험** — 가짜 `AdbClient`로: `pushes jar once per serial when hash differs`(기기 `sha256sum` 결과가 같으면 push 안 함), `starts server with expected args`(shell 명령에 `tunnel_forward=true`, `video_codec=h264`, `audio=false`, `control=true`, `max_size=1024`, `video_bit_rate=4000000`, `scid=`), `parses meta and packets`(녹화한 머리 바이트: 64바이트 이름 + `h264` + 576×1280, 이어 config·key·delta 패킷 → kind 순서 `config,key,delta`), `touch maps 0..1 to pixels`(0.5,0.5 → 288,640을 `encodeInjectTouchEvent`에 넘김), `close kills server stream and ends`.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/orca-client test -- scrcpy` → 모듈 없음.
- [ ] **Step 3: 구현** — orca `scrcpy-server-deploy`·`scrcpy-stream-session`의 인자와 순서를 따른다. 비디오 소켓 → 제어 소켓 순서로 `localabstract:scrcpy_<scid>`를 연다(준비 바이트 재시도 최대 10초). jar는 `vendor/`에서 읽고 sha256 확인.
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: 적합성** — `android.conformance.test.ts`(SDK 시스템 이미지가 있는 기기만, 없으면 사유 출력 후 건너뜀): `avdmanager create avd -n krill-conf-avd-<임의>` → `emulator -avd … -no-window -no-audio` 실행(PID 기록) → `adb start-server` → 터널 adb `devices`에 나올 때까지 대기 → `startScrcpy` → 5초에 key 패킷 1개 이상 → `touch` → 종료(기록한 PID에만 SIGTERM, `adb emu kill` 우선) → AVD 삭제(대상 출력 뒤). `pnpm --filter @krill/orca-client conformance -- android` PASS.
- [ ] **Step 6: 커밋** — `orca-client(scrcpy): Android 화면·제어 세션`.

### Task 5: protocol — 기기 타입

**Files:**
- Create: `packages/protocol/src/device.ts`
- Modify: `packages/protocol/src/index.ts`, `src/hosts.ts`(필요하면)
- Test: `packages/protocol/test/device.test.ts`

**Interfaces:**
- Produces:
  - `DeviceSummary = z.object({ hostId: z.string(), id: z.string() /* '<platform>:<orca id>' */, platform: z.enum(['ios','android']), name: z.string(), state: z.enum(['booted','shutdown']) })`
  - `DeviceListResponse = z.object({ devices: z.array(DeviceSummary), ios: z.object({ available: z.boolean(), message: z.string().optional() }), android: z.object({ available: z.boolean(), message: z.string().optional() }) })`
  - `DeviceOpenResponse = z.object({ session: z.string() })`
  - `DeviceStatus = z.object({ type: z.literal('status'), state: z.enum(['starting','live','reconnecting','disconnected','error']), code: z.string().optional(), message: z.string().optional(), width: z.number().optional(), height: z.number().optional() })`
  - `DeviceInput = z.discriminatedUnion('type', [ touch{phase:'begin'|'move'|'end', x:0..1, y:0..1}, text{text: max 300}, key{key: 'enter'|'backspace'|'escape'|'tab'|'arrowUp'|'arrowDown'|'arrowLeft'|'arrowRight'}, button{name:'home'|'back'|'lock'}, rotate{} ])`
  - `encodeDeviceFrame(kind: 1|2|3|4, w: number, h: number, ptsMs: number, data: Uint8Array): Uint8Array`, `decodeDeviceFrame(b: ArrayBuffer): { kind; width; height; ptsMs; data }`(판단 절 형식)

- [ ] **Step 1: 실패하는 시험** — 입력 경계(x 1.01 거절, text 301자 거절, 모르는 type 거절), 프레임 머리 왕복(kind 3, 576×1280, pts 1234.5, 데이터 3바이트), 16바이트보다 짧으면 decode 오류.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/protocol test -- device` → 모듈 없음.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: 커밋** — `protocol(device): 기기 목록·입력·프레임 형식`.

### Task 6: server — 기기 서비스·REST·기기 WS

**Files:**
- Create: `packages/server/src/devices.ts`(DeviceService), `src/device-routes.ts`, `src/device-ws.ts`
- Modify: `src/orca-deps.ts`(`openTunnel`, `emulator`, `AdbClient`, `startScrcpy` 주입), `src/index.ts`, `src/external.ts`(외부 리스너에도 마운트), `src/ws.ts`(업그레이드 경로 분기)
- Test: `packages/server/test/devices.test.ts`, `test/device-ws.test.ts`

**Interfaces:**
- Consumes: Task 1–5.
- Produces:
  - `GET /api/v1/hosts/:id/devices` → `DeviceListResponse`
  - `POST /api/v1/hosts/:id/devices/:deviceId/open` body `{ phone?: boolean }` → `DeviceOpenResponse`
  - `POST /api/v1/hosts/:id/devices/:deviceId/shutdown` → 204
  - WS `/api/v1/device-ws?session=<id>`: 서버→화면 `DeviceStatus`(텍스트) + 프레임(바이너리), 화면→서버 `DeviceInput`(텍스트).
  - `class DeviceService { list(hostId); open(hostId, deviceId, phone): Promise<string>; attachViewer(session, viewer): () => void; input(session, DeviceInput); shutdown(hostId, deviceId) }` — 기기당 세션 하나, 호스트당 터널 하나(지연 생성, 마지막 세션이 닫히면 닫음).

- [ ] **Step 1: 실패하는 시험** — 가짜 deps(가짜 터널·emulator·adb·scrcpy)로:
  - `list merges ios and android`(iOS 1 + AVD 1 + 켜진 serial 1, serial↔AVD 이름 맞춤 → 2개, android state booted)
  - `list on windows host hides ios`
  - `open ios attaches without worktree and streams jpeg`(attach params에 `worktree` 없음, 터널 open 포트 = attach port, MJPEG 경계 파싱 → kind 1 프레임)
  - `open android starts scrcpy with phone size`(phone true → maxSize 1024)
  - `same device shares one session`(open 두 번 → 같은 session id, attach 한 번)
  - `slow viewer does not delay fast viewer`(viewer A `bufferedAmount` 2MB → A에는 안 보내고 B는 매 프레임 받음; A가 풀리면 최신 JPEG 1장만)
  - `h264 drops deltas until next key when backlog exceeds 2MB`
  - `idle session closes 60s after last viewer`(가짜 시계)
  - `reconnects after tunnel close`(터널 onClosed → 상태 reconnecting → 새 터널·attach → live; 30초 넘으면 disconnected)
  - `stream end marks disconnected`
  - `adb refused maps to adb_not_running`, `android attach refused maps to android_boot_refused`
  - `ios touch goes to serve-sim ws as 0x03+json`, `ios home uses emulator.button`, `android back uses keycode 4`
  - `shutdown calls emulator.shutdown for ios`
  - `device-ws.test.ts`: `requires auth like api ws`(토큰·쿠키 없으면 401), `revoked phone device-ws closes`(기기 해제 → 4401), `unknown session closes with 4404`, `invalid input is ignored with error status`.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/server test -- devices device-ws` → 모듈 없음.
- [ ] **Step 3: 구현** — 판단 절대로. MJPEG는 `multipart/x-mixed-replace` 경계로 JPEG를 자른다. 입력 WS(serve-sim)는 세션마다 하나, 터널 스트림 위 `ws` 클라이언트(`createConnection` 옵션으로 터널 Duplex 사용).
- [ ] **Step 4: 통과 확인** — `pnpm --filter @krill/server test` PASS.
- [ ] **Step 5: 커밋** — `server(device): 기기 목록·화면 세션·기기 WS`.

### Task 7: web — 기기 탭(맥 창)

**Files:**
- Create: `apps/web/src/device/DevicePicker.tsx`, `apps/web/src/device/DevicePane.tsx`, `apps/web/src/device/device-stream.ts`(WS·디코더), `apps/web/src/device/device-input.ts`(마우스·키 → `DeviceInput`)
- Modify: `apps/web/src/api/store.ts`(`DeviceTab = { id; kind: 'device'; hostId; deviceId; title; platform }`, `openDevice`), `api/client.ts`·`api/mock.ts`(목록·열기·끄기, 가짜 프레임), `terminal/NewTabMenu.tsx`(`New simulator`), `main.tsx`(renderTab), `i18n/ko.ts`·`en.ts`, `chrome/TabRow.tsx`(아이콘)
- Test: `apps/web/test/device-input.test.ts`, `test/device-pane.test.tsx`, `test/device-picker.test.tsx`

**Interfaces:**
- Consumes: Task 5 형식, Task 6 REST·WS.
- Produces: `openDevice(hostId, device: DeviceSummary): Promise<void>`(store), `DevicePane({ store, tab, active, mobile? })`.

- [ ] **Step 1: 실패하는 시험**
  - `device-input.test.ts`: `mouse drag becomes touch begin/move/end in 0..1`(캔버스 200×400, 기기 비율 그대로 contain, 클릭 (100,200) → 0.5,0.5), `click outside device image is ignored`(letterbox 영역), `wheel becomes swipe`, `typing sends text and special keys`(Enter → key enter, 'ab' → text).
  - `device-pane.test.tsx`(가짜 stream): `shows starting then draws jpeg`(createImageBitmap 호출), `shows reconnecting and disconnected with reopen button`, `error code android_boot_refused shows message`, `copy device id button copies orca id`, `shutdown asks confirm twice`, `no VideoDecoder shows unsupported message for android`.
  - `device-picker.test.tsx`: `groups by platform with state`, `defaults to tab worktree host`, `shows availability message when ios unavailable`.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/web test -- device` → 모듈 없음.
- [ ] **Step 3: 구현** — 기기 테두리·도구 줄은 orca `emulator-pane/frame/*`, `devices/emulator-pane-toolbar.tsx`를 참고해 시안 토큰으로. H.264는 `device-stream.ts`의 `VideoDecoder`(config 프레임에서 `configure`, key부터 decode).
- [ ] **Step 4: 통과 확인** — `pnpm --filter @krill/web test` PASS.
- [ ] **Step 5: 커밋** — `web(device): 기기 고르기와 기기 탭`.

### Task 8: web — 폰 기기 탭

**Files:**
- Modify: `apps/web/src/mobile/NewTabSheet.tsx`(시뮬레이터 항목), `apps/web/src/main.tsx`(모바일 renderTab의 device), `apps/web/src/device/DevicePane.tsx`(`mobile` 배치: 화면 폭 맞춤, 도구 줄 아래 접힘), `api/store.ts`(폰이면 open body `phone: true`)
- Test: `apps/web/test/mobile-device.test.tsx`

- [ ] **Step 1: 실패하는 시험** — `new tab sheet lists devices of worktree host`, `phone open sends phone true`, `touch events map to touch input`(pointer touch → begin/move/end), `toolbar collapses below screen`.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/web test -- mobile-device` → 실패.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: 커밋** — `web(device): 폰 기기 탭`.

### Task 9: e2e·실제 확인·문서

**Files:**
- Create: `apps/web/e2e/device-mock.spec.ts`, `apps/web/e2e/device.spec.ts`(실제, `KRILL_E2E_HOST`+`KRILL_E2E_DEVICE=1`), `docs/analysis/18-emulator.md`
- Modify: `apps/web/e2e/real-server.ts`(기기 목록은 `krill-conf-` 접두어 기기만 보이게 거름), `docs/analysis/README.md`, 상위 설계 7절(묶음 목록에 결과 링크)

- [ ] **Step 1: 가짜 e2e** — `device-mock.spec.ts`(1440×900, 390×844): `+` → New simulator → 기기 고르기 → 탭 열림, 가짜 JPEG 프레임이 캔버스에 그려짐(픽셀 확인), 클릭 → 서버로 간 입력 메시지(가짜 API가 기록), 느린 화면 흉내에서도 탭이 멈추지 않음, 폰 화면에서 도구 줄 위치.
- [ ] **Step 2: 실제 e2e(맥북)** — 시험 시뮬레이터 `krill-conf-sim-*`를 만들어 krill 탭으로 열고, 설정 아이콘 위치 탭 → 화면 변화(프레임 해시 변경) → 홈 버튼 → 정리. Android 시스템 이미지가 있으면 `krill-conf-avd-*`로 같은 확인.
- [ ] **Step 3: 원격 측정** — 맥미니에 `krill-conf-sim-*`가 있으면(없으면 맥미니 orca 터미널로 만들고 끝에 지운다) 맥북 krill에서 열어 fps·탭→화면 변화 지연을 10회 재 중앙값을 기록한다.
- [ ] **Step 4: 실행 확인** — `pnpm --filter @krill/web e2e -- device-mock` PASS, `KRILL_E2E_HOST=macbook KRILL_E2E_DEVICE=1 pnpm --filter @krill/web e2e -- device` PASS, `pnpm check` PASS.
- [ ] **Step 5: 문서** — `docs/analysis/18-emulator.md`: 만든 것, 쓰는 법(맥·폰), 측정값(로컬·원격), Windows·Android SDK 없을 때 보이는 것, 남은 위험.
- [ ] **Step 6: 커밋** — `docs(device): 시뮬레이터·에뮬레이터 칸 결과와 e2e`.
