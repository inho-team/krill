# B1a 기반과 데스크톱 터미널 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥북에 설치한 krill 앱(Electron) 하나로 맥북·맥미니·파일서버의 orca 터미널을 시안 크롬(헤더, 왼쪽 Spaces, 탭 행, 상태 표시줄) 안에서 실시간으로 열고 쓰게 한다.

**Architecture:** pnpm 워크스페이스. `packages/orca-client`가 B0 탐침 코드를 제품 코드로 옮긴 orca 연결기다(orca 클론 고정 커밋을 esbuild로 묶음). `packages/server`가 Electron main 안에서 도는 Node 서버(Hono + ws)로, orca RPC를 `packages/protocol`의 krill API v1로 번역한다. `apps/web`(React + Vite + xterm.js)은 krill API만 안다. `apps/desktop`은 서버를 띄우고 창·트레이를 맡는다.

**Tech Stack:** Node 26(개발)·Electron 45(실행), TypeScript strict, pnpm 워크스페이스, Hono 5 + `@hono/node-server`, `ws`, `zod`, `node:sqlite`, React 19, Vite 8, `@xterm/xterm` 6, `@fontsource/*`, vitest, `@testing-library/react`, Playwright(화면 비교), oxlint, prettier.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(4·5·6.1·6.3·7절 B1·8·9절). 화면 수치는 `docs/analysis/01-design-mockup.md`, orca 동작은 `docs/analysis/10-b0-orca-connection.md`.

**B1 나누기(사용자 결정, 2026-12-19):** B1a 이 계획 → 설치해 쓰고 피드백 → B1b 에이전트 탭 → B1c 모바일·외부 인증·폰 크기. B1a에는 에이전트 탭, 외부 공개, 인증, 모바일 레이아웃을 넣지 않는다.

## Global Constraints

- 코드 규칙(사용자 승인, 2026-12-19): TypeScript `strict`, oxlint + prettier, vitest, `pnpm check`(타입 검사·lint·형식·시험)가 통과해야 커밋한다. 코드 주석은 한국어.
- 문서·커밋은 한국어, 커밋 형식 `영역(범위): 한국어 요약`, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 문서에 `/Users/` 절대 경로를 쓰지 않는다. 토큰·페어링 코드·기기 이름·사용자 이름을 커밋·로그·화면 캡처에 남기지 않는다(B0 위험 6).
- orca 코드: MIT, 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`(`docs/references/orca`). `packages/orca-client/NOTICE.md`에 출처·전문. 검증한 orca 앱 1.4.310(맥북)·1.4.295(맥미니), 런타임 프로토콜 3.
- krill 전용 `orca serve`를 띄우지 않는다. 켜 둔 orca 앱에 붙는다. 맥북도 페어링(`orca pair --address 127.0.0.1`)으로 붙는다(설계 5.1).
- 서버는 `127.0.0.1`에만 연다(외부 공개는 B1c).
- 웹 UI는 orca 형식을 모른다. 모든 krill API 항목에 `hostId`가 붙는다(설계 6.1).
- 모르는 orca 응답은 조용히 넘기지 않는다: 메서드 이름과 받은 값을 담은 오류를 화면까지 올린다(설계 6.3).
- 화면은 시안 수치·색·문구를 그대로 따른다(`01-design-mockup.md` 3·4.0·4.1·4.5절, 7.1절 "틀리기 쉬운 것"). 글꼴은 Inter·Noto Sans KR·JetBrains Mono를 400·500·600·700 모두 번들한다. 한국어·영어, 기본은 OS 언어.
- 한 창 안의 탭 구조. 창을 여러 개 띄우지 않는다.
- macOS 서명은 `--adhoc`(Developer ID는 추후).
- 로컬 프로세스를 끌 때는 정확한 PID에 SIGTERM만(`pkill -f`, `killall` 금지).
- 실사용 orca 세션을 시험이 건드리지 않는다. 적합성 시험은 시험용 저장소·워크트리·터미널만 만들고 지운다. 정리 스크립트는 지우기 전에 대상을 출력하고, id가 시험 경로로 끝나며 본 워크트리가 아닐 때만 지운다(B0 사고).

## Review Focus

- **다른 웹페이지가 로컬 서버에 붙음:** 사용자가 브라우저로 연 아무 사이트가 `ws://127.0.0.1:<port>`에 붙어 터미널을 쓰면 안 된다. 실행마다 바뀌는 세션 토큰과 Origin 검사가 없으면 거절 → Task 4 `rejects websocket without session token`·`rejects foreign origin`.
- **orca 앱 재시작·업데이트·기기 잠듦:** 연결이 끊기면 해당 기기만 "연결 끊김"으로 바뀌고 재접속을 시도해야 한다. 열린 터미널 탭은 다시 붙으면 스냅샷으로 복원된다 → Task 3 `reconnects with backoff after close`, Task 6 `reattaches tab after host reconnect`.
- **출력이 많은 터미널:** `cat` 큰 파일·빌드 로그에서 서버 메모리가 끝없이 늘거나 화면이 멈추면 안 된다. 브라우저 쪽 WS 버퍼가 한도를 넘으면 그 탭을 끊고 다시 붙인다 → Task 4 `drops and resubscribes slow client`.
- **검증하지 않은 orca 버전:** 다른 버전이면 경고만 띄우고 쓸 수 있어야 한다. 응답 모양이 다르면 어느 메서드에서 다른지 화면에 보인다 → Task 3 `flags unverified version`, Task 5 버전 경고 상태.
- **한국어 입력(IME)과 붙여 넣기:** xterm에 한글 조합 입력·여러 줄 붙여 넣기가 한 번씩만 orca로 가야 한다 → Task 6 `sends composed hangul once`·`pastes multiline as one send`.

