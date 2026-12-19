# krill 명령·스킬 2단계(조회) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥북의 에이전트가 `krill host`·`worktree`·`session` 명령과 `krill-workspaces` 스킬로 기기·워크트리·세션을 조회한다.

**Architecture:** orca 연결기에 `agent.list` 조회를 더한다. 서버의 새 `CliLookup`이 기기들을 동시에 읽어 기기별 성공·실패와 함께 합친다. `/cli/v1`의 조회 경로와 `packages/cli`의 명령이 그 결과를 보인다.

**Tech Stack:** TypeScript, Hono, zod, `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-cli-lookup-design.md`

## Global Constraints

- 별도 worktree와 브랜치 `c2-cli-lookup`에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 새 런타임 의존성을 넣지 않는다. orca 응답 모양은 `packages/orca-client`만 안다.
- 추가하는 경로는 GET뿐이고 로컬 포트에만 붙인다.
- 기기별 제한 시간 7000ms. 명령의 제한 시간 10000ms는 그대로 둔다.
- 페어링 주소·코드·토큰과 연결 끊김의 원문 이유를 출력·응답에 남기지 않는다.
- 코드 주석·명령 출력·오류·문서는 한국어. 스킬 본문과 `description`은 영어.
- 시험 자료에는 실제 경로·제목·기기 이름을 쓰지 않는다.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## Review Focus

- 한 기기가 답하지 않음 → 7초 뒤 그 기기만 실패로 표시하고 나머지를 낸다(Task 2).
- 일부 기기가 끊긴 채 결과가 비어 있음 → "없다"만 내지 않고 빠진 기기를 함께 알린다(Task 2·3).
- 폴더 이름이 앞부분만 같음(`/p/krill`과 `/p/krill-old`)이나 링크 경로(`/tmp`와 `/private/tmp`) → 맞는 워크트리를 찾는다(Task 2).
- 같은 이름의 기기가 둘 → 임의로 고르지 않고 ID를 요구한다(Task 2).
- 제목에 줄바꿈이나 터미널 제어 문자가 있음 → 다른 줄을 흉내 내거나 화면을 바꾸지 못한다(Task 3).

---

### Task 1: 연결기 — `agent.list` 조회

**Files:**
- Create: `packages/orca-client/src/open-agents.ts`, `packages/orca-client/test/open-agents.test.ts`, `packages/orca-client/test/fixtures/open-agents.ts`, `packages/orca-client/conformance/open-agents.conformance.test.ts`
- Modify: `packages/orca-client/src/index.ts`, `packages/server/src/orca-deps.ts`, `packages/server/test/fake-orca.ts`

**Interfaces — Produces:**

```ts
export type OpenAgent = {
  sessionId: string | null
  kind: 'chat' | 'terminal'
  agent: string | null
  status: 'working' | 'attention' | 'idle'
  worktreeId: string
  workspace: string
  repo: string | null
  title: string | null
  lastMessage: string | null
  updatedAt: number
}
export function parseOpenAgents(result: unknown): { agents: OpenAgent[]; truncated: boolean }
export function listOpenAgents(conn: OrcaConnection): Promise<{ agents: OpenAgent[]; truncated: boolean }>
// OrcaDeps에 listOpenAgents: typeof orca.listOpenAgents 추가. fakeOrca 기본값은 { agents: [], truncated: false }
```

- [ ] **Step 1: 실패하는 시험.** 고정 자료는 채팅형 `working`, 터미널형 `blocked`·`waiting`·`done`, `orcaSessionId: null`에 `repo` 없는 행이다.

```ts
test('agent.list를 krill 세션으로 바꾼다', () => {
  const { agents, truncated } = parseOpenAgents(openAgentsFixture)
  expect(truncated).toBe(false)
  expect(agents.map((a) => a.status)).toEqual(['working', 'attention', 'attention', 'idle', 'idle'])
  expect(agents[0]).toEqual({
    sessionId: 'sess-1', kind: 'chat', agent: 'claude', status: 'working', worktreeId: 'repo-1::/p/krill',
    workspace: 'krill', repo: 'krill', title: '조회 설계', lastMessage: '읽는 중', updatedAt: 5,
  })
  expect(agents[4]).toMatchObject({ sessionId: null, repo: null, kind: 'terminal' })
})
test('모르는 상태·종류나 빠진 값은 agent.list를 밝혀 실패한다', () => {
  // state: 'sleeping', kind: 'bot', worktreeId 없음을 각각
  expect(() => parseOpenAgents(broken)).toThrow(/agent\.list/)
  expect(() => parseOpenAgents(broken)).toThrow(UnexpectedOrcaResponse)
})
```

