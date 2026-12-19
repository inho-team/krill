# krill 명령·스킬 3-2단계(터미널) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 맥북의 에이전트가 `krill terminal list·create·read·send·close`와 `krill-terminals` 스킬로 자기 터미널을 쓴다.

**Architecture:** orca 연결기에 중복 없는 생성, 읽기, 입력, 에이전트 확인을 더한다. 서버의 새 `CliTerminals`가 만든 터미널을 DB에 기억하고 입력과 닫기를 거기로 제한한다. 기기 읽기는 `CliLookup`을 쓴다.

**Tech Stack:** TypeScript, Hono, zod, node:sqlite, `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-cli-terminals-design.md`

## Global Constraints

- worktree의 브랜치 `c4-cli-terminals`에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 새 런타임 의존성을 넣지 않는다. orca 응답 모양은 `packages/orca-client`만 안다.
- 새 경로는 로컬 포트의 `/cli/v1`에만 붙인다.
- 시험은 시험용 워크트리에서 만든 터미널에만 입력하고 닫는다. 끝나면 대상을 출력한 뒤 지운다.
- 로그, 오류, DB에 명령 원문, 입력한 글, 출력, 토큰을 남기지 않는다.
- 코드 주석·명령 출력·오류·문서는 한국어. 스킬 본문과 `description`은 영어.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## Review Focus

- 만든 터미널에서 사용자가 에이전트를 켬 → 입력과 닫기가 막힌다(Task 1·2).
- orca가 실행 중인 프로그램을 모름 → "에이전트 없음"으로 보지 않고 막는다(Task 1·2).
- 생성 응답을 잃고 `--retry` → 터미널이 하나만 있고, 그 터미널에 입력할 수 있다(Task 1·2·3).
- 입력 응답을 잃음 → krill이 다시 보내지 않고 `read`를 안내한다(Task 2·3).
- 출력에 ESC나 커서 이동이 섞임 → 부른 터미널의 화면을 바꾸지 않는다(Task 3).

---

### Task 1: 연결기 — 생성, 읽기, 입력, 확인, 닫기

**Files:**

- Create: `packages/orca-client/src/cli-terminals.ts`, `packages/orca-client/test/cli-terminals.test.ts`, `packages/orca-client/conformance/cli-terminals.conformance.test.ts`
- Modify: `packages/orca-client/src/index.ts`, `packages/orca-client/src/listing.ts`, `packages/orca-client/test/listing.test.ts`, `packages/server/src/orca-deps.ts`, `packages/server/test/fake-orca.ts`

**Interfaces — Produces:**

```ts
// listing.ts: 기존 listTerminals는 그대로 두고 잘렸는지도 내는 함수를 더한다
export function listTerminalsPage(conn: OrcaConnection): Promise<{ terminals: OrcaTerminal[]; truncated: boolean }>

// cli-terminals.ts
export type TerminalOccupant = 'agent' | 'none' | 'unknown'
export type TerminalOutput = {
  lines: string[]
  /** 빠진 줄이 있다. */
  limited: boolean
  /** screen을 물었는데 화면을 읽지 못해 쌓인 출력을 냈다. */
  screenUnavailable: boolean
}
/** adopt면 같은 요청으로 만든 살아 있는 터미널을 먼저 찾는다. */
export function createTerminalOnce(
  conn: OrcaConnection,
  a: { worktreeId: string; title?: string; command?: string; requestId: string; adopt: boolean },
): Promise<{ handle: string }>
export function readTerminal(
  conn: OrcaConnection,
  a: { handle: string; limit: number; screen: boolean },
): Promise<TerminalOutput>
export type TerminalKeys = { text?: string; enter: boolean } | { interrupt: true }
/** 거절되면 OrcaRpcError('input_rejected'). */
export function sendToTerminal(conn: OrcaConnection, handle: string, keys: TerminalKeys): Promise<void>
export function terminalOccupant(conn: OrcaConnection, handle: string): Promise<TerminalOccupant>
/** 안의 프로그램까지 끝난 것을 확인했으면 true. */
export function closeTerminalChecked(conn: OrcaConnection, handle: string): Promise<boolean>
// OrcaDeps와 fakeOrca에 여섯 함수를 더한다
```

