# S1 화면 모듈(맥미니 쪽) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥미니에 화면 전용 krill 데몬과 `krill Screen` 앱을 설치하고, 켜고 끄는 데 따라 화면 프로그램이 생기고 사라지게 한다.

**Architecture:** 데몬이 켜짐 상태와 인증을 맡고 `/v1/screen` WebSocket으로 화면을 내보낸다. 볼 사람이 생기면 launchd로 `krill Screen`(Swift)을 띄우고, 앱이 데몬의 로컬 소켓으로 **거꾸로 접속해** H.264 프레임을 주고 입력을 받는다. 앱은 포트를 열지 않고, 소켓이 닫히면 스스로 끝난다.

**Tech Stack:** TypeScript, Node 24, `ws`, zod, vitest / Swift, ScreenCaptureKit, VideoToolbox, CGEvent, launchd

**Spec:** `docs/superpowers/specs/2026-12-19-krill-screen-design.md`(5~9절), `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`(7절)

## Global Constraints

- 브랜치 `screen-s1`에서 작업한다. 푸시와 병합은 사용자에게 묻는다.
- 웹과 `packages/server`는 바꾸지 않는다(S2). **S2 전에는 맥미니 데몬을 실사용 krill에 등록하지 않는다.** 지금 서버는 데몬이 붙은 기기의 새 터미널을 데몬으로 보내기 때문이다.
- Windows 터미널 데몬의 동작을 바꾸지 않는다.
- **순서:** Task 1~4는 바로 할 수 있다. Task 5·6은 D3(`d3-daemon-install`)가 `main`에 합쳐진 뒤 한다. D3도 `daemon.ts`, `main.ts`, `connection.ts`를 고치므로 이 파일에서는 필요한 줄만 바꾸고, Task 5 전에 `main`을 합친다.
- 화면 모듈의 기본은 꺼짐이다. 마지막 화면이 닫히고 60초 뒤 화면 프로그램을 끝낸다.
- 영상은 주 모니터를 1920×1080 안에 비율대로 맞추고(짝수 픽셀), 최대 60fps, 평균 15Mbps로 보낸다.
- 화면 내용, 누른 키, 토큰, 기기 이름, 사용자 이름, 테일넷 주소를 로그·결과·커밋에 남기지 않는다. 파일 권한은 0600, 폴더는 0700이다.
- 권한 창은 사용자가 직접 누른다. 자동화로 누르지 않는다.
- PID로 프로세스를 끄지 않는다. 앱은 소켓을 닫아 끝내고, 남으면 launchd 라벨로만 끝낸다.
- 맥미니에서는 `~/Library/Application Support/krill/`, `~/Applications/krill Screen.app`, `~/Library/LaunchAgents/dev.krill.*.plist` 밖에 쓰지 않는다. `tailscale serve`는 TCP `47810` 항목만 더한다. 이미 있는 항목(웹, DB)은 바꾸지 않는다. 관리자 권한을 쓰지 않는다.
- `rmSync`와 `cpSync`를 쓰지 않는다. 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **폰이나 느린 망에서 봄:** 영상이 몇 초씩 밀리지 않고, 프레임을 버려 최신 화면을 보여야 한다 → Task 2
- **키를 누른 채 망이 끊김:** 맥미니에 Shift나 Cmd가 눌린 채 남지 않아야 한다 → Task 2, 4
- **권한을 안 줬거나 앱 업데이트로 권한이 풀림:** 검은 화면 대신 빠진 권한을 알려야 한다 → Task 2, 4
- **보는 중에 화면 앱이 죽음:** 스스로 다시 뜨고, 계속 죽으면 멈추고 이유를 알려야 한다 → Task 2
- **보는 중에 끔:** 화면이 바로 끊기고 입력이 더 들어가지 않아야 한다 → Task 3

## 미리 확인한 사실 (2026-12-19, 맥미니)

