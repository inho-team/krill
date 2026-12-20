# 데몬 터미널의 에이전트 상태 표시 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** krill 데몬 터미널에서 도는 Claude Code와 Codex의 상태를 맥북과 폰에 보이고 알린다.

**Architecture:** 에이전트가 터미널에 쓰는 OSC 7501을 데몬의 `@xterm/headless` 화면이 읽고 답한다. 상태는 세션 목록의 선택 필드로 krill 서버에 가고, 서버가 기존 `AgentSummary`로 바꿔 채팅 세션과 같은 길(`agents.changed`, `Alerter`)로 내보낸다. 웹은 `terminalId`가 있는 항목을 누르면 터미널을 연다.

**Tech Stack:** TypeScript, `@xterm/headless`, zod, vitest, React

**Spec:** `docs/superpowers/specs/2026-12-20-krill-agent-status-design.md`

## Global Constraints

- 브랜치 `agent-status`에서 작업한다. 푸시, 병합, 맥북 앱 설치, 파일서버 데몬 업데이트는 사용자에게 묻는다.
- 사용자의 Claude·Codex 설정과 orca hook을 읽거나 바꾸지 않는다. 에이전트 로그인은 사용자가 한다.
- 파일서버에서는 `%LOCALAPPDATA%\krill\` 안만 쓴다. 재부팅, 로그아웃, 관리자 권한, 방화벽, 다른 예약 작업은 건드리지 않는다. 데몬을 바꾸기 전에 열린 터미널을 확인하고, 있으면 멈추고 묻는다.
- 프로세스는 정확한 PID와 명령을 확인하고 끈다.
- 토큰, 기기 이름, 사용자 이름, 테일넷 주소, 터미널 내용, 상태의 제목과 글을 로그·결과·커밋에 남기지 않는다.
- `daemon-data`는 앞 버전 데몬도 읽을 수 있어야 한다. 프로토콜에는 선택 필드만 더한다.
- 웹 UI에 OSC 7501이나 orca 형식을 넣지 않는다.
- 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **에이전트가 `clear` 없이 강제로 꺼짐:** 프롬프트가 돌아오면 "진행 중"이 사라져야 한다 → Task 3, 4
- **되살린 화면에 옛 질의가 있음:** 셸에 `]7501;?…` 글자가 입력되면 안 된다 → Task 3
- **데몬 연결이 끊겼다 이어짐:** 끊긴 동안 낡은 상태가 보이지 않고, 같은 상태로 돌아오면 알림이 또 오지 않아야 한다 → Task 5
- **프로그램이 신호를 쏟아 냄:** 세션 목록이 초당 10번 안팎으로만 나가고 터미널은 계속 쓸 수 있어야 한다 → Task 4
- **사용자 프로필이 프롬프트를 꾸몄음:** 모양과 `$?` 표시가 그대로여야 한다 → Task 4

## 파일

| 파일 | 맡는 일 |
| --- | --- |
| `packages/daemon/src/program-status.ts`(새로) | OSC 7501 본문 해석과 답 문자열 |
| `packages/daemon/src/screen.ts` | 질의에 답하고 마지막 상태를 든다 |
| `packages/daemon/src/session-manager.ts`, `protocol.ts` | 상태 저장, 세션 목록에 싣기 |
| `packages/daemon/src/shells.ts` | PowerShell 프롬프트 표시 |
| `packages/server/src/terminal-agents.ts`(새로) | 데몬 세션 → `AgentSummary` |
| `packages/server/src/agent-status.ts`, `alerts.ts`, `index.ts` | 채팅 세션과 합치기, 완료 알림 조건 |
| `apps/web/src/api/store.ts`, `App.tsx`, `mobile/*` | 터미널 열기와 점 |

---

### Task 1: Windows ConPTY 통과 확인(버리는 시험)

막히면 뒤의 작업이 모두 바뀌므로 먼저 한다. 시험 코드는 커밋하지 않는다.

**Files:**
- Create: `docs/analysis/37-agent-status.md`(번호가 쓰였으면 다음 번호)

- [x] **Step 1: 시험 스크립트 두 개를 `.superpowers/sdd/`에 만든다**
  - `ask.mjs`: 터미널 안에서 돈다. raw 모드로 `ESC]7501;?ESC\` 다음에 `ESC[c`를 쓰고, 2초 동안 받은 입력을 hex로 찍는다. 이어서 `state=blocked:app=claude-code:kind=permission:msg=<"승인 필요"의 base64>`를 ST로 끝나는 것과 BEL로 끝나는 것으로 한 번씩 보내고, `ESC]133;A BEL`을 보낸다.
  - `status-probe.mjs`: `HostClient`와 `Screen`으로 셸을 띄우고 호스트가 준 원본 바이트에서 위 시퀀스를 찾는다. `Screen`의 xterm에 7501 처리기를 붙여 `ESC]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,authESC\`로 답한다.
- [x] **Step 2: 맥북에서 돌려 시험 스크립트 자체가 맞는지 본다**
  Expected: 7501 답이 DA1 답(`ESC[?…c`)보다 먼저 찍히고, 보고 두 개와 133;A가 원본 그대로 잡힌다.
- [x] **Step 3: 파일서버의 `%LOCALAPPDATA%\krill\spike-status\`에 올려 돌린다**
  설치 묶음에 든 호스트(SHA-256 확인), ConPTY, `node.exe`를 쓰고 데이터 폴더도 그 안에 둔다. 실사용 데몬과 47810은 쓰지 않는다.
  Expected: Step 2와 같다.
- [x] **Step 4: 같은 폴더에서 `claude`와 `codex`를 켜 본다**
  입력은 종료 키만 보낸다. Expected: `claude`의 질의가 오고, 답한 뒤 보고가 온다. `codex`의 보고가 온다. 로그인이 안 돼 보고가 없으면 그렇게 적고 Task 7에서 사용자에게 로그인을 부탁한다.
- [x] **Step 5: 판정**
  Step 3에서 질의, 답, 보고 중 하나라도 지나지 못하면 멈추고 결과와 함께 B안으로 바꿀지 사용자에게 묻는다. 133;A만 막히면 종료를 아는 다른 방법을 사용자와 정한다.
- [x] **Step 6: 정리와 기록**
  띄운 호스트가 끝났는지 확인하고, `spike-status`의 내용을 출력한 뒤 지운다. 결과 문서에 통과 여부와 에이전트 버전만 적는다.
- [x] **Step 7: 커밋** `docs(analysis): 에이전트 상태 신호의 ConPTY 통과 확인`

---

### Task 2: 신호 해석과 상태 기록

**Files:**
- Create: `packages/daemon/src/program-status.ts`
- Modify: `packages/daemon/NOTICE.md`
- Test: `packages/daemon/test/program-status.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const STATES = ['idle', 'working', 'done', 'blocked', 'error'] as const
  export type StatusReport = { state: (typeof STATES)[number] | 'clear'; id?: string; app?: string; title?: string; msg?: string }
  export const STATUS_REPLY: string
  /** 버릴 보고는 undefined */
  export function parseStatus(body: string): 'query' | StatusReport | undefined
  /** 저장하는 모양. asks는 id가 있는 blocked 보고다. */
  export type SavedStatus = { root?: AgentState; asks?: Record<string, AgentState> }
  export class AgentStatus {
    constructor(saved?: SavedStatus)
    apply(report: StatusReport, now: number): void
    /** 프로그램이 끝났다. */
    reset(): void
    /** 보일 상태: root가 blocked·error면 root, 아니면 가장 오래된 ask, 아니면 root */
    get current(): AgentState | undefined
    get saved(): SavedStatus | undefined
  }
  ```

- [x] **Step 1: 실패하는 시험을 쓴다**
  ```ts
  const b64 = (s: string) => Buffer.from(s).toString('base64')

  test('질의와 보고를 읽는다', () => {
    expect(parseStatus('?')).toBe('query')
    expect(parseStatus(`state=blocked:app=claude-code:kind=permission:msg=${b64('승인: Write')}:title=${b64('정리')}`))
      .toEqual({ state: 'blocked', app: 'claude-code', msg: '승인: Write', title: '정리' })
    expect(parseStatus('state=working')).toEqual({ state: 'working' })
    expect(parseStatus('state=clear')).toEqual({ state: 'clear' })
    // 모르는 키는 건너뛴다.
    expect(parseStatus('state=idle:later=1')).toEqual({ state: 'idle' })
  })

  test.each([
    ['상태 없음', 'app=codex'],
    ['모르는 상태', 'state=sleeping'],
    ['잘못된 id', 'state=working:id=a//b'],
    ['base64가 아닌 글', 'state=working:msg=ab.c'],
    ['제어 문자가 든 글', `state=working:msg=${b64('a\x1b[2Jb')}`],
    ['UTF-8이 아닌 글', 'state=working:msg=/w=='],
    ['너무 긴 본문', `state=working:x=${'a'.repeat(4087)}`],
    ['너무 긴 app', `state=working:app=${'a'.repeat(33)}`],
  ])('버린다: %s', (_name, body) => expect(parseStatus(body)).toBeUndefined())

  test('답은 받을 수 있는 상태와 이유를 모두 알린다', () => {
    expect(STATUS_REPLY).toBe(
      '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\',
    )
  })
  ```
  `AgentStatus`: root가 `idle`일 때 `blocked:id=startup/update`가 오면 `blocked`, 그 `id`나 앞부분(`startup`)의 `clear`, 또는 같은 `id`의 `working`이 오면 `idle`로 돌아온다. `working:id=x`만 오면 상태가 없다. root `clear`와 `reset`은 모두 지운다. `saved`로 새로 만들어도 같은 동작을 한다. `id`는 256개까지만 든다.
- [x] **Step 2: 실패 확인** Run: `pnpm --filter @krill/daemon exec vitest run test/program-status.test.ts` Expected: 모듈이 없어 FAIL
- [x] **Step 3: 구현** orca `src/shared/program-status/protocol.ts`의 한도를 그대로 쓴다: 본문 4087, 키 16, `app` 32, `msg` 인코딩 2732·디코딩 2048, `title` 인코딩 256·디코딩 192바이트. `:`로 나눈 `key=value`이고, `app`은 `[A-Za-z0-9_.+-]+`다.
- [x] **Step 4: 통과 확인** 같은 명령, Expected: PASS
- [x] **Step 5: `NOTICE.md`에 가져온 파일, 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`, MIT, 줄인 점(하위 에이전트의 진행 상태·진행률 제외)을 적는다**
- [x] **Step 6: 커밋** `feat(daemon): 에이전트 상태 신호 해석`

