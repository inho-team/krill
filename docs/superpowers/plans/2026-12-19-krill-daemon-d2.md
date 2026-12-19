# D2 krill 데몬 원격 연결 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 파일서버의 krill 데몬이 맡은 Windows 터미널을 맥북 krill 창과 폰에서 함께 쓴다.

**Architecture:** 데몬은 `127.0.0.1:47810`에만 WebSocket을 열고 `tailscale serve --tcp`로 테일넷에 내보낸다. krill 서버는 orca 기기마다 데몬 연결을 하나까지 붙이고, 터미널 id가 `krill:`로 시작하면 orca 대신 데몬으로 보낸다. 화면 여럿에 나눠 주는 일은 지금의 `TerminalRelay`와 `PhoneFit`을 그대로 쓴다.

**Tech Stack:** TypeScript, Node 24 이상, `ws`, zod, vitest, React, xterm.js 6

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`(5·7·8절), `docs/superpowers/specs/2026-12-18-krill-design.md`(6절). D1 결과: `docs/analysis/25-d1-daemon.md`

## Global Constraints

- 브랜치 `d2-daemon-link`에서 작업한다. 푸시와 병합은 사용자에게 묻는다.
- orca 앱 연결과 기존 orca 터미널의 동작을 바꾸지 않는다. 데몬을 연결하지 않은 기기는 지금과 똑같이 움직인다.
- 파일서버에서는 `%LOCALAPPDATA%\krill\` 밖에 쓰지 않는다. 실사용 orca 앱·세션, 방화벽, 보안 설정을 건드리지 않는다. Tailscale serve는 TCP `47810` 항목만 더하고, 이미 있는 항목은 바꾸지 않는다. 관리자 권한을 쓰지 않는다.
- 파일서버 호스트는 orca 1.4.314 서명본이며 SHA-256은 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`이다. 다르면 멈춘다.
- 토큰, 등록 코드, 기기 이름, 사용자 이름, 테일넷 주소, 터미널 내용을 로그·결과·커밋에 남기지 않는다. 데이터 파일 권한은 0600, 폴더는 0700이다.
- `rmSync`와 `cpSync`를 쓰지 않는다. 제품 코드는 PID로 프로세스를 끄지 않는다.
- 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `b11-browser-tabs`가 `ws.ts`, `index.ts`, `store.ts`, `App.tsx`도 고친다. 이 파일들에서는 필요한 줄만 바꾼다.

## Review Focus

- **맥북이 잠들었다 깨거나 테일넷이 끊김:** 사용자가 아무것도 안 해도 다시 붙고, 화면이 겹치거나 비지 않아야 한다 → Task 3
- **폰이 느린 망에서 많은 출력을 봄:** 다른 화면과 셸이 멈추지 않고, 폰은 최신 화면을 따라잡아야 한다 → Task 2
- **화면 여럿이 같은 터미널을 봄:** 커서 질의의 답이 셸에 입력으로 들어가지 않아야 한다 → Task 5
- **orca 앱이 꺼져 있음:** 데몬 터미널은 계속 보이고 쓸 수 있어야 한다 → Task 4
- **데몬이 꺼진 채 새 터미널을 엶:** 말없이 orca 터미널로 바뀌지 않고 이유를 알려야 한다 → Task 4

## 미리 확인한 사실 (2026-12-19)

- 파일서버 방화벽은 세 프로필 모두 켜져 있고, 들어오는 연결은 기본값(막음)이다. 작업 계정은 관리자가 아니다. `tailscaled.exe`는 허용돼 있다. 그래서 데몬이 테일넷 주소에 직접 열지 않고 `tailscale serve`를 거친다. Tailscale은 1.104.5이고, 다른 serve 항목(8444)이 이미 있다.
- headless xterm이 답하는 질의는 DSR(`CSI 5n`, `6n`, `?6n`), DA1, DA2, DECRQM, DECRQSS다. 색 질의(OSC 4·10·11), DA3, XTVERSION, 창 크기, kitty 키보드 질의에는 답하지 않는다.
- `parser.registerCsiHandler`와 `registerDcsHandler`가 `true`를 돌려주면 xterm은 답하지 않는다.

