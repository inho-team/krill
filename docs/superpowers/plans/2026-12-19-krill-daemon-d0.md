# D0 Windows 데몬 시험 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** orca Rust 호스트를 Windows용으로 빌드해 파일서버에서 돌리고, 데몬이 죽거나 바뀌어도 터미널이 사는지 관문 6개로 판정한다.

**Architecture:** 버리는 시험이다. `spikes/d0-daemon/`에 호스트 클라이언트와 최소 데몬을 둔다. macOS(Unix 소켓)에서 먼저 통과시킨 뒤, 같은 시험을 하나의 폴더로 묶어 파일서버에서 돌린다.

**Tech Stack:** TypeScript, Node 24 이상, vitest, esbuild, `@xterm/headless`, Rust 1.88(`x86_64-pc-windows-gnu`, mingw)

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (4·5·8절)

## Global Constraints

- orca 소스는 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`에서 읽기만 한다. 클론을 고치지 않고 빌드 산출물도 클론 밖(`spikes/d0-daemon/out/`)에 둔다.
- 다른 세션이 본 체크아웃을 쓰고 있으므로 별도 worktree와 브랜치 `d0-daemon`에서 작업한다.
- 파일서버에서는 `%LOCALAPPDATA%\krill-d0\` 밖에 쓰지 않는다. 실사용 orca 앱·세션·터미널을 건드리지 않는다.
- 프로세스는 시험이 띄운 PID만, 실행 파일 경로와 시작 시각을 확인한 뒤 끈다. `taskkill /IM`, `pkill -f`, `killall`은 쓰지 않는다.
- 토큰, 페어링 코드, 기기 이름, 사용자 이름을 로그·결과·커밋에 남기지 않는다.
- 관리자 권한, 작업 스케줄러 등록, 방화벽 변경, 외부 포트 열기는 하지 않는다.
- 주석·문서·커밋은 한국어. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. 푸시하지 않는다.

## Review Focus

- **데몬이 없는 동안 4 MiB 넘게 출력:** 말없이 잇지 않고 빠진 바이트 수를 알려야 한다 → Task 2
- **데몬이 없는 동안 셸이 끝남:** 다시 붙었을 때 종료 코드가 와야 한다 → Task 2
- **옛 데몬이 살아 있는데 새 데몬이 시작:** 조용히 빼앗지 않고 거절돼야 한다 → Task 2
- **한글이 프레임 경계에서 잘림:** 글자가 깨지지 않아야 한다 → Task 1
- **프로필 경로의 공백·한글:** 호스트가 시작돼야 한다 → Task 4

---

### Task 1: 호스트 빌드와 클라이언트

**Files:**
- Create: `spikes/d0-daemon/{package.json,tsconfig.json,vitest.config.ts,NOTICE.md,.gitignore}`
- Create: `spikes/d0-daemon/scripts/build-host.mjs`, `spikes/d0-daemon/src/{frame.ts,host-client.ts,host-process.ts}`
- Test: `spikes/d0-daemon/test/{frame.test.ts,host-client.test.ts}`

**Interfaces:**
- Produces:
  - `encodeJson(command: object): Buffer`, `encodeWrite(ptyId: number, data: Buffer): Buffer`, `class FrameDecoder { push(chunk: Buffer): HostFrame[] }`
  - `type HostFrame = { kind: 'json'; value: unknown } | { kind: 'data'; ptyId: number; data: Buffer }`
  - `startHost(opts: { binary: string; dir: string; idleTimeoutMs: number }): Promise<{ endpoint: string; tokenPath: string; pid: number }>`
  - `HostClient.connect(opts: { endpoint: string; tokenPath: string; startBuffered: boolean }): Promise<HostClient>`
  - `HostClient`: `hello: { pid: number; nextPtyId: number; sessions: HostSession[]; exitedSessions: { ptyId: number; exitCode: number }[] }`, `call(command: object): Promise<any>`, `write(ptyId: number, data: Buffer): void`, `on('data' | 'exit' | 'close', …)`, `destroy(): void`
  - `type HostSession = { ptyId: number; pid: number; cols: number; rows: number; isAlive: boolean; meta?: string }`

- [ ] **Step 1: 프레임 시험 작성**

```ts
test('나뉘어 온 프레임을 합친다', () => {
  const frame = Buffer.from([0, 0, 0, 11, 0x82, 0, 0, 0, 7, 0, 0, 0, 0, 0xed, 0x95, 0x9c])
  const d = new FrameDecoder()
  expect(d.push(frame.subarray(0, 14))).toEqual([])
  expect(d.push(frame.subarray(14))).toEqual([{ kind: 'data', ptyId: 7, data: Buffer.from('한') }])
})
test('16 MiB를 넘는 길이는 오류', () => {
  expect(() => new FrameDecoder().push(Buffer.from([0x01, 0, 0, 1, 0x81]))).toThrow(/16777217/)
})
test('쓰기 프레임', () => {
  expect(encodeWrite(7, Buffer.from('a'))).toEqual(Buffer.from([0, 0, 0, 5, 0x02, 0, 0, 0, 7, 0x61]))
})
```

- [ ] **Step 2: 실패 확인** — `cd spikes/d0-daemon && pnpm install --ignore-workspace && pnpm vitest run test/frame.test.ts` → 모듈 없음으로 FAIL

- [ ] **Step 3: `frame.ts` 구현.** 헤더는 `[u32 BE 길이][u8 종류]`. 종류는 `0x01` 명령 JSON, `0x02` 쓰기, `0x81` 이벤트 JSON, `0x82` 출력(`[u32 ptyId][i32 fgPgid][바이트]`).

- [ ] **Step 4: 통과 확인** — 같은 명령 → 3개 PASS

- [ ] **Step 5: `build-host.mjs` 작성.** `cargo build --release --locked --manifest-path <클론>/native/orca-terminal-host/Cargo.toml --target-dir out/target`을 돌린다. 인자 `--windows`면 `--target x86_64-pc-windows-gnu`를 더한다. 클론 HEAD가 고정 커밋과 다르면 실패한다. 결과는 `out/host/<darwin|win32>/orca-terminal-host[.exe]`에 복사하고 SHA-256을 출력한다.

Run: `node scripts/build-host.mjs && out/host/darwin/orca-terminal-host --version`
Expected: `orca-terminal-host 0.2.0`

Run: `node scripts/build-host.mjs --windows && file out/host/win32/orca-terminal-host.exe`
Expected: `PE32+ executable (console) x86-64`. 빌드가 실패하면 오류를 결과 문서에 적고 멈춰 사용자에게 묻는다(대안: GitHub Actions `windows-2025`, 푸시 승인 필요).

- [ ] **Step 6: 실제 호스트 시험 작성(`host-client.test.ts`).** 시험마다 `/tmp/krill-d0-<난수>`를 쓴다.

```ts
test('셸을 띄우고 입출력한다', async () => {
  const { client } = await start()
  await client.call({ op: 'spawn', ptyId: 1, file: SHELL, args: SHELL_ARGS, cols: 80, rows: 24, meta: '{"sessionId":"s1"}' })
  client.write(1, Buffer.from(PRINT_MARKER))
  expect(await outputUntil(client, 1, '한글-42')).toContain('한글-42')
})
test('틀린 토큰은 거절된다', async () => {
  const { endpoint } = await start()
  await expect(HostClient.connect({ endpoint, tokenPath: WRONG_TOKEN, startBuffered: false })).rejects.toThrow('unauthorized')
})
```

- [ ] **Step 7: 실패 확인 뒤 `host-process.ts`, `host-client.ts` 구현.** 주소는 Windows에서 `\\.\pipe\krill-d0-<dir의 SHA-256 앞 12자>`, macOS에서 `<dir>/h.sock`이다. 토큰은 32바이트 난수 hex, 파일 권한 0600. 호스트 인자는 `--listen`, `--token-file`, `--pid-file`, `--idle-timeout-ms`, Windows만 `--kill-on-close-job`. `detached: true`, `stdio: 'ignore'`, `windowsHide: true`, `unref()`. 연결될 때까지 최대 30초 기다린다.

- [ ] **Step 8: 통과 확인** — `pnpm vitest run` → 5개 PASS. 시험이 띄운 호스트가 남지 않았는지 pid 파일로 확인한다.

- [ ] **Step 9: 커밋** — `git add spikes/d0-daemon && git commit -m "spike(daemon): orca 터미널 호스트 빌드와 클라이언트"`

### Task 2: 다시 붙는 최소 데몬

**Files:**
- Create: `spikes/d0-daemon/src/{session-store.ts,daemon-main.ts}`
- Test: `spikes/d0-daemon/test/reattach.test.ts`

**Interfaces:**
- Consumes: Task 1의 `startHost`, `HostClient`
- Produces:
  - `SessionStore.open(opts: { binary: string; dir: string; conptyDllPath?: string }): Promise<SessionStore>` — 호스트가 있으면 붙고 없으면 띄운다.
  - `SessionStore`: `list(): Session[]`, `create(opts: { file: string; args: string[]; cwd: string }): Promise<Session>`, `write(id: string, text: string): void`, `screen(id: string): Promise<string>`, `close(id: string): Promise<void>`, `destroy(): void`
  - `type Session = { id: string; pid: number; alive: boolean; exitCode?: number; droppedBytes: number }`
  - `daemon-main.ts <dir> <binary>`: stdin으로 한 줄 JSON 명령(`create|write|screen|list|close`)을 받고 stdout에 한 줄 JSON으로 답한다. 준비되면 `{"ready":true,"pid":N}`. stdin이 닫혀도 끝나지 않는다.

- [ ] **Step 1: 시험 작성.** 데몬은 별도 프로세스로 띄우고, 그 PID에 `SIGKILL`을 보내 비정상 종료를 만든다.

```ts
test('데몬을 강제 종료해도 같은 셸에 다시 붙는다', async () => {
  const a = await spawnDaemon(dir)
  const s = await a.create()
  await a.write(s.id, DELAYED_PRINT) // 1초 뒤 'GAP-42' 출력
  await a.kill()
  await sleep(2000)
  const b = await spawnDaemon(dir)
  expect((await b.list())[0]).toMatchObject({ id: s.id, pid: s.pid, alive: true, droppedBytes: 0 })
  expect(count(await b.screen(s.id), 'GAP-42')).toBe(1)
  await b.write(s.id, PRINT_MARKER)
  await waitFor(async () => expect(await b.screen(s.id)).toContain('한글-42'))
})
test('데몬이 없는 동안 끝난 셸은 종료 코드를 준다', async () => {
  // 1초 뒤 exit 9 → 데몬 강제 종료 → 2초 뒤 다시 시작
  expect((await b.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9 })
})
test('4 MiB를 넘긴 출력은 빠진 양을 알린다', async () => {
  // 데몬이 없는 동안 6 MiB 출력
  expect((await b.list())[0].droppedBytes).toBeGreaterThan(0)
})
test('데몬이 살아 있으면 두 번째 데몬은 거절된다', async () => {
  await expect(spawnDaemon(dir)).rejects.toThrow('controller_already_connected')
  expect((await a.list())[0].alive).toBe(true)
})
```

`PRINT_MARKER`는 명령 줄 자체에 결과 문자열이 들어가지 않게 만든다(예: `$((40+2))`). 입력 메아리를 출력으로 잘못 세지 않기 위해서다.

- [ ] **Step 2: 실패 확인** — `pnpm vitest run test/reattach.test.ts` → FAIL

- [ ] **Step 3: 구현.** 붙는 순서는 `hello {claimController: false, startBuffered: true}` → 살아 있는 터미널마다 `getReplayBuffer`(응답 `dataBase64`) → `resumeStream`(응답 `droppedBytesByPty`)이다. 처음 띄운 호스트에도 `resumeStream`을 부른다. 끝난 터미널의 id를 알 수 있도록 세션 id와 ptyId 짝을 `<dir>/sessions.json`에도 쓴다. 화면은 터미널마다 `@xterm/headless` 하나로 유지하고, 크기는 `hello`가 준 값을 쓴다. 출력은 바이트 그대로 xterm에 쓴다.

- [ ] **Step 4: 통과 확인** — `pnpm vitest run` → 9개 PASS

- [ ] **Step 5: 커밋** — `git commit -m "spike(daemon): 데몬 재시작 뒤 살아 있는 셸에 다시 붙기" -- spikes/d0-daemon`

### Task 3: 관문 실행기와 Windows 묶음

**Files:**
- Create: `spikes/d0-daemon/src/gates.ts`, `spikes/d0-daemon/scripts/pack-windows.mjs`

**Interfaces:**
- Consumes: Task 2의 `daemon-main.ts`
- Produces: `gates.mjs [--only <이름>]` → 관문마다 `{"gate":string,"pass":boolean,"detail":object}` 한 줄. 하나라도 실패하면 종료 코드 1.

- [ ] **Step 1: `gates.ts` 작성.** macOS에서는 `/bin/sh`, Windows에서는 `powershell.exe -NoLogo -NoProfile`을 쓴다.

| 관문 | 하는 일 | 통과 조건 |
| --- | --- | --- |
| `reattach` | 데몬 강제 종료 뒤 재시작 | PID 같음, `GAP-42` 한 번, `droppedBytes` 0 |
| `launcher-exit` | 중간 프로그램이 데몬을 띄우고 종료 | 호스트·셸 PID가 5초 뒤에도 살아 있음 |
| `swap-version` | 묶음을 `v1`·`v2` 폴더에 두고 `v1` 데몬 종료 뒤 `v2`로 시작 | PID 같음, 입력 동작 |
| `first-prompt` | 셸 생성부터 첫 프롬프트까지 10번 측정 | 최댓값 2,000 ms 이하 |
| `korean` | 파이프로 한글·이모지 출력, 한글 폴더로 이동 | 화면 문자열이 정확히 같음 |
| `ctrl-c` | 긴 명령 실행 중 `\x03` | 3초 안에 프롬프트 복귀 |
| `leak` | 셸 200번 생성 → `exit` | 호스트 자손 프로세스 수가 시작 전과 같음 |
| `close-tree` | 자식 프로세스를 띄운 셸을 `close` | 자식 PID도 5초 안에 종료 |

프로세스 조사는 Windows에서 `Get-CimInstance Win32_Process`의 `ProcessId`·`ParentProcessId`·`ExecutablePath`·`CreationDate`를 쓴다. 결과에는 파일 이름만 넣고 전체 경로는 넣지 않는다.

- [ ] **Step 2: DA1 응답 추가.** `first-prompt` 관문을 위해 `session-store.ts`에서 새 셸의 첫 출력에 `\x1b[c`가 있으면 `\x1b[?61;4c`를 한 번 쓰고 화면에는 질의를 넘기지 않는다. Windows에서만 한다.

시험(`reattach.test.ts`에 추가): `stripStartupDa1('\x1b[cPS>')`가 `{ rest: 'PS>', reply: '\x1b[?61;4c' }`, `stripStartupDa1('PS>')`가 `{ rest: 'PS>' }`.

- [ ] **Step 3: macOS에서 확인** — `pnpm vitest run` → 10개 PASS, `node out/gates.mjs` → 8줄 모두 `"pass":true`

- [ ] **Step 4: `pack-windows.mjs` 작성.** `out/krill-d0-win.zip`에 `node.exe`, `gates.mjs`, `daemon-main.mjs`, `bin/orca-terminal-host.exe`, `bin/conpty/{conpty.dll,OpenConsole.exe}`를 넣는다. Node는 nodejs.org의 Windows x64 zip과 `SHASUMS256.txt`를 대조한다. ConPTY는 npm `node-pty@1.2.0-beta.19`의 `third_party/conpty/*/win10-x64/`에서 꺼내고 설치 스크립트는 돌리지 않는다. 받은 파일은 새 빈 폴더에 푼다. 파일마다 SHA-256을 `manifest.json`에 적는다.

Run: `node scripts/pack-windows.mjs && unzip -l out/krill-d0-win.zip`
Expected: 위 파일 6개와 `manifest.json`

- [ ] **Step 5: 커밋** — `git commit -m "spike(daemon): 관문 실행기와 Windows 묶음" -- spikes/d0-daemon` (새 파일은 먼저 `git add`)

### Task 4: 파일서버에서 관문 실행

**Files:**
- Create: `spikes/d0-daemon/observed/windows-gates.jsonl`

파일서버는 ssh가 닫혀 있다. 맥북 orca에 묶인 원격 환경으로 시험용 터미널 하나를 열어 실행한다(`docs/analysis/11-b1a-desktop-terminal.md`의 방식).

- [ ] **Step 1: 사전 확인.** 시험 터미널에서 Windows 빌드 번호, CPU 종류, PowerShell 버전, `%LOCALAPPDATA%\krill-d0`가 없는지를 확인한다. x64가 아니거나 폴더가 이미 있으면 멈추고 사용자에게 묻는다.

- [ ] **Step 2: 묶음 전달.** 맥북의 테일넷 주소에만 임시 파일 서버를 열고 추측할 수 없는 경로로 zip을 내준다. 파일서버에서 받아 `manifest.json`의 SHA-256을 모두 대조한다. 받은 직후 임시 서버를 그 PID에만 SIGTERM을 보내 끈다.

- [ ] **Step 3: 관문 실행.** `%LOCALAPPDATA%\krill-d0\시험 폴더\`에 풀어 공백과 한글이 든 경로를 함께 확인한다.

Run: `.\node.exe gates.mjs`
Expected: 8줄 모두 `"pass":true`, 종료 코드 0

보안 프로그램이 파일을 막으면 우회하지 않는다. 메시지를 기록하고 사용자에게 알린다.

- [ ] **Step 4: orca 터미널 종료 뒤 생존 확인.** 데몬과 셸을 띄워 두고 시험용 orca 터미널을 닫는다. 새 시험 터미널에서 데몬을 다시 띄워 같은 셸 PID에 붙는지 본다. orca가 터미널을 닫을 때 Job 전체를 끝내면 실패할 수 있다. 그때는 탐색기로 직접 실행한 경우와 구분해 기록한다.

- [ ] **Step 5: 시스템 ConPTY 비교.** `bin/conpty`를 쓰지 않게 하고 `first-prompt`, `korean`, `leak`을 다시 돌려 함께 기록한다.

- [ ] **Step 6: 정리.** 시험이 띄운 프로세스를 경로와 시작 시각으로 확인해 끄고, 지울 폴더를 출력한 뒤 `%LOCALAPPDATA%\krill-d0`와 시험 터미널만 지운다. 남은 프로세스 0개를 확인한다.

- [ ] **Step 7: 결과 저장과 커밋.** 이름·경로·주소가 없는지 확인하고 `git add spikes/d0-daemon/observed && git commit -m "spike(daemon): Windows 관문 결과"`

### Task 5: 판정과 문서

**Files:**
- Create: `docs/analysis/18-d0-windows-daemon.md`
- Modify: `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`

- [ ] **Step 1: 결과 문서 작성.** 관문별 결과, Windows 빌드, 번들·시스템 ConPTY 비교, 호스트와 데몬의 메모리, 실패와 원인, 확인하지 못한 것, D1으로 넘기는 위험을 적는다. orca·herdr-core·wmux·t3code 조사에서 쓴 근거와 커밋도 여기에 남긴다.

- [ ] **Step 2: 설계 갱신.** 데몬 설계 4·5·8절에서 실측으로 바뀐 내용을 고친다. krill 설계 2절의 비목표에는 "Windows 터미널은 예외: 데몬 설계 참고"를 더한다. 관문 1~3이 실패했으면 설계를 고치지 않고 B안 전환 여부를 사용자에게 묻는다.

- [ ] **Step 3: 검사** — `grep -rnE "/Users/|C:\\\\Users" docs/analysis/18-d0-windows-daemon.md spikes/d0-daemon/observed` → 출력 없음, 저장소 루트에서 `pnpm check` → 통과

- [ ] **Step 4: 커밋** — `git add docs && git commit -m "docs(daemon): D0 Windows 시험 결과와 설계 반영"`