---

### Task 3: 화면이 답하고 상태를 든다

**Files:**
- Modify: `packages/daemon/src/screen.ts`, `packages/daemon/src/protocol.ts`
- Test: `packages/daemon/test/screen-status.test.ts`

**Interfaces:**
- Consumes: Task 2의 `parseStatus`, `STATUS_REPLY`, `STATES`
- Produces:
  ```ts
  // protocol.ts. Session에 agent: AgentState.optional()을 더한다
  export const AgentState = z.object({
    state: z.enum(STATES), app: z.string().optional(), title: z.string().optional(), msg: z.string().optional(),
    /** 이 상태가 된 때(데몬 시각, ms). 글만 바뀌면 그대로다. */
    at: z.number(),
  })
  export type AgentState = z.infer<typeof AgentState>

  // screen.ts
  static from(saved, initial, status?: SavedStatus): Screen
  readonly status: AgentStatus
  /** 지금까지 쓴 것을 반영한 뒤 한 번, 그 뒤로 내용이 바뀔 때마다 부른다. */
  onAgent(listener: (agent: AgentState | undefined) => void): void
  ```

- [x] **Step 1: 실패하는 시험을 쓴다.** `osc = (body) => Buffer.from('\x1b]7501;' + body + '\x1b\\')`. 쓰기가 나중에 처리되므로 `await screen.snapshot()`으로 기다린다.
  - `지원한다는 답이 단말 종류 답보다 먼저 간다`: `answer`를 건 뒤 `ESC]7501;?ESC\ESC[c`를 쓰면 받은 답의 첫째가 `STATUS_REPLY`, 둘째가 `/^\x1b\[\?.*c$/`.
  - `되살린 기록의 질의에는 답하지 않는다`: 질의가 든 `output` 기록으로 `Screen.from`을 하고 `answer`를 걸면 답이 0개.
  - `보고가 바뀔 때만 알린다`: `working`을 두 번, `working:msg`를 한 번, `done`을 한 번 쓰면 첫 `undefined` 뒤로 세 번 부른다. `msg`만 바뀐 알림의 `at`은 앞과 같다.
  - `프롬프트, 전체 초기화, clear가 오면 지운다`: `test.each(['\x1b]133;A\x07', '\x1b]133;A;k=1\x1b\\', '\x1bc', clear])`에서 마지막 알림이 `undefined`. `ESC]133;B`와 `ESC]133;AB`는 지우지 않는다.
  - `저장한 상태에서 시작해 기록의 보고를 이어 반영한다`: `from({records: []}, size, saved)`의 첫 알림은 `saved`. 기록에 `done` 보고가 있으면 첫 알림이 `done`이고 중간 상태는 알리지 않는다.
  - `신호는 화면 글자로 남지 않는다`: `a` + 보고 + `b`를 쓰면 스냅샷이 `ab`만 쓴 화면과 같다.