## 정한 것

- **연결 단위:** 데몬은 이미 등록한 orca 기기에 붙인다. 새 기기로 따로 보이지 않는다.
- **새 터미널:** 데몬이 붙은 기기에서는 데몬이 만든다. 데몬에 연결할 수 없으면 오류를 보이고, orca 터미널을 대신 열지 않는다. 드라이브 경로(`C:\…`)가 아닌 워크트리(WSL)는 orca가 만든다. 에이전트를 터미널로 이어 가기(`agent.terminal`)도 orca가 만든다.
- **끝난 터미널:** 마지막 화면을 볼 수 있게 목록에 흐리게 남기고, 사용자가 닫으면 지운다.
- **밀린 화면:** 연결에 4 MiB 넘게 밀리면 그 터미널의 출력을 건너뛰고, 1 MiB 아래로 내려오면 새 스냅샷을 보낸다. 연결을 끊지 않는다. 끊으면 큰 스냅샷을 다시 받다가 또 끊길 수 있다.
- **색 질의:** krill 터미널에서는 아무도 답하지 않는다. 화면마다 테마가 달라 답이 여럿일 수 있다.

---

### Task 1: 데몬 연결 시험과 설계 보정

네트워크 방식이 안 되면 뒤의 일이 모두 바뀌므로 먼저 확인한다.

**Files:**
- Create: `.superpowers/sdd/`의 버리는 스크립트(커밋하지 않음)
- Modify: `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`(7절)

- [ ] **Step 1:** 파일서버에서 `127.0.0.1:47810`에 여는 작은 WebSocket 메아리 서버를 시험 터미널에서 띄운다. `tailscale serve status --json`을 저장한 뒤 `tailscale serve --bg --tcp=47810 tcp://127.0.0.1:47810`을 실행한다. Expected: 관리자 권한 없이 성공, 기존 8444 항목은 그대로
- [ ] **Step 2:** 맥북에서 `ws://<파일서버 테일넷 IPv4>:47810`으로 붙어 1바이트와 1 MiB 왕복 시간을 잰다. Expected: 연결되고 내용이 같다
- [ ] **Step 3:** `tailscale serve --tcp=47810 off`로 되돌리고, 항목이 시작 전과 같은지 비교한다. 실패하면 멈추고 방화벽 규칙(관리자 권한) 안을 사용자에게 묻는다.
- [ ] **Step 4:** 설계 7절의 첫 항목을 "데몬은 `127.0.0.1`에만 열고 `tailscale serve --tcp`로 테일넷에만 내보낸다. Funnel은 쓰지 않는다"로 고치고 이유를 적는다. 커밋 `docs(daemon): 연결 방식을 tailscale serve로 정함`

### Task 2: 데몬 서버와 기기 등록

**Files:**
- Create: `packages/daemon/src/{protocol,clients,server,main}.ts`, `packages/daemon/scripts/bundle.mjs`
- Modify: `packages/daemon/package.json`(`exports`에 `./protocol`, 의존성 `ws`·`zod`), `packages/daemon/src/{session-manager,screen,index}.ts`
- Test: `packages/daemon/test/{clients,server,main}.test.ts`, `test/session-manager.test.ts`