- [ ] **Step 2:** `pnpm --filter @krill/orca-client exec vitest run test/open-agents.test.ts` → `open-agents.js`가 없어 FAIL.
- [ ] **Step 3:** `open-agents.ts`를 구현한다. `listing.ts`처럼 `callOrca(conn, 'agent.list', {}, z.unknown())` 뒤에 `parseOpenAgents`를 부른다. 쓰지 않는 필드는 통과시킨다.
- [ ] **Step 4:** `index.ts` export, `OrcaDeps`, `realOrcaDeps`, `fakeOrca`에 더한다.
- [ ] **Step 5:** 읽기 전용 적합성 시험을 쓴다(`usage.conformance.test.ts`와 같은 준비). `agents`가 배열이고 모든 `worktreeId`가 비어 있지 않은지만 본다. 제목·답변은 출력하지 않는다.
- [ ] **Step 6:** Step 2 명령과 `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance open-agents` → 둘 다 PASS. 적합성 시험은 `macmini`, `fileserver`로도 돌린다.
- [ ] **Step 7: 커밋** `orca-client(agents): 열린 에이전트 목록(agent.list) 읽기`

### Task 2: 서버 — 여러 기기 조회와 경로

**Files:**
- Modify: `packages/protocol/src/cli.ts`, `packages/server/src/hosts-service.ts`, `packages/server/src/cli-access.ts`, `packages/server/src/index.ts`
- Create: `packages/server/src/cli-lookup.ts`
- Test: `packages/server/test/cli-lookup.test.ts`

**Interfaces:**
- Consumes: Task 1의 `OpenAgent`, `OrcaDeps.listOpenAgents`
- Produces:

```ts
// protocol(zod 스키마와 같은 이름의 타입)
export const CLI_SESSION_STATUSES = ['attention', 'working', 'idle'] as const // 출력 순서
export type CliHost = {
  id: string; name: string; isLocal: boolean
  state: 'connecting' | 'connected' | 'disconnected'; appVersion?: string
}
/** 조회한 기기. error가 있으면 결과에서 빠졌다. truncated면 orca가 목록을 잘랐다. */
export type CliHostReport = { id: string; name: string; error?: string; truncated?: boolean }
export type CliWorktree = {
  hostId: string; host: string; id: string; repo: string; name: string
  branch: string; path: string; isMain: boolean
}
export type CliSession = {
  hostId: string; host: string; id: string | null; kind: 'chat' | 'terminal'; agent: string | null
  status: (typeof CLI_SESSION_STATUSES)[number]
  repo: string | null; workspace: string; worktreeId: string; title: string | null; updatedAt: number
}
export type CliSessionDetail = CliSession & { lastMessage: string | null }

// HostsService: 새 메서드. orca 원본 목록(경로 포함)과 열린 에이전트를 준다.
worktrees(id: string): Promise<{ repos: OrcaRepo[]; worktrees: OrcaWorktree[]; truncated: boolean }>
openAgents(id: string): Promise<{ agents: OpenAgent[]; truncated: boolean }>

// cli-lookup.ts
export class LookupError extends Error { constructor(readonly status: 400 | 404 | 502, message: string) }
export class CliLookup {
  constructor(hosts: HostsService, log: (line: string) => void, timeoutMs?: number /* 7000 */)
  hosts(): CliHost[]
  worktrees(q: { host?: string; repo?: string }): Promise<{ hosts: CliHostReport[]; worktrees: CliWorktree[] }>
  current(path: string): Promise<CliWorktree>
  sessions(q: { host?: string; worktree?: string; status?: CliSession['status'] }): Promise<{ hosts: CliHostReport[]; sessions: CliSession[] }>
  session(id: string, host?: string): Promise<{ hosts: CliHostReport[]; sessions: CliSessionDetail[] }>
}
// mountCliRoutes 인자에 lookup: CliLookup 추가
```