- launchd가 띄운 앱은 Orca의 권한을 물려받지 않는다(`screen false ax false ppid 1`). 같은 파일을 Orca 터미널에서 띄우면 물려받는다(`true true`). 그래서 **시험도 반드시 launchd로 띄운다.**
- `RunAtLoad`가 없는 LaunchAgent는 `launchctl bootstrap` 때 실행되지 않고 `kickstart`로만 실행된다.
- adhoc 서명의 지정 요구 조건은 `cdhash`다. 실행 파일이 한 바이트라도 바뀌면 권한을 다시 줘야 한다.
- `tailscale`이 PATH에 없다. `/Applications/Tailscale.app/Contents/MacOS/Tailscale`에 있다.
- 시스템 Node는 22다. 데몬은 Node 24가 필요하므로 함께 넣는다: `node-v24.24.0-darwin-arm64.tar.gz`, SHA-256 `a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14`.
- `tailscale serve`에서 `ws.bufferedAmount`는 데몬과 로컬 tailscaled 사이만 보인다. 실제 밀림은 받는 쪽의 확인(`ack`)으로 잰다.
- 웹의 H.264 재생기(`apps/web/src/device/device-stream.ts`)는 kind 2(SPS·PPS)를 받은 뒤의 kind 3부터 그린다.

## D3와 나누는 일

D3는 Windows용 설치를 만들면서 데몬을 지켜보고 되돌리는 launcher(`runLauncher`)와 폴더 구성(`current.json`, `runtime/<id>/`, `app/<id>/`)을 만든다. 맥에서 같은 것을 또 만들지 않는다.

| 일 | 맡는 곳 |
| --- | --- |
| launcher, `current.json`, 원격 업데이트, 로그 파일 | D3 코드를 그대로 쓴다 |
| 맥의 자동 시작(LaunchAgent), `krill Screen.app` 설치, 맥 묶음 | S1 Task 5 |

아래의 D3 이름은 2026-12-19의 D3 계획을 따랐다. 합쳐진 코드와 다르면 합쳐진 코드를 따른다.

## 파일 구조

| 파일 | 책임 |
| --- | --- |
| `packages/protocol/src/screen.ts` | 화면 상태·입력 형식(S2의 서버·웹도 씀) |
| `packages/daemon/src/screen-module/wire.ts` | 데몬 ↔ 앱 소켓의 묶음 형식 |
| `packages/daemon/src/screen-module/hub.ts` | 앱 수명, 보는 화면 여럿, 프레임 버리기 |
| `packages/daemon/src/screen-module/setting.ts` | 켜짐 상태 저장 |
| `packages/daemon/src/screen-module/launcher-mac.ts` | launchd로 앱 띄우기·끝내기 |
| `packages/daemon/src/install/mac.ts` | 맥 설치·제거(launcher는 D3) |
| `packages/screen-mac/` | Swift 패키지: `KrillScreenCore`(순수 로직), `krill-screen`(캡처·입력) |
| `packages/daemon/scripts/pack-mac.mjs` | 설치 묶음 `out/krill-mac.zip` 만들기 |

이미 있는 `packages/daemon/src/screen.ts`는 터미널 화면이다. 헷갈리지 않게 새 코드는 `screen-module/`에 둔다.

---

### Task 1: 화면 형식과 터미널 없는 데몬

**Files:**
- Create: `packages/protocol/src/screen.ts`, `packages/protocol/test/screen.test.ts`, `packages/daemon/src/no-terminals.ts`, `packages/daemon/test/screen-only.test.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/daemon/package.json`(`@krill/protocol: workspace:*`), `packages/daemon/src/{daemon,connection,main}.ts`