---

### Task 1: 저장소 뼈대, 코드 규칙, 프로젝트 CLAUDE.md

**Files:**
- Create: `package.json`(루트, private, `packageManager: pnpm@10.x`), `pnpm-workspace.yaml`(`packages/*`, `apps/*`), `tsconfig.base.json`, `.oxlintrc.json`, `.prettierrc.json`, `vitest.workspace.ts`, `CLAUDE.md`
- Create: `packages/protocol/package.json`, `packages/protocol/src/index.ts`, `packages/protocol/test/smoke.test.ts`
- Modify: `.gitignore`(`node_modules/`, `dist/`, `out/`, `*.db`, `test-results/`)

**Interfaces:**
- Produces: 루트 스크립트 `pnpm check` = `pnpm -r typecheck && oxlint && prettier --check . && pnpm -r test`. 각 패키지는 `typecheck`(`tsc --noEmit`)·`test`(`vitest run`) 스크립트를 가진다. 패키지 이름은 `@krill/protocol`, `@krill/orca-client`, `@krill/server`, `@krill/web`, `@krill/desktop`.

- [ ] **Step 1: 실패하는 시험** — `packages/protocol/test/smoke.test.ts`: `import { API_VERSION } from '../src/index.js'; expect(API_VERSION).toBe(1)`.
- [ ] **Step 2: 실패 확인** — Run: `pnpm install && pnpm check` → Expected: FAIL(`API_VERSION` 없음).
- [ ] **Step 3: 구현** — `export const API_VERSION = 1`. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `module`·`moduleResolution` `NodeNext`(웹은 `Bundler`로 덮음), `target` `ES2024`. oxlint 기본 + `typescript`·`react` 플러그인. prettier: `semi: false`, `singleQuote: true`, `printWidth: 120`(B0 코드 모양). `prettier`는 `docs/references`, `spikes`, `pnpm-lock.yaml`을 무시. `CLAUDE.md`에 Global Constraints의 규칙(언어, 커밋, 경로·개인정보, orca 고지, PID 종료, 시험 정리, `pnpm check`)과 저장소 구성(설계 8절)을 적는다. 정리 스크립트 규칙과 "실사용 orca 세션 건드리지 않음"도 적는다.
- [ ] **Step 4: 통과 확인** — Run: `pnpm check` → Expected: PASS.
- [ ] **Step 5: 커밋** — `chore(repo): pnpm 워크스페이스와 코드 규칙, 프로젝트 CLAUDE.md`

---

### Task 2: orca-client 패키지(B0 코드 승격)

**Files:**
- Create: `packages/orca-client/{package.json,tsconfig.json,NOTICE.md}`
- Create: `packages/orca-client/src/{orca.ts,orca-runtime.ts,expect-shape.ts,errors.ts,rpc.ts,pairing.ts,terminal-stream.ts,index.ts}`
- Create: `packages/orca-client/scripts/{bundle.mjs,esm-banner.mjs}`
- Test: `packages/orca-client/test/{bundle.test.ts,expect-shape.test.ts,terminal-stream.test.ts,pairing.test.ts}`

`spikes/b0-orca/src`의 해당 파일을 옮겨 고친다. `spikes/b0-orca`는 그대로 둔다(버리는 시험 기록).

**Interfaces:**
- Consumes: 없음(클론만)
- Produces(`@krill/orca-client`):
  - `type OrcaConnection = PairedRuntimeConnection`(클론 타입 재수출)
  - `class OrcaRpcError extends Error { method: string; code: string }`, `class UnexpectedOrcaResponse extends Error { method: string; received: unknown; issues: unknown }`
  - `expectShape<T>(method: string, value: unknown, schema: z.ZodType<T>): T`
  - `callOrca<T>(conn: OrcaConnection, method: string, params: unknown, schema: z.ZodType<T>, opts?: { timeoutMs?: number; capabilities?: readonly string[] }): Promise<T>`
  - `pairFromCode(code: string): Promise<{ connection: OrcaConnection; status: OrcaStatus }>` — 저장은 하지 않는다(서버가 한다). `configureRemoteRuntimeE2EEV2HostLatch(dir)`는 `setOrcaClientHome(dir: string): void`로 감싼다.
  - `openTerminalStream(conn, handle, opts: { clientId: string; cols: number; rows: number }, sink: TerminalStreamSink): TerminalStreamHandle`
    - `type TerminalStreamSink = { onSnapshot(s: { serialized: string; cols: number; rows: number; cwd?: string }): void; onData(chunk: string): void; onResize(r: { mode: string; cols: number; rows: number }): void; onEnd(why: { code?: number; reason?: string; error?: string }): void }`
    - `type TerminalStreamHandle = { close(): void }`
    - 첫 프레임과 이후 프레임을 zod로 검사한다. 모르는 `type`은 `onEnd({ error })`로 끝낸다(조용히 넘기지 않음).
  - `const VERIFIED_ORCA = { appVersions: ['1.4.295', '1.4.310'], runtimeProtocol: 3 }`, `checkOrcaVersion(status: OrcaStatus): { verified: boolean; appVersion: string; protocol: number }`
  - `type OrcaStatus`(zod 스키마 `OrcaStatusShape`, `status.get`에서 krill이 쓰는 필드만: 앱 버전, 프로토콜 버전, `runtimeId`)

