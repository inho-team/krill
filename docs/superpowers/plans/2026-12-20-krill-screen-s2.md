# S2 화면 탭(서버·웹) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥북 krill의 탭에서 맥미니 화면을 보고 조작하고, 설정에서 화면 모듈을 켜고 끈다.

**Architecture:** krill 서버는 보는 화면마다 데몬의 `/v1/screen`에 연결을 하나씩 열어 프레임과 입력을 그대로 잇는다. 여러 화면 나누기, 프레임 버리기, 밀림 재기는 S1의 데몬(`ScreenHub`)이 이미 한다. 웹은 에뮬레이터 칸의 H.264 재생기를 떼어 함께 쓰고, 탭 종류 `screen`을 더한다.

**Tech Stack:** TypeScript, Node 24, `ws`, hono, zod, React, WebCodecs, vitest, Playwright

**Spec:** `docs/superpowers/specs/2026-12-19-krill-screen-design.md`(5~9절), S1 결과 `docs/analysis/38-s1-screen.md`

## Global Constraints

- 브랜치 `screen-s2`에서 작업한다. 푸시, 병합, `/Applications/krill.app` 교체, 실사용 krill에 맥미니를 등록하는 일은 **그때마다 사용자에게 묻는다.**
- Swift 앱(`packages/screen-mac`)은 바꾸지 않는다. 한 바이트라도 바뀌면 맥미니의 두 권한을 다시 허용해야 한다. 꼭 바꿔야 하면 멈추고 묻는다.
- 켜고 끄기는 맥북의 krill 창에서만 한다. 폰에는 상태만 보인다. 켜짐 상태는 데몬이 저장하고 판단한다.
- 영상은 터미널과 다른 연결을 쓴다.
- `ack`의 `frames`는 이 연결에서 받은 kind 3·4의 누적 수에서 아직 디코더 안에 있는 수를 뺀 값이다. 서버는 `ack`를 만들거나 고치지 않는다.
- 주기 키프레임이 없다. **웹과 서버는 프레임을 골라 버리지 않는다.** 디코더가 망가지면 다시 연결한다. 새 연결은 늘 설정과 키프레임부터 받는다.
- 웹에 보내는 닫기 코드: `4401` 폰 기기 해제(기존), `4403` 화면 꺼짐, `4404` 볼 수 없음(데몬 없음, 등록 해제, 화면 모듈 없음), `1012` 잠깐 끊김. 앞의 셋은 다시 시도하지 않는다.
- Windows 터미널 데몬과 에뮬레이터 칸의 동작을 바꾸지 않는다.
- 화면 내용, 누른 키, 글자, 토큰, 기기 이름, 사용자 이름, 테일넷 주소를 로그·결과·커밋·캡처에 남기지 않는다.
- 문구는 `apps/web/src/i18n/{ko,en}.ts`에 둘 다 넣는다. 한국어는 기존처럼 해요체로 쓴다.
- 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **맥북을 덮었다 열거나 Wi-Fi가 바뀜:** 멈춘 그림을 정상처럼 보이지 않고 저절로 다시 붙어야 한다 → Task 4, 6
- **화면에 초점을 두고 Cmd+W, Cmd+T, Ctrl+\`를 누름:** krill 탭이 닫히거나 새 터미널이 열리지 않고 맥미니로 가야 한다 → Task 6, 8
- **화면 전용 맥에서 새 터미널을 열거나 orca 앱이 꺼짐:** 데몬을 등록하기 전과 똑같이 동작해야 한다 → Task 2
- **키를 누른 채 다른 탭이나 다른 앱으로 감:** 맥미니에 키가 눌린 채 남지 않아야 한다 → Task 5, 6
- **맥북과 폰이 함께 보다가 한쪽이 말없이 끊김:** 다른 쪽은 계속 보이고, 끊긴 쪽의 키는 떼어져야 한다 → Task 3

## 설계와 달라지는 점

| 설계 5절 | 이 계획 | 이유 |
| --- | --- | --- |
| 서버가 에뮬레이터 칸의 화면 세션(나눠 보기, 프레임 버리기, 재연결)을 함께 쓴다 | 서버는 화면마다 데몬 연결을 하나씩 잇기만 한다 | 그 일을 S1의 데몬이 이미 한다. 서버가 또 나누면 `ack`가 끊겨 밀림을 잴 수 없고, 버린 뒤 키프레임을 청할 길도 새로 만들어야 한다 |

대가: 맥북과 폰이 함께 보면 맥미니 → 맥북 구간에 같은 영상이 두 번 흐른다(최대 약 30Mbps).

## S3로 넘기는 것

폰에서는 탭을 열어 보고, 한 손가락으로 누르고 끄는 것까지만 된다. 두 손가락 확대·이동, 길게 눌러 오른쪽 클릭, 폰 자판 글자 입력, 화질 조절은 S3다.

## 파일 구조

| 파일 | 책임 |
| --- | --- |
| `packages/daemon/src/protocol.ts`, `connection.ts`, `daemon.ts` | 맡는 일과 화면 상태 알리기, 원격 켜기·끄기 |
| `packages/server/src/screen-ws.ts`(새로) | 웹 화면 하나와 데몬 화면 연결 하나 잇기 |
| `packages/server/src/{daemon-links,daemon-connection,daemon-routes,terminals,hosts-service,ws}.ts` | 상태 전달, 켜기·끄기 API, 터미널 보낼 곳 |
| `apps/web/src/device/h264-player.ts`(새로) | `device-stream.ts`에서 떼어 낸 디코더 |
| `apps/web/src/screen/screen-stream.ts`(새로) | 화면 WS 하나: 재생, `ack`, 살아 있는지 확인 |
| `apps/web/src/screen/screen-input.ts`(새로) | 키·포인터·휠 이벤트 → `ScreenInput` |
| `apps/web/src/screen/ScreenPane.tsx`(새로) | 화면 칸, 도구 막대, 안내 |
| `apps/web/src/settings/ScreenSwitch.tsx`(새로) | 설정의 켜기·끄기와 권한 안내 |

---

### Task 1: 데몬이 맡는 일을 알리고 원격으로 켜고 끄기

**Files:**
- Modify: `packages/daemon/src/{protocol,connection,daemon,main}.ts`
- Test: `packages/daemon/test/{screen-server,screen-only,main}.test.ts`

**Interfaces:**
- Produces(`@krill/daemon/protocol`):
  - `ScreenInfo = {enabled: boolean, permission?: {screen: boolean, input: boolean}}`(zod). `permission`은 마지막으로 확인한 값이다
  - `hello`에 `terminals?: boolean`(터미널을 맡지 않을 때만 `false`를 보낸다), `screen?: ScreenInfo`(화면 모듈이 있을 때만)
  - 새 메시지 `{type: 'screen', screen: ScreenInfo}`. 켜짐이나 권한이 바뀌면 `/v1/ws` 연결 모두에 보낸다. `screen` 명령으로 바꿔도 보낸다
  - `PUT /v1/screen`, 본문 `{enabled: boolean}`, Bearer 토큰. 200 `ScreenInfo`, 400 본문 틀림, 401 토큰 틀림, 403 Origin 있음, 404 화면 모듈 없음

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// screen-server.test.ts
test('hello가 화면 상태를 알리고, 원격으로 켜면 모든 연결에 알린다', async () => {
  expect(hello).toMatchObject({ screen: { enabled: false } })
  expect((await put({ enabled: true })).status).toBe(200)
  expect(await next(a, 'screen')).toEqual({ type: 'screen', screen: { enabled: true } })
  expect(await next(b, 'screen')).toEqual({ type: 'screen', screen: { enabled: true } })
  // FakeHelper가 hello로 권한을 알리면 한 번 더 온다
  expect(await next(a, 'screen')).toMatchObject({ screen: { permission: { screen: true, input: true } } })
})
test('원격으로 끄면 답하기 전에 보던 화면이 4403으로 닫히기 시작하고 새 접속은 403이다')
test('켜기 요청은 토큰·본문·Origin·화면 모듈을 확인한다') // 401, 400, 403, 404. 네 경우 모두 screen.json이 그대로다
// screen-only.test.ts
test('화면 전용 데몬은 terminals: false를, 터미널 데몬은 아무것도 보내지 않는다')
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/daemon test screen-server screen-only` → FAIL
- [ ] **Step 3: 구현한다.** `PUT`은 `ScreenSetting.set` 뒤 `syncScreen()`을 바로 부른다(1초 확인을 기다리지 않는다). 같은 값을 다시 보내도 200이며 알림은 보내지 않는다. `Connection`은 `{terminals, screen}`을 읽는 함수를 받는다.
- [ ] **Step 4: 맥 설치 안내를 바꾼다.** `MAC_INSTALLED`(`main.ts`)에서 "등록하지 않는다" 문장을 지우고 아래로 바꾼다. `main.test.ts:123`의 시험도 새 안내에 맞춘다.