**Interfaces:**
- Produces:
  - `ScreenInput`(zod, `type`으로 구분):
    - `{type:'pointer', x, y, buttons, clicks}`: x·y는 0..1, `buttons`는 0..3(1 왼쪽, 2 오른쪽), `clicks`는 1..3
    - `{type:'wheel', dx, dy}`: 픽셀, -2000..2000
    - `{type:'key', code, down, mods}`: `KeyboardEvent.code`(최대 32자), `mods`는 0..15(1 Shift, 2 Ctrl, 4 Alt, 8 Cmd)
    - `{type:'text', text}`: 최대 300자
    - `{type:'release'}`, `{type:'ack', frames}`: `frames`는 이 연결에서 받은 프레임의 누적 수
  - `ScreenStatus = {type:'status', state:'starting'|'live'|'error', code?, width?, height?, canControl?}`. `code`는 `'no_screen_permission' | 'helper_failed'`
  - `SCREEN_CLOSE = {disabled: 4403} as const`
  - `type TerminalPort = Pick<SessionManager, 'list'|'onChange'|'create'|'attach'|'write'|'resize'|'close'|'destroy'>`, `noTerminals(): TerminalPort`
  - `DaemonOptions.binary?: string`. 없으면 터미널 호스트를 띄우지 않고 `noTerminals()`를 쓴다
  - CLI `serve --no-terminals`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// packages/protocol/test/screen.test.ts
test('화면 입력의 범위를 지킨다', () => {
  const ok = (v: unknown) => ScreenInput.safeParse(v).success
  expect(ok({ type: 'pointer', x: 0.5, y: 1, buttons: 1, clicks: 2 })).toBe(true)
  expect(ok({ type: 'pointer', x: 1.01, y: 0, buttons: 0, clicks: 1 })).toBe(false)
  expect(ok({ type: 'key', code: 'KeyA', down: true, mods: 15 })).toBe(true)
  expect(ok({ type: 'key', code: 'KeyA', down: true, mods: 16 })).toBe(false)
  expect(ok({ type: 'text', text: 'ㅎ'.repeat(301) })).toBe(false)
  expect(ok({ type: 'ack', frames: -1 })).toBe(false)
})