- [ ] **Step 1: 실패하는 시험** — B0의 `bundle.test.ts`(평문 node 로드 포함), `expect-shape.test.ts`, `stream-end.test.ts`를 옮기고 새로:
  - `terminal-stream.test.ts`: `maps scrollback/data/fit-override-changed/end frames to sink calls`, `ends with method and frame on unknown frame type`, `ends with close code and reason on socket close`.
  - `pairing.test.ts`: `checkOrcaVersion marks 1.4.310 protocol 3 verified and 1.4.400 unverified`.
- [ ] **Step 2: 실패 확인** — Run: `pnpm --filter @krill/orca-client test` → Expected: FAIL(모듈 없음).
- [ ] **Step 3: 구현** — 묶기는 B0 `scripts/bundle-report.mjs`와 같다(CJS 배너, 외부 `tweetnacl`·`ws`·`zod`). 산출물은 `packages/orca-client/out/orca.mjs`이고 `pretest`·`prebuild`에서 다시 만든다. `src/` 코드는 B0의 `connect.ts`·`terminal.ts`를 위 인터페이스로 다듬은 것이다. `status.get`의 버전 필드 이름은 `spikes/b0-orca/observed/*-status.json`에서 확인해 스키마에 쓴다.
- [ ] **Step 4: 통과 확인** — Run: `pnpm --filter @krill/orca-client test && pnpm check` → Expected: PASS.
- [ ] **Step 5: 커밋** — `feat(orca-client): B0 연결 코드를 패키지로 옮기고 스트림 검사 추가`

---

### Task 3: 기기 연결 관리와 목록(저장소·워크트리·터미널)

**Files:**
- Create: `packages/orca-client/src/{host-connection.ts,listing.ts}`
- Create: `packages/orca-client/conformance/{conformance.test.ts,scratch.ts}`, `packages/orca-client/vitest.conformance.config.ts`
- Test: `packages/orca-client/test/{host-connection.test.ts,listing.test.ts}`

**Interfaces:**
- Consumes: Task 2 전부
- Produces:
  - `type HostState = { kind: 'connecting' } | { kind: 'connected'; version: ReturnType<typeof checkOrcaVersion> } | { kind: 'disconnected'; reason: string; retryAt: number }`
  - `class HostConnection extends EventEmitter` — `constructor(conn: OrcaConnection, opts?: { backoffMs?: number[] })`, `start(): void`, `stop(): void`, `state: HostState`, 이벤트 `'state'`. 접속 확인은 `status.get`. 끊기면 `backoffMs`(기본 `[1000, 2000, 5000, 10000, 30000]`, 마지막 값 반복)로 다시 시도. 30초마다 `status.get`으로 살아 있는지 본다.
  - `listRepos(conn): Promise<OrcaRepo[]>`, `listWorktrees(conn, repoId?): Promise<OrcaWorktree[]>`, `listTerminals(conn): Promise<OrcaTerminal[]>`, `createTerminal(conn, worktreeId: string, title?: string): Promise<{ handle: string }>`, `sendInput(conn, handle, text: string, clientId: string): Promise<void>`(`terminal.send`, `enter: false`, `client: { id, type: 'desktop' }`, 거절이면 `OrcaRpcError`), `updateViewport(conn, handle, cols, rows, clientId)`(`terminal.updateViewport`), `closeTerminal(conn, handle)`.
  - `OrcaRepo = { id; name; path; hidden }`, `OrcaWorktree = { id; repoId; branch; path; isMain; displayName? }`, `OrcaTerminal = { handle; worktreeId; title }` — 필드는 실제 응답에서 krill이 쓰는 것만. 스키마는 `.passthrough()`.