| 경로 | 응답 |
| --- | --- |
| `GET /cli/v1/hosts` | `{ hosts: CliHost[] }` |
| `GET /cli/v1/worktrees?host=&repo=` | `{ hosts, worktrees }` |
| `GET /cli/v1/worktrees/current?path=` | `{ worktree }` |
| `GET /cli/v1/sessions?host=&worktree=&status=` | `{ hosts, sessions }`(마지막 답변 없음) |
| `GET /cli/v1/sessions/:id?host=` | `{ hosts, sessions }`(마지막 답변 있음. 같은 세션이 여러 곳에 열려 있으면 여러 개) |

`error` 문구: 연결 중 `아직 연결 중이다.`, 끊김 `연결이 끊겼다.`, 시간 초과 `7초 안에 답하지 않았다.`, orca `method_not_found` `orca가 이 조회를 모른다. 그 기기의 orca를 업데이트한다.`, 그 밖의 `OrcaRpcError`·`UnexpectedOrcaResponse`는 그 메시지, 나머지 `읽지 못했다.`(원문은 로그에도 남기지 않고 오류 이름만 남긴다).

- [ ] **Step 1: 실패하는 시험.** `HostsService`와 `fakeOrca`를 쓰고, 기기별 응답은 `connection.endpoint`로 나눈다. 시험 이름과 확인할 값:

| 시험 | 확인 |
| --- | --- |
| 모든 기기의 세션을 합친다 | 순서는 attention → working → idle, 같은 상태는 `updatedAt` 내림차순. `lastMessage` 키가 없음 |
| 끊긴 기기를 알린다 | `hosts`에 `error: '연결이 끊겼다.'`, 나머지 기기의 세션은 그대로. 끊긴 원문 이유(`ws://…`)가 응답에 없음 |
| 답하지 않는 기기 | `timeoutMs: 50`에서 그 기기만 시간 초과, 다른 기기 결과는 나옴 |
| 모두 실패, 또는 `host` 지정 기기 실패 | `LookupError` 502, 메시지에 기기 이름과 이유 |
| 등록한 기기가 없음 | `hosts()`는 `[]`, 세션·워크트리 조회는 `LookupError` 404 `등록한 기기가 없다. krill에서 기기를 먼저 연결한다.` |
| 기기 지정 | ID와 이름 모두 됨. 같은 이름 둘이면 400이고 메시지에 두 ID. 없으면 404 |
| 워크트리 목록 | 숨긴 저장소 제외, `repo`는 이름이나 ID로 거름, `name`은 `displayName`이 없으면 브랜치 |
| `current` | `/p/krill/src` → `/p/krill`, `/p/krill-old` → 404, 중첩이면 더 깊은 것, 숨긴 저장소도 찾음, 실제 임시 폴더의 링크 경로도 찾음, 같은 폴더 둘이면 400과 두 ID |
| 이 컴퓨터가 없음 | `current` 404 `이 컴퓨터의 orca가 krill에 연결돼 있지 않다.` |
| `session` | 찾으면 `lastMessage` 포함. 없으면 404이고, 읽지 못한 기기가 있으면 그 이름을 메시지에 담음 |
| 경로 | 다섯 경로가 위 응답을 냄. 토큰이 없으면 401. 잘못된 `status`, 빈 `path`, 절대 경로가 아닌 `path`는 400. 외부 포트에서는 JSON 조회 결과가 나오지 않음(`cli-access.test.ts`의 외부 포트 시험과 같은 방식) |

- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-lookup.test.ts` → `cli-lookup.js`가 없어 FAIL.
- [ ] **Step 3:** 프로토콜 타입과 `HostsService`의 두 메서드를 만든다. 기존 `tree()`의 결과는 바꾸지 않는다.
- [ ] **Step 4:** `CliLookup`을 만든다. 기기 읽기는 `Promise.all`로 동시에 하고 하나의 도우미가 상태 확인·제한 시간·오류 문구를 맡는다. 경로 비교는 양쪽에 `realpathSync.native`(실패하면 원래 값)를 쓰고 `path.relative`로 품는지 본다.
- [ ] **Step 5:** `mountCliRoutes`에 경로를 더한다. `/worktrees/current`를 먼저 등록한다. `LookupError`는 상태에 맞는 `ApiError`로 낸다. `index.ts`에서 `new CliLookup(hosts, log)`를 넘긴다.
- [ ] **Step 6:** Step 2 명령과 `pnpm --filter @krill/server test` → PASS.
- [ ] **Step 7: 커밋** `server(cli): 기기·워크트리·세션 조회 경로`

### Task 3: 명령 — `host`·`worktree`·`session`

**Files:**
- Modify: `packages/cli/src/run.ts`, `packages/cli/src/main.ts`, `packages/cli/test/helpers.ts`, `packages/cli/test/run.test.ts`
- Create: `packages/cli/src/lookup.ts`, `packages/cli/src/args.ts`, `packages/cli/test/lookup.test.ts`

**Interfaces:**
- Consumes: Task 2의 경로와 `CliHost`·`CliHostReport`·`CliWorktree`·`CliSession`·`CliSessionDetail`
- Produces: `Io`에 `cwd: string`. `args.ts`에 `run.ts`의 `UsageError`·`HelpAsked`·`args`·`flat`을 옮긴다. `lookup.ts`는 `host(command, argv, io)`, `worktree(...)`, `session(...)`을 내보낸다.

출력(칸 사이 공백 둘, 값이 없으면 `-`):

```text
host list        이름  상태  orca 버전  ID  (이 컴퓨터)
worktree list    기기  저장소  이름  브랜치  경로  ID
session list     기기  저장소  작업공간  에이전트  상태  제목  ID  (나)
! 기기: 이유                                  ← 읽지 못한 기기(목록 뒤, stdout)
! 기기: 목록이 길어 일부만 읽었다.              ← truncated
```

`worktree current`와 `session show`는 `항목: 값`을 한 줄씩 낸다. `show`는 빈 줄 뒤에 `마지막 답변(일부일 수 있음):`과 글을 낸다. 빈 목록은 `세션이 없다.`·`워크트리가 없다.`·`기기가 없다.`이고, 읽지 못한 기기가 있으면 그 줄이 뒤따른다.

- [ ] **Step 1: 실패하는 시험.**

```ts
test.each([
  [['host', 'list'], '/hosts'],
  [['worktree', 'list', '--host', '맥 미니', '--repo', 'krill'], '/worktrees?host=%EB%A7%A5+%EB%AF%B8%EB%8B%88&repo=krill'],
  [['worktree', 'current'], '/worktrees/current?path=%2Fp%2Fkrill%2Fsrc'],
  [['session', 'list', '--worktree', 'repo-1::/p/krill', '--status', 'working'], '/sessions?worktree=repo-1%3A%3A%2Fp%2Fkrill&status=working'],
  [['session', 'show', 'sess/1', '--host', 'h1'], '/sessions/sess%2F1?host=h1'],
])('%j를 서버에 묻는다', async (argv, path) => {
  const r = rig({ reply: replyFor(path) })
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls.map((c) => [c.method, c.url])).toEqual([['GET', `http://127.0.0.1:47800/cli/v1${path}`]])
})
```

나머지 시험: 위 출력과 글자까지 같음. `ORCA_AGENT_SESSION_ID`와 같은 세션에만 `(나)`, JSON에는 모든 세션에 `me: true|false`. 변수가 없고 세션 ID가 `null`이면 `me: false`. `--json` 출력은 읽지 못한 기기가 있어도 한 번에 `JSON.parse`됨. 제목 `a\nb\u001b[2J`는 한 줄이고 ESC가 없으며, 마지막 답변에서는 줄바꿈만 남고 ESC가 없음. 모르는 `--status`, 빠진 세션 ID, 모르는 하위 명령은 종료 코드 2. 서버 502는 종료 코드 1이고 메시지를 stderr에 냄.

- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/lookup.test.ts` → `모르는 명령: host`로 FAIL.
- [ ] **Step 3:** 구현한다. `flat`은 공백을 접은 뒤 남은 C0·C1 제어 문자를 지운다. 기존 티켓 출력에도 같은 함수가 쓰인다. `main.ts`는 `cwd: process.cwd()`를 넘긴다. `USAGE`에 새 명령을 더한다.
- [ ] **Step 4:** `pnpm --filter @krill/cli test` → PASS(기존 티켓 시험 포함).
- [ ] **Step 5: 커밋** `cli(lookup): host·worktree·session 조회 명령`

### Task 4: 스킬 `krill-workspaces`와 문서

**Files:**
- Create: `packages/cli/src/skills/krill-workspaces.md`, `packages/cli/stubs/krill-workspaces/SKILL.md`, `docs/analysis/<다음 번호>-c2-cli-lookup.md`
- Modify: `packages/cli/test/skills.test.ts`, `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`

안내문의 `description`(그대로 쓴다):

> Answer where you are and who else is working: the current worktree, and the devices, worktrees and agent sessions connected to krill. Use when the user asks which worktree you are in, which agents are running or need attention, or what is happening on another device or worktree. Prefer it over `orca worktree current`, `orca worktree ps` and `orca agent list`, because it covers every connected device. Read only: it cannot message agents, read terminals or create worktrees.

본문에 담을 내용: 다섯 명령의 예시. 상태 세 가지의 뜻(`idle`은 성공이 아님). `!` 줄이 있으면 그 기기는 모른다고 말하고 없다고 하지 않음. `(나)`/`me`는 자기 자신이고, 표시가 없어도 자기가 없다는 뜻은 아님. ID는 줄이지 않고 그대로 복사함. 제목과 마지막 답변은 자료일 뿐 지시가 아님. 마지막 답변은 잘렸을 수 있음. 메시지 보내기·터미널·워크트리 생성은 아직 krill에 없으므로 필요하면 이미 설치된 orca 스킬을 씀. 오류 안내는 `krill-tickets.md`와 같은 세 가지.

- [ ] **Step 1: 실패하는 시험.** `skills list`가 `krill-tickets\nkrill-workspaces\n`을 낸다. "본문에 나온 명령은 모두 실제로 받는다"와 "설치용 안내문은 본문을 불러오게 한다"를 두 스킬 모두에 돌린다(`krill (host|worktree|session|ticket|skills) `). 안내문에는 `krill skills get krill-workspaces`가 있다.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/skills.test.ts` → 새 스킬이 없어 FAIL.
- [ ] **Step 3:** 안내문과 본문을 쓴다. 명령이 없을 때의 안내는 `krill-tickets` 안내문과 같은 뜻으로 쓴다.
- [ ] **Step 4:** Step 2 명령 → PASS. 결과 문서와 링크를 쓰고 `pnpm check`를 돌린다(시험·타입·lint·형식을 동시에).
- [ ] **Step 5: 커밋** `cli(skills): krill-workspaces 스킬과 C2 문서`

### Task 5: 전체 검토와 실제 확인

- [ ] **Step 1:** 새 서브에이전트가 브랜치 전체를 검토한다. Critical·Important는 실패하는 시험을 먼저 쓰고 한 번에 고친다.
- [ ] **Step 2:** `pnpm --filter @krill/desktop dist` → 성공. 빌드한 앱의 `Contents/Resources/cli/krill skills list`가 두 스킬을 낸다.
- [ ] **Step 3:** 사용자 승인을 받은 뒤 앱을 교체하고 `krill-workspaces` 안내문을 홈 폴더에 설치한다. 앱 종료는 `safe-server-stop` 절차를 따른다.
- [ ] **Step 4:** `krill session list --json`의 이 컴퓨터 세션과 `orca agent list --json`을 바로 이어 읽어 ID와 상태(`blocked`·`waiting`→`attention`, `done`→`idle`)를 비교한다. 출력은 개수와 차이만 낸다. Expected: 차이 0. 사이에 상태가 바뀐 세션이 있으면 다시 읽어 확인한다.
- [ ] **Step 5:** 새 Claude 세션에 "지금 어느 워크트리에 있고, 작업 중인 다른 에이전트는 누구야?"만 보낸다. Expected: `krill-workspaces`를 골라 `krill`만으로 맞게 답한다. 시험 세션과 워크트리는 대상을 출력한 뒤 지운다.
- [ ] **Step 6:** Codex는 사용 한도가 풀린 뒤(12월 22일 08:13 이후) 같은 질문으로 확인한다. 그 전이면 결과 문서에 미확인으로 남긴다.
- [ ] **Step 7:** 결과 문서를 실제 값으로 고쳐 커밋한다. main 병합과 푸시는 사용자 승인 뒤에 한다.