// packages/daemon/test/screen-only.test.ts — binary 없이 startDaemon, 등록한 토큰으로 /v1/ws에 붙는다
test('터미널 없는 데몬은 빈 목록을 주고 새 터미널을 거절한다', async () => {
  expect(hello.sessions).toEqual([])
  expect(reply).toMatchObject({ ok: false, message: '이 데몬은 터미널을 맡지 않는다' })
  expect(existsSync(hostAddress(dir).tokenPath)).toBe(false) // 호스트를 띄우지 않았다
})
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/protocol test && pnpm --filter @krill/daemon test screen-only` → `ScreenInput` 없음
- [ ] **Step 3: 위 형식과 `noTerminals`를 구현한다.** `Connection`과 `startDaemon`은 `SessionManager` 대신 `TerminalPort`를 받는다.
- [ ] **Step 4: 통과를 확인한다.** 같은 명령과 `pnpm --filter @krill/daemon test` 전체 → PASS
- [ ] **Step 5: 커밋한다.** `daemon(screen): 화면 형식과 터미널 없는 데몬`

### Task 2: 앱 소켓과 화면 나누기

**Files:**
- Create: `packages/daemon/src/screen-module/{wire,hub}.ts`, `packages/daemon/test/{screen-wire,screen-hub}.test.ts`, `packages/daemon/test/fake-helper.ts`

**Interfaces:**
- Consumes: `ScreenInput`, `ScreenStatus`(Task 1), `decodeDeviceFrame`(`@krill/protocol`)
- Produces:
  - 소켓 묶음: `u32 길이(빅엔디언, 뒤따르는 바이트 수) | u8 종류 | 내용`. 종류 1은 JSON, 2는 프레임(krill 기기 프레임 그대로, kind 2·3·4). 한 묶음은 최대 8 MiB
  - `encodeWire(kind: 1|2, body: Uint8Array): Buffer`, `class WireReader { push(chunk: Buffer): {kind: 1|2; body: Buffer}[] }`. 길이가 0이거나 한도를 넘거나 종류를 모르면 throw
  - 앱 → 데몬 JSON: `{type:'auth', token}`(첫 묶음), `{type:'hello', v:1, screen: boolean, input: boolean, width, height}`
  - 데몬 → 앱 JSON: `ScreenInput`(`ack` 제외), `{type:'start'}`, `{type:'keyframe'}`, `{type:'hold', on: boolean}`, `{type:'request'}`(빠진 권한을 macOS에 요청)
  - `screenEndpoint(dir): string`. Windows는 폴더 해시를 넣은 named pipe, 나머지는 `<dir>/screen.sock`(0600)
  - `type ScreenLauncher = { start(): Promise<void>; stop(): Promise<void> }`
  - `type Viewer = { send(data: Uint8Array | ScreenStatus): void; close(code: number): void }`
  - `class ScreenHub { constructor(o: {dir; launcher; log; idleMs?; restartMs?}); listen(): Promise<void>; add(v: Viewer): {input(i: ScreenInput): void; remove(): void}; askPermission(): Promise<{screen: boolean; input: boolean}>; stop(code: number): Promise<void>; close(): Promise<void> }`

**정한 규칙**
- 앱을 띄울 때마다 32바이트 난수를 `<dir>/screen-token`에 쓰고, 인증이 끝나면 지운다. 토큰이 다르거나 2초 안에 오지 않으면 끊는다. 앱은 한 번에 하나만 받는다.
- 새로 들어온 화면에는 마지막 kind 2를 먼저 주고 `keyframe`을 청한다. kind 3부터 보낸다.
- 화면마다 `보낸 프레임 수 - ack`를 센다. 가장 빠른 화면이 15를 넘으면 앱에 `hold on`(압축 전에 버림), 5 이하면 `hold off`를 보낸다. 한 화면만 45를 넘으면 그 화면만 멈추고, 5 이하로 내려오면 `keyframe`을 청해 kind 3부터 잇는다. 프레임 수에는 kind 3·4만 센다.
- `keyframe` 요청은 500ms에 한 번으로 합친다.
- 앱이 죽으면 1초 뒤 다시 띄운다. 60초 안에 세 번 죽으면 `error/helper_failed`로 알리고 멈춘다. 새 화면이 들어오면 다시 시도한다.
- 화면 하나가 나가면 앱에 `release`를 보낸다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** `fake-helper.ts`는 토큰 파일을 읽어 소켓에 붙고, 받은 JSON을 모으며, 시킨 프레임을 보낸다. `launcher.start`가 이것을 띄운다.

```ts
test('쪼개지거나 붙어 온 묶음을 되살린다', () => {
  const all = Buffer.concat([encodeWire(1, Buffer.from('{}')), encodeWire(2, Buffer.alloc(70_000, 7))])
  const r = new WireReader()
  const got = [...all].flatMap((b) => r.push(Buffer.from([b])))
  expect(got.map((g) => [g.kind, g.body.length])).toEqual([[1, 2], [2, 70_000]])
  expect(() => new WireReader().push(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]))).toThrow()
})
test('보는 사람이 있을 때만 앱이 돈다')          // add 전 start 0회, 둘이 봐도 1회, 모두 나가고 idleMs 뒤 소켓이 닫힌다
test('유휴 시간 안에 다시 보면 앱을 이어 쓴다')    // start 1회 그대로
test('토큰이 틀린 접속은 끊고, 맞으면 토큰 파일을 지운다')
test('늦게 온 화면은 설정과 키프레임부터 받는다')   // 받은 kind가 [2, 3, 4]
test('가장 빠른 화면도 밀리면 앱이 쉬고, 따라잡으면 잇는다') // ack 없이 16장 → hold on, ack 11 → hold off
test('느린 화면만 건너뛰고 빠른 화면은 다 받는다')   // 100장: 빠른 쪽 100, 느린 쪽 46 이하이고 다시 시작은 kind 3
test('권한이 없으면 이유를 알리고 화면을 시작하지 않는다') // hello screen:false → error/no_screen_permission, start 메시지 없음
test('입력 권한만 없으면 보기 전용이다')          // live, canControl false, pointer를 앱에 보내지 않는다
test('화면이 나가면 눌린 키를 떼게 한다')          // remove 뒤 앱이 {type:'release'}를 받는다
test('앱이 죽으면 다시 띄우고, 세 번 죽으면 멈춘다') // start 3회, 마지막 상태 error/helper_failed
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/daemon test screen-` → 모듈 없음
- [ ] **Step 3: `wire.ts`와 `hub.ts`를 구현한다.** 로그에는 상태 변화와 오류 코드만 남긴다.
- [ ] **Step 4: 통과를 확인한다.** 같은 명령을 세 번 되풀이한다 → 모두 PASS
- [ ] **Step 5: 커밋한다.** `daemon(screen): 앱 소켓과 화면 여럿에 나누기`

### Task 3: `/v1/screen`과 켜기·끄기

**Files:**
- Create: `packages/daemon/src/screen-module/setting.ts`, `packages/daemon/test/screen-server.test.ts`
- Modify: `packages/daemon/src/{daemon,main}.ts`, `packages/daemon/test/main.test.ts`

**Interfaces:**
- Consumes: `ScreenHub`, `ScreenLauncher`(Task 2)
- Produces:
  - `class ScreenSetting { constructor(dir: string); get(): boolean; set(on: boolean): void }`. 파일 `<dir>/screen.json` `{"enabled": boolean}`. 없으면 꺼짐, **깨졌으면 꺼짐으로 보고 로그를 남긴다**
  - `DaemonOptions.screen?: ScreenLauncher`
  - WebSocket `/v1/screen`: 데몬 → 클라이언트는 `ScreenStatus` 글자와 프레임 바이너리, 반대는 `ScreenInput` 글자
  - CLI `screen on | off | status`

**정한 규칙**
- 인증, Origin 거절, ping, 해제 확인은 `/v1/ws`와 같은 코드를 쓴다. `screen`이 없는 데몬은 404, 꺼져 있으면 403이다.
- CLI와 데몬은 파일로 주고받는다(`revoke`와 같은 방식, 1초마다 확인). 꺼지면 모든 화면을 4403으로 닫고 500ms 뒤 `terminate`하며 앱을 끝낸다. 끈 것을 알아챈 순간부터 입력을 버린다.
- 꺼짐에서 켜짐으로 바뀌면 `askPermission()`을 한 번 부르고 결과를 `<dir>/screen-status.json`에 쓴다. `screen status`는 켜짐 여부와 두 권한을 한국어로 보인다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('기본은 꺼짐이고 403으로 거절한다')         // launcher.start 0회
test('토큰이 없으면 401, Origin이 있으면 403')
test('켜면 프레임이 오고 입력이 앱에 닿는다')      // 바이너리가 decodeDeviceFrame으로 읽힌다
test('보는 중에 끄면 2초 안에 4403으로 닫히고 앱 소켓도 닫힌다')
test('끈 뒤에 보낸 입력은 앱에 닿지 않는다')
test('모르는 입력은 무시하고 연결을 유지한다')
test('설정 파일이 깨지면 꺼짐으로 본다')
test('등록을 해제하면 화면도 4401로 끊긴다')
test('screen on·status·off 명령이 켜져 있는 데몬에 닿는다') // main.test.ts
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/daemon test screen-server main`
- [ ] **Step 3: 구현한다.** `daemon.ts`의 `open`에 경로 종류를 더해 ping과 해제를 함께 쓴다.
- [ ] **Step 4: 통과를 확인한다.** `pnpm --filter @krill/daemon test` 전체 → PASS
- [ ] **Step 5: 커밋한다.** `daemon(screen): 화면 연결과 켜기·끄기`