- [ ] **Step 1: 응답 모양 관찰** — 맥북 orca에 페어링(`orca pair --address 127.0.0.1 --json`, 코드는 출력하지 않고 바로 `pairFromCode`에 넘긴다)한 뒤 `repo.list`·`worktree.list`·`terminal.list`·`terminal.updateViewport`·`layout.subscribe` 첫 이벤트를 한 번씩 부르고 B0 `observe.ts`의 가림 규칙으로 `packages/orca-client/test/fixtures/`에 저장한다. 기기 이름·경로·사용자 이름이 남지 않았는지 B0 `fixtures-clean` 시험을 옮겨 확인한다. `layout.subscribe`가 저장소·워크트리·터미널 변경을 알려 주는지 이때 정한다: 알려 주면 그것을 쓰고, 아니면 5초 폴링으로 한다(결과를 커밋 메시지와 Task 8 결과 문서에 적는다).
- [ ] **Step 2: 실패하는 시험** — `listing.test.ts`: `parses repo/worktree/terminal fixtures`, `throws UnexpectedOrcaResponse naming worktree.list on missing id`. `host-connection.test.ts`(가짜 `callOrca` 주입): `emits connected with version on status.get`, `reconnects with backoff after close`(가짜 시계로 1000·2000ms 확인), `flags unverified version`.
- [ ] **Step 3: 실패 확인** — Run: `pnpm --filter @krill/orca-client test` → FAIL.
- [ ] **Step 4: 구현** — 위 인터페이스대로. 적합성 시험(`conformance/`)은 B0 탐침에서 B1a가 쓰는 것만 옮긴다: 페어링 후 `status.get`, 시험 워크트리에 터미널 생성 → 구독 첫 프레임 → 입력 → 마커 출력 → `updateViewport` → 닫기 `end`, 목록 세 개의 모양. 환경 변수 `KRILL_CONFORMANCE_HOST`(저장된 기기 이름)로 대상을 고른다. 시험 저장소·워크트리 만들기와 지우기는 `scratch.ts`(B0 `scratch-setup.sh`의 고친 필터, 지우기 전 대상 출력).
- [ ] **Step 5: 통과 확인** — Run: `pnpm --filter @krill/orca-client test` → PASS. Run: `pnpm --filter @krill/orca-client conformance`(맥북) → PASS, 뒤에 시험 워크트리·터미널 0개 확인.
- [ ] **Step 6: 커밋** — `feat(orca-client): 기기 연결 재시도와 저장소·워크트리·터미널 목록`

---

### Task 4: krill API v1과 서버

**Files:**
- Create: `packages/protocol/src/{hosts.ts,tree.ts,terminal.ts,errors.ts}`(zod 스키마 + 타입)
- Create: `packages/server/src/{index.ts,store.ts,hosts-service.ts,terminal-relay.ts,http.ts,ws.ts,local-pairing.ts}`
- Test: `packages/server/test/{store.test.ts,http.test.ts,ws.test.ts,terminal-relay.test.ts}`

**Interfaces:**
- Consumes: `@krill/orca-client`(Task 2·3), `@krill/protocol`
- Produces:
  - `startKrillServer(opts: { dataDir: string; port?: number; webRoot?: string; sessionToken: string }): Promise<{ url: string; close(): Promise<void> }>` — `127.0.0.1`, 기본 포트 `47800`(사용 중이면 다음 빈 포트). `webRoot`의 정적 파일과 아래 API를 낸다.
  - 저장소 `store.ts`: `node:sqlite`, `<dataDir>/krill.db`(파일 0600, 폴더 0700). 표 `hosts(id TEXT PRIMARY KEY, name TEXT, connection TEXT, paired_at TEXT, is_local INTEGER)`. `connection`은 orca 페어링 정보(JSON). `dataDir`에 `orca-client/`를 만들어 `setOrcaClientHome`에 준다.
  - HTTP(모두 `Authorization: Bearer <sessionToken>` 또는 같은 값의 `krill_session` 쿠키 필요):
    - `GET /api/v1/hosts` → `HostSummary[]` = `{ id, name, isLocal, state: 'connecting'|'connected'|'disconnected', appVersion?, verified?, reason? }`
    - `POST /api/v1/hosts` `{ name, pairingCode }` → `HostSummary`. 코드는 저장하지 않고 로그에 쓰지 않는다.
    - `POST /api/v1/hosts/local` → 맥북 orca에 `orca pair --address 127.0.0.1 --json`을 실행해 "이 컴퓨터"로 등록(`local-pairing.ts`, `execFile`로 실행, 출력의 코드는 메모리에서만 쓴다).
    - `DELETE /api/v1/hosts/:id` → 저장 정보 삭제(orca 쪽 페어링 해제 방법을 응답 문구로 안내).
    - `GET /api/v1/hosts/:id/tree` → `TreeRepo[]` = `{ id, name, worktrees: { id, branch, isMain, displayName, terminals: { id, title }[] }[] }`
  - WS `GET /api/v1/ws?token=<sessionToken>`, `Origin`은 서버 자신의 주소만 허용. 메시지(`packages/protocol/src/terminal.ts`, `{ v: 1, ... }`):
    - 화면→서버: `terminal.open { reqId, hostId, worktreeId, title? }`, `terminal.attach { reqId, hostId, terminalId, cols, rows }`, `terminal.input { hostId, terminalId, data }`, `terminal.resize { hostId, terminalId, cols, rows }`, `terminal.detach { hostId, terminalId }`, `terminal.close { hostId, terminalId }`
    - 서버→화면: `terminal.opened { reqId, hostId, terminalId }`, `terminal.snapshot { hostId, terminalId, serialized, cols, rows }`, `terminal.data { hostId, terminalId, data }`, `terminal.ended { hostId, terminalId, reason }`, `hosts.changed { hosts: HostSummary[] }`, `tree.changed { hostId }`, `error { reqId?, code, message, orcaMethod? }`
  - `TerminalRelay`: orca 구독 하나를 화면 연결 여럿이 나눠 본다(키 `hostId/terminalId`, 마지막 화면이 떠나면 orca 구독을 닫는다). orca `clientId`는 `krill-desktop`. 화면 WS의 `bufferedAmount`가 4 MiB를 넘으면 그 화면의 attach를 끊고 `terminal.ended { reason: 'slow-client' }`를 보낸다(화면은 다시 attach).