```
설치했고 켜져 있다. 로그인할 때마다 저절로 켜진다.
처음이면 아래 명령으로 등록 코드를 만들어 krill의 설정 > 기기에 붙여 넣는다.
  ./runtime/node daemon.mjs pair
화면 보기는 꺼져 있다. krill의 설정 > 기기에서 켜고, 이 맥에 권한 창이 뜨면 허용한다.
```

- [ ] **Step 5: 통과를 확인하고 커밋한다.** `pnpm --filter @krill/daemon test` → PASS. `daemon(screen): 맡는 일을 알리고 원격으로 켜고 끈다`

### Task 2: 서버의 화면 상태와 터미널 보낼 곳

**Files:**
- Modify: `packages/protocol/src/hosts.ts`, `packages/server/src/{daemon-connection,daemon-links,daemon-routes,hosts-service,terminals}.ts`, `packages/server/test/fake-daemon.ts`
- Test: `packages/server/test/{terminals,daemon-links,external}.test.ts`

**Interfaces:**
- Consumes: Task 1의 `hello`, `screen` 메시지, `PUT /v1/screen`
- Produces:
  - `DaemonConnection.terminals: boolean`(기본 `true`), `DaemonConnection.screen: ScreenInfo | undefined`. 바뀌면 `'state'`를 낸다
  - `HostSummary.daemon`에 `terminals?: false`, `screen?: {enabled: boolean, permission?: {screen: boolean, input: boolean}}`
  - `DaemonLinks.setScreen(hostId: string, enabled: boolean): Promise<void>`. 실패하면 `ScreenFailed`를 던진다
  - `PUT /api/v1/hosts/:id/daemon/screen`, 본문 `{enabled: boolean}` → `{ok: true}`. 본문이 틀리면 400 `bad_request`, 데몬에 닿지 않으면 400 `daemon_screen_failed`. `mountDaemonRoutes`에만 두어 폰 쪽 리스너에는 없다
  - `fakeDaemon({platform?, terminals?, screen?})`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// terminals.test.ts — fakeDaemon({ platform: 'darwin', terminals: false, screen: { enabled: false } })