### Task 4: `krill Screen` 앱

**Files:**
- Create: `packages/screen-mac/Package.swift`(macOS 15 이상), `Sources/KrillScreenCore/{Wire,Keys,InputState,Fit,AnnexB}.swift`, `Sources/krill-screen/{main,Capture,Link}.swift`, `Info.plist`, `Tests/KrillScreenCoreTests/*.swift`
- Modify: `.github/workflows/ci.yml`(`check`에 `swift test --package-path packages/screen-mac`), `.prettierignore`(`.build`), `.gitignore`(`.build/`)

**Interfaces:**
- Consumes: Task 2의 소켓 형식과 JSON, Task 1의 `ScreenInput`
- Produces: 실행 인자 `krill-screen --dir <데이터 폴더>`. 번들 id `dev.krill.screen`, `LSUIElement` true
- Core:
  - `Wire.encode(kind: UInt8, body: Data) -> Data`, `WireReader.push(_: Data) throws -> [(kind: UInt8, body: Data)]`
  - `Keys.virtualKey(_ code: String) -> CGKeyCode?`
  - `fit(width: Int, height: Int, maxWidth: Int, maxHeight: Int) -> (Int, Int)`
  - `annexB(avcc: Data) -> Data?`
  - `struct InputState { mutating func apply(_: Input) -> [Action]; mutating func releaseAll() -> [Action] }`. `Action`은 CGEvent로 바꾸기 직전의 값이다