- [ ] **Step 1: 실패하는 시험**
  - `store.test.ts`: `creates krill.db with mode 0600`, `round-trips host connection`.
  - `http.test.ts`: `rejects request without session token`(401), `lists hosts with state`, `does not log pairing code`(로그 수집기에 코드 문자열 없음).
  - `ws.test.ts`: `rejects websocket without session token`, `rejects foreign origin`(`Origin: https://example.com` → 연결 거절), `rejects message with unknown type with error`.
  - `terminal-relay.test.ts`(가짜 orca 스트림 주입): `two viewers share one orca subscription`, `closes orca subscription when last viewer leaves`, `drops and resubscribes slow client`, `forwards orca end as terminal.ended`.
- [ ] **Step 2: 실패 확인** — Run: `pnpm --filter @krill/server test` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로. 기기별 `HostConnection`은 `hosts-service.ts`가 갖고 상태가 바뀌면 `hosts.changed`를 모든 화면에 보낸다. 트리 변경은 Task 3에서 정한 방식(`layout.subscribe` 또는 5초 폴링)으로 감지해 `tree.changed`를 보낸다.
- [ ] **Step 4: 통과 확인** — Run: `pnpm --filter @krill/server test && pnpm check` → PASS.
- [ ] **Step 5: 실제 orca로 확인** — 시험용 `dataDir`(`/tmp/krill-b1a-dev`)로 서버를 띄우고 맥북을 등록(`POST /api/v1/hosts/local`)한 뒤, 작은 Node 스크립트(`packages/server/scripts/smoke.mjs`)로 시험 워크트리에 터미널을 열고 `echo` 마커가 `terminal.data`로 오는지 본다. 끝나면 터미널·시험 워크트리를 지우고, 서버 PID를 확인해 SIGTERM으로 끈다.
- [ ] **Step 6: 커밋** — `feat(server): krill API v1, 기기 저장, 터미널 중계`

---

### Task 5: 웹 UI 크롬(시안 토큰·글꼴·언어·헤더·왼쪽 Spaces·탭 행·상태 표시줄)

**Files:**
- Create: `apps/web/{package.json,vite.config.ts,index.html,tsconfig.json}`
- Create: `apps/web/src/{main.tsx,App.tsx}`, `apps/web/src/theme/{tokens.css,fonts.ts,icons.tsx}`, `apps/web/src/i18n/{index.ts,en.ts,ko.ts}`
- Create: `apps/web/src/api/{client.ts,store.ts}`
- Create: `apps/web/src/chrome/{Header.tsx,LeftPanel.tsx,SpacesTree.tsx,TabRow.tsx,StatusBar.tsx,AddHostDialog.tsx,EmptyState.tsx}`
- Create: `apps/web/public/krill-mark.svg`
- Test: `apps/web/test/{i18n.test.ts,store.test.ts,SpacesTree.test.tsx,TabRow.test.tsx,StatusBar.test.tsx}`, `apps/web/e2e/chrome.spec.ts`

**Interfaces:**
- Consumes: `@krill/protocol`, 서버 API(Task 4)
- Produces:
  - `useKrill()` 상태(가벼운 외부 저장소 + `useSyncExternalStore`): `hosts: HostSummary[]`, `trees: Record<hostId, TreeRepo[]>`, `tabs: Tab[]`, `activeTabId`, 동작 `openTerminal(hostId, worktreeId)`, `attachTerminal(hostId, terminalId)`, `closeTab(tabId)`, `addHost(name, code)`, `addLocalHost()`.
  - `type Tab = { id: string; kind: 'terminal'; panes: Pane[]; sizes: number[] }`, `type Pane = { hostId: string; terminalId: string; title: string }`
  - `t(key: MessageKey, vars?): string` — `MessageKey`는 `en.ts`의 키에서 만든 타입이라 `ko.ts`가 빠뜨리면 타입 오류.
  - `KrillClient`(`api/client.ts`): 세션 토큰은 Electron이 넣어 준 `window.krill.sessionToken`(Task 7) 또는 개발 중 `?token=` 쿼리에서 읽는다.

시안에서 B1a로 만드는 것과 미루는 것:

| 영역 | B1a | 미룸 |
|---|---|---|
| 헤더 | 로고 마크 34×20, `krill`, 설정 버튼(누르면 "다음 묶음" 안내) | `Needs you` 알약은 0이면 숨김(내 판단, B1b에서 채움) |
| 왼쪽 패널 | 탭 행 `Agents`·`Spaces`, Spaces 본문을 실제 데이터로: 기기 → 저장소 → 워크트리 → 그 워크트리의 터미널. `Add space` `+`는 기기 추가 대화상자 | `Agents` 본문은 "다음 묶음" 빈 상태 |
| 가운데 | 탭 행(4.0.4절 전부), 빈 상태 `No open tabs`·`+ Open new tab` | |
| 오른쪽 패널 | 340px 자리에 탭 행 `Tickets`·`Files`·`Git`과 "다음 묶음" 빈 상태 | 내용 |
| 상태 표시줄 | `krill v<앱 버전>`, 열린 터미널 수, 연결된 원격 기기 수(플러그) | 사용량 칩·새로고침·caffeinate·실행 중 서버(내 판단: orca에서 받는 길을 B1a에서 찾지 않음) |

시안에 없는 화면(설계 7절 B1 목록 중 B1a 몫)은 시안 토큰과 4.0.7 대화상자 틀로 만든다: 기기 추가 대화상자(이름 + 페어링 코드 붙여 넣기, 맥북이 없으면 "이 컴퓨터 연결" 버튼, 각 기기에서 `orca pair --address <테일넷 주소> --json`을 실행하라는 안내), 기기 0대 빈 상태, 기기 연결 끊김 행(재시도 시각), 검증하지 않은 orca 버전 경고(트리 기기 행의 배지 + 툴팁에 버전), orca 응답 오류(메서드 이름 포함) 알림.

좁은 창(내 판단, Q14): 창 최소 크기 1160×700. 1160보다 좁아지지 않으므로 `flex-wrap` 줄바꿈은 생기지 않는다. 본문 높이는 창 높이에 맞춰 늘린다(820 고정 아님).

- [ ] **Step 1: 실패하는 시험**
  - `i18n.test.ts`: `ko has every en key`(런타임에도 키 집합 같음), `defaults to ko when navigator.language is ko-KR and en otherwise`.
  - `store.test.ts`: `closing active tab activates last tab`(4.0.4절), `hosts.changed replaces host list`, `tree.changed refetches only that host`.
  - `SpacesTree.test.tsx`: `renders host > repo > worktree > terminal rows`, `main worktree uses default-branch icon and 600 weight`, `shows disconnected host with retry time`, `shows unverified version badge`.
  - `TabRow.test.tsx`: `close button visible on every tab with aria-label "Close {name} tab"`, `active tab has 2px accent top border and bg background`.
  - `StatusBar.test.tsx`: `shows version, open terminal count and remote host count`.
  - `e2e/chrome.spec.ts`(Playwright, 1440×900, 가짜 API로 띄운 Vite 미리보기): `chrome regions match mockup sizes` — 헤더 48, 왼쪽 260, 오른쪽 340, 탭 행 40, 상태 표시줄 30, 루트 글꼴 13px, `getComputedStyle`로 Inter·JetBrains Mono가 실제로 로드됐는지(`document.fonts.check`).
- [ ] **Step 2: 실패 확인** — Run: `pnpm --filter @krill/web test && pnpm --filter @krill/web e2e` → FAIL.
- [ ] **Step 3: 구현** — 색 토큰 36개(다크·라이트)는 `01-design-mockup.md` 3.1절 표를 그대로 `tokens.css`에 옮긴다(B1a는 다크만 켬, 라이트는 변수만). 글꼴은 `@fontsource/inter`, `@fontsource/noto-sans-kr`, `@fontsource/jetbrains-mono`의 400·500·600·700을 넣는다. 아이콘은 3.6절 경로를 `icons.tsx`에 옮긴다. 스크롤바 숨김(3.8절). 로고 `krill-mark.svg`는 시안 원본(Drive 「krill ADE 레이아웃 개선」)의 로고 시트에서 가져온다. 영어 문구는 시안 원문, 한국어 문구는 새로 쓴다(해요체, 버튼은 명사형 — 예: `No open tabs` → `열린 탭이 없어요`, `Open new tab` → `새 탭 열기`).
- [ ] **Step 4: 통과 확인** — Run: `pnpm --filter @krill/web test && pnpm --filter @krill/web e2e && pnpm check` → PASS.
- [ ] **Step 5: 시안과 나란히 비교** — Playwright MCP로 시안 HTML의 `ce2d926c`(데스크톱 · 터미널)를 1440×900으로 열어 캡처하고, 같은 크기의 B1a 화면(가짜 데이터: 저장소 2개, 워크트리 5개, 탭 5개)과 나란히 본다. `01-design-mockup.md` 7.1절 1·4·6·8·14번을 점검표로 쓰고 결과를 Task 8 결과 문서에 적는다. 캡처 파일은 커밋하지 않는다.
- [ ] **Step 6: 커밋** — `feat(web): 시안 크롬과 Spaces 트리, 기기 추가, 한국어·영어`

---

### Task 6: 터미널 탭(xterm.js, 분할, + 새 탭 메뉴)

