# krill 명령·스킬 4단계(다른 기기) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥미니와 파일서버의 에이전트가 맥북 krill에 등록한 `krill` 명령과 스킬을 쓴다.

**Architecture:** 명령 경로에 "부른 이"를 더해 로컬 토큰과 기기 토큰을 같은 라우트로 받는다. 기기용 리스너(47803)를 `tailscale serve`(47844)로 내보내고, 설치 묶음도 거기서 준다. 설치와 업데이트 로직은 `packages/cli`의 TypeScript에 둔다.

**Tech Stack:** TypeScript, Hono, zod, node:sqlite, React, vitest, sh, PowerShell 5.1.

**Spec:** `docs/superpowers/specs/2026-12-20-krill-cli-remote-design.md`

## Global Constraints

- worktree의 브랜치 `c5-cli-remote`에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 새 런타임 의존성을 넣지 않는다. 웹 UI와 명령은 orca 응답 모양을 모른다.
- 로컬 포트 47803, 외부 https 포트 47844. 다른 `tailscale serve` 항목은 건드리지 않는다.
- 코드는 5분, 한 번, 다섯 번 틀리면 폐기. 토큰은 32바이트 난수이고 SHA-256만 저장한다.
- 토큰, 코드, 기기 이름, 경로, 본문을 로그와 오류에 남기지 않는다.
- Windows에서 실행되는 코드에는 `rmSync`와 `cpSync`를 쓰지 않는다(한글 경로에서 프로세스가 죽는다).
- 실제 기기에서는 시험용 워크트리와 이 작업이 만든 파일만 건드린다.
- 코드 주석·명령 출력·오류·문서는 한국어. 스킬 본문과 `description`은 영어.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## Review Focus

- 막힌 기기가 `--host`를 빼거나 맥북의 워크트리·터미널 ID를 넣음 → 맥북에서 아무것도 실행되지 않는다(Task 3).
- 폰 쿠키나 로컬 명령 토큰으로 47844에 접속, 기기 토큰으로 화면 API에 접속 → 모두 401이거나 경로가 없다(Task 4).
- 설치 중 코드가 틀리거나 이미 남의 `krill` 파일이 있음 → 파일이 하나도 바뀌지 않는다(Task 5).
- 보내는 도중 맥북이 잠듦 → 실패로 단정하지 않고 같은 요청 ID로 다시 부르게 한다(Task 5).
- 다른 기기의 경로가 맥북의 경로와 같음(`/Users/...`) → 부른 기기의 워크트리만 찾는다(Task 2).

---

### Task 1: 실행 방법 확인(버리는 시험)

**Files:** 커밋하는 코드 없음. 결과는 설계의 "확인한 사실"에 더한다.

**Interfaces — Produces:** Task 5의 실행 파일 네 개가 쓸 정확한 호출 방법.

- [ ] **Step 1:** 파일서버의 시험 터미널에서 PowerShell 5.1, cmd, Git Bash로 Orca 앱을 Node로 불러 (a) 한글 출력 (b) `| ConvertFrom-Json` (c) 종료 코드 1 (d) 표준 입력 (e) 공백·`$`·`&`·`%`가 든 인자를 확인한다. Expected: 다섯 가지가 세 셸에서 모두 맞는다
- [ ] **Step 2:** Step 1에서 안 되는 것이 있으면 같은 확인을 설치된 `node.exe`로 한다. Expected: 된다. 그러면 Windows는 22 이상의 `node.exe`를 먼저 쓰고 없으면 Orca 앱을 쓰는 것으로 Ruling을 남긴다. 둘 다 안 되면 멈추고 사용자에게 묻는다
- [ ] **Step 3:** 맥미니의 시험 워크트리에서 Claude 채팅 세션을 열어 셸의 `PATH`, `ORCA_AGENT_SESSION_ID`, 맥북 https 접속을 확인한다. Expected: `~/.local/bin`이 있고, 세션 ID가 있고, 접속된다
- [ ] **Step 4:** 시험 터미널·세션·워크트리를 지우고 결과를 설계에 적는다. 커밋 `docs(specs): 다른 기기의 실행 방법 확인`

