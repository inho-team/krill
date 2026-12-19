# B7 워크플로우 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 팀·팀원마다 노드 그래프 워크플로우를 만들고 고치고, 켜 두면 티켓 사건·시간·손 실행으로 서버가 단계를 실제로 돌린다.

**Architecture:** 워크플로우와 실행 기록은 SQLite `docs`(kind `workflow`, `workflowRun`)에 둔다. 실행기(`WorkflowEngine`)는 서버에 있다. 티켓 사건과 에이전트 상태 구독(`AgentStatusWatcher`)을 듣고, 에이전트 단계는 팀원 세션에 프롬프트를 보낸 뒤 그 세션이 일을 마칠 때까지 기다린다. 화면은 WS `workflows.changed` 스냅샷으로 그래프와 실행 상태를 받는다. 데스크톱은 전체 화면 노드 편집기(시안 4.11·4.12)를, 모바일은 세로 단계 목록(시안 5.15·5.16)을 보여 준다.

**Tech Stack:** zod(protocol), Hono·node:sqlite(server), React 19(web), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(워크플로우는 krill 고유 상태), 시안 `docs/analysis/01-design-mockup.md` 4.11·4.12·5.15·5.16절.

## Global Constraints

- 웹 UI는 orca 형식을 모른다. 세션 만들기·보내기는 서버가 `OrcaDeps`로만 한다.
- 모르는 노드 종류나 잘못된 설정은 조용히 넘기지 않는다. 노드 id와 종류를 담은 오류로 실행을 실패시킨다.
- 시험은 실사용 orca 세션을 건드리지 않는다. 실기 e2e는 시험용 워크트리만 쓴다.
- 코드 주석·문서·커밋은 한국어. 커밋 전에 `pnpm check`.
- 개인 정보(토큰·기기 이름·사용자 이름)를 로그·캡처에 남기지 않는다.

## 결정(시안이 정하지 않은 것)

1. 워크플로우는 주인(팀 또는 팀원)마다 하나. 시안의 이름 드롭다운은 이름 바꾸기 입력으로 둔다.
2. 처음 열 때 저장된 것이 없으면 틀에서 만든다. 팀은 `team.workflow`(release → 시안 n1–n8 "Release pipeline", review → 티켓 리뷰 4단계, blank → Manual run 하나), 팀원은 시안 a1–a9 "Personal routine". 틀의 팀원 자리는 그 팀의 실제 팀원(앞에서부터)으로 채우고, 없으면 `assignee`.
3. 실행 가능한 노드:
   - Trigger: 티켓 만들어짐·상태 바뀜·담당 지정, Schedule(매일 HH:MM 또는 N분마다), Manual run.
   - Agent: 지정 팀원·티켓 담당·팀 리드(Assign·Request review·Lead distributes 모두 같은 실행).
   - Flow: Condition(티켓 태그·상태 비교 → yes/no), Parallel(통과), Loop(N번까지 again, 그 뒤 done), Wait(초).
   - Human: Human check(Approve/Reject), Ask with options(선택지마다 가지).
   - Action: Change ticket status, Phone alert(모든 화면 알림, 웹 푸시 묶음이 여기에 붙음), HTTP request(POST JSON, 10초).
   - Git commit·push, Create PR, Shell command는 지정 팀원(없으면 직전 에이전트 단계의 팀원)에게 고정 지시문으로 맡긴다. krill은 orca 위의 층이고 실제 일은 에이전트가 한다는 설계를 따른다.
4. 실행하지 못하는 노드: PR opened·review 트리거, Webhook 트리거. 팔레트에서 "준비 중"으로 끄고, 그런 노드가 든 워크플로우는 켜기·시험 실행을 거절한다(노드 id를 담은 400).
5. 합류 규칙: 들어오는 선이 둘 이상인 노드는, 이번 실행에서 아직 돌고 있거나 기다리는 앞 노드가 있으면 그 노드들이 끝날 때까지 미룬다. 되돌림 선(reject·again) 때문에 막히지 않는다.
6. 에이전트 단계 완료: 보낸 뒤 그 세션이 `working`을 한 번 보이고 `working`이 아니게 되면 끝. `attention`이면 단계는 `waiting`(Needs you). 제한 시간(기본 30분)을 넘기면 실패.
7. 서버가 다시 켜지면 돌던 실행은 `failed`("서버가 다시 시작돼 멈췄다")로 닫는다.
8. 실행 기록은 워크플로우마다 최근 20개.
9. 모바일은 단계 목록과 Test·On·Human 결정까지. `+ Add step`은 종류를 골라 마지막 단계 뒤에 붙인다. 자유 편집은 데스크톱.

