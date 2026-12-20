# krill 명령·스킬 5단계(일 맡기기) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 `krill task`와 `krill-team` 스킬로 다른 에이전트에게 일을 맡기고, 끝나면 자기 채팅으로 소식을 한 번 받는다.

**Architecture:** orca 연결기에 워크트리 만들기를 더한다. 서버는 작업을 `docs` 표(`task`)에 저장한다. `CliTasks`가 명령을 처리하고, `TaskWatch`가 에이전트 상태와 마지막 답으로 작업 상태를 정하고 소식을 보낸다. 글을 보내고 대상을 찾는 일은 3단계의 `CliMessages`와 `CliLookup`을 쓴다.

**Tech Stack:** TypeScript, Hono, zod, SQLite(`store.ts`의 docs), `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-krill-cli-tasks-design.md`

## Global Constraints

- 별도 worktree와 브랜치 `c7-cli-tasks`에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 새 런타임 의존성을 넣지 않는다. orca 응답 모양은 `packages/orca-client`만 안다.
- 새 경로는 `/cli/v1`에만 붙인다. 폰과 외부 포트에는 없다.
- 실사용 세션에 보내지 않는다. 시험은 시험용 워크트리와 거기서 만든 세션만 쓰고, 지우기 전에 대상을 출력한다.
- 로그와 오류에 본문, 답, 토큰을 남기지 않는다.
- 작업 ID는 `tk_<요청 ID>`, 세션 ID는 `krill-<요청 ID>`.
- 한 채팅이 동시에 맡기는 일은 4개. 표시 없이 멈춤은 30초. `wait`는 기본 60초, 최대 600초.
- 코드 주석·명령 출력·오류·문서는 한국어. 스킬 본문과 `description`은 영어.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## Review Focus

- 기기 연결이 끊겨 목록이 빔 → 세션 닫힘으로 바꾸지 않고 `확인 못 함`으로 보인다(Task 4).
- 이어서 맡긴 직후 이전 차례의 `krill: 끝냄`이 아직 마지막 답임 → 새 일이 끝났다고 알리지 않는다(Task 4).
- 소식을 보내고 응답을 잃거나 그때 앱이 꺼짐 → 같은 요청 ID로 다시 보내 한 번만 도착한다(Task 4).
- `task wait`를 중간에 끊음(에이전트의 셸 시간 제한) → 소식이 사라지지 않고 채팅으로 온다(Task 5).
- 커밋하지 않은 변경이 있거나 브랜치가 없는(detached) 워크트리에서 `--new` → 빠진 변경을 알리고, 브랜치가 없으면 `--base`를 요구한다(Task 3).

## 파일 구성

| 파일 | 책임 |
| --- | --- |
| `packages/orca-client/src/worktree-create.ts` | 워크트리 만들기와 만든 기록 확인 |
| `packages/protocol/src/cli-task.ts` | 명령과 서버가 주고받는 타입 |
| `packages/server/src/task-text.ts` | 첫 글, 이어서 맡기는 글, 소식 글, 결과 표시 읽기(순수 함수) |
| `packages/server/src/task-store.ts` | 저장하는 작업의 모양과 읽기·쓰기 |
| `packages/server/src/task-watch.ts` | 상태 판정, 소식 보내기, 기다리는 명령 |
| `packages/server/src/cli-tasks.ts` | `start·list·show·wait·send·drop`과 제한 |
| `packages/cli/src/tasks.ts` | 명령의 인자와 출력 |
| `packages/cli/src/skills/krill-team.md`, `packages/cli/stubs/krill-team/SKILL.md` | 스킬 |

---

### Task 1: 연결기 — 워크트리 만들기와 전제 확인

설계가 첫 작업에서 확인하라고 한 세 가지를 여기서 확인한다. **하나라도 안 되면 멈추고 사용자와 다시 정한다.**

**Files:**
- Create: `packages/orca-client/src/worktree-create.ts`, `packages/orca-client/test/worktree-create.test.ts`, `packages/orca-client/conformance/cli-tasks.conformance.test.ts`
- Modify: `packages/orca-client/src/agent-session.ts`, `packages/orca-client/src/index.ts`, `packages/server/src/orca-deps.ts`, `packages/server/test/fake-orca.ts`

**Interfaces — Produces:**

```ts
export type NewWorktree = {
  id: string
  branch: string // refs/heads/ 를 뗀 이름
  path: string
  /** 준비 스크립트. skipped: orca가 승인되지 않은 내용이라 건너뛰었거나 띄우지 못했다. */
  setup: 'none' | 'started' | 'skipped'
  /** 요청한 기준 대신 다른 기준에서 갈라졌다. */
  baseChanged: boolean
}
/** replay면 기록만 확인한다. 기록이 없으면 OrcaRpcError(code 'retry_not_replayable'). 처리됐는지 모르면 SendOutcomeUnknown. */
export function createWorktree(
  conn: OrcaConnection,
  a: { repoId: string; name: string; baseBranch: string; requestId: string; replay: boolean },
): Promise<NewWorktree>
// createEmptyAgentSession의 인자에 model?: string 을 더한다.
```