**Interfaces:**
- Consumes: D1의 `SessionManager`(`open`, `list`, `create`, `write`, `resize`, `attach`, `close`, `destroy`)
- Produces:
  - `SessionInfo`에 `title: string`(OSC 제목, 없으면 셸 이름, 200자까지, 저장하지 않음)
  - `SessionManager.onChange(listener: () => void): () => void`: 목록이나 제목이 바뀔 때. 제목은 1초에 한 번까지 알린다
  - `protocol.ts`(zod, 서버와 함께 씀):
    - `ToDaemon`: `create {reqId, cwd, worktreeId?, cols, rows}`, `attach {id}`, `detach {id}`, `input {id, data}`, `resize {reqId, id, cols, rows}`, `close {reqId, id}`
    - `FromDaemon`: `hello {v: 1, platform, sessions}`, `sessions {sessions}`, `reply {reqId, ok: true, session?} | {reqId, ok: false, message}`, `snapshot {id, serialized, cols, rows, gap}`, `data {id, data}`, `resized {id, cols, rows}`, `exit {id, exitCode?}`, `gone {id}`
    - `encodeCode({address, port, secret}): string`, `decodeCode(text): {address, port, secret}`. 형식은 `krill-daemon://<주소>:<포트>/<base64url 16바이트>`
  - `class Clients`: `createCode(): string`(10분, 해시만 `code.json`에 저장), `claim(secret): { id: string; token: string }`, `verify(token): string | undefined`, `list()`, `revoke(id)`
  - `startDaemon(opts: { dir: string; binary: string; conptyDllPath?: string; port: number }): Promise<{ port: number; close(): Promise<void> }>`
  - 명령: `serve`, `pair`, `clients`, `revoke <id>`

- [ ] **Step 1:** `clients.test.ts`를 쓴다: 코드는 한 번만 쓰인다. 10분이 지나면 거절한다. 다섯 번 틀리면 코드를 버린다. `clients.json`과 `code.json`에 토큰·코드 원문이 없다. 다른 프로세스가 `revoke`해도 `verify`가 `undefined`다(파일이 바뀌면 다시 읽는다). 깨진 `clients.json`은 빈 목록으로 취급하지 않고 오류를 낸다.
- [ ] **Step 2:** `server.test.ts`를 실제 호스트로 쓴다:
  - 토큰이 없거나 틀리면 401, `Origin` 머리글이 있으면(브라우저) 403이다.
  - `POST /v1/claim`은 코드로 토큰을 주고, `DELETE /v1/self`는 그 토큰을 해제한다.
  - 연결 둘이 같은 터미널에 붙어 같은 출력을 받고, 한쪽이 끊겨도 다른 쪽은 계속된다.
  - 받지 않는 연결이 있어도 다른 연결은 출력을 다 받는다. 멈췄던 연결이 다시 읽으면 새 스냅샷을 받고, 화면이 다른 연결과 같다.
  - 끝난 터미널에 붙으면 `snapshot` 다음 `exit`가 온다. 없는 id에 붙으면 `gone`이 온다.
  - 모르는 메시지와 잘못된 크기는 그 요청만 실패하고 연결은 산다.
  - `clients revoke` 뒤 2초 안에 그 연결이 끊긴다.
- [ ] **Step 3:** 시험 실행 → 모듈이 없어 FAIL
- [ ] **Step 4:** 구현한다. `server.listen(port, '127.0.0.1')`로만 연다. 15초마다 ping하고 30초 동안 답이 없으면 끊는다. 받는 메시지는 2 MiB까지다. 토큰은 `Authorization: Bearer`로만 받는다. 비교는 `timingSafeEqual`로 한다.
- [ ] **Step 5:** `main.test.ts`: 호스트를 잃으면 열린 연결을 1012로 닫고 새 호스트로 다시 시작하며, 옛 세션은 끝난 것으로 보인다. `pair`는 켜진 데몬과 같은 폴더에 코드를 쓰고 표준 출력에 코드 한 줄만 낸다. 포트가 이미 쓰이면 다른 포트로 옮기지 않고 끝난다.
- [ ] **Step 6:** `main.ts`를 구현한다. `serve`는 Windows에서 `tailscale serve --bg --tcp=47810 tcp://127.0.0.1:47810`을 실행하고, 실패하면 이유를 남기고 로컬 접속만 받는다. `pair`의 주소는 `tailscale ip -4`로 얻고 `--address`로 바꿀 수 있다. 자료 폴더 기본값은 `%LOCALAPPDATA%\krill\daemon-data`다.
- [ ] **Step 7:** `bundle.mjs`가 `out/app/daemon.mjs` 하나로 묶는다. 시험과 `pnpm check` → PASS. 커밋 `feat(daemon): 원격 접속과 기기 등록`