- [x] **Step 2: 실패 확인** Run: `pnpm --filter @krill/daemon exec vitest run test/screen-status.test.ts` Expected: `onAgent`가 없어 FAIL
- [x] **Step 3: 구현** 생성자에서 `terminal.parser`에 OSC 7501, OSC 133, ESC `c` 처리기를 건다. 133과 `ESC c`는 `false`를 돌려줘 원래 처리도 되게 한다. 답은 `answer`가 저장한 함수로 처리기 안에서 바로 보낸다. `onAgent`는 `answer`와 같이 빈 쓰기 뒤에 등록한다.
- [x] **Step 4: 통과 확인** Run: `pnpm --filter @krill/daemon test` Expected: 전부 PASS
- [x] **Step 5: 커밋** `feat(daemon): 데몬 화면이 에이전트 상태를 읽고 답하기`

---

### Task 4: 세션에 싣기, 저장, 프롬프트 표시

**Files:**
- Modify: `packages/daemon/src/session-manager.ts`, `packages/daemon/src/shells.ts`
- Test: `packages/daemon/test/session-status.test.ts`, `packages/daemon/test/shells.test.ts`

**Interfaces:**
- Consumes: `Screen.from(…, status)`, `Screen.status.saved`, `Screen.onAgent`, `AgentState`
- Produces: `SessionInfo.agent?: AgentState`(목록과 `onChange`로 나간다), `SavedSession.status?: SavedStatus`(`info()`에서 `agent`로 바꾸고 `status`는 내보내지 않는다)

