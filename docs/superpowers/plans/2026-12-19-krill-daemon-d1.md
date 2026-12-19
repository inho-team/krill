# D1 krill 데몬 세션 엔진 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `packages/daemon`에 터미널 세션, 다시 붙기, 화면 상태, 기록을 만든다. 데몬을 강제 종료해도 화면과 입력이 이어진다.

**Architecture:** D0에서 확인한 호스트 통신 코드를 옮기고, 그 위에 세션별 기록(체크포인트 + 출력 로그)과 `SessionManager`를 새로 쓴다. 네트워크, 등록, 설치는 없다. D2가 `SessionManager`를 불러 WebSocket에 연결한다.

**Tech Stack:** TypeScript, Node 24 이상, vitest, `@xterm/headless` 6.0.0, `@xterm/addon-serialize` 0.14.0, orca-terminal-host(Rust, 고정 커밋)

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (4·5·7·8절). D0 결과: `docs/analysis/24-d0-windows-daemon.md`

## Global Constraints

- 브랜치 `d1-daemon`에서 작업한다. 푸시하지 않는다(푸시와 병합은 사용자에게 묻는다).
- orca 소스는 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`에서 읽기만 한다. 호스트를 고치지 않는다.
- 파일서버 확인에 쓰는 호스트는 orca 1.4.314 서명본이며 SHA-256은 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`이다. 다르면 멈춘다.
- 파일서버에서는 `%LOCALAPPDATA%\krill-d1\` 밖에 쓰지 않는다. 실사용 orca 앱·세션·터미널과 보안 설정을 건드리지 않는다.
- 제품 코드는 PID로 프로세스를 끄지 않는다. 터미널은 호스트의 `terminateJob`과 `dispose`로만 끝낸다. 시험은 자기가 띄운 프로세스만 끈다.
- `rmSync`를 쓰지 않는다(Node 24.11.0이 한글 경로에서 죽는다). `unlinkSync`나 `fs/promises`의 `rm`을 쓴다.
- 토큰, 기기 이름, 사용자 이름, 터미널 내용을 로그·결과·커밋에 남기지 않는다. 데이터 파일 권한은 0600, 폴더는 0700이다.
- 스크롤백 5,000줄, 호스트 유휴 종료 15초.
- 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **기록을 쓰는 도중 데몬이 죽음:** 잘린 마지막 기록을 버리고 나머지로 화면을 되살려야 한다 → Task 2
- **화면 크기를 바꾼 뒤 데몬이 죽음:** 옛 크기로 줄이 꺾이지 않아야 한다 → Task 2
- **다시 붙는 동안 셸이 계속 출력함:** 출력이 두 번 나오거나 순서가 바뀌지 않아야 한다 → Task 4
- **저장 정보가 깨졌거나 없는데 셸은 살아 있음:** 셸을 버려두지 말고 목록에 보여야 한다 → Task 4
- **디스크가 가득 차 기록을 못 씀:** 터미널은 계속 쓸 수 있고, 기록이 빠졌다고 표시해야 한다 → Task 3

## 다시 붙기 알고리즘

맥에서 실제 호스트로 먼저 실험해 정했다(2026-12-19). 끊긴 동안의 출력이 0.27MB·2.7MB일 때 `resumeStream` 뒤 전부 왔다. 4MiB를 넘기면 최근 약 4MiB와 버린 바이트 수가 왔다. 살아 있는 셸은 그 뒤의 재생 버퍼가 받은 출력의 끝과 일치했고, 끝난 셸은 재생 버퍼가 비어 있었다.

1. `hello {startBuffered: true}`로 붙는다.
2. 끊긴 동안 **끝난** 셸은 `getReplayBuffer`를 먼저 부른다. 재개하면 호스트가 재생 버퍼를 지우기 때문이다.
3. 모든 세션의 출력을 바로 처리하지 않고 모으도록 바꾼 뒤 `resumeStream`을 부른다.
4. **살아 있는** 셸마다 `getReplayBuffer`를 부른다. 요청을 보낸 뒤 응답이 올 때까지 그 셸의 출력이 왔으면 재생 버퍼와 어긋날 수 있으므로 다시 부른다(최대 5번).
5. `recover()`로 디스크 기록과 이어 붙이고, 모으던 출력을 흘려보낸다. 기록의 끝이 재생 버퍼 안에서 확인될 때만 빠진 구간이 없다고 본다. 512KiB를 넘긴 출력은 최대 4MiB까지 살리되, 빠진 곳이 없다고 증명할 수 없으므로 `gap`을 켠다.

---

### Task 1: 패키지와 호스트 통신

**Files:**
- Create: `packages/daemon/{package.json,tsconfig.json,vitest.config.ts,NOTICE.md}`, `packages/daemon/scripts/build-host.mjs`, `packages/daemon/src/host/{frame,process,client,startup-da1}.ts`
- Test: `packages/daemon/test/{frame,host-client,startup-da1}.test.ts`, `test/helpers.ts`, `test/global-setup.ts`
- Modify: `.github/workflows/ci.yml`, `CLAUDE.md`(저장소 구성 표에 `packages/daemon` 한 줄)

**Interfaces:**
- Consumes: `spikes/d0-daemon/src/{frame,host-process,host-client,startup-da1}.ts`와 그 시험
- Produces:
  - `startHost(opts: { binary: string; dir: string; idleTimeoutMs: number }): Promise<{ endpoint: string; tokenPath: string }>`
  - `class HostClient extends EventEmitter<{ data: [ptyId: number, data: Buffer]; exit: [ptyId: number, exitCode: number]; close: [reason: string] }>`: `static connect(opts)`, `hello: HostHello`, `call<T>(command: object): Promise<T>`, `write(ptyId, data: Buffer): void`, `destroy(): void`
  - `class HostRefused extends Error`, `class StartupDa1`
  - 시험 도우미: `hostBinary`, `conptyDllPath`, `testDir(): string`, `waitFor()`, `testShell(cwd): { file; args; cwd }`, `printLine(a, b): string`(명령 줄에는 `a+b`가 그대로 나오지 않게 쪼갠다), `cleanup(dir)`

- [ ] **Step 1:** D0의 시험 세 개를 옮기고 import를 새 경로로 바꾼다. `frame.test.ts`에 시험을 더한다: 한글 `'가'`의 3바이트가 **두 데이터 프레임**에 나뉘어 와도 `Buffer.concat([a.data, b.data]).toString()`이 `'가'`다. `host-client.test.ts`에 더한다: `hello.pid`가 실제 호스트 PID와 같고(`process.kill(pid, 0)` 성공), 공백과 한글이 든 폴더 `<testDir>/한글 폴더`에서도 호스트가 시작된다.
- [ ] **Step 2:** `pnpm --filter @krill/daemon test` → 모듈이 없어 FAIL
- [ ] **Step 3:** 소스를 옮긴다. 바꿀 점: 파이프 이름은 `krill-host-<해시>`, `--pid-file`과 `readPid`를 없애고 PID는 `hello.pid`만 쓴다. Unix 소켓 경로가 103바이트를 넘으면 `호스트 소켓 경로가 너무 길다`로 바로 실패한다. `any` 대신 `call<T>`를 쓴다.
- [ ] **Step 4:** `build-host.mjs`는 D0 것을 옮긴다. 산출물은 `packages/daemon/out/host/<platform>/`이고, Windows에서는 MSVC로 바로 빌드한다. 클론 위치는 `KRILL_ORCA_CLONE` → 이 체크아웃의 `docs/references/orca` → 본 체크아웃의 클론 순서다. `global-setup.ts`는 산출물이 없을 때만 빌드한다. `cargo`가 없으면 건너뛰지 말고 설치 안내와 함께 실패한다.
- [ ] **Step 5:** `node-pty` 1.2.0-beta.19를 devDependency로 넣어 시험용 `conpty.dll` 경로를 얻는다. 설치 스크립트는 허용하지 않는다.
- [ ] **Step 6:** CI의 windows 작업에 `pnpm --filter @krill/daemon test`를 더한다. macOS 작업은 `pnpm check`에 들어간다. `NOTICE.md`에 orca MIT 고지와 고정 커밋을 적는다.
- [ ] **Step 7:** 시험과 `pnpm check` → PASS. 커밋 `feat(daemon): 호스트 통신과 패키지 뼈대`

### Task 2: 기록과 이어 붙이기

**Files:**
- Create: `packages/daemon/src/{recover,session-log,screen}.ts`
- Test: `packages/daemon/test/{recover,session-log}.test.ts`

**Interfaces:**
- Produces:
  - `recover(input: { log: Buffer; received: Buffer; replay: Buffer; truncated: boolean }): { gap: boolean; rest: Buffer }`
  - `class Screen`: `constructor(cols, rows)`, `write(data: Buffer): void`, `resize(cols, rows): void`, `snapshot(): Promise<{ serialized: string; cols: number; rows: number }>`(이 호출 전에 쓴 것까지만 담는다), `dispose()`
  - `class SessionLog`: `static open(dir: string): SessionLog`, `appendOutput(data: Buffer): void`, `appendResize(cols, rows): void`, `load(): { checkpoint?: Checkpoint; records: LogRecord[] }`, `tail(bytes: number): Buffer`(이전 세대까지 포함한 원시 출력), `beginRotate(): (checkpoint: Checkpoint) => void`, `shouldRotate: boolean`
  - `type Checkpoint = { serialized: string; cols: number; rows: number }`, `type LogRecord = { type: 'output'; data: Buffer } | { type: 'resize'; cols: number; rows: number }`

기록 형식: 파일은 `log-<세대>`와 `checkpoint.json`(`{ generation, serialized, cols, rows }`)이다. 기록 하나는 `[u32 BE 길이][u8 종류(1 출력, 2 크기)][내용]`이다. 4MiB를 넘으면 세대를 바꾼다. 세대를 바꿀 때는 새 로그 파일에 바로 쓰기 시작하고, 스냅샷이 나오면 체크포인트를 임시 파일로 쓴 뒤 이름을 바꿔 확정하고, 두 세대 전 파일을 지운다. 직전 세대는 이어 붙이기 대조용으로 남긴다.

- [ ] **Step 1:** 실패하는 시험을 쓴다.
  - `recover`: ① 앞이 안 잘린 재생 버퍼 → `gap: false`, `rest`는 로그 뒤 전부. ② 잘린 재생 버퍼 안에 로그 꼬리가 한 번 있음 → `gap: false`. ③ 옛 데몬이 받고 기록하지 못한 바이트가 있으면 `received`가 아니라 재생 버퍼에서 채운다. ④ 재생 버퍼가 로그 끝에 닿지 않고 `received`가 더 김 → `gap: true`, `rest`는 `received`. ⑤ 로그 꼬리가 두 번 나옴 → `gap: true`. ⑥ 로그도 재생 버퍼도 빔 → `gap: false`, 빈 `rest`
  - `session-log`: ① 쓰고 다시 열면 같은 기록. ② 마지막 기록을 1바이트씩 줄여 가며 잘라도 앞 기록은 모두 온전하고, 그 뒤에 덧붙인 기록도 읽힌다(열 때 잘린 꼬리를 파일에서 잘라 낸다). ③ 체크포인트 확정 전에 다시 열면 옛 체크포인트와 두 세대의 로그로 같은 화면이 나온다. ④ 확정 뒤 다시 열어도 같은 화면이고 `tail(524288)`은 세대를 넘어 이어진다. ⑤ 80칸 → 40칸으로 바꾼 기록을 되살리면 화면 폭이 40이고 줄 내용이 원래 화면과 같다.
- [ ] **Step 2:** 실행 → FAIL
- [ ] **Step 3:** 구현한다. `recover`는 D0의 `resumeFrom`을 쓰고, 실패했을 때 `received`와 `replay` 중 긴 쪽을 준다. `Screen.snapshot`은 `terminal.write('', callback)`의 콜백 안에서 `SerializeAddon.serialize()`를 부른다.
- [ ] **Step 4:** 실행 → PASS. 커밋 `feat(daemon): 세션 기록과 이어 붙이기`

### Task 3: 세션 관리

**Files:**
- Create: `packages/daemon/src/{session-manager,shells,index}.ts`
- Test: `packages/daemon/test/{session-manager,shells}.test.ts`

**Interfaces:**
- Consumes: Task 1·2 전부
- Produces(D2가 쓰는 API):
  - `SessionManager.open(opts: { binary: string; dir: string; conptyDllPath?: string; onHostLost(reason: string): void }): Promise<SessionManager>`
  - `list(): SessionInfo[]`, `create(opts: { cwd: string; worktreeId?: string; cols: number; rows: number; shell?: Shell }): Promise<SessionInfo>`, `write(id, data: string): void`, `resize(id, cols, rows): Promise<void>`, `close(id): Promise<void>`
  - `attach(id, sink: SessionSink): Promise<() => void>`: 스냅샷을 먼저 한 번, 그 뒤 출력을 빠짐없이 한 번씩 준다. 돌려준 함수로 뗀다.
  - `type SessionSink = { snapshot(s: Checkpoint): void; data(text: string): void; resize(cols: number, rows: number): void; exit(code: number | undefined): void }`
  - `type SessionInfo = { id: string; pid: number; cwd: string; worktreeId?: string; shell: string; createdAt: string; cols: number; rows: number; alive: boolean; exitCode?: number; gap: boolean }`
  - `type Shell = { file: string; args: string[] }`, `pickShell(canRun: (file: string) => Promise<boolean>): Promise<Shell>`

- [ ] **Step 1:** 실패하는 시험을 쓴다.
  - `shells`: `canRun`이 모두 참이면 `pwsh`, `pwsh`만 거짓이면 Windows PowerShell 5.1, 둘 다 거짓이면 `cmd`. PowerShell 인자에 `-NoProfile`이 **없고** UTF-8 설정(`[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)`)이 있다. `cmd`는 `/k chcp 65001>nul`이다.
  - `session-manager`(실제 호스트): ① 만든 뒤 입력한 한글이 `data`로 온다. ② 출력이 계속되는 중에 두 번째 화면이 붙어도 스냅샷 + 출력이 첫 화면의 내용과 같다(번호 1~2000 출력, 빠짐·중복 없음). ③ 한글이 조각 사이에서 잘려도 `data`에 `�`가 없다. ④ `resize` 뒤 셸이 새 폭을 보고하고 다른 화면에도 `resize`가 온다. ⑤ `close`하면 목록과 세션 폴더가 사라지고 다른 세션은 그대로다. ⑥ 셸이 `exit 9`로 끝나면 `exit(9)`가 오고 목록에는 `alive: false, exitCode: 9`로 남는다. ⑦ 기록 쓰기가 실패해도(`SessionLog`에 `ENOSPC`를 던지는 쓰기 함수를 주입) 출력은 계속 오고 `gap: true`가 된다.
- [ ] **Step 2:** 실행 → FAIL
- [ ] **Step 3:** 구현한다. 세션 폴더는 `<dir>/sessions/<id>/`, 정보 파일은 `session.json`이다. `gap`과 `exitCode`도 저장한다. 호스트에 `spawn`을 보내기 **전에** `pid: 0`으로 저장하고, 응답을 받으면 갱신하고, 실패하면 폴더를 지운다. 화면으로 보내는 글자는 세션마다 `StringDecoder` 하나로 푼다. `attach`는 스냅샷이 나올 때까지 그 화면 몫의 출력을 모았다가 순서대로 준다.
- [ ] **Step 4:** 실행 → PASS. 커밋 `feat(daemon): 세션 관리와 여러 화면`

### Task 4: 다시 붙기

**Files:**
- Create: `packages/daemon/src/restore.ts`, `packages/daemon/test/driver.ts`(시험 전용: `SessionManager`를 별도 프로세스로 띄워 JSON 줄로 조작)
- Modify: `packages/daemon/src/session-manager.ts`
- Test: `packages/daemon/test/restore.test.ts`

**Interfaces:**
- Consumes: `HostClient`, `recover`, `SessionLog`, `Screen`
- Produces: `planRestore(saved: SavedSession[], hello: HostHello): { live: Match[]; exited: Match[]; lost: SavedSession[]; unknown: HostSession[] }`, `type SavedSession = SessionInfo & { hostPid: number; ptyId: number }`

짝 맞추기: 호스트 PID, `ptyId`, 셸 PID가 모두 같아야 한다. 저장된 `pid`가 0이면 `meta`의 세션 id로 맞춘다. `unknown`(호스트에는 있는데 저장 정보가 없는 셸)은 `meta`의 id로 새 세션을 만들어 목록에 넣고 `gap: true`로 표시한다. `lost`(호스트에 기록이 없는 세션)는 `alive: false, gap: true`이고 종료 코드는 없다. 한 번 켜진 `gap`은 다시 꺼지지 않는다.

- [ ] **Step 1:** 실패하는 시험을 쓴다(모두 드라이버 프로세스를 `SIGKILL`로 끝낸 뒤 다시 띄운다).
  1. 같은 PID, `gap: false`, 끊긴 동안의 출력이 한 번만 나오고 입력이 된다.
  2. 끊긴 동안 약 2MB 출력 → 마지막 5,000줄이 빠짐없이 순서대로 있고 `gap: true`
  3. 끊긴 동안 약 6MB 출력 → `gap: true`, 마지막 줄이 있고 입력이 된다.
  4. 끊긴 동안 `exit 9` → 마지막 출력과 `exitCode: 9`, `gap: false`
  5. 다시 붙는 동안 10ms마다 번호를 출력하는 셸 → 번호가 빠짐·중복 없이 늘어난다.
  6. `resize` 뒤 죽음 → 되살린 크기가 바뀐 크기다.
  7. `session.json`이 깨짐 → 그 셸이 목록에 나오고 입력이 되며 `gap: true`. 깨진 파일은 `session.json.broken`으로 남는다.
  8. 호스트까지 죽음 → `alive: false, gap: true`, 마지막 화면이 보인다.
  9. `gap: true`인 세션은 데몬을 한 번 더 죽였다 띄워도 `gap: true`다.
  10. 첫 드라이버가 살아 있으면 두 번째는 `HostRefused`이고 첫 번째는 계속 된다.
- [ ] **Step 2:** 실행 → FAIL
- [ ] **Step 3:** 위 "다시 붙기 알고리즘"대로 구현한다. 재생 버퍼를 5번 불러도 조용해지지 않으면 `received`를 쓰고 `gap`을 켠다.
- [ ] **Step 4:** 시험을 5번 되풀이해 모두 PASS인지 본다. `pnpm check` → PASS. 커밋 `feat(daemon): 데몬 재시작 뒤 다시 붙기`

### Task 5: Windows 확인과 문서

**Files:**
- Create: `packages/daemon/scripts/pack-check.mjs`, `packages/daemon/test/windows-check.ts`, `docs/analysis/25-d1-daemon.md`(번호가 쓰였으면 다음 번호)
- Modify: `docs/analysis/README.md`, 데몬 설계 5·8절

**Interfaces:**
- Consumes: `test/driver.ts`, Task 1의 시험 도우미

- [ ] **Step 1:** `windows-check.ts`에 관문을 쓴다. 결과는 관문마다 JSON 한 줄이고 경로는 지운다. 관문마다 60초 안에 끝낸다.
  - `restore`(Task 4의 1번), `overflow`(3번), `exited`(4번), `busy`(5번), `resize`(6번)
  - `close-leak`: 터미널을 만들고 **닫기**를 100번 → `OpenConsole`·`conhost`·셸 잔여 0. 셸이 떠 있을 때 자손이 1개 이상 잡혔는지도 기록한다.
  - `paths`: 데이터 폴더와 실행 파일 폴더가 모두 `한글 폴더/` 아래일 때 시작되고 한글이 나온다.
  - `profile`: 프로필을 읽는 기본 셸의 첫 프롬프트 시간. 5번 재서 값만 기록한다(통과 기준 없음).
- [ ] **Step 2:** 맥에서 먼저 돌린다(`close-leak`, `paths`, `restore`, `exited`) → 모두 `pass: true`
- [ ] **Step 3:** orca 1.4.314 공식 설치 파일을 새 폴더에 받아 실행하지 않고 풀고, 호스트의 SHA-256을 Global Constraints의 값과 맞춰 본다. `pack-check.mjs <호스트>`로 묶음을 만든다. Node v24.11.0과 ConPTY 한 쌍은 D0과 같은 방법으로 해시를 확인해 넣는다.
- [ ] **Step 4:** 파일서버의 orca 시험용 저장소에 터미널을 하나 열어 묶음을 `%LOCALAPPDATA%\krill-d1\`에 풀고 관문을 돌린다. 기대: `profile`을 뺀 전부 `pass: true`. 실패하면 superpowers:systematic-debugging으로 원인을 찾는다. 보안 프로그램이 막으면 우회하지 않는다.
- [ ] **Step 5:** 지울 대상을 출력한 뒤 묶음 폴더와 시험 터미널을 지우고, 남은 프로세스가 0인지 확인한다.
- [ ] **Step 6:** 결과 문서를 쓰고 설계 5·8절의 "D1에서 확인"을 결과로 바꾼다. `grep -rnE "/Users/|C:\\\\Users" docs/analysis/25-d1-daemon.md packages/daemon --exclude-dir=node_modules --exclude-dir=out` → 출력 없음. `pnpm check` → PASS. 커밋 `docs(daemon): D1 Windows 확인 결과`

## D2로 넘기는 것

네트워크와 기기 등록, 느린 화면 끊기(4MiB), 화면이 하나도 없을 때 프로그램의 단말 질의에 답하기, "일부 출력이 빠졌을 수 있습니다" 문구를 화면에 보이기, 크기 주도권 규칙.
