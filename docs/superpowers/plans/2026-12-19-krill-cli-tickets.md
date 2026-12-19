# krill 명령·스킬 1단계(티켓) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥북의 에이전트가 `krill ticket` 명령과 `krill-tickets` 스킬로 티켓을 읽고 만들고 Review로 옮긴다.

**Architecture:** krill 서버가 로컬 포트에 명령 전용 경로 `/cli/v1/tickets`를 열고 주소와 토큰을 `cli.json`에 쓴다. 새 패키지 `packages/cli`가 이를 읽어 호출한다. 데스크톱 앱이 명령과 스킬을 함께 담는다.

**Tech Stack:** TypeScript, Hono, zod, `node:util` parseArgs, esbuild, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-cli-tickets-design.md`

## Global Constraints

- `b7-workflows`가 main에 병합된 뒤 그 main에서 시작한다. 같은 `index.ts`·`tickets.ts`를 고치기 때문이다.
- 별도 worktree와 브랜치 `c1-cli-tickets`에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 새 런타임 의존성을 넣지 않는다.
- 코드 주석·명령 출력·오류·문서는 한국어. 스킬 본문과 `description`은 영어(사용자의 다른 에이전트 스킬과 같은 방식).
- 토큰을 로그·오류·명령 출력에 남기지 않는다.
- 시험은 임시 데이터 폴더만 쓴다. 설치본의 데이터는 건드리지 않는다.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## Review Focus

- 앱이 비정상 종료해 낡은 `cli.json`이 남음 → 연결 실패를 "krill 앱이 꺼져 있다"로 안내한다(Task 2).
- Codex 샌드박스가 로컬 접속을 막음(`EPERM`·`EACCES`) → 앱 꺼짐과 구분해 권한 상승 재실행을 안내한다(Task 2).
- 없는 티켓, `KRL-0`, `krl-12` → 없는 번호는 404, 잘못된 키는 사용법 오류, 소문자는 허용한다(Task 1·2).
- 본문이 8000자를 넘거나 파일이 없음 → 티켓을 만들지 않고 이유를 알린다(Task 1·2).
- 앱 경로에 공백이 있거나 링크를 거쳐 실행함 → 그대로 동작한다(Task 3).

---

### Task 1: 서버 — 명령 전용 경로와 `cli.json`

**Files:**
- Create: `packages/protocol/src/cli.ts`, `packages/server/src/cli-access.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/server/src/index.ts`
- Test: `packages/server/test/cli-access.test.ts`

**Interfaces — Produces:**

```ts
// protocol
export const CliConnection: z.ZodType<{ v: 1; url: string; token: string }>
export const CliTicketCreate // strict: title(필수), body(선택). TicketInput과 같은 길이 제한
export const CliTicketUpdate // strict: status, link. 둘 중 하나 이상 필수
export type CliTicket = {
  key: string; title: string; body: string; tag: string
  status: TicketStatus; assignee: string | null; link: string; updatedAt: number
}
export function parseTicketKey(s: string): number | undefined // /^KRL-([1-9]\d*)$/i