## Review Focus

- 되돌림 선이 있는 그래프(Human check reject → 앞 에이전트)에서 실행이 끝없이 돌지 않는다: Loop가 없으면 사람이 Reject를 누를 때만 돈다. 노드 방문 100번을 넘으면 실패시킨다.
- 실행 중에 워크플로우를 고치거나 끄거나 지운다: 돌던 실행은 시작할 때의 그래프 사본으로 끝까지 가고, 지우면 실행을 `canceled`로 닫는다.
- 에이전트 단계의 팀원이 지워졌거나 기본 스페이스가 없다: 그 단계가 이유를 담아 실패한다.
- 같은 티켓 사건이 켜진 워크플로우 여럿에 맞는다: 각각 실행이 하나씩 생긴다. 실행이 바꾼 티켓 상태가 같은 워크플로우를 다시 트리거하지 않는다(실행 자신이 낸 사건은 건너뜀).
- 편집기에서 선을 자기 자신이나 이미 있는 선과 같게 잇는다: 무시한다.

---

### Task 1: protocol 워크플로우 타입·틀·순서

**Files:**
- Create: `packages/protocol/src/workflow.ts`, `packages/protocol/test/workflow.test.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/protocol/src/messages.ts`

**Interfaces:**
- Produces:
  - `NODE_KINDS`: 노드 종류 목록. 각 항목은 `{ kind, group: 'trigger'|'agent'|'flow'|'human'|'action', runnable: boolean }`. 종류 이름: `trigger.ticket`, `trigger.schedule`, `trigger.manual`, `trigger.pr`, `trigger.webhook`, `agent.assign`, `agent.review`, `agent.lead`, `flow.condition`, `flow.parallel`, `flow.loop`, `flow.wait`, `human.check`, `human.ask`, `action.git`, `action.pr`, `action.status`, `action.shell`, `action.notify`, `action.http`.
  - `WorkflowNode {id, kind, title, x, y, config: Record<string, unknown>}`, `WorkflowEdge {id, from, to, label?: string}`.
  - `Workflow {id, scope: 'team'|'member', ownerId, name, on, nodes, edges, updatedAt}`, `WorkflowInput`(zod, strict, 노드 ≤60·선 ≤120).
  - `RunStep = 'running'|'waiting'|'done'|'failed'|'skipped'`, `WorkflowRun {id, workflowId, trigger: string, ticketId: string|null, status: 'running'|'waiting'|'done'|'failed'|'canceled', steps: Record<nodeId, RunStep>, need?: {nodeId, options: string[], prompt}, error?: string, startedAt, endedAt?}`.
  - `WorkflowsSnapshot {workflows, runs}`, `WorkflowServerMessage 'workflows.changed'`와 `'workflow.notice' {text}`.
  - `workflowTemplate(scope, kind: TeamWorkflow|'routine', people: {id,name}[]): Pick<Workflow,'name'|'nodes'|'edges'>`.
  - `orderSteps(wf): WorkflowNode[]`: 트리거부터 너비 우선, 되돌림 선은 무시, 닿지 않는 노드는 끝에.
  - `unrunnable(wf): WorkflowNode[]`, `nodeSummary(node, names): string`(모바일 보조 문구).

- [ ] Step 1: 시험 — 틀 release는 노드 8개·트리거 1개, routine은 9개; `orderSteps`가 reject 선을 따라가지 않는다; `unrunnable`이 `trigger.pr`를 고른다; `WorkflowInput`이 모르는 kind를 거절한다.
- [ ] Step 2: `pnpm --filter @krill/protocol test` → 실패 확인.
- [ ] Step 3: 구현.
- [ ] Step 4: 통과 확인 후 커밋 `protocol(workflow): 워크플로우 타입·틀·단계 순서`.