test('화면 전용 데몬이 붙은 기기의 새 터미널은 orca가 만든다', async () => {
  expect(await terminals.open(hostId, 'wt-1')).toBe('orca-handle')
  expect(daemon.got).toEqual([]) // create를 보내지 않았다
})
test('화면 전용 데몬이 끊겨 있어도 새 터미널은 orca가 만든다') // 한 번 붙어 hello를 받은 뒤 끊는다
test('화면 전용 데몬만 있고 orca가 꺼져 있으면 데몬이 없을 때와 같은 오류를 낸다') // hosts.tree가 빈 목록을 주지 않는다
// daemon-links.test.ts
test('로컬 창에서 화면을 켜면 기기 상태의 daemon.screen이 바뀐다')
test('데몬에 닿지 않으면 화면 상태를 바꾸지 않고 daemon_screen_failed를 준다')
// external.test.ts
test('폰은 화면을 켜고 끌 수 없다') // PUT → 404, 데몬이 요청을 받지 않음
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/server test terminals daemon-links external` → FAIL
- [ ] **Step 3: 구현한다.** `Terminals.open`과 `HostsService.tree`는 `daemon && daemon.terminals`일 때만 데몬 길로 간다. 서버를 막 켜서 hello를 받기 전에도 맞게 가도록, `terminals: false`를 등록 문서(`Link`)에 `terminals: z.boolean().optional()`로 저장하고 시작할 때 읽는다.
- [ ] **Step 4: 저장한 값의 시험을 더한다.** `'서버를 다시 켠 직후 데몬에 닿지 않아도 화면 전용 기기의 새 터미널은 orca가 만든다'`
- [ ] **Step 5: 통과를 확인하고 커밋한다.** `pnpm --filter @krill/server test && pnpm --filter @krill/protocol test` → PASS. `server(screen): 화면 상태를 알리고 화면 전용 기기의 터미널은 orca로 연다`

### Task 3: 화면 WebSocket 잇기

**Files:**
- Create: `packages/server/src/screen-ws.ts`, `packages/server/test/screen-ws.test.ts`
- Modify: `packages/server/src/{daemon-links,ws,index}.ts`, `packages/protocol/src/screen.ts`

**Interfaces:**
- Consumes: `ScreenInput`, `ScreenStatus`(`@krill/protocol`)
- Produces:
  - `SCREEN_CLOSE = {disabled: 4403, unavailable: 4404, retry: 1012} as const`
  - `DaemonLinks.openScreen(hostId: string): WebSocket | undefined`. 데몬의 `/v1/screen`에 붙는다(`handshakeTimeout` 10초, `perMessageDeflate: false`). 등록이 없으면 `undefined`. 등록을 해제하면 열린 것도 `terminate`한다
  - `screenSocket(ws: WebSocket, open: () => WebSocket | undefined, isRevoked: () => boolean, pingMs = 5000): void`
  - `/api/v1/screen-ws?host=<id>`. 인증, Origin, 폰 해제는 `device-ws`와 같은 길을 탄다

규칙:
- 데몬 → 웹: 글과 바이너리를 바꾸지 않고 보낸다. 데몬의 ping을 받으면 **마지막 상태를 다시 보낸다.** 브라우저는 ping을 볼 수 없어서, 웹은 이것으로 데몬까지 살아 있는지 안다.
- 웹 → 데몬: `ScreenInput`으로 읽히는 것만 보낸다. 나머지와, 데몬에 붙기 전의 입력은 버리고 로그에 남기지 않는다.
- 서버는 웹에 `pingMs`마다 ping을 보내고 두 번 잇달아 답이 없으면 끊는다. 데몬이 재는 것은 서버까지라서, 이것이 없으면 말없이 사라진 폰의 키가 눌린 채 남는다.
- 웹이 끊기면 데몬 연결을 바로 `terminate`한다. 데몬이 눌린 키를 뗀다.
- 닫기 코드: 접속 403·닫힘 4403 → `4403`. 등록 없음, 접속 401·404, 닫힘 4401 → `4404`. 나머지 → `1012`. 데몬의 4401을 그대로 넘기면 폰이 자기 등록이 풀린 것으로 안다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 실제 `startDaemon`에 S1의 `FakeLauncher`(`packages/daemon/test/fake-helper.ts`)를 붙인다.

```ts
test('프레임과 상태가 웹까지 오고 입력과 ack가 앱과 데몬에 닿는다')
test('두 화면이 함께 보다가 한쪽이 ack를 멈춰도 다른 쪽은 계속 받는다') // 60장을 보내 ack하는 쪽은 60장을 모두 받는다
test('한쪽이 말없이 끊기면 release가 앱에 닿고 다른 쪽은 계속 받는다') // pingMs 50, 답하지 않는 클라이언트
test('데몬의 ping마다 마지막 상태를 다시 보낸다')
test('꺼져 있으면 4403, 보는 중에 꺼도 4403')
test('데몬이 없거나 등록이 풀렸으면 4404, 데몬이 꺼지면 1012')
test('폰 기기를 해제하면 4401로 끊기고 그 뒤의 입력은 앱에 닿지 않는다')
test('토큰이 없으면 401, 다른 출처면 403')
test('모르는 입력은 버리고 로그에 남기지 않는다') // log에 보낸 글자가 없다
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/server test screen-ws` → FAIL
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** `pnpm --filter @krill/server test` → PASS
- [ ] **Step 5: 설계 문서 5절의 "krill 서버" 줄을 이 구조로 고치고 커밋한다.** `server(screen): 화면마다 데몬 연결을 하나씩 잇는다`

### Task 4: 재생기 떼어 내기와 화면 스트림

**Files:**
- Create: `apps/web/src/device/h264-player.ts`, `apps/web/src/screen/screen-stream.ts`, `apps/web/test/screen-stream.test.ts`
- Modify: `apps/web/src/device/device-stream.ts`, `apps/web/src/api/client.ts`

**Interfaces:**
- Produces:
  - `createH264Player(opts: {deps: DeviceStreamDeps; maxQueue?: number; onImage(image: DeviceImage, width: number, height: number): void; onError(): void}): {config(data: Uint8Array): void; packet(key: boolean, data: Uint8Array, ptsMs: number): void; readonly decoding: number; close(): void}`. `maxQueue`가 없으면 버리지 않는다. `decoding`은 넣고 아직 나오지 않은 장수다
  - `client.screen.connect(hostId: string, h: {status(s: ScreenStatus): void; frame(b: ArrayBuffer): void; closed(code: number): void}): {send(i: ScreenInput): void; close(): void}`
  - `createScreenStream(opts: {connect(h): Connection; deps: DeviceStreamDeps; sink: ScreenSink; aliveMs?: number}): {send(i: ScreenInput): void; close(): void}`
  - `ScreenSink = {status(s: ScreenStatus): void; draw(image, width, height): void; lost(why: {code: number} | 'silent' | 'decode_failed'): void}`. `lost`는 한 번만 부르고, 부른 뒤에는 스스로 닫힌다
- 기본 `aliveMs`는 12000. 상태나 프레임이 이만큼 오지 않으면 `lost('silent')`다. 데몬은 5초마다 ping을 보낸다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('디코더에서 나온 뒤에 ack를 보낸다', () => {
  h.frame(config); h.frame(key); h.frame(delta)
  expect(sent).toEqual([])
  decoder.output(); expect(sent.at(-1)).toEqual({ type: 'ack', frames: 1 })
  decoder.output(); expect(sent.at(-1)).toEqual({ type: 'ack', frames: 2 })
})
test('키프레임 앞의 delta는 그리지 않지만 ack에는 센다')
test('디코더가 밀려도 프레임을 버리지 않는다') // decodeQueueSize 20에서도 decode를 부른다
test('디코더 오류는 lost(decode_failed) 한 번이고 연결을 닫는다')
test('12초 동안 아무것도 오지 않으면 lost(silent), 상태만 와도 살아 있다') // 가짜 시계
test('닫은 뒤에 나온 그림은 그리지 않고 닫는다')
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/web test screen-stream` → FAIL
- [ ] **Step 3: 재생기를 떼어 낸다.** `device-stream.ts`는 `maxQueue: 8`로 쓰고, 오류 뒤 다음 키프레임에서 다시 세우는 일과 실패 횟수는 지금처럼 `device-stream.ts`가 맡는다. `device-stream.test.ts`는 고치지 않고 통과해야 한다.
- [ ] **Step 4: 화면 스트림과 `client.screen`을 구현한다.**
- [ ] **Step 5: 통과를 확인하고 커밋한다.** `pnpm --filter @krill/web test screen-stream device-stream device-pane` → PASS. `web(screen): H.264 재생기를 나누고 화면 스트림을 만든다`