### Task 2: 부른 기기 기준 조회

**Files:**

- Create: `packages/server/src/cli-caller.ts`, `packages/server/src/cli-paths.ts`, `packages/server/test/cli-paths.test.ts`, `packages/cli/src/here.ts`, `packages/cli/test/here.test.ts`
- Modify: `packages/server/src/cli-lookup.ts`, `packages/server/src/cli-messages.ts`, `packages/server/src/cli-access.ts`, `packages/protocol/src/cli.ts`, `packages/cli/src/lookup.ts`, `packages/cli/src/messages.ts`와 각 시험

**Interfaces — Produces:**

```ts
// protocol/cli.ts — 부른 폴더. 파일을 볼 수 있는 명령 쪽에서 채운다
export const CliHere = z.object({
  /** 부른 폴더. */
  cwd: z.string().min(1),
  /** 링크를 푼 폴더. */
  real: z.string().min(1),
  /** 부른 폴더를 품는 git 연결 워크트리의 맨 위(링크를 푼 경로). 없으면 빠진다. */
  linked: z.string().min(1).optional(),
})
// cli/here.ts
export function here(cwd: string): Promise<CliHere>
// server/cli-caller.ts
export type CliCaller = { hostId: string | undefined; local: boolean; everywhere: boolean }
// server/cli-paths.ts — 경로 모양(드라이브 문자, UNC)으로 Windows를 가린다
export function contains(parent: string, child: string): boolean
export function samePath(a: string, b: string): boolean
// CliLookup
hosts(caller: CliCaller): CliHost[]            // isLocal은 caller.hostId와 같은가
current(here: CliHere, caller: CliCaller): Promise<CliWorktree>
sessions(q, caller), session(id, host, me, caller)
// CliMessages
start(input, caller), send(id, input, caller)  // sender는 caller.hostId에서 찾는다
```

`GET /worktrees/current`의 `path`는 `cwd`·`real`·`linked`로, `CliSender.cwd`는 `here: CliHere`로 바뀐다. 명령과 서버는 늘 같은 앱에서 나오므로 옛 모양은 받지 않는다.

- [ ] **Step 1: 실패하는 시험을 쓴다**
  - `contains('C:\\Work\\A', 'c:/work/a/src')`는 참, `contains('/w/a', '/w/ab')`와 `contains('C:\\w', 'D:\\w\\x')`는 거짓
  - `here`: 링크 폴더에서 `real`이 풀린 경로, `.claude/worktrees/t/sub`에서 `linked`가 `.../t`, 일반 저장소와 submodule에서 `linked`가 없음
  - 두 기기에 같은 경로의 워크트리가 있을 때 `current`가 `caller.hostId`의 것만 답한다
  - `linked`가 찾은 워크트리보다 깊으면 지금과 같은 "숨긴 워크트리일 수 있다" 오류
  - 다른 기기에서 보낸 글의 머리에 그 기기 이름과 세션 ID가 있다. 로컬은 지금과 같다
  - `caller.hostId`가 없거나 그 기기가 끊겼으면 `current`는 이유를 담은 404, 글은 보낸 이의 모르는 칸을 비운 채 간다
- [ ] **Step 2:** `pnpm --filter @krill/server --filter @krill/cli test`. Expected: 새 시험만 FAIL
- [ ] **Step 3:** 위 인터페이스를 구현한다. 서버의 `linkedBelow`와 `realpath`는 `here.ts`로 옮긴다. 서버는 워크트리 경로를 `cwd`와 `real` 둘 다에 대본다
- [ ] **Step 4:** 같은 명령. Expected: PASS
- [ ] **Step 5:** 커밋 `server(cli): 부른 기기를 기준으로 조회하고 보낸 이를 적음`

### Task 3: 등록과 권한

**Files:**