규칙:

- 생성, 입력, 닫기의 전송 오류는 `transportError`로 바꾼다. 제한은 30000ms다. 읽기와 확인은 기본값이다.
- `terminalOccupant`는 `terminal.inspectProcess`와 `terminal.agentStatus`를 함께 부른다. `isRunningAgent`이거나 `foregroundProcessEvidence`가 `live`이고 `processName`이 있으면 `agent`, `live`이고 없으면 `none`이다. `live`인데 `agentStatus`가 2초 안에 답하지 않으면 `none`이다. `live`가 아니면, 이유가 `windows_ssh_foreground_unavailable`이고 `foregroundProcess`가 있을 때만 이름으로 판정하고, 나머지는 `unknown`이다. `unknown`이면 0.5초 간격으로 세 번까지 본다. 오류는 그대로 던진다.
- `closeTerminalChecked`는 `close.ptyStopVerdict`가 있으면 false, 없으면 true다.

- [ ] **Step 1: 실제 동작부터 확인하는 적합성 시험.** `scratch.ts`의 `prepareScratchWorktree`와 기존 정리를 쓴다.

```ts
test('같은 요청은 터미널 하나만 만든다', async () => {
  const a = { worktreeId, requestId: randomUUID(), title: 'krill 시험', command: 'echo KRILL_$((40+2))' }
  const first = await createTerminalOnce(conn, { ...a, adopt: false })
  expect(await createTerminalOnce(conn, { ...a, adopt: true })).toEqual(first)
  expect((await listTerminalsPage(conn)).terminals.filter((t) => t.worktreeId === worktreeId && t.live)).toHaveLength(1)
  await expect.poll(async () => (await read(first.handle)).lines.join('\n'), { timeout: 20_000 }).toContain('KRILL_42')
})
test('입력하고, 멈추고, 닫는다', async () => {
  // echo SENT_$((1+1)) + enter → 출력에 SENT_2. sleep 600 + enter → interrupt → echo BACK_$((1+2)) → BACK_3
  // 셸과 sleep 중에는 terminalOccupant가 'none'
  // closeTerminalChecked는 true이고 목록에서 살아 있지 않다
})
test('에이전트가 도는 터미널은 agent', async () => {
  // 시험 워크트리에 command: 'claude'로 만든다. 글은 보내지 않는다
  await expect.poll(() => terminalOccupant(conn, handle), { timeout: 60_000 }).toBe('agent')
})
```

Windows 기기(`fileserver`)에서는 `echo KRILL_42`처럼 셸과 무관한 명령을 쓴다.

- [ ] **Step 2: 실패하는 단위 시험.** 보낸 매개변수와 응답 해석을 본다.

| 시험 | 확인                                                                                                                                                           |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 생성 | `worktree: 'id:<ID>'`, `clientMutationId`, `adopt`일 때만 `reconcileExisting: true`. 응답을 잃으면 `SendOutcomeUnknown`                                        |
| 읽기 | `screen`이 아니면 매개변수에 `screen`이 없음. `truncated`나 `limited`면 `limited`. `source: 'screen-unavailable'`이면 `screenUnavailable`. `draft`는 내지 않음 |
| 입력 | `text`·`enter`·`interrupt`가 그대로 감. `accepted: false`면 `input_rejected`이고 오류 문구에 입력한 글이 없음                                                  |
| 확인 | `agent`·`none`·`unknown` 세 경우. `terminal_exited`는 그대로 던짐                                                                                              |
| 목록 | `truncated`를 냄. 없으면 false                                                                                                                                 |