- [x] **Step 1: 실패하는 시험을 쓴다.** 터미널 안에서 시험용 `.mjs`를 `process.execPath`로 돌려 신호를 낸다. 맥과 Windows CI에서 모두 돈다.
  - `터미널 안의 프로그램이 답을 받고 보낸 상태가 목록에 나온다`: 프로그램이 질의를 보내 답을 받은 뒤에만 `state=blocked:app=claude-code:msg=…`를 보낸다. `manager.list()[0].agent`가 `{state: 'blocked', app: 'claude-code', msg: '승인'}`을 담는다.
  - `데몬을 강제로 끝냈다 켜도 상태가 이어진다`: `spawnDriver`로 `working`을 낸 뒤 `kill()`, 새 드라이버의 목록에서 `working`. 끊긴 동안 `done`을 낸 경우에는 `done`.
  - `셸이 끝나면 상태를 지운다`: `working` 뒤 `exit`하면 `alive: false`이고 `agent`가 없다.
  - `앞 버전 데몬은 저장한 상태를 내보내지 않는다`: `session.json`에 `status`는 있고 `agent`는 없다.
  - `신호를 쏟아도 목록은 초당 10번 안팎으로만 알린다`: 프로그램이 1초 동안 `working`과 `blocked`를 번갈아 쉬지 않고 보낼 때 `onChange` 횟수가 15 이하이고, 끝난 뒤 목록의 상태가 마지막 보고와 같다.
  - Windows에서만: `기본 셸은 에이전트가 강제로 꺼지면 상태를 지운다`: `shell` 없이 만든 터미널에서 프로그램이 `working`을 낸 뒤 `process.exit(1)`하면 `agent`가 없어진다.
  - Windows에서만: `꾸민 프롬프트와 $?를 그대로 둔다`: `prompt`를 `{ "나의$?> " }`로 바꾼 뒤 `pickShell`이 준 시작 명령을 실행한 PowerShell에서, 실패한 명령 뒤에는 `나의False>`, 성공한 명령 뒤에는 `나의True>`가 보인다.
  - `shells.test.ts`: PowerShell의 `-Command` 값이 UTF-8 설정으로 시작하고 `133;A`를 담으며 큰따옴표가 없다. `cmd`의 인수는 `['/k', 'chcp 65001>nul']` 그대로다.