- Create: `packages/server/src/one-time-codes.ts`, `packages/server/src/cli-devices.ts`, `packages/server/test/cli-devices.test.ts`, `packages/server/test/cli-permissions.test.ts`
- Modify: `packages/server/src/remote.ts`(코드 부분을 옮겨 씀), `packages/server/src/cli-access.ts`, `packages/server/src/cli-terminals.ts`, `packages/protocol/src/{cli,errors}.ts`

**Interfaces:**

- Consumes: `CliCaller`(Task 2)
- Produces:

```ts
// one-time-codes.ts
export class OneTimeCodes<T> { create(value: T): { code: string; expiresAt: number }; take(code: string): T | undefined; get live(): boolean }
// protocol
export type CliDevice = { hostId: string; createdAt: number; lastUsedAt: number | null; everywhere: boolean }
// ApiErrorCode에 'forbidden'을 더한다
// cli-devices.ts — docs kind 'cli-device', id는 hostId. 'changed'를 낸다
export class CliDevices extends EventEmitter {
  createCode(hostId: string): { code: string; expiresAt: number }
  claim(code: string): { token: string; hostId: string }   // 틀리면 ClaimRefused
  verify(token: string | undefined): CliCaller | undefined // local: false
  list(): CliDevice[]
  setEverywhere(hostId: string, on: boolean): void
  revoke(hostId: string): void
  /** 등록이나 살아 있는 코드가 있다. */
  get needed(): boolean
}
// cli-access.ts
export function createCliRoutes(deps: { /* 지금의 서비스들 */ }, auth: (token: string | undefined) => CliCaller | undefined): Hono
```

- [ ] **Step 1: 실패하는 시험을 쓴다**
  - 코드는 한 번만 쓰이고 5분 뒤와 다섯 번 틀린 뒤에는 안 된다. 폰 등록 시험은 고치지 않아도 통과한다
  - 다시 등록하면 앞 토큰이 안 통하고 `everywhere`는 꺼진다. DB에는 토큰 원문이 없다. 기기를 지우면 등록도 없다
  - 설계의 권한 표를 표 그대로 시험한다: 명령마다 {로컬, 막힌 기기→자기 기기, 막힌 기기→맥북, 푼 기기→맥북}
  - 막힌 기기가 `host` 없이 맥북의 워크트리 ID로 `POST /sessions`·`POST /terminals`, 맥북 터미널 ID로 `output`·`input`·`close` → 403이고 가짜 orca가 받은 호출이 0개
  - 막힌 기기가 `host`에 맥북이나 없는 기기의 ID를 넣음 → 403 또는 404, 호출 0개
  - 기기 토큰의 `/browser/*` → 403
- [ ] **Step 2:** `pnpm --filter @krill/server test`. Expected: 새 시험만 FAIL
- [ ] **Step 3:** 구현한다. 권한은 워크트리나 터미널의 기기를 확정한 뒤, orca를 바꾸는 호출 전에 한 함수 `allow(caller, at: At)`로 검사한다. `lastUsedAt`은 1분에 한 번만 저장한다
- [ ] **Step 4:** 같은 명령. Expected: PASS
- [ ] **Step 5:** 커밋 `server(cli): 기기 등록과 기기별 실행 권한`

### Task 4: 기기용 리스너와 설치 묶음

**Files:**

- Create: `packages/server/src/cli-remote.ts`, `packages/server/src/cli-bundle.ts`, `packages/server/test/cli-remote.test.ts`, `packages/cli/install/install.sh`, `packages/cli/install/install.ps1`
- Modify: `packages/server/src/tailscale.ts`(포트를 받게), `packages/server/src/external.ts`(호출부), `packages/server/src/index.ts`, `apps/desktop/scripts/build.mjs`, `apps/desktop/src/main.ts`(묶음 폴더를 서버에 넘김)

**Interfaces:**

- Consumes: `CliDevices`, `createCliRoutes`(Task 3)
- Produces:

```ts
// tailscale.ts
export function createTailscale(exec: TailscaleExec | null, httpsPort?: number): Tailscale // 기본 47843
// protocol — version은 내용의 SHA-256 앞 16자
export const CliBundle = z.object({ version: z.string(), files: z.record(z.string(), z.string()) })
// cli-remote.ts
export class CliRemote { sync(): Promise<void>; status(): { tailscale: 'ok' | 'missing' | 'error'; url?: string; error?: string }; close(): Promise<void> }
// 47803의 경로
// GET /install.sh, /install.ps1 — 주소를 채운 text/plain
// GET /bundle — CliBundle
// POST /claim { code } → { token, hostId }
// /cli/v1/* — 기기 토큰만. 모든 응답에 x-krill-cli: <version>
// 로컬 창 API: POST·PATCH·DELETE /api/v1/hosts/:id/cli, GET /api/v1/cli-devices
```

- [ ] **Step 1: 실패하는 시험을 쓴다**
  - 코드를 만들면 `['serve','--bg','--https=47844','http://127.0.0.1:47803']`, 코드가 지나고 등록도 없으면 `['serve','--https=47844','off']`. 47843 인자는 한 번도 나오지 않는다
  - 앱을 다시 켜면 등록이 있을 때만 연다
  - 47803에서 로컬 명령 토큰과 폰 쿠키는 401, `/api/v1/hosts`와 `/`는 404
  - 47800·47801에서 기기 토큰은 401. `/api/v1/hosts/:id/cli`는 47801에 없다
  - `/install.*`에는 코드와 토큰이 없고 주소는 `https://<dns>:47844`다. Host 머리글을 바꿔 보내도 주소가 그대로다
  - 해제한 토큰의 기다리던 `wait`가 끝나고 다음 요청은 401
  - Tailscale이 없으면 코드를 만들지 않고 이유를 준다. 이 컴퓨터(`isLocal`)에는 400
- [ ] **Step 2:** `pnpm --filter @krill/server test`. Expected: 새 시험만 FAIL
- [ ] **Step 3:** 구현한다. 두 설치 스크립트는 Orca 앱을 찾고, `/bundle`의 `krill.mjs`를 임시 폴더에 받아 `krill install --url <주소> --code <코드>`를 부르고, 임시 폴더를 지우는 일만 한다
- [ ] **Step 4:** 같은 명령과 `sh -n packages/cli/install/install.sh`. Expected: PASS
- [ ] **Step 5:** 커밋 `server(cli): 다른 기기용 접속과 설치 묶음`

### Task 5: 설치, 업데이트, 접속

**Files:**

- Create: `packages/cli/src/install.ts`, `packages/cli/src/launchers.ts`, `packages/cli/test/install.test.ts`
- Modify: `packages/cli/src/{client,run,main,skills}.ts`, `packages/cli/test/{run,helpers}.ts`

**Interfaces:**

- Consumes: `/bundle`, `/claim`, `x-krill-cli`(Task 4), 실행 방법(Task 1)
- Produces:

```ts
// 실행 파일이 KRILL_CONNECTION=<connection.json 경로>를 넘긴다. 있으면 cli.json보다 먼저다
export function installPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): { dir: string; connection: string; bin: string; agents: string; claude: string }
export function launchers(platform: NodeJS.Platform, runtime: string, dir: string): Record<string, string>
export async function install(argv: string[], io: Io): Promise<0 | 1> // --url, --code
export async function update(argv: string[], io: Io): Promise<0 | 1>
```

- [ ] **Step 1: 실패하는 시험을 쓴다**(임시 홈과 가짜 `fetch`)
  - 새 설치: macOS와 Windows 각각 만들어지는 파일 목록, 0755와 0600, 스킬 링크(Windows는 복사). 홈 경로에 한글과 공백이 있어도 된다
  - 남의 `~/.local/bin/krill`이나 `krill-tickets` 폴더가 있으면 종료 코드 1, `/claim` 호출 0번, 바뀐 파일 0개. krill이 만든 것은 덮어쓴다
  - 코드가 틀리면 파일이 바뀌지 않는다. 등록 뒤 쓰기에 실패하면 "등록은 됐지만 설치하지 못했다. 새 코드로 다시 설치한다"
  - 묶음의 파일 이름에 `..`나 절대 경로가 있으면 거부한다
  - `update`는 접속 정보를 바꾸지 않고, 중간에 실패해도 앞 버전이 실행된다
  - `x-krill-cli`가 다르면 표준 오류에만 `krill update`를 한 번 알린다. `--json`의 표준 출력은 그대로다
  - 기기 접속에서 `ENOTFOUND`·`ETIMEDOUT`·`ECONNREFUSED`·502 → "맥북의 krill에 연결되지 않는다", 401 → "등록이 해제됐다", 403 → 서버 문구 그대로. 보내는 명령의 `ECONNRESET`·시간 초과·502는 결과를 모른다고 하고 `--retry`를 안내한다
  - `http:` 주소는 거부한다