출발점은 시험 코드 `spikes/remote-desktop-probe/screen.swift`(커밋하지 않은 파일, 본 체크아웃에 있음)다. 시험 코드와 달라지는 것:
- 포트를 열지 않고 `<dir>/screen.sock`에 접속한다. 소켓이 닫히면 `releaseAll()`을 실행하고 끝난다.
- 시작하면 `CGPreflightScreenCaptureAccess`, `AXIsProcessTrusted` 결과를 `hello`로 보내고, **`start`를 받은 뒤에만 캡처한다.** `request`를 받으면 `CGRequestScreenCaptureAccess`와 `AXIsProcessTrustedWithOptions`(안내 창)를 부른다.
- 키프레임마다 kind 2(SPS·PPS)와 kind 3을 나눠 보낸다.
- `hold on`이면 압축하지 않고 버린다. `hold off`가 되면 마지막 화면을 한 번 보낸다. 멈춘 화면이 옛 모습으로 남지 않게 하기 위해서다.
- 키 표에 F1~F12, Delete, Home, End, PageUp, PageDown, 숫자판, 좌우 Shift·Ctrl·Alt·Meta, CapsLock, `Lang1`(한영), `Lang2`를 더한다. 표에 없는 키는 버린다.
- `text`는 `CGEventKeyboardSetUnicodeString`으로 넣는다.
- 모니터 구성이 바뀌거나 캡처가 중단되면 끝난다. 데몬이 다시 띄운다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```swift
func testFit() {
  XCTAssertTrue(fit(width: 3840, height: 2160, maxWidth: 1920, maxHeight: 1080) == (1920, 1080))
  XCTAssertTrue(fit(width: 3456, height: 2234, maxWidth: 1920, maxHeight: 1080) == (1670, 1080)) // 짝수로 내림
  XCTAssertTrue(fit(width: 1280, height: 720, maxWidth: 1920, maxHeight: 1080) == (1280, 720))   // 키우지 않음
}
func testReleaseAll() // KeyA·ShiftLeft·왼쪽 버튼을 누른 뒤 releaseAll → 셋 다 떼는 동작, 두 번째 호출은 빈 배열
func testDrag()       // 버튼 1을 누른 채 움직이면 down 뒤 dragged, 떼면 up
func testWire()       // Task 2와 같은 바이트(한 바이트씩 넣어도 같은 결과), 한도를 넘으면 throw
func testAnnexB()     // NAL 둘 → 시작 코드 둘, 길이가 남은 바이트보다 크면 nil
func testKeys()       // KeyA=0, Enter=36, MetaLeft=55, Lang1=104, 없는 코드는 nil
```