// server
export const CLI_FILE = 'cli.json'
export function writeCliConnection(dataDir: string, c: CliConnection): void
export function removeCliConnection(dataDir: string, token: string): void
export function mountCliRoutes(app: Hono, o: { token: string; tickets: TicketsService; teams: TeamsService }): void
```

경로와 응답: `GET /cli/v1/tickets?status=` → `{ tickets: CliTicket[] }`. `GET /cli/v1/tickets/:key`, `POST /cli/v1/tickets`, `PATCH /cli/v1/tickets/:key` → `{ ticket: CliTicket }`. 오류는 기존 `ApiError`다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** `startKrillServer`를 임시 `dataDir`로 띄우고 `cli.json`의 토큰으로 부른다.
  - `cli.json은 0600이고 세션 토큰을 담지 않는다`: `mode & 0o777 === 0o600`, 내용에 `TOKEN` 없음, 종료 뒤 파일 없음.
  - `명령 토큰은 티켓 경로에만 통한다`: `/cli/v1/tickets` 200, `/api/v1/hosts`·`/api/v1/tickets` 401. 토큰이 없거나 세션 토큰이면 `/cli/v1/tickets` 401.
  - `티켓을 만들고 읽고 옮긴다`: POST → `KRL-1`·`todo`, PATCH `{status:'review', link:'PR #52'}` → 두 값 반영, `GET ?status=review`에 1건, `GET krl-1` 200.
  - `담당은 팀원 이름으로 나온다`: 팀원에게 배정한 티켓의 `assignee === '서하'`.
  - `잘못된 요청을 거절한다`: `KRL-0` 400, `KRL-99` 404, 빈 PATCH·모르는 상태·8001자 본문·PATCH의 `title` 400, DELETE 404.
  - `바뀐 티켓이 화면에 온다`: 화면 WS가 `tickets.changed`를 받고 상태가 `review`다.
  - `외부 포트에는 명령 경로가 없다`: `external.test.ts`의 방식으로 외부 포트를 열고 명령 토큰으로 POST → 티켓 수가 늘지 않는다.
- [ ] **Step 2:** `pnpm --filter @krill/server test -- cli-access` → `cli.json` 없음으로 실패.
- [ ] **Step 3: 구현한다.** 토큰은 `randomBytes(32).toString('hex')`, 비교는 `sameToken`. `mountCliRoutes`는 정적 파일 처리보다 먼저, 로컬 앱에만 붙이고 `/cli/*`의 나머지는 404 `not_found`로 끝낸다. 파일은 같은 폴더의 0600 임시 파일에 쓴 뒤 rename한다. 서버가 포트를 얻은 뒤 쓰고, 종료할 때 토큰이 자기 것일 때만 지운다.
- [ ] **Step 4:** 같은 명령이 통과한다.
- [ ] **Step 5:** `pnpm check` 통과 후 커밋 `server(cli): 명령 전용 티켓 경로와 연결 파일`.

### Task 2: `packages/cli` — 티켓 명령과 스킬 출력

**Files:**
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/src/main.ts`, `run.ts`, `client.ts`, `skills.ts`, `packages/cli/src/skills/krill-tickets.md`, `packages/cli/stubs/krill-tickets/SKILL.md`
- Test: `packages/cli/test/run.test.ts`, `packages/cli/test/skills.test.ts`

**Interfaces:**
- Consumes: Task 1의 `CliConnection`, `CliTicket`, `CliTicketCreate`, `CliTicketUpdate`, `parseTicketKey`.
- Produces:

```ts
export type Io = {
  out(s: string): void; err(s: string): void
  env: NodeJS.ProcessEnv; home: string
  stdin(): Promise<string>; fetch: typeof fetch
}
export function run(argv: string[], io: Io): Promise<0 | 1 | 2>
```

연결 파일 위치는 `KRILL_USER_DATA`, 없으면 `<home>/Library/Application Support/krill`이다. 스킬은 `new URL('./skills/', import.meta.url)`에서 읽는다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 가짜 `fetch`와 임시 폴더를 쓴다.
  - 명령 네 개가 맞는 메서드·경로·본문·Bearer 헤더로 부르고 0을 돌려준다. `--json`은 서버 응답과 같은 JSON 하나만 낸다.
  - 사람용 `list`는 한 줄에 `KRL-12  review  제목  담당`, 없으면 `티켓이 없다.`를 낸다.
  - `--body-file -`은 stdin을, 경로는 파일을 읽는다. 없는 파일이면 1이고 `fetch`를 부르지 않는다.
  - 제목 없는 create, 빈 update, `KRL-0`, 모르는 옵션·명령은 2이고 `fetch`를 부르지 않는다.
  - `cli.json` 없음과 `ECONNREFUSED`는 1, `krill 앱이 꺼져 있다. 앱을 켠 뒤 다시 실행한다.`
  - `EPERM`·`EACCES`(파일 읽기와 `fetch`의 `cause`)는 1, `샌드박스가 krill 접속을 막았다. 권한을 올려 같은 명령을 다시 실행한다.`
  - 서버 404는 1이고 서버 메시지를 낸다. 모든 경우에 출력에 토큰이 없다.
  - `skills list`는 `krill-tickets`를, `skills get krill-tickets`는 본문 전체를 낸다. `skills get ../x`는 2다.
  - 본문에 나온 모든 `krill ticket` 예시의 하위 명령과 옵션이 실제 파서에 있다. 안내문의 frontmatter `name`은 `krill-tickets`이고 `krill skills get krill-tickets`를 담는다.
- [ ] **Step 2:** `pnpm install && pnpm --filter @krill/cli test` → 모듈 없음으로 실패.
- [ ] **Step 3: 구현한다.** 안내문의 `description`은 다음으로 고정한다.

```text
Read and update krill tickets (KRL-n) through the krill CLI. Use when a task names a KRL-n ticket, when work that came from a krill ticket is finished, or when the user asks to list or create krill tickets. Not for Linear, Jira or GitHub issues.
```

  본문은 스펙 "스킬" 절의 규칙을 Read first, Start, Finish, Blocked, Create, Safety, Errors 순서로 담는다. Create는 사용자가 요청한 때만 쓴다고 적는다.
- [ ] **Step 4:** 같은 명령이 통과한다.
- [ ] **Step 5:** `pnpm check` 통과 후 커밋 `cli(tickets): krill 티켓 명령과 스킬`.

### Task 3: 데스크톱 앱에 명령 담기

**Files:**
- Create: `apps/desktop/cli/krill`(실행 권한 있는 sh)
- Modify: `apps/desktop/scripts/build.mjs`, `apps/desktop/electron-builder.yml`, `apps/desktop/package.json`
- Test: `apps/desktop/test/cli-launcher.test.ts`, `apps/desktop/test/main-smoke.test.ts`

**Interfaces:**
- Consumes: `packages/cli/src/main.ts`, `packages/cli/src/skills/`, `packages/cli/stubs/`.
- Produces: `krill.app/Contents/Resources/cli/{krill,krill.mjs,skills/,stubs/}`.

- [ ] **Step 1: 실패하는 시험을 쓴다.**
  - `링크와 공백 경로로도 실행된다`: 임시 `My Apps/krill.app/Contents` 구조에 실행 스크립트와 인자를 그대로 출력하는 가짜 `MacOS/krill`을 두고, 다른 폴더의 상대 링크로 실행한다. 받은 인자가 `Resources/cli/krill.mjs`, `ticket`, `create`, `--title`, `두 단어`이고 환경에 `ELECTRON_RUN_AS_NODE=1`이 있으며 `NODE_OPTIONS`가 없다. 종료 코드가 그대로 전달된다.
  - `main-smoke`: 앱이 떠 있을 때 `out/cli/krill.mjs ticket list --json`을 같은 `KRILL_USER_DATA`로 실행하면 `{"tickets":[]}`이다.
- [ ] **Step 2:** `pnpm --filter @krill/desktop test` → 실행 스크립트 없음으로 실패.
- [ ] **Step 3: 구현한다.** `build.mjs`가 CLI를 ESM `out/cli/krill.mjs`로 묶고 실행 스크립트·`skills`·`stubs`를 `out/cli`에 복사한다. `electron-builder.yml`은 `out/cli`를 `extraResources`의 `cli`로 넣고 `files`에서는 뺀다.
- [ ] **Step 4:** 같은 명령이 통과한다.
- [ ] **Step 5:** `pnpm --filter @krill/desktop dist` 뒤 `apps/desktop/dist/mac-arm64/krill.app/Contents/Resources/cli/krill skills get krill-tickets`가 본문을 내고, `codesign --verify --deep --strict apps/desktop/dist/mac-arm64/krill.app`이 성공한다.
- [ ] **Step 6:** `pnpm check` 통과 후 커밋 `desktop(cli): 앱에 krill 명령과 스킬 포함`.

### Task 4: 실제 확인과 문서

**Files:**
- Create: `docs/analysis/19-c1-cli-tickets.md`(병합 시점에 번호가 쓰였으면 다음 번호)
- Modify: `docs/analysis/README.md`, `CLAUDE.md`(저장소 구성 표에 `packages/cli`), `docs/superpowers/specs/2026-12-18-krill-design.md`(이후 묶음에 새 설계 링크)

- [ ] **Step 1: 사용자 승인을 받는다.** 현재 설치본 위치를 확인한 뒤 바꿀 경로를 모두 보여 준다: 설치본 교체, `~/.local/bin/krill` 링크, `~/.agents/skills/krill-tickets` 복사, `~/.claude/skills/krill-tickets` 링크. 같은 이름이 이미 있으면 덮지 않고 묻는다.
- [ ] **Step 2: 승인받은 항목만 설치한다.** 새 orca 터미널에서 `command -v krill`과 `krill ticket list`가 성공한다.
- [ ] **Step 3: Claude로 확인한다.** 시험용 워크트리와 시험 티켓 `C1 시험: README 첫 줄 읽기`를 만든다. 칸반을 열어 둔 채 Claude에게 `KRL-n 처리해줘`만 보낸다. 스킬을 불러 티켓을 읽고 Review로 옮기며, 새로고침 없이 칸반에 보이는지 확인한다.
- [ ] **Step 4: Codex로 확인한다.** 새 시험 티켓으로 같은 확인을 하고, 샌드박스 안내가 필요한지 기록한다.
- [ ] **Step 5: 정리한다.** 대상을 먼저 출력하고 이번에 만든 시험 티켓·세션·워크트리만 지운다.
- [ ] **Step 6:** 결과 문서에 만든 것, 넣지 않은 것, 시험 수, 두 에이전트의 실제 결과를 적는다. `pnpm check` 통과 후 커밋 `docs(cli): 티켓 명령 점검 결과`.