### Task 2: 서버 워크플로우 저장·REST·WS

**Files:**
- Create: `packages/server/src/workflows.ts`, `packages/server/test/workflows.test.ts`
- Modify: `teams-routes.ts`, `http.ts`, `ws.ts`, `external.ts`, `index.ts`, `test/external.test.ts`

**Interfaces:**
- Produces: `WorkflowsService extends EventEmitter`. 메서드: `snapshot()`, `ensure(scope, ownerId)`(없으면 틀로 만들어 저장), `save(id, input)`, `setOn(id, on)`(실행 불가 노드가 있으면 `TeamBadInput`), `delete(id)`, `forOwner`, `addRun`/`updateRun`(최근 20개만 남김). 바뀔 때 `'workflows'` 이벤트.
- 팀·팀원이 지워지면 그 워크플로우도 지운다(`teams` `'memberDeleted'`, 새 `'teamDeleted'`).
- REST: `GET /api/v1/workflows`, `POST /api/v1/workflows/ensure {scope, ownerId}`, `PUT /api/v1/workflows/:id`, `POST /:id/on {on}`, `POST /:id/run`, `POST /api/v1/runs/:id/decide {option}`, `POST /api/v1/runs/:id/cancel`. 모두 스냅샷을 돌려준다.

- [ ] Step 1: 시험 — 틀 ensure 두 번이면 하나; 실행 불가 노드면 on 거절; 실행 기록 21개째에 가장 오래된 것이 빠짐; 팀 삭제 시 워크플로우 삭제; WS 접속 때 스냅샷.
- [ ] Step 2: 실패 확인. Step 3: 구현. Step 4: 통과·커밋 `server(workflow): 워크플로우 저장·REST·WS`.

### Task 3: 서버 실행기

**Files:**
- Create: `packages/server/src/workflow-engine.ts`, `packages/server/test/workflow-engine.test.ts`
- Modify: `tickets.ts`(사건 `'ticketEvent' {kind: 'created'|'status'|'assigned', ticket, by?: runId}`), `index.ts`

**Interfaces:**
- Consumes: Task 2 `WorkflowsService`, `TicketsService.patch(id, p, by?)`, `TeamsService.member/bindSession`, `OrcaDeps.createAgentSession`, `AgentRelay.send/setFence`, watcher `'agents'` 이벤트와 `find(hostId, sessionId)`.
- Produces: `WorkflowEngine` — `run(workflowId, trigger, ticketId?)`, `decide(runId, option)`, `cancel(runId)`, `tick(now)`(Schedule), `recover()`. 의존성은 생성자로 받아 시험에서 가짜로 바꾼다. 알림은 `'notice'` 이벤트.

- [ ] Step 1: 시험(가짜 에이전트·시계):
  - 티켓 상태가 progress로 바뀌면 그 조건의 켜진 워크플로우가 돈다.
  - 에이전트 단계는 working→done을 본 뒤 다음으로 간다.
  - Human check에서 `need`가 생기고, Reject면 reject 선으로 간다.
  - Parallel 뒤 합류 노드는 두 갈래가 다 끝나야 한 번 돈다.
  - action.status가 바꾼 사건은 자기 실행을 다시 부르지 않는다.
  - 기본 스페이스 없으면 실패 이유를 남긴다.
  - 방문 100번을 넘으면 실패한다.
  - recover가 running을 failed로 닫는다.
  - Schedule 매일 09:00은 그 분에 한 번만 돈다.
- [ ] Step 2: 실패 확인. Step 3: 구현. Step 4: 통과·커밋 `server(workflow): 워크플로우 실행기`.

### Task 4: 웹 store·client·mock

**Files:** `apps/web/src/api/client.ts`, `store.ts`, `mock.ts`, `apps/web/test/fake-client.ts`, `apps/web/test/store-workflows.test.ts`