- [x] **Step 2: 실패 확인** Run: `pnpm --filter @krill/daemon exec vitest run test/session-status.test.ts test/shells.test.ts` Expected: `agent`가 없어 FAIL
- [x] **Step 3: `session-manager.ts` 구현** `add`에서 `onAgent`를 건다. 바뀌면 `entry.saved.status`를 고치고 100ms 타이머 하나로 `update(entry)`를 부른다(이미 기다리면 새로 걸지 않는다). `exited`는 타이머와 `status`를 지운다. `remove`와 `destroy`는 타이머를 지운다. 저장 전에 멈춰도 기록에서 다시 읽으므로 잃지 않는다.
- [x] **Step 4: `shells.ts` 구현** UTF-8 설정 뒤에 다음을 `;`로 잇는다. 원래 프롬프트를 먼저 불러야 `$?`가 남는다. (최종 검토 뒤 입력 함수를 감싸는 방식으로 바꿨다. 설계 5절)
  ```powershell
  $function:global:KrillPrompt=$function:prompt;function global:prompt{$p=KrillPrompt;''+[char]27+']133;A'+[char]7+($p -join '')}
  ```
- [x] **Step 5: 통과 확인** Run: `pnpm --filter @krill/daemon test` Expected: 맥에서 전부 PASS. Windows 시험은 Task 7의 CI에서 확인한다.
- [x] **Step 6: 커밋** `feat(daemon): 세션에 에이전트 상태를 싣고 다시 시작해도 잇기`

---

### Task 5: 서버 목록과 알림

**Files:**
- Create: `packages/server/src/terminal-agents.ts`
- Modify: `packages/protocol/src/agent.ts`, `packages/server/src/agent-status.ts`, `packages/server/src/alerts.ts`, `packages/server/src/index.ts`
- Test: `packages/server/test/terminal-agents.test.ts`, `packages/server/test/agent-status.test.ts`, `packages/server/test/alerts.test.ts`, `packages/server/test/ws-daemon.test.ts`

**Interfaces:**
- Consumes: `Session.agent`, `TERMINAL_PREFIX`, `DaemonLinks.get(hostId)?.{state, sessions}`
- Produces:
  ```ts
  // AgentSummary에 더하는 선택 필드
  /** 터미널에서 도는 에이전트면 그 터미널. sessionId와 같다. */
  terminalId?: string
  /** 맡은 일을 마쳐 쉬는 중이다(터미널 에이전트만). */
  done?: true

  // terminal-agents.ts
  export function terminalAgents(hostId: string, sessions: Session[]): AgentSummary[]

  // AgentStatusWatcher
  // AgentStatusOptions에 terminals?: (hostId: string) => AgentSummary[]
  refresh(hostId: string): void
  ```

- [x] **Step 1: 실패하는 시험을 쓴다**
  - `terminalAgents`: 설계 5절 표의 다섯 상태가 `working→working`, `blocked→attention`, `error→attention`, `done→idle`(`done: true`), `idle→idle`(`done` 없음)이 된다. `agent`가 없거나 `alive: false`인 세션은 빠진다. `sessionId`와 `terminalId`는 `krill:<id>`, `claude-code→claude`, 그 밖의 `app`은 그대로, `app`이 없으면 `'agent'`다. 제목은 `agent.title ?? session.title`을 120자, `lastMessage`는 `msg`를 200자에서 자르고 `…`를 붙인다. `updatedAt`은 `at`, `worktreeId`는 없으면 `''`다.
  - `AgentStatusWatcher`: `터미널 에이전트를 채팅 세션과 합친다`, `orca가 끊겨도 터미널 에이전트는 남는다`(`hosts()`에도 그 기기가 있다), `바뀐 것이 없으면 refresh가 알리지 않는다`.
  - `Alerter`: 터미널 세션이 `working→attention`이면 `needsYou`, `working→idle(done)`이면 `workDone`, `working→idle`만이면 알림 없음. 채팅 세션의 `working→idle`은 지금처럼 `workDone`.
  - `ws-daemon.test.ts`: 가짜 데몬이 `agent`가 든 목록을 보내면 화면이 `agents.changed`를 받는다. 데몬 연결이 끊기면 그 항목이 빠지고, 같은 `attention`으로 다시 붙으면 알림이 또 나가지 않는다.
- [x] **Step 2: 실패 확인** Run: `pnpm --filter @krill/server exec vitest run test/terminal-agents.test.ts test/agent-status.test.ts test/alerts.test.ts test/ws-daemon.test.ts` Expected: 새 시험만 FAIL
- [x] **Step 3: 구현** `list`, `hosts`, `find`, `stop`이 내는 목록은 모두 합친 것이다. `index.ts`에서 데몬이 `connected`일 때만 세션을 넘기고, `daemons`의 `state`와 `sessions`에서 `refresh`를 부른다. `refresh`는 마지막으로 알린 터미널 목록과 JSON으로 비교한다. `Alerter`의 완료 조건은 `s.terminalId === undefined || s.done`을 더한다.
- [x] **Step 4: 통과 확인** Run: `pnpm --filter @krill/server test` Expected: 전부 PASS
- [x] **Step 5: 커밋** `feat(server): 데몬 터미널의 에이전트를 목록과 알림에 넣기`