- [ ] **Step 2: 실패를 확인한다.** `swift test --package-path packages/screen-mac` → 컴파일 실패
- [ ] **Step 3: Core를 구현하고 시험을 통과시킨다.**
- [ ] **Step 4: 앱을 구현한다.** 확인: `swift build -c release --package-path packages/screen-mac`이 경고 없이 끝난다.
- [ ] **Step 5: `pnpm check`를 돌리고 커밋한다.** `screen(mac): 화면 캡처·입력 앱`

### Task 5: 맥 설치와 launchd

**D3가 `main`에 합쳐진 뒤 시작한다.** 먼저 `main`을 합치고 `pnpm check`를 통과시킨다.

**Files:**
- Create: `packages/daemon/src/screen-module/launcher-mac.ts`, `packages/daemon/src/install/mac.ts`, `packages/daemon/scripts/pack-mac.mjs`, `packages/daemon/test/mac-install.test.ts`
- Modify: `packages/daemon/src/main.ts`(macOS의 `install`·`uninstall`, `tailscale` 경로)

**Interfaces:**
- Consumes: `ScreenLauncher`(Task 2), `serve --no-terminals`(Task 1), D3의 `runLauncher({root, dataDir, args})`·`readCurrent`·`writeCurrent`·`out/app/launcher.mjs`
- Produces:
  - `type Exec = (file: string, args: string[]) => Promise<string>`
  - `macLauncher(exec: Exec): ScreenLauncher`. `start`는 `launchctl kickstart gui/<uid>/dev.krill.screen`, `stop`은 소켓이 닫힌 뒤 3초가 지나도 남아 있을 때만 `launchctl kill SIGTERM gui/<uid>/dev.krill.screen`
  - `agentPlists(p: {home: string; runtime: string}): {daemon: string; screen: string}`
  - `installMac(o: {from: string; home: string; exec: Exec}): Promise<{appChanged: boolean}>`, `uninstallMac(o: {home: string; exec: Exec}): Promise<void>`
  - 묶음 `out/krill-mac.zip`: `runtime/`(`node`, `launcher.mjs`, 고지 파일), `daemon.mjs`, `krill Screen.app`

**정한 규칙**
- D3의 폴더 구성을 `~/Library/Application Support/krill/daemon/`에 그대로 둔다. 자료는 `~/Library/Application Support/krill/daemon-data/`이고, macOS `serve`의 기본 폴더도 이것으로 바꾼다.
- `dev.krill.daemon`은 launcher를 띄운다: `RunAtLoad`, `KeepAlive {SuccessfulExit: false}`, `LimitLoadToSessionType Aqua`. launcher는 데몬에 `--no-terminals`를 넘긴다.
- `dev.krill.screen`은 앱을 띄운다: `RunAtLoad` 없음, `KeepAlive` 없음, `ProcessType Interactive`.
- **앱 실행 파일의 해시가 같으면 앱을 바꾸지 않는다.** 바뀌면 "권한을 다시 허용해야 한다"고 출력한다. 원격 업데이트는 데몬 파일만 바꾸므로 권한에 영향이 없다.
- `uninstallMac`은 D3의 `stopped`로 데몬을 닫고, 두 에이전트를 내리고, 위 경로의 krill 파일만 지운다. 지우기 전에 대상을 출력한다. 자료 폴더는 남긴다. `tailscale serve`의 47810이 `127.0.0.1:47810`을 가리킬 때만 그 항목을 끈다.
- `pack-mac.mjs`는 Node 묶음의 SHA-256을 위 값으로 확인하고, 앱을 `codesign --force --sign - --identifier dev.krill.screen`으로 서명한다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 임시 홈 폴더와 가짜 `exec`를 쓴다. macOS가 아니면 건너뛴다.