### Task 5: 키와 포인터

**Files:**
- Create: `apps/web/src/screen/screen-input.ts`, `apps/web/test/screen-input.test.ts`

**Interfaces:**
- Produces:
  - `class ScreenKeys { constructor(send: (i: ScreenInput) => void, mac: boolean); down(e: KeyLike): void; up(e: KeyLike): void; press(codes: string[]): void; release(): void }`. `KeyLike = Pick<KeyboardEvent, 'code'|'key'|'shiftKey'|'ctrlKey'|'altKey'|'metaKey'>`
  - `class ScreenPointer { constructor(send); move(e, box: DOMRect): void; down(e, box): void; wheel(e): void }`
  - `SHORTCUTS: {id: 'hangul'|'switchApp'|'spotlight'|'missionControl'; codes: string[]}[]` = `['ControlLeft','Space']`, `['MetaLeft','Tab']`, `['MetaLeft','Space']`, `['ControlLeft','ArrowUp']`
- 값: 수정 키 비트 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd. 두 번 누르기는 500ms, 5px 안이고 단추가 같을 때 3까지 센다. 휠은 줄 16px, 쪽 400px로 바꾼다. 기존 구현 `packages/daemon/scripts/screen-check.html`을 따른다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('한글 입력 상태에서도 글자가 아니라 키 위치를 보낸다') // key 'ㅁ', code 'KeyA' → {type:'key',code:'KeyA',down:true,mods:0}
test('맥에서 Cmd를 떼면 그동안 뗀 줄 몰랐던 글자 키도 뗀다') // 맥 브라우저는 Cmd를 누른 동안 keyup을 주지 않는다
test('단축키 단추는 차례로 누르고 거꾸로 뗀다', () => {
  keys.press(['MetaLeft', 'Tab'])
  expect(sent).toEqual([
    { type: 'key', code: 'MetaLeft', down: true, mods: 8 }, { type: 'key', code: 'Tab', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: false, mods: 8 }, { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
})
test('CapsLock은 Ctrl+Space로 보낸다') // 맥: keydown과 keyup이 각각 한 번 누른 것. 그 밖: keydown만
test('code가 없거나 32자를 넘는 키는 보내지 않는다')
test('작은 휠 움직임을 모아 1px이 되면 보내고 나머지를 남긴다') // 0.4를 세 번 → dy 1 한 번. 방향이 바뀌면 나머지를 버린다
test('휠은 한 번에 ±2000을 넘지 않는다')
test('칸 밖으로 끌면 0..1 가장자리에 붙인다')
test('단추를 바꾸거나 멀리 누르면 다시 한 번 누르기로 센다')
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/web test screen-input` → FAIL
- [ ] **Step 3: 구현하고 통과를 확인한다.** React 없이 시험하는 순수 코드로 둔다. 같은 명령 → PASS
- [ ] **Step 4: 커밋한다.** `web(screen): 키와 포인터를 화면 입력으로 바꾼다`

### Task 6: 화면 탭

**Files:**
- Create: `apps/web/src/screen/ScreenPane.tsx`, `apps/web/test/screen-pane.test.tsx`, `apps/web/e2e/screen-mock.spec.ts`, `apps/web/src/api/mock-screen.ts`
- Modify: `apps/web/src/api/{store,mock}.ts`, `apps/web/src/{main,App}.tsx`, `apps/web/src/chrome/TabRow.tsx`, `apps/web/src/terminal/NewTabMenu.tsx`, `apps/web/src/mobile/{NewTabSheet,MobileApp,SessionScreen}.tsx`, `apps/web/src/theme/icons.tsx`, `apps/web/src/i18n/{ko,en}.ts`

**Interfaces:**
- Consumes: `createScreenStream`(Task 4), `ScreenKeys`, `ScreenPointer`, `SHORTCUTS`(Task 5), `HostSummary.daemon.screen`(Task 2)
- Produces:
  - `ScreenTab = {id: string; kind: 'screen'; hostId: string; title: string}`, `store.openScreen(hostId: string): void`(같은 기기의 탭이 있으면 그 탭으로 간다)
  - `<ScreenPane store tab active mobile? deps? />`
  - `NewTabMenu`와 `NewTabSheet`의 `screens?: {hostId: string; name: string}[]`, `onScreen?(hostId: string): void`. `daemon.screen.enabled`인 기기마다 "화면 · <기기 이름>" 한 줄

동작:
- **연결:** 탭이 보이고 문서가 보일 때만 연결한다(`document.visibilityState`). 다시 연결 간격은 0.5, 1, 2, 5초이고 그 뒤로는 5초마다 계속한다. 그림이 한 장 나오면 처음부터 다시 센다. `decode_failed`가 그림 없이 세 번 이어지면 멈추고 "다시 열기"를 보인다.
- **표시:** 이 연결의 첫 그림을 그린 뒤에만 정상으로 보인다. 끊기면 마지막 그림을 어둡게 하고 "다시 연결하는 중…"을 덮는다.
- **초점:** 칸(`tabIndex=0`)이 초점을 가지면 모든 키를 `preventDefault`하고 `stopPropagation`한다. 테두리를 강조색으로 바꾸고 막대에 "입력이 이 컴퓨터로 가요"를 보인다. 칸 밖을 누르면 풀린다.
- **떼기:** 칸의 `blur`, 창의 `blur`, 탭 전환, `pointercancel`에서 `release()`를 부른다.
- **커서:** 영상에 맥미니의 커서가 들어 있으므로 조작할 수 있을 때는 맥북 커서를 숨긴다(`cursor: none`).
- **보기 전용:** `canControl: false`면 `ack`만 보내고 단추를 끄고, 막대에 이유를 보인다.

문구(ko):

| 때 | 문구 |
| --- | --- |
| `starting` | 화면을 여는 중… |
| 다시 연결 | 다시 연결하는 중… |
| `4403` | 이 컴퓨터의 화면이 꺼져 있어요. 맥북 krill의 설정 > 기기에서 켜세요. |
| `4404` | 이 컴퓨터의 화면을 볼 수 없어요. 설정 > 기기에서 krill 데몬 연결을 확인하세요. |
| `no_screen_permission` | 그 컴퓨터에서 화면 기록을 허용해야 해요. 시스템 설정 > 개인정보 보호 및 보안 > 화면 및 시스템 오디오 녹음에서 krill Screen을 켜세요. |
| `helper_failed` | 그 컴퓨터의 화면 앱이 거듭 멈췄어요. |
| `canControl: false` | 보기만 돼요. 조작하려면 그 컴퓨터의 시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용에서 krill Screen을 켜세요. |
| WebCodecs 없음 | 이 브라우저에서는 컴퓨터 화면을 볼 수 없어요. |
| 단추 | 한/영, 앱 전환, Spotlight, Mission Control |

- [ ] **Step 1: 실패하는 시험을 쓴다**

```tsx
test('화면이 켜진 기기만 새 탭 메뉴에 나오고, 같은 기기는 탭이 하나다')
test('첫 그림을 그리기 전과 끊긴 뒤에는 정상으로 보이지 않는다') // data-screen-state: starting → live → reconnecting
test('12초 조용하면 다시 연결하고, 다시 그리면 정상이 된다')
test('4403과 4404는 다시 시도하지 않고 이유를 보인다')
test('화면에 초점이 있으면 Cmd+W와 Ctrl+`가 원격으로만 간다', () => {
  fireEvent.keyDown(pane, { key: '`', code: 'Backquote', ctrlKey: true })
  expect(openTerminal).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(pane, { key: 'w', code: 'KeyW', metaKey: true })).toBe(false) // preventDefault
  expect(sent).toContainEqual({ type: 'key', code: 'KeyW', down: true, mods: 8 })
})
test('키를 누른 채 초점을 잃거나 탭을 옮기거나 창이 가려지면 release를 보낸다')
test('보기 전용이면 입력을 보내지 않고 ack만 보낸다')
test('화면 권한이 없으면 검은 화면 대신 설정 이름을 보인다')
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/web test screen-pane` → FAIL
- [ ] **Step 3: 탭 종류, 메뉴, 칸을 구현한다.** `tab.kind`로 나누는 곳은 `grep -rn "kind === 'device'" apps/web/src`로 모두 찾아 `screen`을 어떻게 다룰지 정한다. `defaultDeviceHost`와 `tabHost`는 `hostId`를 그대로 쓴다.
- [ ] **Step 4: 통과를 확인한다.** 같은 명령 → PASS
- [ ] **Step 5: mock 화면으로 브라우저에서 확인한다.** `mock-screen.ts`는 `mock-device.ts`처럼 움직이는 그림을 낸다. `screen-mock.spec.ts`는 메뉴에서 탭 열기, 누르기, 끊김 표시, 폰 크기에서 열기를 본다. `pnpm --filter @krill/web e2e screen-mock` → PASS
- [ ] **Step 6: 커밋한다.** `web(screen): 컴퓨터 화면 탭`

### Task 7: 설정의 켜기·끄기

**Files:**
- Create: `apps/web/src/settings/ScreenSwitch.tsx`, `apps/web/test/screen-switch.test.tsx`
- Modify: `apps/web/src/settings/{SettingsDialog,DaemonLink}.tsx`, `apps/web/src/mobile/SettingsScreen.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/test/daemon-link.test.tsx`

**Interfaces:**
- Consumes: `PUT /api/v1/hosts/:id/daemon/screen`(Task 2)
- Produces: `client.daemon.setScreen(hostId: string, enabled: boolean): Promise<void>`, `<ScreenSwitch host api? />`. `api`가 없으면(폰) 상태만 보인다. `daemon.screen`이 없으면 아무것도 그리지 않는다

문구(ko):

| 때 | 문구 |
| --- | --- |
| 이름과 상태 | 화면 보기 · 켜짐 / 꺼짐 |
| 켜기 확인 | 켜면 krill에 들어온 사람은 이 컴퓨터를 앞에 앉은 것처럼 쓸 수 있어요. 등록한 폰도 마찬가지예요. |
| 확인 단추 | 화면 켜기 |
| 권한이 빠짐 | 그 컴퓨터에서 krill Screen에 <빠진 이름>을 허용하세요. 권한 창이 뜨지 않으면 화면을 껐다가 몇 초 뒤 다시 켜세요. |
| 빠진 이름 | 화면 및 시스템 오디오 녹음 / 손쉬운 사용 |
| `daemon_screen_failed` | 바꾸지 못했어요. 그 컴퓨터의 krill 데몬이 켜져 있는지 확인하세요. |

`terminals: false`인 기기에서는 `DaemonLink`의 "krill 터미널 연결됨"을 "krill 데몬 연결됨"으로, 해제 확인을 "krill 데몬 연결을 해제할까요? 이 컴퓨터의 화면을 볼 수 없게 돼요."로 바꾼다. 등록하기 전 단추 "krill 터미널 연결"은 어느 쪽인지 모르므로 "krill 데몬 연결"로 바꾼다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```tsx
test('켜려면 경고를 보고 한 번 더 눌러야 하고, 끄기는 바로 된다')
test('데몬이 켜졌다고 알리기 전에는 켜짐으로 보이지 않는다')
test('빠진 권한의 이름만 보인다') // {screen: true, input: false} → "손쉬운 사용"만
test('폰에서는 상태만 보이고 단추가 없다')
test('데몬이 끊겨 있으면 단추를 끈다')
test('화면 전용 기기에서는 터미널 문구를 쓰지 않는다')
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/web test screen-switch daemon-link` → FAIL
- [ ] **Step 3: 구현하고 통과를 확인한다.** 같은 명령과 `pnpm check` → PASS
- [ ] **Step 4: 커밋한다.** `web(settings): 화면 보기를 켜고 끈다`

### Task 8: 맥미니에서 써 보기

**Files:**
- Create: `docs/analysis/`의 다음 번호 `-s2-screen.md`
- Modify: `docs/analysis/README.md`, 설계 문서(확인한 사실이 다르면)

- [ ] **Step 1: 시험용 krill을 따로 띄운다.** `screen-s2`에서 빌드한 데스크톱 앱을 `KRILL_USER_DATA=<새 임시 폴더>`로 켠다. 실사용 앱과 자료 폴더는 건드리지 않는다. 시험용 앱에서는 외부 접속(Tailscale, Cloudflare)을 켜지 않는다. 실사용 앱의 serve 항목을 덮을 수 있다.
- [ ] **Step 2: 맥미니 데몬을 업데이트한다.** 시험용 krill에 등록하고 설정의 "데몬 업데이트"로 올린다. `krill Screen.app`은 그대로이므로 두 권한이 유지되는지 `screen status`로 확인한다. 유지되지 않으면 사용자에게 알리고 다시 허용받는다.
- [ ] **Step 3: 확인표를 채운다.**

| 확인 | 통과 기준 |
| --- | --- |
| 움직이는 화면(60fps 시험 창, 10초씩 세 번) | 초당 30장 이상 |
| 키 → 화면 중앙값(16회), krill 탭에서 | 0.15초 이하 |
| 설정에서 켜기 → 탭 열기 → 보는 중에 끄기 | 바로 끊기고 이유가 보임 |
| 맥미니의 새 터미널과 에이전트 | orca로 열림 |
| 데스크톱 앱에서 화면에 초점을 두고 Cmd+W·T·R·, | krill 메뉴가 아니라 맥미니로 감 |
| 한/영 단추, CapsLock, Ctrl+Space를 각각 10번 | 들은 횟수를 기록 |
| 한글·영문, Cmd+A·C·V, 드래그, 오른쪽 클릭, 트랙패드 스크롤 | 동작 |
| 맥북 Wi-Fi를 껐다 켬 | 12초 안에 "다시 연결하는 중", 망이 돌아오면 저절로 이어짐 |
| 키를 누른 채 다른 앱으로 감 | 다음 입력이 정상 |
| 폰 크기로 연 브라우저 화면과 함께 봄 | 둘 다 보이고, 폰을 닫아도 맥북은 계속 보임 |

Cmd 단축키가 krill 메뉴로 가면 화면 칸이 초점을 얻고 잃을 때 `webContents.setIgnoreMenuShortcuts`를 바꾸도록 `apps/desktop`에 IPC를 더하고, 시험과 함께 따로 커밋한다.

- [ ] **Step 4: 결과 문서를 쓰고 커밋한다.** 못 미친 항목은 고치고 다시 잰다. 고치지 못하면 그대로 적는다. `docs(screen): S2 확인 결과`
- [ ] **Step 5: 사용자에게 묻는다.** 푸시와 PR, 실사용 krill 앱 교체, 맥미니 등록을 함께 묻는다. 설치한 뒤 사용자가 직접 써 보고 **피드백을 받아야 S2가 끝난다.** 커서 느낌, 한영 전환, 휠 속도, 키 반복을 특히 묻는다.
- [ ] **Step 6: 정리한다.** 시험용 krill의 등록, 시험 자료 폴더, 시험 창을 정리한다. 지우기 전에 대상을 보인다.