---

### Task 6: 맥북과 폰 화면

**Files:**
- Modify: `apps/web/src/api/store.ts`, `apps/web/src/App.tsx`, `apps/web/src/mobile/SessionScreen.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`
- Test: `apps/web/test/terminal-agents.test.tsx`

**Interfaces:**
- Consumes: `AgentSummary.terminalId`
- Produces: `tabStatus(tab: Tab, agents: Record<string, AgentSummary[]>): AgentStatus | undefined`(`store.ts`). 나눈 탭은 `attention`, `working`, `idle` 순으로 앞선 것을 고른다.

- [x] **Step 1: 실패하는 시험을 쓴다.** `fake-client.ts`의 `summary({ sessionId: 'krill:s1', terminalId: 'krill:s1', … })`를 쓴다.
  - `Agents 패널에서 누르면 그 터미널 탭이 열린다`: 활성 탭이 `kind: 'terminal'`이고 pane의 `terminalId`가 `krill:s1`. 이미 열려 있으면 탭 수가 그대로다.
  - `터미널 탭에 상태 점이 보인다`: `[data-dot="attention"]`이 그 탭에 있다. 두 칸이 `working`과 `attention`이면 `attention`이다. 목록에서 빠지면 점이 없다.
  - `폰 워크트리에는 터미널 줄 하나만 보이고 점이 붙는다`: 같은 터미널이 세션 줄로 한 번 더 나오지 않는다. 위쪽 "도움 필요" 묶음에는 나오고, 누르면 터미널이 열린다.
  - `폰 세션 화면의 터미널 탭에도 점이 보인다`.
- [x] **Step 2: 실패 확인** Run: `pnpm --filter @krill/web exec vitest run test/terminal-agents.test.tsx` Expected: 채팅 탭이 열려 FAIL
- [x] **Step 3: 구현** `attachAgent`가 찾은 요약에 `terminalId`가 있으면 `attachTerminal(hostId, terminalId, title)`로 보낸다. `App.tsx`의 `agentStatus`와 `SessionScreen`의 `statusOf`는 `tabStatus`를 쓴다. `SpacesScreen`은 워크트리의 세션 목록에서 `terminalId`가 있는 것을 빼고, 터미널 줄 끝에 `StatusDot`을 붙인다.
- [x] **Step 4: 통과 확인** Run: `pnpm --filter @krill/web test` Expected: 전부 PASS
- [x] **Step 5: 커밋** `feat(web): 터미널에서 도는 에이전트의 상태와 열기`

---

### Task 7: 전체 검사와 실제 에이전트 확인

**Files:**
- Modify: `docs/analysis/37-agent-status.md`, `docs/analysis/README.md`

- [ ] **Step 1: 전체 검사** Run: `pnpm check` Expected: PASS
- [ ] **Step 2: 최종 검토를 받고 고친다**(실행 방식의 검토 절차)
- [ ] **Step 3: 사용자에게 푸시와 PR을 묻고, 허락받으면 Windows CI를 확인한다** Expected: `check`와 `windows` 모두 통과
- [ ] **Step 4: 사용자에게 맥북 앱 설치와 파일서버 데몬 업데이트를 묻는다.** 열린 터미널이 있으면 멈추고 묻는다. 로그인이 안 된 에이전트가 있으면 로그인을 부탁한다.
- [ ] **Step 5: 시험용 폴더에서 연 새 터미널로 설계 8절을 확인한다**
  1. Claude Code에 파일을 쓰게 해 `진행 중 → 확인 필요 → 진행 중 → 대기`와 알림 두 종류를 본다.
  2. Codex에 짧은 일을 시켜 `진행 중 → 대기`를 본다. 시작할 때 완료 알림이 오지 않는다.
  3. 작업 중에 데몬을 업데이트해 상태가 이어지는지 본다.
  4. 에이전트 프로세스만 PID와 명령을 확인해 끄고, 표시가 사라지는지 본다.
  5. 폰 화면 크기에서 목록, 점, 열기를 본다.
- [ ] **Step 6: 시험 터미널과 폴더를 정리하고 결과를 적어 커밋한다** `docs(analysis): 에이전트 상태 표시 결과`