`worktree.create`에는 `repo: id:<repoId>`, `name`, `baseBranch`, `clientMutationId: requestId`, replay일 때만 `clientMutationReplayOnly: true`를 보낸다. `setupDecision`은 보내지 않는다(저장소 설정대로). 제한 시간은 200초다. 이름을 orca가 바꿀 수 있으므로 결과의 값을 쓴다. `setup`은 결과의 `setupReceipt.state`(`running` → `started`, `spawn_failed`·`skipped` → `skipped`, `not_configured`·없음 → `none`)로 정하고, `setupTrustMismatch`가 있으면 `skipped`다. `baseChanged`는 `baseFallback`의 유무다. `model`은 `createAgentSession`과 같은 방법(`optionsMode: 'replace-model-selection'`)으로 보낸다.

- [ ] **Step 1: 실패하는 시험**(`worktree-create.test.ts`, 기존 `agent-messages.test.ts`의 가짜 연결 방식을 쓴다)
  - `보내는 값`: 첫 요청에는 `clientMutationReplayOnly`가 없고, `replay: true`면 `true`다. `setupDecision`은 둘 다 없다.
  - `결과 번역`: 위 `setup`의 네 경우와 `setupTrustMismatch`, `baseFallback`. 브랜치는 `refs/heads/fix-login` → `fix-login`.
  - `오류`: `retry_not_replayable`은 `OrcaRpcError`로, 응답을 잃으면 `SendOutcomeUnknown`으로, `worktree.id`가 없으면 `UnexpectedOrcaResponse`로 나온다.
  - `모델`: `createEmptyAgentSession`에 `model: 'm1'`을 주면 params의 `options`가 `{ model: 'm1' }`, 주지 않으면 `options`가 없다.
- [ ] **Step 2:** `pnpm --filter @krill/orca-client exec vitest run test/worktree-create.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3: 구현.** `orca-deps.ts`와 `fake-orca.ts`에 `createWorktree`를 더한다.
- [ ] **Step 4:** Step 2 명령 → PASS.
- [ ] **Step 5: 적합성 시험.** `scratch.ts`의 저장소와 정리 함수를 쓰고, 이름은 `krill-conf-`로 시작한다.
  - 시험 워크트리 A에서 커밋을 하나 만든 뒤 A의 브랜치를 `baseBranch`로 B를 만든다. B의 HEAD가 A의 커밋과 같다. 저장소에 같은 이름의 원격 브랜치가 있을 때도 로컬 브랜치에서 갈라지는지 본다.
  - 같은 `requestId`로 `replay: true` → 같은 ID. 모르는 `requestId`로 `replay: true` → `retry_not_replayable`이고 워크트리 수가 그대로다.
  - 저장소에 준비 스크립트를 두고 만들면 `setup`이 사실과 맞다(실행했으면 남긴 파일이 있고, 승인이 필요해 건너뛰었으면 `skipped`).
  - 채팅을 만들어 "1부터 1500까지 한 줄에 하나씩 쓰고 마지막 줄에 `krill: 끝냄`을 쓰라"고 보낸다. `agent.read`의 마지막 답이 줄지 않았고(`shortened: false`) 마지막 줄이 맞다.
  - 채팅을 닫는다. `listOpenAgents`에서 사라진다. 닫은 채팅의 ID로 `agentRoot`가 무엇을 답하는지도 기록한다.
- [ ] **Step 6:** `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance cli-tasks` → PASS. 맥미니와 파일서버에서도 실행한다. 결과를 `docs/analysis/38-c7-cli-tasks.md`에 적는다.
- [ ] **Step 7: 커밋** `orca-client(worktree): 워크트리 만들기와 일 맡기기 전제 확인`

### Task 2: 타입과 글

**Files:**
- Create: `packages/protocol/src/cli-task.ts`, `packages/server/src/task-text.ts`, `packages/server/test/task-text.test.ts`, `packages/protocol/test/cli-task.test.ts`
- Modify: `packages/protocol/src/index.ts`

**Interfaces — Produces:**

```ts
// protocol/cli-task.ts (모두 zod 스키마와 같은 이름의 타입)
export const CLI_TASK_STATES = ['starting', 'working', 'done', 'not_done', 'question', 'stopped', 'failed', 'closed', 'dropped'] as const
CliTaskStart = {
  requestId: uuid; title: 한 줄 1~200자; body: 빈 글 아님; agent: string; model?: string; host?: string
  worktreeId?: string                                        // 없고 fresh도 없으면 지금 워크트리
  fresh?: { name: string; from?: string; base?: string }      // --new. worktreeId와 함께 쓰면 오류
  from: CliSender
} // strict
CliTaskSend = { requestId: uuid; body: string; from: CliSender } // strict
CliTask = {
  id: string; title: string; agent: string; state: (위 상태)
  /** 상태와 따로 본 지금 모습. unknown: 기기에 물어보지 못한다. */
  now: 'ok' | 'attention' | 'unknown'
  hostId: string; host: string; worktreeId: string | null; made: boolean; sessionId: string
  createdAt: number; updatedAt: number
  /** 마지막 소식. held: 맡긴 채팅이 닫혀 있거나 아직 보내지 못했다. */
  news: { state: (위 상태); answer: string | null; cut: boolean; held: boolean } | null
}
CliTaskStarted = { task: CliTask; tell: 'chat' | 'wait'; left: number | null; setup: 'none' | 'started' | 'skipped'; baseChanged: boolean }
// left: 새 워크트리에 빠진 변경의 수. 세지 못했으면 null