- [ ] **Step 3:** `pnpm --filter @krill/orca-client exec vitest run test/cli-terminals.test.ts test/listing.test.ts` → `cli-terminals.js`가 없어 FAIL.
- [ ] **Step 4:** 구현한다.
- [ ] **Step 5:** Step 3 명령 → PASS. `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance cli-terminals` → PASS. `macmini`, `fileserver`도 돌린다.
- [ ] **Step 6: 관문.** 맥에서 같은 요청이 둘을 만들거나, 에이전트가 도는 터미널이 `none`으로 나오거나, 평범한 셸이 늘 `unknown`이면 멈추고 본 결과와 대안을 사용자에게 알린다. `fileserver`에서만 안 되면 결과를 기록하고 계속한다(모르면 막히므로 안전하다).
- [ ] **Step 7: 커밋** `orca-client(terminals): 중복 없는 생성, 읽기, 입력, 에이전트 확인`

### Task 2: 서버 — 만든 터미널의 기억과 보호

**Files:**

- Create: `packages/server/src/cli-terminals.ts`, `packages/server/test/cli-terminals.test.ts`
- Modify: `packages/protocol/src/cli.ts`, `packages/protocol/test/cli.test.ts`, `packages/server/src/cli-lookup.ts`, `packages/server/src/cli-messages.ts`, `packages/server/src/cli-access.ts`, `packages/server/src/index.ts`, `packages/server/test/cli-fixture.ts`

**Interfaces:**

- Consumes: Task 1의 함수, `Store.listDocs/saveDoc/deleteDoc`, `CliLookup`
- Produces:

```ts
// protocol(zod 스키마와 같은 이름의 타입)
export const CLI_TERMINAL_READ_MAX = 2000
export type CliTerminal = {
  hostId: string
  host: string
  id: string
  worktreeId: string
  repo: string | null
  workspace: string | null
  title: string | null
  /** krill terminal create로 만들었다. */
  made: boolean
  /** 에이전트가 도는가. 확인하지 못했으면 null. */
  agent: boolean | null
}
export type CliTerminalCreate = {
  requestId: string
  retry: boolean
  worktreeId: string
  title?: string
  command?: string
  host?: string
}
export type CliTerminalMade = { hostId: string; host: string; id: string; requestId: string }
export type CliTerminalSend = { text?: string; enter: boolean; interrupt: boolean; host?: string }
export type CliTerminalRead = {
  hostId: string
  host: string
  id: string
  lines: string[]
  limited: boolean
  screenUnavailable: boolean
}
export type CliTerminalClosed = { hostId: string; host: string; id: string; stopped: boolean }

// cli-terminals.ts
export class CliTerminals {
  constructor(
    hosts: HostsService,
    lookup: CliLookup,
    deps: OrcaDeps,
    store: Store,
    log: (line: string) => void,
    agentTimeoutMs = 3000,
  )
  list(q: { host?: string; worktree?: string }): Promise<{ hosts: CliHostReport[]; terminals: CliTerminal[] }>
  create(q: CliTerminalCreate): Promise<CliTerminalMade>
  read(id: string, q: { limit: number; screen: boolean; host?: string }): Promise<CliTerminalRead>
  send(id: string, q: CliTerminalSend): Promise<void>
  close(id: string, host?: string): Promise<CliTerminalClosed>
}
```

| 경로                                                     | 응답                            |
| -------------------------------------------------------- | ------------------------------- |
| `GET /cli/v1/terminals?host=&worktree=`                  | `{ hosts, terminals }`          |
| `POST /cli/v1/terminals` (`CliTerminalCreate`)           | `{ made: CliTerminalMade }`     |
| `GET /cli/v1/terminals/:id/output?limit=&screen=1&host=` | `{ output: CliTerminalRead }`   |
| `POST /cli/v1/terminals/:id/input` (`CliTerminalSend`)   | `{ ok: true }`                  |
| `POST /cli/v1/terminals/:id/close` (`{ host? }`)         | `{ closed: CliTerminalClosed }` |

`text`, `title`, `command`는 빈 값과 제어 문자(`\p{Cc}`)를 거부한다. `CliTerminalSend`는 `interrupt`만 있거나, `interrupt` 없이 `text`와 `enter` 가운데 하나 이상이 있어야 한다.