**Files:**
- Create: `apps/web/src/terminal/{TerminalPane.tsx,xterm-theme.ts,SplitView.tsx,NewTabMenu.tsx,input.ts}`
- Modify: `apps/web/src/api/store.ts`, `apps/web/src/chrome/TabRow.tsx`
- Test: `apps/web/test/{input.test.ts,SplitView.test.tsx,NewTabMenu.test.tsx,store-terminal.test.ts}`, `apps/web/e2e/terminal.spec.ts`

**Interfaces:**
- Consumes: Task 4 WS 메시지, Task 5 `useKrill`·`Tab`·`Pane`
- Produces: `TerminalPane({ pane })` — 붙으면 `terminal.attach`, 받은 `terminal.snapshot`의 `serialized`를 `term.write`로 재생, `terminal.data`를 이어 쓴다. 크기는 `@xterm/addon-fit`로 재고 바뀔 때 `terminal.resize`(100ms 묶음). `terminal.ended { reason: 'slow-client' }`나 기기 재접속(`hosts.changed`에서 `connected`로 바뀜)이면 화면을 지우고 다시 attach.
  - `createInputBatcher(send: (data: string) => void): { push(data: string): void }` — `term.onData`를 16ms 안에서 모아 한 번에 보낸다(붙여 넣기·IME 조합이 여러 메시지로 쪼개지지 않게).