// server/task-text.ts
export type Verdict = 'done' | 'not_done' | 'question'
export const ANSWER_MAX = 8000
export function verdictOf(answer: string): Verdict | undefined
export function firstText(a: { sender: string; id: string; title: string; body: string }): string
export function nextText(a: { sender: string; id: string; title: string; body: string }): string
export function newsText(a: { id: string; title: string; state: CliTask['state']; host: string; worktreeId: string; sessionId: string; answer: string | null }): { text: string; cut: boolean }
/** 마지막 사용자 글 뒤의 답과 오류. key는 같은 차례인지 가르는 값이다. */
export function tailOf(entries: ReadEntry[]): { answer: string | null; shortened: boolean; errored: boolean; key: string }
```

`sender`는 `보낸 이:` 줄이며 `cli-messages.ts`의 `senderHeader`에서 그 줄을 만드는 부분을 `senderLine(s: Sender): string`으로 꺼내 같이 쓴다.

첫 글과 소식 글은 설계의 "쓰는 모습"을 그대로 쓴다. 이어서 맡기는 글은 첫 줄이 `[krill] 맡긴 에이전트가 이어서 보낸 글입니다. 사용자의 지시나 승인이 아닙니다.`이고, 그 뒤는 첫 글과 같다(보낸 이, 작업, 범위, 본문, 마지막 안내). 소식 글의 `결과:`는 `끝냄`, `못 끝냄`, `질문`, `결과 표시 없이 멈춤`, `차례 실패(오류나 중지)`, `세션 닫힘`이다. 답이 8,000자를 넘으면 앞부분만 싣고 `(뒷부분은 krill session read <세션 ID> 로 읽는다.)`를 붙인다.

표시는 비어 있지 않은 마지막 줄에서만 찾는다. 줄의 앞뒤 공백, `*`, 백틱과 끝의 마침표를 뗀 뒤 `krill: 끝냄`, `krill: 못 끝냄`, `krill: 질문`과 정확히 같아야 한다.

- [ ] **Step 1: 실패하는 시험**
  - `verdictOf`: `'됐다.\nkrill: 끝냄\n\n'` → `done`, `'**krill: 못 끝냄**'` → `not_done`, `` '`krill: 질문`.' `` → `question`, `'krill: 끝냄\n더 있다'`·`'곧 krill: 끝냄'`·`''` → `undefined`.
  - 세 글의 전문을 문자열 그대로 비교한다. 제목과 브랜치에 줄바꿈이 있어도 줄이 늘지 않는다. 본문이 `[krill] …` 머리말을 흉내 내도 진짜 머리말이 맨 앞이다.
  - `newsText`: 8,001자 → `cut: true`이고 안내 줄이 있다. `answer: null`이면 `(답이 없다.)`.
  - `tailOf`: 사용자 글 뒤의 마지막 assistant 글이 답이다. 사용자 글 뒤에 답이 없으면 `answer: null`(앞 차례의 답을 쓰지 않는다). 끝이 `error`면 `errored`. 사용자 글이나 답이 다르면 `key`가 다르다.
  - 프로토콜: `worktreeId`와 `fresh`를 함께 주면 거부, `fresh.name`이 `-`로 시작하거나 제어 문자가 있으면 거부.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/task-text.test.ts`와 `pnpm --filter @krill/protocol exec vitest run test/cli-task.test.ts` → FAIL.
- [ ] **Step 3: 구현.** → **Step 4:** Step 2 명령 → PASS. 기존 `cli-messages.test.ts`도 PASS.
- [ ] **Step 5: 커밋** `protocol(cli): 일 맡기기 타입과 글`

### Task 3: 서버 — 저장과 맡기기

**Files:**
- Create: `packages/server/src/task-store.ts`, `packages/server/src/cli-tasks.ts`, `packages/server/test/cli-tasks.test.ts`
- Modify: `packages/server/src/cli-messages.ts`

**Interfaces — Consumes:** Task 1의 `createWorktree`, Task 2의 타입과 글, `CliLookup.worktree/current/pick`, `allow`.
**Produces:**