```ts
test('두 에이전트를 만들고 plutil 검사를 통과한다')  // screen에는 RunAtLoad가 없다
test('홈 경로에 한글·공백·&가 있어도 plist가 맞다')
test('앱이 같으면 바꾸지 않고, 다르면 appChanged')
test('다시 설치해도 등록 정보와 켜짐 상태가 남는다')
test('제거는 krill 파일만 지우고 자료 폴더와 남의 serve 항목을 남긴다')
test('launcher.stop은 앱이 이미 끝났으면 kill을 부르지 않는다')
```

- [ ] **Step 2: 실패를 확인한다.** `pnpm --filter @krill/daemon test mac-install`
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인하고 묶음을 만든다.** `pnpm --filter @krill/daemon test`, `node packages/daemon/scripts/pack-mac.mjs` → `out/krill-mac.zip`
- [ ] **Step 5: 커밋한다.** `daemon(mac): 설치와 로그인 자동 시작`

### Task 6: 맥미니 확인과 결과

**Files:**
- Create: `packages/daemon/scripts/screen-check.ts`(맥북에서 돌리는 확인 도구), `docs/analysis/32-s1-screen.md`
- Modify: `docs/analysis/README.md`, 설계 문서(확인한 사실이 다르면)

**Interfaces:**
- Consumes: 앞의 모든 Task
- Produces: `screen-check.ts <등록 코드>`. `127.0.0.1`에 확인 화면(WebCodecs 재생, 입력, 측정)을 열고, 받은 프레임마다 `ack`를 보낸다. 토큰은 메모리에만 두고, 끝날 때 `DELETE /v1/self`로 등록을 해제한다

- [ ] **Step 1: 확인 도구를 만들고 커밋한다.** 재생 화면은 시험 코드 `page2.html`을 바탕으로 한다.
- [ ] **Step 2: 사용자에게 맥미니 설치를 알리고 설치한다.** `install` → `screen on`.
- [ ] **Step 3: 사용자가 권한을 준다.** 시스템 설정 → 개인정보 보호 및 보안에서 `krill Screen`의 **화면 기록**과 **손쉬운 사용**을 켠다. `screen status`가 둘 다 허용으로 나오는지 본다. 권한을 주기 전에 `no_screen_permission`이 나오는 것도 확인한다.
- [ ] **Step 4: 확인표를 채운다.**

| 확인 | 통과 기준 |
| --- | --- |
| 움직이는 화면(60fps 시험 창, 10초씩 세 번) | 초당 30장 이상 |
| 키 → 화면 중앙값(16회) | 0.15초 이하 |
| 위 두 값을 `tailscale serve` 경로로 잼. 유선이면 Wi-Fi와 함께 적음 | 값 기록 |
| 보는 사람이 없으면 60초 뒤, 끄면 바로 앱이 사라짐 | `launchctl print`에 실행 중인 프로세스 없음 |
| 꺼진 상태에서 접속 | 403 |
| 보는 중에 앱을 `launchctl kill`로 끝냄 | 5초 안에 화면이 다시 나오고 데몬은 그대로 |
| Shift를 누른 채 연결을 끊음 | 다음 입력이 대문자가 되지 않음 |
| 한글, 영문, Cmd+A·C·V, 드래그, 오른쪽 클릭, 스크롤 | 동작 |
| 2Mbps로 줄인 길(맥북 로컬 프록시) | 30초 뒤에도 화면 지연이 1초를 넘지 않음 |
| 잠긴 화면, 꺼진 모니터 | 보이는 것과 되는 조작을 기록 |
| 다시 로그인 | 데몬이 스스로 뜸. 사용자에게 시점을 묻고 한다 |

- [ ] **Step 5: 결과 문서를 쓴다.** 기준에 못 미친 항목은 고치고 다시 잰다. 고치지 못하면 그대로 적는다.
- [ ] **Step 6: 정리하고 커밋한다.** 시험 창과 확인용 등록을 지우고 화면 모듈을 끈다. 설치는 S2를 위해 남긴다. `docs(screen): S1 확인 결과`