### Task 3: krill 서버의 데몬 연결

**Files:**
- Create: `packages/server/src/{daemon-connection,daemon-links,daemon-routes}.ts`
- Modify: `packages/server/src/index.ts`, `packages/protocol/src/hosts.ts`, `packages/server/package.json`
- Test: `packages/server/test/{daemon-connection,daemon-links}.test.ts`, `test/fake-daemon.ts`

**Interfaces:**
- Consumes: `@krill/daemon/protocol`, `Store.listDocs/saveDoc/deleteDoc`
- Produces:
  - `class DaemonConnection extends EventEmitter<{ change: [] }>`: `state: 'connecting' | 'connected' | 'disconnected'`, `reason?: string`, `platform?: string`, `sessions: SessionInfo[]`(끊겨도 마지막 목록을 유지), `create({cwd, worktreeId, cols, rows}): Promise<SessionInfo>`, `open(id, sink: TerminalStreamSink): TerminalStreamHandle`, `input(id, data)`, `resize(id, cols, rows): Promise<void>`, `closeSession(id): Promise<void>`, `stop()`
  - `class DaemonLinks extends EventEmitter<{ change: [hostId: string] }>`: `link(hostId, code): Promise<void>`, `unlink(hostId): Promise<void>`, `get(hostId): DaemonConnection | undefined`, `start()`, `stop()`
  - `HostSummary.daemon?: { state: 'connecting' | 'connected' | 'disconnected'; reason?: string }`
  - `PUT /api/v1/hosts/:id/daemon {code}`, `DELETE /api/v1/hosts/:id/daemon`(로컬 창 API에만)

- [ ] **Step 1:** 프로토콜대로 답하는 `fake-daemon.ts`로 시험을 쓴다:
  - 연결이 끊기면 1·2·5·10초(그 뒤 10초) 간격으로 다시 붙는다. 열려 있던 `open`은 끝나지 않고 새 `onSnapshot`을 받는다.
  - 끊긴 동안의 `input`과 `create`는 `krill 데몬에 연결할 수 없다`로 실패한다. 다시 붙은 뒤 뒤늦게 전달되지 않는다.
  - 30초 동안 ping이 없으면 끊긴 것으로 보고 다시 붙는다(맥북 절전). 시험에서는 시간을 줄인다.
  - 401을 받으면 다시 시도하지 않고 `다시 등록해야 한다`를 보인다.
  - `exit`와 `gone`은 `onEnd({reason: 'end'})`가 된다. `gap`은 스냅샷에 실린다.
  - 모르는 메시지는 종류를 담은 오류로 끊는다.
- [ ] **Step 2:** `daemon-links.test.ts`: 주소가 `100.64.0.0/10`이나 `127.0.0.1`이 아니면 코드를 거절한다(토큰이 암호화 없이 나가지 않게). 연결 정보는 `docs`에 저장되고 서버를 다시 켜도 붙는다. 기기를 지우면 데몬 연결도 지운다. `unlink`는 데몬의 토큰 해제를 시도하고, 데몬이 꺼져 있어도 성공한다. 코드와 토큰이 로그·응답·오류에 없다. 외부(폰) API에서는 두 경로가 404다.
- [ ] **Step 3:** 시험 실행 → FAIL, 구현 → PASS, `pnpm check`. 커밋 `feat(server): krill 데몬 연결과 등록`

### Task 4: 터미널 길 나누기와 목록

**Files:**
- Create: `packages/server/src/terminals.ts`
- Modify: `packages/server/src/{ws,index,hosts-service,terminal-relay}.ts`, `packages/protocol/src/{terminal,tree}.ts`
- Test: `packages/server/test/{terminals,ws-daemon}.test.ts`, `test/terminal-relay.test.ts`