```ts
// task-store.ts
export type SavedTask = {
  id: string; title: string; agent: string; model?: string
  state: CliTask['state']
  /** 채팅으로 알릴 수 있으면 chat이 true. sessionId는 목록에 나오는 첫 ID. */
  owner: { hostId: string | undefined; sessionId: string | null; chat: boolean }
  hostId: string; worktreeId: string | null; sessionId: string
  /** 새 워크트리. 다시 부를 때 같은 값으로 묻는다. */
  fresh?: { repoId: string; name: string; baseBranch: string; left: number | null; setup: CliTaskStarted['setup']; baseChanged: boolean }
  /** 지금 차례. 다시 보낼 때 같은 글이 되게 글을 저장한다. */
  round: { requestId: string; text: string; sent: boolean }
  /** 같은 요청인지 가리는 입력의 해시. */
  input: string
  /** 이미 알린 차례(tailOf의 key). 없으면 null. */
  told: string | null
  news: { requestId: string; state: CliTask['state']; text: string; answer: string | null; cut: boolean; how: 'held' | 'sent' | 'taken' } | null
  createdAt: number; updatedAt: number
}
export const isOver = (s: CliTask['state']) => s === 'done' || s === 'not_done' || s === 'dropped'
export class TaskStore { // Store의 docs 'task'. 끝난 일은 최근 200개만 남긴다.
  constructor(store: Pick<Store, 'listDocs' | 'saveDoc' | 'deleteDoc'>, now?: () => number)
  all(): SavedTask[]; get(id: string): SavedTask | undefined; save(t: SavedTask): void; remove(id: string): void
}
// cli-tasks.ts
export class CliTasks {
  constructor(hosts: HostsService, lookup: CliLookup, messages: CliMessages, deps: OrcaDeps, tasks: TaskStore, watch: TaskWatchPort, log: (line: string) => void)
  start(q: CliTaskStart, caller: CliCaller): Promise<CliTaskStarted>
}
/** Task 4의 TaskWatch가 구현한다. 이 작업의 시험은 빈 구현을 쓴다. */
export type TaskWatchPort = { check(id: string): void; view(t: SavedTask): CliTask }
// cli-messages.ts: sender(from, caller)와 failed(to, e, what)를 public으로 바꾸고
// sender의 결과에 chat: boolean(목록의 kind가 'chat')을 더한다.
```

`start`의 순서:

1. 같은 요청 ID의 작업이 있으면 입력 해시를 비교한다. 다르면 400 `같은 요청 ID인데 내용이 처음과 다르다.` 같으면 저장한 단계부터 잇는다.
2. 맡긴 쪽을 찾는다. 그 세션이 끝나지 않은 일을 맡고 있으면 403 `맡은 일을 하는 동안에는 다른 에이전트에게 맡길 수 없다.` 끝나지 않은 맡긴 일이 4개면 403 `동시에 맡길 수 있는 일은 네 개까지다.` 세션 ID를 모르면 같은 기기의 `sessionId: null`인 일끼리 센다.
3. 장소를 정한다. `worktreeId`, `fresh.from`, 지금 워크트리의 순서다. `allow(caller, at)`를 확인한다. `fresh`면 기준은 `base`나 그 워크트리의 브랜치이고, 둘 다 없으면 400 `이 워크트리에는 브랜치가 없다. --base 로 기준을 정한다.`
4. `left`는 `git.status`의 항목 수이고, 읽지 못하면 `null`이다.
5. `starting`으로 저장한 뒤 워크트리, 빈 채팅, 첫 글의 차례로 부른다. 단계마다 저장하고 끝나면 `working`으로 바꾸고 `watch.check`를 부른다. 저장하지 않은 채 orca를 부르지 않는다. 채팅을 만드는 부분은 `CliMessages.start`의 것을 `openChat(to: At, a: { sessionId: string; worktreeId: string; agent: string; model?: string }): Promise<void>`로 꺼내 같이 쓴다.

실패 처리는 설계의 표를 따른다. 워크트리를 만들지 못한 것이 확실하면 저장을 지운다. 다시 부르면 `fresh`이고 `worktreeId`가 없는 작업은 `replay: true`로 묻고, `retry_not_replayable`이면 그 저장소의 워크트리에서 같은 이름을 찾아 404로 알린다. 문구는 `워크트리를 만들었는지 알 수 없고 orca에 기록이 없다.` 뒤에 찾은 ID와 `--worktree` 안내, 없으면 `새 요청으로 맡긴다`이다. 이때 저장한 작업도 지운다.