- [ ] **Step 2:** `pnpm --filter @krill/cli test`. Expected: 새 시험만 FAIL
- [ ] **Step 3:** 구현한다. 실행 파일과 스킬에는 krill이 만들었다는 표시 줄을 넣어 가려낸다. 묶음은 버전 폴더에 쓰고 `current`를 마지막에 바꾼다
- [ ] **Step 4:** 같은 명령. Expected: PASS
- [ ] **Step 5:** 커밋 `cli: 다른 기기에 설치하고 맥북 krill에 접속`

### Task 6: 설정 화면과 스킬

**Files:**

- Create: `apps/web/src/settings/CliDevice.tsx`, `apps/web/test/cli-device.test.tsx`
- Modify: `apps/web/src/settings/SettingsDialog.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/test/fake-client.ts`, `packages/cli/src/skills/*.md`, `packages/cli/test/skills.test.ts`

**Interfaces — Consumes:** Task 4의 로컬 창 API.

- [ ] **Step 1: 실패하는 시험을 쓴다**
  - 원격 기기 줄에만 **명령 설치**가 있고, 누르면 macOS용과 Windows용 한 줄, 각각의 **복사**, 남은 시간이 나온다(krill은 기기의 운영체제를 모른다)
  - 등록되면 한 줄이 사라지고 마지막 사용 시각, 스위치, **해제**가 나온다. 스위치를 켤 때 "이 기기의 에이전트가 맥북에서도 명령을 실행할 수 있습니다"를 확인받는다
  - Tailscale이 없으면 이유를 보인다. 폰에서는 이 줄이 없다
  - 스킬 시험: 세 스킬 본문에 거부와 연결 실패 때 할 일이 있고, 우회를 금한다
- [ ] **Step 2:** `pnpm --filter @krill/web --filter @krill/cli test`. Expected: 새 시험만 FAIL
- [ ] **Step 3:** 구현한다. 스킬에는 Windows에서 긴 글은 `--body-file`을 쓰라고 적는다
- [ ] **Step 4:** 같은 명령. Expected: PASS
- [ ] **Step 5:** 커밋 `web(settings): 다른 기기에 krill 명령 설치`

## 전체 확인

- [ ] `pnpm check`, `pnpm --filter @krill/desktop dist`, `codesign --verify --deep`. Expected: 모두 통과
- [ ] 임시 krill 서버(다른 포트와 데이터 폴더)와 임시 홈으로 이 맥에서 설치 스크립트부터 `krill host list`까지 실행. Expected: 실제 홈의 파일은 바뀌지 않고 명령이 답한다
- [ ] 새 검토자 한 명의 전체 검토. Critical과 Important를 고친다
- [ ] `docs/analysis/35-c5-cli-remote.md`에 결과를 적는다

여기까지가 구현이다. 다음은 사용자에게 다시 승인받는다.

1. 맥북 앱 교체, 맥미니와 파일서버에 실제 설치
2. 맥미니: 시험 워크트리에서 조회, 맥북 시험 세션과 주고받기, 자기 터미널, 맥북에서 실행 거부, 스위치를 켠 뒤 허용, 해제 뒤 거부
3. 파일서버: 같은 명령을 PowerShell과 Git Bash에서
4. 맥미니의 새 Claude 세션이 스킬을 고르는지
5. main 병합과 푸시, CI 확인