**Interfaces:**
- Consumes: `OrcaDeps`, `HostsService`, `DaemonLinks`
- Produces:
  - `class Terminals`: `open(hostId, worktreeId, title?): Promise<string>`, `openStream(hostId, terminalId, {cols, rows}, sink): Promise<TerminalStreamHandle>`, `input(hostId, terminalId, data): Promise<void>`, `viewport(hostId, terminalId, cols, rows): Promise<void>`, `fit(hostId, terminalId, size | 'restore')`, `close(hostId, terminalId): Promise<void>`. `krill:`로 시작하는 id는 데몬으로, 나머지는 지금의 orca 호출로 보낸다
  - `TreeTerminal`에 `ended?: true`, `TreeRepo`에 `kind?: 'krill'`
  - `terminal.snapshot`에 `gap?: true`, `answered?: true`(서버 쪽이 단말 질의에 답한다)

- [ ] **Step 1:** `terminals.test.ts`:
  - 데몬이 붙은 기기는 워크트리의 경로로 데몬 터미널을 만들고 `krill:<세션 id>`를 준다. 데몬이 끊겼으면 오류이고 `createTerminal`은 불리지 않는다. `platform: 'win32'`인데 경로가 `/home/x`이면 orca가 만든다. 데몬이 없는 기기는 지금과 같다.
  - 폰 크기: `fit(40x20)` 뒤의 데스크톱 `viewport(120x30)`은 기억만 하고, `fit('restore')`가 120x30으로 되돌린다. 데스크톱이 본 적 없으면 폰이 붙기 전 크기로 되돌린다.
- [ ] **Step 2:** `terminal-relay.test.ts`에 더한다: 크기가 바뀐 뒤 붙은 화면은 옛 스냅샷이 아니라 새 스냅샷을 받는다(`onResize`에서 `overflow`를 켠다). 데몬이 다시 붙어 온 새 스냅샷은 보던 화면 모두에 간다.
- [ ] **Step 3:** 목록 시험: 데몬 세션은 `worktreeId`가 같은 워크트리 아래에 orca 터미널과 함께 나온다. 맞는 워크트리가 없거나 orca가 끊겼으면 `kind: 'krill'` 묶음에 나온다. orca가 끊긴 기기도 데몬 세션이 있으면 `tree`가 성공한다. 데몬 목록이 바뀌면 5초를 기다리지 않고 `tree`를 낸다.
- [ ] **Step 4:** `ws-daemon.test.ts`: 로컬 화면과 기기 화면이 같은 `krill:` 터미널에 붙어 함께 입력·출력하고, 폰이 떠나면 크기가 돌아온다.
- [ ] **Step 5:** 실행 → FAIL. 구현하고 `ws.ts`의 터미널 호출을 `Terminals`로 바꾼다(`sendInputWithFallback`도 옮긴다). 기존 서버 시험을 고치지 않고 PASS, `pnpm check`. 커밋 `feat(server): 데몬 터미널을 orca 터미널과 같은 길로`

### Task 5: 화면

**Files:**
- Create: `apps/web/src/terminal/{mute-replies.ts,GapBanner.tsx}`, `apps/web/src/settings/DaemonLink.tsx`
- Modify: `apps/web/src/terminal/TerminalPane.tsx`, `apps/web/src/api/{store,client,mock}.ts`, `apps/web/src/chrome/SpacesTree.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`, `apps/web/src/settings/SettingsDialog.tsx`, `apps/web/src/i18n/{ko,en}.ts`
- Test: `apps/web/test/{mute-replies,daemon-terminal,daemon-link}.test.tsx`

**Interfaces:**
- Consumes: `terminal.snapshot.gap/answered`, `TreeTerminal.ended`, `TreeRepo.kind`, `HostSummary.daemon`, Task 3의 두 경로
- Produces: `muteReplies(term: Terminal, answered: () => boolean): void`