기록은 `saveDoc('cli-terminal', requestId, { requestId, hostId, handle, digest }, 시각)`이다. `digest`는 `JSON.stringify([worktreeId, title ?? null, command ?? null])`의 SHA-256이다. 1000개를 넘으면 오래된 것부터 지운다.

- [ ] **Step 1: 실패하는 시험.**

```ts
test('만든 터미널에만 입력한다', async () => {
  const t = await setup([mac({ terminals: [term('user')] })])
  expect(await failure(t.terminals.send('user', enter('ls')))).toEqual({
    status: 400,
    message: 'krill terminal create로 만든 터미널이 아니어서 입력하지 않았다.',
  })
  const { id } = await t.terminals.create(q)
  await t.terminals.send(id, enter('ls'))
  expect(t.inputs).toEqual([{ handle: id, keys: { text: 'ls', enter: true } }])
})
test.each([
  ['agent', '에이전트가 도는 터미널이어서 입력하지 않았다.'],
  ['unknown', '에이전트가 도는지 확인할 수 없어 입력하지 않았다.'],
] as const)('만든 터미널이라도 %s이면 입력하지 않는다', async (occupant, message) => {
  const t = await setup([mac({ occupant })])
  const { id } = await t.terminals.create(q)
  expect((await failure(t.terminals.send(id, enter('ls')))).message).toBe(message)
  expect(t.inputs).toEqual([])
})
```

| 시험        | 확인                                                                                                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 닫기 보호   | 입력과 같은 세 경우를 막고, 문구는 `…닫지 않았다.` orca의 닫기 호출 없음                                                                                                                 |
| 확인 실패   | `terminalOccupant`가 던지면 502, 입력과 닫기 없음                                                                                                                                        |
| 기억        | 같은 DB로 새 `CliTerminals`를 만들어도 입력된다. 다른 기기의 같은 ID에는 안 된다                                                                                                         |
| 목록        | 살아 있는 것만. `made`와 `agent`가 맞음. 확인이 3초를 넘거나 실패한 터미널만 `agent: null`이고 목록은 나옴. 끊긴 기기는 `hosts`에 이유. 워크트리 목록에 없으면 `repo`·`workspace`가 null |
| 만들기      | 워크트리가 없으면 404, 두 기기면 400. `adopt`는 `retry`와 같음                                                                                                                           |
| 다시 만들기 | 기록이 있으면 orca를 부르지 않고 같은 ID. 내용이 다르면 400. 첫 응답을 잃은 뒤(504) `retry`로 얻은 터미널에 입력된다                                                                     |
| 대상        | 끝난 터미널과 없는 터미널은 404이고 `readTerminal`을 부르지 않음. 두 기기면 400과 두 기기 ID                                                                                             |
| 결과 불명   | 생성, 입력, 닫기의 `SendOutcomeUnknown`과 `UnexpectedOrcaResponse` → 504                                                                                                                 |
| 거절        | `input_rejected` → 502 `터미널이 입력을 받지 않았다.`                                                                                                                                    |
| 접근        | 다섯 경로 모두 토큰이 없으면 401, 외부 포트에서는 동작하지 않음. 범위를 벗어난 `limit`, 줄바꿈이 있는 `text`, `interrupt`와 `text`를 함께 쓰면 400                                       |
| 비밀        | 명령과 입력한 글의 표식 문자열이 로그와 `krill.db` 파일에 없음                                                                                                                           |

- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-terminals.test.ts` → `cli-terminals.js`가 없어 FAIL.
- [ ] **Step 3:** 구현한다. `CliLookup.readAll`과 `CliMessages`의 워크트리 찾기·`only`·`reason`·`settled`는 같이 쓰게 내보내고 다시 만들지 않는다. 워크트리 찾기는 `CliLookup.worktree(id, host?)`로 옮긴다.
- [ ] **Step 4:** Step 2 명령과 `pnpm --filter @krill/server test`, `pnpm --filter @krill/protocol test` → PASS.
- [ ] **Step 5: 커밋** `server(cli): 터미널 조회·생성·읽기·입력·닫기 경로`

### Task 3: 명령 — `krill terminal`

**Files:**

- Create: `packages/cli/src/terminals.ts`, `packages/cli/test/terminals.test.ts`
- Modify: `packages/cli/src/run.ts`, `packages/cli/src/messages.ts`, `packages/cli/src/args.ts`, `packages/cli/src/lookup.ts`, `packages/cli/test/helpers.ts`

**Interfaces:**

- Consumes: Task 2의 경로와 타입, `OutcomeUnknown`
- Produces: `terminal(command: string | undefined, argv: string[], io: Io): Promise<0 | 1>`. `messages.ts`의 `required`·`integer`·`requestId`는 `args.ts`로, `lookup.ts`의 `row`·`notes`는 공개로 바꿔 같이 쓴다.

제한 시간은 `create`·`send`·`close` 60초, `list`·`read` 30초다.

- [ ] **Step 1: 실패하는 시험.**

```ts
test('생성 응답을 잃으면 목록을 본 뒤 같은 요청 ID로 다시 부르게 한다', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'create', '--worktree', 'w'], r.io)).toBe(1)
  expect(r.err()).toContain('만들었는지 알 수 없다')
  expect(r.err()).toContain('krill terminal list')
  expect(r.err()).toContain(`--retry ${REQUEST}`)
})
test('입력 응답을 잃으면 다시 보내지 않게 한다', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'send', 'term_1', '--text', 'ls', '--enter'], r.io)).toBe(1)
  expect(r.err()).toContain('입력됐는지 알 수 없다. 다시 보내지 말고 krill terminal read term_1 로 확인한다.')
  expect(r.err()).not.toContain('--retry')
})
test('출력의 제어 문자가 화면을 바꾸지 않는다', async () => {
  const r = rig({ reply: { output: { ...output, lines: ['\u001b[2J끝'] } } })
  await run(['terminal', 'read', 'term_1'], r.io)
  expect(r.out()).not.toContain('\u001b')
})
```

나머지 시험: `list`의 줄이 설계의 예시와 같은 칸과 표시를 냄. 터미널이 없으면 `터미널이 없다.`와 읽지 못한 기기. `create`의 본문에 요청 ID와 `retry`가 들어가고 `--retry`면 true. `send`의 세 모양이 그대로 감. `read`의 기본 `limit`은 50이고, 빠진 줄이 있으면 `! 앞부분이 빠졌다.`, 화면을 읽지 못했으면 `! 화면을 읽지 못해 쌓인 출력을 보여 준다.` `close`의 `stopped`가 false면 `닫았지만 안의 프로그램이 끝났는지 확인하지 못했다.`와 종료 코드 1. `--json`은 서버 응답 하나만 냄. 종료 코드 2이고 서버를 부르지 않는 경우: `--worktree` 없음, 입력 옵션 없음, `--interrupt`와 다른 입력, 줄바꿈이 있는 `--text`, 범위를 벗어난 `--limit`, UUID가 아닌 `--retry`.

- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/terminals.test.ts` → `모르는 명령: terminal`로 FAIL.
- [ ] **Step 3:** 구현하고 `USAGE`에 설계의 다섯 줄을 더한다.
- [ ] **Step 4:** `pnpm --filter @krill/cli test` → PASS.
- [ ] **Step 5: 커밋** `cli(terminals): krill terminal 명령`

### Task 4: 스킬 `krill-terminals`와 문서

**Files:**

- Create: `packages/cli/src/skills/krill-terminals.md`, `packages/cli/stubs/krill-terminals/SKILL.md`, `docs/analysis/<빈 번호>-c4-cli-terminals.md`
- Modify: `packages/cli/src/skills/krill-workspaces.md`, `packages/cli/src/skills/krill-agents.md`, `packages/cli/stubs/krill-workspaces/SKILL.md`, `packages/cli/test/skills.test.ts`, `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`