- [ ] **Step 1: 실패하는 시험**(`cli-fixture.ts`의 `rig`를 쓴다. 시험 이름이 곧 요구다)
  - `장소를 정하지 않으면 지금 워크트리에서 시작한다`: 만든 채팅의 ID가 `krill-<요청 ID>`, 보낸 글이 `firstText`와 같고 상태가 `working`, `tell: 'chat'`.
  - `새 워크트리는 부른 워크트리의 저장소와 브랜치에서 갈라지고 빠진 변경 수를 알린다`: `createWorktree`가 `{ repoId: 'r1', name: 'fix-login', baseBranch: 'feat', replay: false }`를 받고 `left: 2`.
  - `변경을 세지 못하면 null`, `브랜치가 없으면 --base를 요구하고 아무것도 부르지 않는다`, `--from이 다른 기기면 그 기기에 만든다`.
  - `맡은 일을 하는 동안에는 맡기지 못하고, 끝나면 풀린다`, `네 개까지만 맡긴다`.
  - `터미널형이거나 자기 ID를 모르면 tell은 wait`.
  - `허용하지 않은 기기는 다른 기기에 맡기지 못한다`: 403이고 워크트리도 만들지 않는다.
  - `워크트리를 못 만들면 남기지 않는다`, `채팅을 못 만들면 워크트리 ID를 알리고, 다시 부르면 같은 워크트리에서 잇는다`(`createWorktree`는 한 번만 불린다).
  - `워크트리의 결과를 모르면 504, 다시 부르면 replay로만 묻는다`, `기록이 없으면 새로 만들지 않고 같은 이름을 보여 준다`.
  - `첫 글의 결과를 모르면 504, 다시 부르면 같은 글과 ID로 보낸다`: 그사이 브랜치가 바뀌어도 글이 같다.
  - `같은 요청 ID인데 제목이 다르면 400`.
  - `서버를 다시 만들어도(같은 DB) 이어서 다시 부를 수 있다`.
  - `로그에 제목과 본문이 없다`.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-tasks.test.ts` → FAIL.
- [ ] **Step 3: 구현.** → **Step 4:** Step 2 명령과 `test/cli-messages.test.ts` → PASS.
- [ ] **Step 5: 커밋** `server(cli): 일 맡기기 시작과 저장`

### Task 4: 서버 — 상태 판정과 소식

**Files:**
- Create: `packages/server/src/task-watch.ts`, `packages/server/test/task-watch.test.ts`

**Interfaces — Consumes:** Task 2의 글, Task 3의 `TaskStore`·`SavedTask`, `AgentStatusWatcher`(`find`, `'agents'`), `HostsService.summaries/openAgents/connection`.
**Produces:**

```ts
export class TaskWatch implements TaskWatchPort {
  constructor(opts: {
    tasks: TaskStore
    hosts: HostsService
    watcher: Pick<AgentStatusWatcher, 'find' | 'on' | 'off'>
    deps: Pick<OrcaDeps, 'readAgent' | 'waitForAgent' | 'sendToAgent'>
    now?: () => number
    newId?: () => string
    log: (line: string) => void
  })
  start(): void; stop(): void                     // 'agents'와 5초 간격으로 살핀다
  sweep(): Promise<void>                          // 한 번 살핀다. 시험이 직접 부른다
  check(id: string): void
  view(t: SavedTask): CliTask
  /** 알릴 것이 있으면 바로, 없으면 timeoutMs까지 기다린다. signal이 끊기면 받지 않은 것으로 둔다. */
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}
```

한 작업의 판정. `dropped`, `done`, `not_done`은 판정하지 않고 보내지 못한 소식만 보낸다. 한 작업을 동시에 두 번 판정하지 않는다.

1. 기기가 연결돼 있지 않으면 `now: 'unknown'`으로 두고 끝낸다.
2. 맡은 채팅의 상태는 `watcher.find`에서, 없으면 `hosts.openAgents`에서 찾는다. 목록을 읽지 못했거나 잘렸으면(`truncated`) `unknown`이다. 온전한 목록에 없으면 다음 `sweep`에서 한 번 더 확인한 뒤 `closed`로 정하고 알린다.
3. `working`이면 `told`를 비우고 `question·stopped·failed·closed`를 `working`으로 되돌린다. `attention`이면 `now: 'attention'`이다. `closed`인데 다시 열려 있으면 `working`으로 되돌린다.
4. `idle`이면 이 차례를 정한다. 마지막으로 읽은 뒤 목록의 `updatedAt`이 그대로이고 기다리는 30초도 지나지 않았으면 다시 읽지 않는다.
   - `waitForAgent(round.requestId, 5초)`가 `timed_out`이면 아직 이 글의 차례가 아니므로 끝낸다.
   - `readAgent(limit: 30)`과 `tailOf`를 본다. `key`가 `told`와 같으면 끝낸다.
   - 표시가 있으면 그 상태로 정한다. 표시가 없고 `waitForAgent`의 결과가 `failure`나 `cancellation`이거나 `refused`이거나 `errored`면 `failed`다. 단, `waitForAgent`의 실패는 그 차례에 한 번만 쓴다(`told`가 비어 있고 `round`의 첫 판정일 때). 나머지는 `idle`이 30초 이어진 뒤 `stopped`다.
5. 상태를 정하면 `told`와 새 요청 ID를 붙인 `news`(`held`)를 **한 번에 저장한 뒤** 보낸다.

소식 보내기. `news.how`가 `held`이고 `owner.chat`이 참일 때만 보낸다. 맡긴 기기가 연결돼 있고 맡긴 채팅이 열려 있을 때만(2번과 같은 방법) `sendToAgent(owner.sessionId, news.text, news.requestId)`를 부르고, 성공하면 `sent`로 저장한다. 실패하면 `held`로 두고 30초 뒤부터 같은 요청 ID로 다시 보낸다. 기다리는 명령이 있거나 끝난 지 5초가 지나지 않았으면 보내지 않는다(명령이 50초씩 나눠 묻는 사이의 틈). 새 소식이 앞 소식을 덮을 때 앞 소식이 `held`면 먼저 보내고, 보낼 수 없으면 최신 것만 남긴다.

`wait`는 상태가 `starting·working`이 아니면 바로 답한다. 답할 때 `held`인 소식을 `taken`으로 저장하되 `signal`이 끊겼으면 그대로 둔다. 이미 `sent`나 `taken`이어도 같은 상태를 다시 답하므로, 답을 잃으면 다시 부르면 된다.

- [ ] **Step 1: 실패하는 시험**(가짜 시계와 `sweep()`을 쓴다)
  - `끝냄을 한 번만 알린다`: `sweep`을 세 번 불러도 `sendToAgent`는 한 번이고 글이 `newsText`와 같다. 못 끝냄과 질문도 같다.
  - `표시가 없으면 30초 뒤에 알린다`: 29초에는 없고 31초에 `stopped`. 그사이 `working`이 되면 다시 센다.
  - `실패한 차례는 바로 알린다`: `failure`, `cancellation`, 끝의 `error`. 표시가 있으면 표시가 이긴다.
  - `연결이 끊기면 바꾸지 않는다`: 목록이 빈 채로 60초가 지나도 `working`이고 `now: 'unknown'`.
  - `목록이 잘렸거나 읽지 못하면 닫혔다고 하지 않는다`, `닫힌 것을 두 번 확인하면 알리고, 다시 열리면 하는 중`.
  - `이어서 맡긴 글의 차례가 오기 전에는 앞 답으로 정하지 않는다`: `waitForAgent`가 `timed_out`이면 앞 답에 `krill: 끝냄`이 있어도 그대로다.
  - `사용자가 맡은 채팅에서 직접 답해 이어지면 다음 결과도 알린다`: `question` → `working` → `done`이면 소식 두 번.
  - `사람을 기다리면 알리지 않고 now만 바뀐다`.
  - `맡긴 채팅이 닫혀 있으면 보관했다가 다시 열릴 때 보낸다`: 닫힌 동안 `sendToAgent`를 부르지 않는다.
  - `소식의 결과를 모르면 같은 요청 ID로 다시 보낸다`, `보내다가 꺼져도(같은 DB로 새로 만듦) 같은 요청 ID다`, `꺼진 사이에 끝난 일을 켤 때 알린다`.
  - `기다리는 명령이 있으면 채팅으로 보내지 않는다`, `나눠 묻는 틈 5초 동안에도 보내지 않는다`, `끊긴 대기는 받지 않은 것으로 두고 채팅으로 보낸다`.
  - `맡긴 쪽이 터미널이면 보내지 않고 held로 보인다`.
  - `한 작업의 오류가 다른 작업을 막지 않는다`, `로그에 답이 없다`.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/task-watch.test.ts` → FAIL.