**Interfaces:**
- Produces: store `workflows`, `runs`, `ensureWorkflow(scope, ownerId): Promise<string|undefined>`, `saveWorkflow`, `setWorkflowOn`, `runWorkflow`, `decideRun`, `cancelRun`, `editor: {workflowId} | null`, `openWorkflow(scope, ownerId)`, `closeWorkflow()`. 알림 `workflow.notice`는 Notices로 띄운다.
- mock: 시안의 Release pipeline·Personal routine과 실행 하나(시안 배지 상태).

- [ ] Step 1: 시험 — 스냅샷 적용, openWorkflow가 ensure 뒤 editor를 연다, notice가 알림이 된다.
- [ ] Step 2–4: 실패 확인, 구현, 통과·커밋 `web(workflow): 워크플로우 store·client·mock`.

### Task 5: 데스크톱 편집기

**Files:** Create `apps/web/src/workflow/{WorkflowEditor.tsx, Canvas.tsx, Palette.tsx, Properties.tsx, RunsBar.tsx, kinds.tsx}`, test `apps/web/test/workflow-editor.test.tsx`. Modify `App.tsx`, `AgentsPanel.tsx`, `MemberDialog.tsx`, `TeamDialog.tsx`, i18n.

- 시안 4.11 수치(오버레이 z 46, 팔레트 210, 속성 300, 노드 200×64, 무대 830×600 이상 스크롤).
- 팔레트 끌어다 놓기 또는 클릭으로 추가. 노드 끌어 옮기기, 출력 포트에서 입력 포트로 끌어 잇기, Delete로 지우기, 선 클릭 후 Delete.
- 속성 패널은 종류별 필드. 변수 칩 `{{ticket.key}}`·`{{ticket.title}}`·`{{ticket.body}}`.
- 위 막대: 닫기, Teams/Agent 범위, 주인 고르기, 이름, On, Test run, Save(고친 것이 있을 때만).
- 아래 Recent runs 막대: 실행 목록, 고른 실행의 노드 배지, 기다리는 Human 결정 버튼, 취소.
- 팀·팀원 워크플로우 버튼, Edit workflow, 팀 대화상자 "Create and edit workflow"를 켠다.

- [ ] Step 1: 시험 — 팀 버튼이 편집기를 연다; 팔레트 클릭으로 노드가 늘고 Save가 PUT을 부른다; 실행 불가 노드가 있으면 On이 꺼져 있고 이유를 보인다; Human 결정 버튼이 decide를 부른다.
- [ ] Step 2–4: 실패 확인, 구현, 통과·커밋 `web(workflow): 데스크톱 워크플로우 편집기`.

### Task 6: 모바일 단계 목록

**Files:** Create `apps/web/src/mobile/WorkflowScreen.tsx`, test `apps/web/test/mobile-workflow.test.tsx`. Modify `TeamsScreen.tsx`, `MobileApp.tsx`.

- 시안 5.15 수치. Teams 화면 팀 머리 `Workflow` 버튼을 켠다. 팀원 시트에서 Agent 워크플로우.
- Test, On 전환, 기다리는 Human 결정, `+ Add step`(종류 시트).

- [ ] Step 1: 시험 — 단계 순서가 orderSteps를 따른다; Test가 run을 부른다; Add step이 마지막 뒤에 잇는다.
- [ ] Step 2–4: 실패 확인, 구현, 통과·커밋 `web(workflow): 모바일 워크플로우 단계 목록`.

### Task 7: e2e·결과 문서

**Files:** `apps/web/e2e/workflows-mock.spec.ts`, `apps/web/e2e/workflows.spec.ts`, `docs/analysis/18-b7-workflows.md`, `docs/analysis/README.md`

- mock: 편집기 열기·노드 추가·저장, 모바일 목록.
- 실기(MacBook): 팀원 하나·팀 기본 스페이스(시험 워크트리)·워크플로우 [ticket status → progress] → [agent "Reply with exactly PONG"] → [action.status review]. 티켓을 In progress로 옮기면 실행이 done이 되고 티켓이 Review로 간다. 정리.

- [ ] 실행, 문서, 커밋 `docs(b7): 워크플로우 결과와 e2e`.