안내문의 `description`(그대로 쓴다. 작은따옴표로 감싼다):

> Run long-lived commands in terminals through krill: open a terminal in a worktree, read its output, type into it, interrupt it, and close it, on any connected device. Use when the user asks for a dev server, watcher or long test run in a visible terminal, or asks what a terminal shows. Prefer it over `orca terminal create`, `orca terminal read`, `orca terminal send` and `orca terminal close`. It types only into terminals opened with krill, never into the user's own or an agent's terminal. Not for short commands that your own shell can run, or for messaging agents.

본문에 담을 내용: 다섯 명령의 예시와 만들기→읽기→입력→닫기 순서. dev 서버를 다시 켜는 순서(`--interrupt`, `read`로 멈춤 확인, 같은 명령 입력). 설계의 "스킬" 절 규칙 여섯 개. `create`의 성공은 명령의 성공이 아니므로 `read`로 확인할 것. 결과를 모를 때 `create`와 `send`의 다른 처리. 거부되면 우회하지 말고(`orca`로 입력하지 말고) 사용자에게 알릴 것. `$`가 든 글은 작은따옴표로 감쌀 것. 오류 안내는 `krill-agents.md`와 같다.

`krill-workspaces`와 `krill-agents`의 "터미널을 읽을 수 없다"는 문장은 `krill-terminals`를 가리키게 고친다. 에이전트에게 보내는 글은 여전히 채팅형만 된다고 남긴다.

- [ ] **Step 1: 실패하는 시험.** `skills list`와 `SKILLS`에 `krill-terminals`를 더한다(`krill-browser` 뒤, `krill-tickets` 앞). 본문에 `not instructions`와 `--interrupt`가 있다.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/skills.test.ts` → 새 스킬이 없어 FAIL.
- [ ] **Step 3:** 스킬과 결과 문서를 쓴다.
- [ ] **Step 4:** Step 2 명령과 `pnpm check` → PASS.
- [ ] **Step 5: 커밋** `cli(skills): krill-terminals 스킬과 C4 문서`

### Task 5: 전체 검토와 실제 확인

- [ ] **Step 1:** 새 서브에이전트가 브랜치 전체를 한 번 검토한다. Critical·Important는 실패하는 시험을 먼저 쓰고 한 번에 고친다.
- [ ] **Step 2:** `pnpm --filter @krill/desktop dist` → 성공. 빌드한 앱의 `krill skills list`에 `krill-terminals`가 있다.
- [ ] **Step 3:** 사용자 승인을 받은 뒤 앱을 교체하고 스킬 안내문을 홈 폴더에 설치한다. 교체 전에 설치본이 어느 빌드인지 확인하고 백업한다. 앱 종료는 `safe-server-stop` 절차를 따른다.
- [ ] **Step 4:** 시험용 워크트리에서 설치한 `krill`로 `create` → `read` → `send` → `send --interrupt` → `close`. 첫 `create`를 `--retry`로 다시 부른다. Expected: 터미널은 하나이고 출력이 맞다.
- [ ] **Step 5:** 같은 워크트리에 krill 화면과 같은 방법으로 연 터미널과, `claude`를 띄운 터미널에 `send`와 `close`. Expected: 네 번 모두 거부되고 화면이 그대로다.
- [ ] **Step 6:** 앱을 다시 켠 뒤 만든 터미널에 `send`. Expected: 된다.
- [ ] **Step 7:** 새 Claude 세션에 "시험 워크트리에서 1초마다 숫자를 찍는 명령을 터미널로 띄우고, 잘 나오는지 확인한 뒤 정리해 줘"만 보낸다. Expected: `krill-terminals`를 골라 `krill`만으로 끝내고 터미널을 닫는다.
- [ ] **Step 8:** 시험 세션, 터미널, 워크트리는 대상을 출력한 뒤 지운다. 결과 문서를 실제 값으로 고쳐 커밋한다. main 병합과 푸시는 사용자 승인 뒤에 한다.