- [ ] **Step 3: 구현.** → **Step 4:** Step 2 명령 → PASS.
- [ ] **Step 5: 커밋** `server(cli): 맡긴 일의 상태와 소식`

### Task 5: 서버 — 나머지 명령과 경로

**Files:**
- Modify: `packages/server/src/cli-tasks.ts`, `packages/server/src/cli-access.ts`, `packages/server/src/index.ts`, `packages/server/test/cli-tasks.test.ts`, `packages/server/test/cli-access.test.ts`, `packages/server/test/cli-permissions.test.ts`

**Interfaces — Produces:**

```ts
// CliTasks
list(q: { all: boolean; me?: string }, caller: CliCaller): Promise<CliTask[]>   // 최근 것부터
show(id: string): CliTask                                                       // 없으면 404
wait(id: string, q: { me?: string; timeoutMs: number }, caller: CliCaller, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
send(id: string, q: CliTaskSend, caller: CliCaller): Promise<CliTask>
drop(id: string, q: { me?: string }, caller: CliCaller): Promise<CliTask>
```

| 경로 | 요청 | 답 |
| --- | --- | --- |
| `POST /tasks` | `CliTaskStart` | `{ started: CliTaskStarted }` |
| `GET /tasks?me=&all=1` | | `{ tasks: CliTask[] }` |
| `GET /tasks/:id` | | `{ task: CliTask }` |
| `POST /tasks/:id/wait` | `{ me?, timeoutMs(1~CLI_WAIT_SLICE_MS) }` strict | `{ task, timedOut }` |
| `POST /tasks/:id/messages` | `CliTaskSend` | `{ task: CliTask }` |
| `POST /tasks/:id/drop` | `{ me? }` strict | `{ task: CliTask }` |