동작:
- 탭 이름: 터미널 제목, 없으면 `<셸> · <저장소 이름>`(시안 `zsh · st` 모양). 기기 이름은 툴팁에만.
- Spaces 트리의 터미널 행을 누르면 그 터미널을 새 탭으로 붙인다(이미 열린 탭이면 그 탭으로). 워크트리 행의 `+`(hover에만 보임, 내 판단)나 탭 행 `+` 메뉴의 `Terminal`은 고른 워크트리(없으면 마지막으로 고른 워크트리)에 새 터미널을 만든다.
- `+` 메뉴(4.5절): `Open new` 묶음의 `Terminal`(`` ⌃` ``)만 동작. `Browser`·`Start agent`·`Attach to a running agent`는 흐리게 두고 "다음 묶음" 툴팁.
- 분할(Q5·Q9, 설계 B1 목록): 탭 행 오른쪽 `Split right`가 현재 탭 안에 새 칸을 오른쪽에 붙인다(같은 워크트리에 새 터미널). 칸 사이 세로 경계선을 끌어 크기를 바꾼다(최소 칸 폭 240px). 칸 머리는 없다(시안). 포커스 칸은 경계선 색으로만 구분하지 않고 커서 깜빡임으로 구분한다(내 판단). `More tabs`는 넘친 탭 목록 팝오버.
- 탭을 닫으면 `terminal.detach`만 보낸다. orca 터미널은 닫지 않는다(orca 앱에서도 같이 쓰므로). 터미널을 실제로 끝내는 것은 탭 문맥 메뉴 `Close terminal`(`terminal.close`, 확인 없이, 내 판단 — 셸 `exit`와 같은 무게).
- 터미널 글꼴 JetBrains Mono 12.5px, 줄 높이 1.7(4.1절), 색은 시안 토큰에서 만든 xterm 테마.

- [ ] **Step 1: 실패하는 시험**
  - `input.test.ts`: `sends composed hangul once`(`push('ㅎ')`·`push('한')` 같은 조합 흐름을 xterm `onData` 기록으로 재현 → 확정 문자열 한 번), `pastes multiline as one send`.
  - `store-terminal.test.ts`: `reattaches tab after host reconnect`, `resubscribes after slow-client end`, `closing tab sends detach not close`.
  - `SplitView.test.tsx`: `split right adds pane with new terminal in same worktree`, `drag clamps pane width to 240`.
  - `NewTabMenu.test.tsx`: `only Terminal item is enabled`, `menu closes and new tab becomes active`.
  - `e2e/terminal.spec.ts`(실제 서버 + 맥북 orca, 시험 워크트리): `typed command output appears`, `resizing window resizes pty`(`stty size` 결과가 바뀜), `snapshot restores after reload`.
- [ ] **Step 2: 실패 확인** — Run: `pnpm --filter @krill/web test` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — Run: `pnpm --filter @krill/web test && pnpm check` → PASS. Run: `KRILL_E2E_HOST=macbook pnpm --filter @krill/web e2e terminal` → PASS, 뒤에 시험 워크트리·터미널 0개.
- [ ] **Step 5: 커밋** — `feat(web): xterm 터미널 탭, 분할 보기, 새 탭 메뉴`

---

### Task 7: Electron 데스크톱 앱(서버 내장, 창, 트레이, 설치본)

**Files:**
- Create: `apps/desktop/{package.json,electron-builder.yml,tsconfig.json}`, `apps/desktop/src/{main.ts,preload.ts,window-state.ts,tray.ts,menu.ts}`, `apps/desktop/build/icon.icns`
- Test: `apps/desktop/test/{window-state.test.ts,main-smoke.test.ts}`

**Interfaces:**
- Consumes: `startKrillServer`(Task 4), `apps/web` 빌드 산출물(`apps/web/dist`)
- Produces: `krill.app`(맥북 `/Applications`에 설치). `preload.ts`가 `window.krill = { sessionToken, appVersion, platform }`을 내놓는다(`contextIsolation: true`, `nodeIntegration: false`).

동작:
- 시작 시 `crypto.randomBytes(32)`로 세션 토큰을 만들고, `dataDir = app.getPath('userData')`로 서버를 띄운 뒤 창이 `http://127.0.0.1:<port>/`를 연다. 창은 하나. 기본 1440×900, 최소 1160×700, 위치·크기·최대화는 `window-state.json`에 기억.
- 창을 닫아도 앱은 메뉴 막대 트레이에 남는다(설계 5.2). 트레이 메뉴: `krill 열기`, 기기별 연결 상태 한 줄씩, `종료`. Dock 아이콘은 창이 열려 있을 때만 보인다(내 판단).
- 메뉴·단축키: `⌘T`(새 터미널), `⌘W`(탭 닫기), `` ⌃` ``(새 터미널), `⌘,`(설정, 아직 안내만), `⌘Q`(종료).
- 앱 아이콘은 시안 `krill-app-icon.svg`로 만든다.
- 묶기: `electron-builder --mac dir` 후 `codesign --force --deep --sign -` (adhoc). `node:sqlite`가 Electron 45 main에서 되는지 `main-smoke.test.ts`에서 확인한다. 안 되면 멈추고 보고한다(다른 저장소로 몰래 바꾸지 않는다).

- [ ] **Step 1: 실패하는 시험** — `window-state.test.ts`: `restores saved bounds and clamps to min size`, `ignores bounds outside every display`. `main-smoke.test.ts`(Playwright `_electron`): `app starts server, window loads chrome, node:sqlite works`, `closing window keeps process alive in tray`.
- [ ] **Step 2: 실패 확인** — Run: `pnpm --filter @krill/desktop test` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — Run: `pnpm --filter @krill/desktop test && pnpm check` → PASS.
- [ ] **Step 5: 설치본 만들기** — Run: `pnpm --filter @krill/desktop dist` → `apps/desktop/dist/mac-arm64/krill.app`. `codesign -dv`로 adhoc 서명 확인. 사용자 허락을 받고 `/Applications/krill.app`에 복사한다.
- [ ] **Step 6: 커밋** — `feat(desktop): Electron 앱이 서버를 품고 트레이에 상주`

---

### Task 8: 세 기기 연결, 실사용 점검, 결과 문서

**Files:**
- Create: `docs/analysis/11-b1a-desktop-terminal.md`
- Modify: `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`(B1a에서 확정된 것만, 사용자 승인 뒤)

- [ ] **Step 1: 기기 연결** — 설치한 krill에서 "이 컴퓨터 연결"로 맥북을 붙인다. 맥미니는 맥미니에서 `orca pair --address <맥미니 테일넷 주소> --json`을 실행한 코드를 기기 추가 대화상자에 붙여 넣는다(맥미니에 SSH로 실행, 코드는 화면에 출력하지 않고 클립보드나 파이프로 넘긴다). 파일서버(Windows)는 orca 앱이 켜져 있어야 한다. 파일서버에서 `orca pair`를 실행할 방법(원격 셸 등)이 없으면 사용자에게 그 한 단계를 부탁한다.
- [ ] **Step 2: 적합성 시험** — 세 기기마다 `KRILL_CONFORMANCE_HOST=<기기> pnpm --filter @krill/orca-client conformance` → PASS, 뒤에 시험 워크트리·터미널 0개 확인.
- [ ] **Step 3: 확인 시나리오(내가 직접)** — 세 기기 각각: Spaces 트리에 저장소·워크트리·터미널이 보임 → 터미널 탭 열기 → 명령 입력·출력 → 분할 → 창 크기 변경 → 탭 닫고 트리에서 다시 붙기 → orca 앱에서 같은 터미널이 그대로인지. 맥미니 orca 앱을 껐다 켜서 끊김 표시와 재접속. 큰 출력(`seq 1 2000000`)에서 화면이 멈추지 않는지. 한국어 입력. 언어 전환.
- [ ] **Step 4: 측정** — 앱 전체(main·renderer·GPU) 유휴 footprint를 `09-desktop-stack-spike.md` 8.3절 방식으로 잰다(터미널 탭 0개, 3개).
- [ ] **Step 5: 결과 문서** — `11-b1a-desktop-terminal.md`: 기기별 결과표, 시안 비교 점검표 결과, 측정값, `layout.subscribe` 결정, 남은 위험(B1b·B1c로 넘길 것), 내가 내린 판단 목록. 설계 문서에 넣을 문장은 따로 적어 사용자 승인을 받는다.
- [ ] **Step 6: 커밋** — `docs(b1a): 데스크톱 터미널 실사용 점검 결과`
- [ ] **Step 7: 사용자 실사용 지점** — 여기서 멈춘다. 사용자가 며칠 써 보고 피드백을 준 뒤 B1b 계획을 쓴다.