- [ ] **Step 1:** `mute-replies.test.tsx`(devDependency `@xterm/headless`로): `answered`가 참이면 DSR, DA1, DA2, DECRQM, DECRQSS, OSC 4·10·11·12의 `?` 질의에 `onData`가 불리지 않는다. 색을 **설정하는** OSC 11, 화살표 키, 마우스 보고, 붙여넣기는 그대로다. 거짓이면 지금처럼 답한다.
- [ ] **Step 2:** `daemon-terminal.test.tsx`: `gap: true`면 터미널 위에 "일부 출력이 빠졌을 수 있습니다"(en: "Some output may be missing")를 보이고, 닫으면 그 탭에서만 사라진다. 끝난 터미널은 흐리게 보이고 열 수 있다. `kind: 'krill'` 묶음은 "krill 터미널" 아래에 워크트리 줄 없이 터미널만 보이고, 새 터미널 단추와 Git 선택이 없다. orca가 끊긴 기기도 데몬이 있으면 목록을 읽는다. 폰 목록도 같다.
- [ ] **Step 3:** `daemon-link.test.tsx`: 설정의 기기 줄에 "krill 터미널 연결" 단추가 있다(로컬 창에서만). 코드를 넣으면 연결 상태를 보이고, "연결 해제"는 한 번 확인한 뒤 실행한다. 실패 이유를 보이고 입력 칸의 코드는 지운다.
- [ ] **Step 4:** 실행 → FAIL, 구현 → PASS. 모의 자료에 데몬이 붙은 Windows 기기를 하나 넣고 1440×900과 390×844로 화면을 확인한다(캡처는 커밋하지 않는다). `pnpm check`. 커밋 `feat(web): krill 터미널 연결·유실 표시·끝난 터미널`

### Task 6: 실제 기기 확인과 마무리

**Files:**
- Create: `packages/server/test/daemon-e2e.test.ts`, `docs/analysis/27-d2-daemon-link.md`
- Modify: `docs/analysis/README.md`, 설계 5·8절, `.github/workflows/ci.yml`(필요할 때만)

- [ ] **Step 1:** `daemon-e2e.test.ts`(맥, 실제 데몬·호스트와 실제 krill 서버): 등록 → 터미널 만들기 → 두 화면에서 쓰기 → 데몬 프로세스 강제 종료 후 다시 시작 → 같은 화면에서 계속 입력. 호스트가 빌드돼 있지 않으면 건너뛰지 않고 실패한다.
- [ ] **Step 2:** 파일서버의 `%LOCALAPPDATA%\krill\daemon\dev\`에 `node.exe`, 데몬 묶음, 서명 호스트, ConPTY를 푼다. orca 터미널 밖에서 살도록 D0에서 확인한 WMI `Win32_Process.Create`로 한 번 시작한다. 자동 시작은 등록하지 않는다(D3).
- [ ] **Step 3:** 맥북에서 개발용 krill 서버(별도 자료 폴더와 포트)로 붙어 확인하고 값을 기록한다:
  - 글자를 친 뒤 화면에 나올 때까지의 시간을 orca 터미널과 krill 터미널에서 각각 20번 잰 중앙값
  - 맥북 창과 폰 크기 화면(iOS 시뮬레이터)에서 같은 터미널 함께 쓰기, 폰이 떠난 뒤 크기 복원
  - `yes`처럼 쏟아지는 출력 중 Ctrl+C가 먹는지, 다른 화면이 멈추지 않는지
  - 데몬 강제 종료 후 재시작, Tailscale 연결 끊김 뒤 자동으로 다시 붙기
  - 한글 입력, `claude`와 `codex` 화면이 깨지지 않고 이상한 글자가 입력되지 않는지
- [ ] **Step 4:** 결과 문서를 쓰고 설계를 맞춘다. `pnpm check` → PASS. 커밋 `docs(daemon): D2 점검 결과`
- [ ] **Step 5:** 사용자에게 묻는다: 푸시와 PR, 맥북 krill 앱에 설치, 파일서버 데몬을 실사용으로 남겨 둘지. 남기지 않으면 데몬을 닫고 폴더와 serve 항목을 지운다.

## D3로 남기는 것

자동 시작, 재부팅 뒤 동작, 설치와 업데이트, 배포용 서명, 저장소 라이선스