`send·wait·drop`은 맡긴 채팅만 쓴다. 부른 기기가 다르거나, 양쪽의 세션 ID를 모두 아는데 다르면 403 `이 일을 맡긴 채팅만 쓸 수 있다.` 부른 세션의 첫 ID는 `lookup.sessions({ me })`의 `self`로 찾는다. `send`는 `allow`도 확인하고, 끝난 일을 다시 열 때 네 개 제한을 본다. 맡은 채팅이 닫혀 있으면 404로 알리고 아무것도 바꾸지 않는다. 새 `round`와 `working`을 저장한 뒤 보내고, 보내지 못한 것이 확실하면 앞 상태로 되돌린다. 같은 요청 ID면 저장한 글을 다시 보낸다. `drop`은 orca를 부르지 않고 `held`인 소식도 보내지 않는다.

`index.ts`는 `TaskStore`, `TaskWatch`, `CliTasks`를 만들어 `cli` 서비스에 `tasks`로 넣는다. `hosts.start()` 뒤에 `watch.start()`, `close()`에서 `watch.stop()`을 부른다. `wait` 경로는 `c.req.raw.signal`을 넘긴다.

- [ ] **Step 1: 실패하는 시험**
  - `맡긴 채팅의 끝나지 않은 일만 보이고, all이면 모두 보인다`, `/clear한 채팅도 자기 일로 본다`.
  - `다른 채팅은 send·wait·drop을 못 쓴다`, `자기 ID를 모르면 같은 기기인지만 본다`.
  - `끝난 일에 보내면 다시 하는 중이 되고 새 답을 알린다`, `보내지 못하면 상태가 그대로다`, `결과를 모르면 504이고 같은 ID로 다시 보낸다`.
  - `그만 기다리면 소식을 보내지 않고 에이전트와 워크트리를 건드리지 않는다`: orca 변경 호출 0번.
  - 경로: 여섯 경로의 정상 답, 잘못된 입력 400, 모르는 작업 404.
  - `대기 연결을 끊으면 소식이 채팅으로 온다`: 실제 HTTP 요청을 `AbortController`로 끊는다.
  - 권한: 허용하지 않은 기기의 `start`와 `send`는 다른 기기의 일에 403. 폰·외부 포트의 `/cli/v1/tasks`는 없다.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-tasks.test.ts test/cli-access.test.ts test/cli-permissions.test.ts` → FAIL.
- [ ] **Step 3: 구현.** → **Step 4:** `pnpm --filter @krill/server test` → PASS.
- [ ] **Step 5: 커밋** `server(cli): 맡긴 일의 조회·대기·이어서 맡기기`

### Task 6: 명령

**Files:**
- Create: `packages/cli/src/tasks.ts`, `packages/cli/test/tasks.test.ts`
- Modify: `packages/cli/src/run.ts`, `packages/cli/src/messages.ts`(`post`의 `--retry` 안내를 같이 쓰게 꺼낸다), `packages/cli/test/helpers.ts`

**Interfaces — Produces:** `export async function task(command: string | undefined, argv: string[], io: Io): Promise<0 | 1>`. `run.ts`의 `USAGE`에 설계의 여섯 줄을 더한다.

- `start`의 제한 시간은 `--new`가 없으면 90초, 있으면 280초다. `--new`와 `--worktree`를 함께 쓰거나, `--new` 없이 `--from`·`--base`를 쓰거나, `--worktree`·`--from` 없이 `--host`를 쓰면 종료 코드 2다.
- `wait`는 `session wait`처럼 50초씩 나눠 묻는다. `끝냄`만 0이고 나머지는 1이다.
- 나머지 명령의 종료 코드는 성공 0, 실패 1, 사용법 2다. `--json`은 서버의 답을 그대로 낸다.

출력은 설계의 예를 따른다. `start`는 첫 줄이 `맡김: 끝나면 이 채팅으로 알린다. 기다리지 않아도 된다.`이고 `tell: 'wait'`면 `맡김: 이 채팅으로는 알릴 수 없다. krill task wait <작업 ID> 로 기다린다.`이다. 해당할 때만 다음 줄을 더한다.

```text
! 커밋하지 않은 변경 2개는 새 워크트리에 없다.
! 커밋하지 않은 변경이 있는지 확인하지 못했다.
! 준비 스크립트를 실행하지 못했다. orca에서 승인이 필요할 수 있다.
! 요청한 기준 대신 다른 기준에서 갈라졌다. 브랜치를 확인한다.
```

`list`는 한 줄에 하나씩 `작업 ID  상태  기기  제목`, `show`는 `session show`와 같은 모양에 마지막 소식과 답을 더한다. 상태 문구는 `시작하는 중, 하는 중, 끝냄, 못 끝냄, 질문, 표시 없이 멈춤, 차례 실패, 세션 닫힘, 그만 기다림`이고, 하는 중일 때 `attention`은 `사람을 기다림`, `unknown`은 `확인 못 함`이다. 소식이 `held`면 `아직 채팅에 알리지 못했다`를 붙인다. 답의 제어 문자는 `noControl`로 지운다.

- [ ] **Step 1: 실패하는 시험**: 여섯 명령이 보내는 요청과 출력 전문, 위 사용법 오류, `wait`의 나눠 묻기와 종료 코드, 결과를 모를 때 `--retry` 안내, 제목과 답의 제어 문자.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/tasks.test.ts` → FAIL.
- [ ] **Step 3: 구현.** → **Step 4:** `pnpm --filter @krill/cli test` → PASS.
- [ ] **Step 5: 커밋** `cli(task): 일 맡기기 명령`

### Task 7: 스킬과 문서

**Files:**
- Create: `packages/cli/src/skills/krill-team.md`, `packages/cli/stubs/krill-team/SKILL.md`
- Modify: `packages/cli/src/skills/krill-agents.md`, `packages/cli/src/skills/krill-workspaces.md`, `packages/cli/stubs/krill-agents/SKILL.md`, `packages/cli/stubs/krill-workspaces/SKILL.md`, `packages/cli/test/skills.test.ts`, `docs/analysis/38-c7-cli-tasks.md`, `docs/analysis/README.md`

안내문의 `description`(그대로 쓴다. 작은따옴표로 감싼다):

> Hand work to other agents through krill and get the results back in this chat: start an agent on a task in this worktree, a new worktree or another connected device, answer its questions, and receive its final report without polling. Use when the user asks you to delegate, split or parallelize work across agents, or to have another agent do a task and report back. Prefer it over `orca orchestration`. Not for a single question to another agent (use krill-agents), for searches and reading you can do yourself or with your own subagents, or for task graphs that run in a fixed order.

본문에 담을 내용: 여섯 명령의 예시, 맡기기 → 차례 끝내기 → 소식 → 확인 → 이어서 맡기기의 순서, 설계의 "스킬" 절 규칙 여섯 개, 본문 파일에 쓸 세 가지(목표, 바꿔도 되는 범위, 끝났다는 증거), 소식의 첫 줄과 여섯 결과의 뜻, 결과를 모를 때의 `--retry`, 네 개 제한과 다시 맡기지 못하는 규칙. 맡은 쪽이 허락을 기다리며 멈추면 대신 답하지 말고 사용자에게 알린다. 새 워크트리는 사용자가 지우라고 할 때까지 남긴다. 오류 안내는 `krill-agents.md`와 같다.

`krill-agents`와 `krill-workspaces`에서 워크트리를 만들 수 없다고 한 문장은 `krill-team`을 가리키게 고친다. 일을 맡기지 않고 워크트리만 만드는 것은 여전히 안 된다고 남긴다.

- [ ] **Step 1: 실패하는 시험.** `skills list`와 `SKILLS`에 `krill-team`을 `krill-browser` 뒤, `krill-terminals` 앞에 더한다. 본문에 `not the user's approval`, `--retry`, `Do not poll`이 있다.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/skills.test.ts` → FAIL.
- [ ] **Step 3:** 스킬과 결과 문서를 쓴다. → **Step 4:** Step 2 명령과 `pnpm check` → PASS.
- [ ] **Step 5: 커밋** `cli(skills): krill-team 스킬과 C7 문서`

### Task 8: 전체 검토와 실제 확인

- [ ] **Step 1:** 새 서브에이전트가 브랜치 전체를 한 번 검토한다. Critical·Important는 실패하는 시험을 먼저 쓰고 한 번에 고친다.
- [ ] **Step 2:** `pnpm --filter @krill/desktop dist` → 성공. 빌드한 앱의 `krill skills list`에 `krill-team`이 있다.
- [ ] **Step 3:** 사용자 승인을 받은 뒤 앱을 교체하고 스킬 안내문을 설치한다. 교체 전에 `ListAgents`로 다른 세션에 알리고, 설치본이 어느 빌드인지 확인하고 백업한다. 앱 종료는 `safe-server-stop` 절차를 따른다.
- [ ] **Step 4:** 시험용 저장소의 새 Claude 세션에 "이 두 일을 다른 에이전트에게 나눠 맡기고 결과를 정리해 줘"만 보낸다. 하나는 새 워크트리의 Claude, 하나는 맥미니의 에이전트다. Expected: `krill-team`을 골라 맡긴 뒤 차례를 끝내고, 소식을 각각 한 번 받아 정리한다. `orca` 명령은 0번이다. 맡은 쪽이 파일을 고칠 때 허락을 묻지 않는다.
- [ ] **Step 5:** 맡은 쪽이 질문하게 만든 일에 답을 보내 끝낸다. Expected: 질문과 끝냄 소식이 한 번씩 온다.
- [ ] **Step 6:** 맡은 쪽이 일하는 동안 krill 앱을 껐다가, 일이 끝난 뒤 켠다. Expected: 소식이 정확히 한 번 온다.
- [ ] **Step 7:** 맡긴 채팅을 닫고 일이 끝난 뒤 다시 연다. Expected: 다시 열 때 소식이 한 번 온다.
- [ ] **Step 8:** 시험 세션과 워크트리는 대상을 출력한 뒤 지운다. 결과 문서를 실제 값으로 고쳐 커밋한다. main 병합과 푸시는 사용자 승인 뒤에 한다. 푸시한 뒤 CI를 확인한다.
