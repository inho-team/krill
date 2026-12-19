# B1b 에이전트 탭 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** krill 앱 안에서 각 기기 orca의 structured 에이전트 세션(native chat, Claude Code·Codex)을 시작·이어 보내기·승인·정지·모델 선택하고, 왼쪽 Agents 패널에서 기기별로 실행 중인 세션을 보고 붙는다.

**Architecture:** B1a 구조를 그대로 넓힌다. `packages/orca-client`에 `agent-session.ts`(호출·구독)와 `agent-items.ts`(orca 항목 → krill 항목 번역)를 더한다. `packages/server`에 기기마다 `agentSession.subscribeStatus`를 구독하는 `AgentStatusWatcher`와, 세션 구독을 화면 여럿이 나눠 보는 `AgentRelay`를 더한다. `packages/protocol`에 `agent.*` 메시지를 더한다. `apps/web`의 탭에 `kind: 'agent'`를 더하고 `AgentPane`(대화 목록·도구 카드·승인 카드·컴포저)과 Agents 패널을 만든다.

**Tech Stack:** B1a와 같다(새 의존성 없음).

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` 7절 B1(에이전트 부분), 6.1·6.3절. 화면 수치는 `docs/analysis/01-design-mockup.md` 4.0.3(Agents 탭), 4.2(에이전트), 4.5(+ 메뉴). orca API는 이 계획의 "orca API 요약"(클론 조사, 2026-12-19)과 `docs/analysis/10-b0-orca-connection.md` 4절.

## Global Constraints

- B1a 계획의 Global Constraints 전부(코드 규칙, 커밋 형식, 개인정보, orca 고정 커밋, 127.0.0.1, 모르는 응답은 오류로, 시안 수치, 프로세스 종료 규칙, 실사용 세션 보호).
- 웹 UI는 orca 항목 형식을 모른다. orca journal 항목 → krill `AgentItem` 번역은 `packages/orca-client`에만 둔다.
- 컴포저에서 실제로 동작하는 것: 보내기, 정지, 승인(`Allow`/`Deny`), 모델·추론 강도 선택. 첨부·음성·권한 버튼은 모양만(누르면 "다음 묶음" 안내)(설계 7절 B1).
- 왼쪽 Agents는 팀 개념 전까지 실행 중인 세션을 기기별로 묶는다(설계 7절 B1).
- 적합성 시험의 에이전트는 시험 워크트리에서만 만들고 끝나면 닫는다. 답이 짧게 끝나는 프롬프트만 쓴다(사용자 계정 토큰을 쓴다).
- client capability(최소): `agent-session.structured.v1`, `agent-session.structured.claude.v1`, `agent-session.structured.registered-agents.v1`, `agentSession.create.message.v1`, `agent-session.turn-item.v1`, `agent-session.commands-on-request.v1`. 호스트가 밝히지 않은 capability의 새 키는 보내지 않는다(호스트 params는 strict).

## orca API 요약(클론 2bff2a63 조사)

- 쓰기 메서드는 `envelope {sessionId, clientOperationId, expectedRuntimeFence, payloadFingerprint}`를 받는다. 지문은 `structuredAgentSessionPayloadFingerprint({method, sessionId, fields})`(fields = envelope를 뺀 나머지). 작업 id는 `createStructuredAgentSessionOperationId(randomUuid)`. fence는 마지막 snapshot·batch·쓰기 응답의 `fence`.
- 목록: `agentSession.subscribeStatus` 스트림 — `snapshot {sessions}`, `status {session}`, `removed {sessionIds}`, `end`. summary: `sessionId, workspaceId, agent, status('working'|'attention'|'idle'|null), latestPrompt, lastAssistantMessage?, model?, effort?, awaitsApproval?, conversationName?, updatedAt`.
- 생성: `agentSession.create` = `structuredAgentSessionCreateParams({sessionId, worktree:'id:<wt>', agent, firstMessage, options?, optionsMode?, randomUuid})`. 응답 `{sessionId, fence, page}`.
- 구독: `agentSession.subscribe {sessionId}` — `snapshot {page, fence}`, `batch {batch:{items, removedItemIds}, fence?, latestTurn?, working?, contextUsage?}`, `reset {page, fence}`, `end`. batch items는 현재 상태 전체이며 `itemId`의 큰 `revision`으로 바꿔 끼운다. 정리 `agentSession.unsubscribe`.
- 이어 보내기: `agentSession.send` = `structuredAgentSessionMessageSendMutation({sessionId, clientOperationId, expectedRuntimeFence, body})`.
- 정지: `agentSession.cancel`, fields `{}`(호스트 `agent-session.conversation-stop.v1`), 없으면 `{turnId: latestTurn.turn.turnId}`.
- 승인: `agentSession.respondToApproval`, fields `{itemId, expectedRevision, optionId}`, **지문 method는 `agentSession.respondTo:approval`**.
- 모델: `agentSession.options {sessionId}` → `{models:[{id,label,isDefault,defaultEffort?,efforts:[{value,label}]}], current:{model?,effort?}}`, 새 세션 전 `agentSession.modelCatalog {agent, worktree}`. 바꾸기 `agentSession.setOption`, fields `{key:'model'|'effort', value}`.
- 에이전트 목록: `agentSession.agents {}` → `{agents:[{agent}]}`.
- 닫기: `agentSession.close {sessionId}`(기록은 남음).
- 항목 body: `message`(role `user|assistant|reasoning|tool|system`, blocks `text|tool-call|tool-result|image-ref|…`), `tool-call {name,input,state,output?}`, `diff {path,patch}`, `approval {title,toolName,detail,options[{id,label,intent}],resolution{state}}`, `question`, `status {text,tone}`, `turn {turnId,state}`, orca 카드.
- 원시 터미널: 채팅 세션에는 PTY가 없다. orca는 provider 세션 id(`agentSession.history`의 `providerSession`)로 CLI 이어가기 터미널을 연다.

## Review Focus

- **승인 지문 method:** `respondToApproval`의 지문을 메서드 이름으로 계산하면 거절된다 → Task 1 `fingerprints approval with respondTo:approval`, Task 4 적합성 승인 거절.
- **batch 재적용:** 같은 itemId의 옛 revision이 뒤에 와도 덮어쓰지 않아야 한다(답이 되돌아가 보임) → Task 3 `keeps higher revision`.
- **모르는 항목 종류:** 새 orca 버전의 새 body kind가 오면 화면에서 사라지지 않고 "모르는 항목: <kind>"로 보여야 한다 → Task 1 `maps unknown body kind visibly`.
- **두 화면이 같은 세션:** 데스크톱 창 두 개(또는 나중의 폰)가 같은 세션을 보면 orca 구독은 하나, 늦게 온 화면은 현재 항목 전체를 받는다 → Task 3 `shares one orca subscription`.
- **오래된 호스트(1.4.295):** `subscribe-installs-host.v1`이 없는 호스트의 기존 세션에 붙을 때 항목이 안 오면 `agentSession.hold` 뒤 다시 구독한다 → Task 4 맥미니 기존 세션 붙기.

---

### Task 1: orca 연결기 — 에이전트 세션 호출·구독·항목 번역

**Files:**
- Modify: `packages/orca-client/src/orca.ts`, `src/orca-runtime.ts`(지문·작업 id·send 헬퍼 내보내기와 선언)
- Create: `packages/orca-client/src/agent-session.ts`, `src/agent-items.ts`
- Modify: `packages/orca-client/src/index.ts`
- Test: `packages/orca-client/test/agent-items.test.ts`, `test/agent-session.test.ts`

**Interfaces (Produces):**
- `AGENT_CLIENT_CAPABILITIES: readonly string[]`
- `listAgents(conn): Promise<string[]>`
- `subscribeAgentStatus(conn, sink: { onSnapshot(s: OrcaAgentSummary[]); onStatus(s: OrcaAgentSummary); onRemoved(ids: string[]); onEnd(why: TerminalEnd) }): Promise<{ close() }>`
- `openAgentStream(conn, sessionId, sink: { onPage(p: AgentPage); onBatch(b: AgentBatch); onEnd(why: TerminalEnd) }): Promise<{ close() }>` — `AgentPage = { items: AgentItem[]; fence: number; working: boolean; turnId?: string }`, `AgentBatch = { items: AgentItem[]; removed: string[]; fence?: number; working?: boolean; turnId?: string; contextPercent?: number }`
- `createAgentSession(conn, { worktreeId, agent, text, model?, effort? }): Promise<{ sessionId: string; fence: number }>`
- `sendAgentMessage(conn, sessionId, fence, text): Promise<{ fence: number }>`
- `stopAgent(conn, sessionId, fence, turnId?, hostCaps): Promise<void>`
- `respondApproval(conn, sessionId, fence, { itemId, revision, optionId }): Promise<void>`
- `agentOptions(conn, sessionId): Promise<AgentOptions>`, `agentModelCatalog(conn, agent, worktreeId): Promise<AgentModel[]>`, `setAgentOption(conn, sessionId, fence, key, value)`
- `closeAgentSession(conn, sessionId)`, `agentProviderSession(conn, sessionId): Promise<{ key: string; id: string } | undefined>`
- `mapAgentItem(raw: unknown): AgentItem`(krill 형식, protocol 타입), `mapAgentSummary(raw): OrcaAgentSummary`

- [ ] **Step 1: 시험** — `agent-items.test.ts`: `maps user and assistant text`(blocks text 이어 붙임), `maps reasoning`, `maps tool-call item and message tool block`(name·input 요약·state·output head), `maps approval with options and pending state`, `maps diff path`, `maps status and turn`, `maps unknown body kind visibly`(kind `'unknown'`, `label`에 원래 kind). `agent-session.test.ts`: `fingerprints approval with respondTo:approval`(가짜 callOrcaRaw로 받은 params의 지문이 `structuredAgentSessionPayloadFingerprint({method:'agentSession.respondTo:approval',…})`와 같음), `stop uses empty fields with conversation-stop capability`, `stop sends turnId without it`, `status stream maps snapshot/status/removed`, `agent stream ends on unknown frame with method name`.
- [ ] **Step 2: 실패 확인** — `pnpm --filter @krill/orca-client test` → 새 시험 실패.
- [ ] **Step 3: 구현** — 위 Interfaces. 호출은 `callOrca`/`callOrcaRaw`에 `capabilities: AGENT_CLIENT_CAPABILITIES`. 쓰기 응답 `{ok:false, refusal}`은 `OrcaRpcError(method, refusal.code, refusal.message)`. 구독은 `orca.subscribeRemoteRuntimeTransport(..., { clientCapabilities })`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `pnpm --filter @krill/orca-client typecheck` 통과.
- [ ] **Step 5: 커밋** — `feat(orca-client): 에이전트 세션 호출·구독과 항목 번역`

### Task 2: protocol — 에이전트 메시지

**Files:** Create `packages/protocol/src/agent.ts`; Modify `src/terminal.ts`(ClientMessage·ServerMessage를 합친다), `src/index.ts`; Test `packages/protocol/test/agent.test.ts`

**Interfaces (Produces):**
- `AgentItem = { id; revision; kind: 'user'|'assistant'|'reasoning'|'tool'|'approval'|'question'|'diff'|'status'|'turn'|'unknown'; text?; tool?: { name; input; state: 'running'|'completed'|'failed'; output? }; approval?: { title; detail?; options: { id; label; intent }[]; state: 'pending'|'resolved'; selected? }; label? }`
- `AgentSummary = { hostId; sessionId; worktreeId; agent; status: 'working'|'attention'|'idle'|'unknown'; title; lastMessage?; model?; effort?; updatedAt }`
- 화면 → 서버: `agent.create {reqId, hostId, worktreeId, agent, text, model?, effort?}`, `agent.attach {reqId, hostId, sessionId}`, `agent.detach`, `agent.send {hostId, sessionId, text}`, `agent.stop`, `agent.approve {hostId, sessionId, itemId, revision, optionId}`, `agent.options {reqId, hostId, sessionId?, agent?, worktreeId?}`, `agent.setOption {hostId, sessionId, key: 'model'|'effort', value}`, `agent.close`, `agent.terminal {reqId, hostId, sessionId}`(원시 터미널 열기)
- 서버 → 화면: `agents.changed {hostId, sessions: AgentSummary[]}`, `agent.created {reqId, hostId, sessionId}`, `agent.snapshot {hostId, sessionId, items, working, fence}`, `agent.items {hostId, sessionId, items, removed, working?, contextPercent?}`, `agent.ended {hostId, sessionId, reason}`, `agent.optionsResult {reqId, models: AgentModel[], current: {model?, effort?}}`, `agent.terminalOpened {reqId, hostId, terminalId}`

- [ ] **Step 1: 시험** `parses agent client messages`, `rejects send over 256k`.
- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과** — `pnpm --filter @krill/protocol test`.
- [ ] **Step 5: 커밋** — `feat(protocol): 에이전트 세션 메시지`

### Task 3: 서버 — 상태 감시와 에이전트 중계

**Files:** Create `packages/server/src/agent-status.ts`, `src/agent-relay.ts`; Modify `src/orca-deps.ts`, `src/ws.ts`, `src/index.ts`, `src/hosts-service.ts`(연결·끊김 이벤트); Test `test/agent-status.test.ts`, `test/agent-relay.test.ts`, `test/ws-agent.test.ts`

- `AgentStatusWatcher`: 기기가 connected가 되면 `subscribeAgentStatus`, 끊기면 닫는다. 세션 맵을 기기별로 들고 바뀔 때 `agents.changed`를 낸다. 새 화면이 붙으면 현재 목록을 보낸다. 스트림이 끝나면 5초 뒤 다시 구독(기기가 connected일 때만).
- `AgentRelay`: 세션마다 orca 구독 하나. 항목 맵(itemId → 가장 큰 revision), fence, working, turnId를 든다. 늦게 온 화면에는 `agent.snapshot`, 이후 `agent.items`. 마지막 화면이 떠나면 구독을 닫는다(gen 가드, B1a relay와 같은 방식). 쓰기(send·stop·approve·setOption)는 relay가 든 fence를 쓰고 응답 fence로 갱신한다.
- `agent.terminal`: `agentProviderSession`으로 provider id를 받아 그 세션의 워크트리에 터미널을 만들고 명령을 실행한다(claude: `claude --resume <id>`, codex: `codex resume <id>`). 다른 에이전트·id 없음이면 오류.

- [ ] **Step 1: 시험** `agent-status`: `publishes snapshot per host`, `applies status and removed`, `stops when host disconnects`. `agent-relay`: `shares one orca subscription`, `late viewer gets current items`, `keeps higher revision`, `applies removed`, `closes orca stream when last viewer leaves`, `send uses latest fence`. `ws-agent`: `agent.create replies created`, `agent.approve reaches orca`.
- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과** — `pnpm --filter @krill/server test`.
- [ ] **Step 5: 커밋** — `feat(server): 에이전트 상태 감시와 세션 중계`

### Task 4: 적합성 시험 — 실제 orca 에이전트(세 기기)

**Files:** Create `packages/orca-client/conformance/agent.conformance.test.ts`; Modify `conformance/scratch.ts`(시험 세션 정리)

시험 워크트리에서: `lists agents includes claude`, `creates claude session with first message and gets assistant text`(프롬프트 "Reply with exactly: OK"), `sends follow-up`(같은 형식), `stops a running turn`, `approval appears and deny resolves it`(프롬프트 "Use the Bash tool to run: echo krill-approval" — 기본 권한 모드에서 승인 카드가 오면 Deny optionId로 거절, 안 오면 이 기기 권한 설정 때문이라 기록하고 건너뜀), `options lists models`, `closes session`. 끝나면 만든 세션을 모두 닫는다.

- [ ] **Step 1** `KRILL_CONFORMANCE_HOST=<기기> pnpm --filter @krill/orca-client conformance`(기기 3대). 실패는 Task 1 번역을 고친다(RED→GREEN은 실제 응답 표본을 `test/fixtures/agent.ts`에 가짜 값으로 옮겨 단위 시험으로 고정).
- [ ] **Step 2: 커밋** — `test(orca-client): 에이전트 세션 적합성 시험`

### Task 5: 화면 — 에이전트 탭·Agents 패널·+ 메뉴

**Files:** Modify `apps/web/src/api/store.ts`, `src/api/client.ts`(변경 없음 예상), `src/App.tsx`, `src/terminal/NewTabMenu.tsx`, `src/chrome/Header.tsx`, `src/chrome/TabRow.tsx`(에이전트 탭 점 색), `src/i18n/en.ts`·`ko.ts`; Create `src/agent/AgentPane.tsx`, `src/agent/AgentItems.tsx`, `src/agent/Composer.tsx`, `src/agent/ModelMenu.tsx`, `src/chrome/AgentsPanel.tsx`; Test `test/store-agent.test.ts`, `test/agent-pane.test.tsx`, `test/agents-panel.test.tsx`

- 탭: `Tab = TerminalTab | { id; kind: 'agent'; hostId; sessionId; agent; title }`. 탭 점: attention → `#F2685E`, working → accent, 나머지 없음.
- store: `agents: Record<hostId, AgentSummary[]>`(agents.changed), `startAgent(ref, agent, text)`, `attachAgent(hostId, sessionId)`, `connectAgent(hostId, sessionId, sink)`(B1a connectPane처럼 재연결·다시 붙기), `sendAgent`, `stopAgent`, `approve`, `agentOptions`, `setAgentOption`, `openAgentTerminal`.
- AgentPane(4.2절): 대화 목록 max 760 가운데, 사용자 말풍선 오른쪽 r12 `var(--active)`, 답 아바타 24 r6 엔진 표식, 도구 카드(`Tool` mono 11 → 명령 mono 12 → 오른쪽 상태 `Done` green/`Running` muted/`Failed` redtext), 승인 카드(제목·detail mono·옵션 버튼 — allow 계열 accent, reject 계열 테두리), reasoning은 접힌 한 줄(`Thinking…`), status는 muted 한 줄, unknown은 `모르는 항목: <kind>`. 새 항목이 오면 맨 아래로 스크롤(사용자가 위로 올렸으면 유지).
- Composer(4.2절 컴포저): textarea 2줄, Enter 보내기(⇧Enter 줄바꿈, IME 조합 중 Enter 무시), 첨부·권한·음성 버튼은 "다음 묶음" 안내, 모델 버튼(표식·모델 label·effort label·⌄) → ModelMenu(모델 목록, 선택 모델의 effort 목록), 컨텍스트 링(contextPercent, 없으면 비움), working이면 정지 버튼, 아니면 보내기 버튼(↑).
- 새 세션 첫 화면: 탭을 먼저 열고 빈 대화 + 컴포저(플레이스홀더 `Ask <agent> anything`), 첫 보내기 때 `agent.create`.
- Agents 패널(4.0.3 Agents 탭 본문을 세션 목록으로): 기기 머리 행(접기·이름·세션 수), 세션 행(아바타 30 원 = 엔진 표식 색, 1행 제목 13/600 + 상태 배지 + 엔진 표식, 2행 마지막 메시지 12 말줄임, need면 redtext). 누르면 attachAgent. 개수는 패널 탭 `Agents N`.
- + 메뉴(4.5절): Start agent 묶음에 호스트가 가진 에이전트(claude → `Claude Code` C, codex → `Codex` X, gemini → `Gemini CLI` G; 고른 워크트리의 기기 `agentSession.agents` 결과 중 이 셋만), Attach 묶음에 attention·working 세션(최대 5, 점 색·힌트 `Needs you`/`In progress`).
- 헤더 `Needs you` 알약: attention 세션 수(0이면 숨김).
- 탭 문맥 메뉴(에이전트 탭): `Open in terminal`(agent.terminal), `Close session`(agent.close).

- [ ] **Step 1: 시험** store: `agents.changed fills agents per host`, `startAgent opens tab then creates on first send`, `connectAgent applies snapshot then items by revision`, `reattaches agent tab after websocket reconnect`, `approve sends option`. pane: `renders user bubble, assistant text, tool card, approval buttons`, `enter sends and shift-enter adds line`, `ignores enter while composing`, `shows stop while working`, `unknown item is visible`. panel: `groups sessions by host with badges`, `needs-you count in header`.
- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과** — `pnpm --filter @krill/web test`, `pnpm check`.
- [ ] **Step 5: 커밋** — `feat(web): 에이전트 탭, Agents 패널, + 메뉴의 에이전트`

### Task 6: 실사용 점검·e2e·결과 문서

**Files:** Create `apps/web/e2e/agent.spec.ts`, `docs/analysis/12-b1b-agent-tab.md`; Modify `apps/web/e2e/real-server.ts`(필요 시), `docs/analysis/README.md`

- e2e(실제 서버 + 기기 orca, 시험 워크트리): `starts claude and shows answer`, `follow-up appears`, `stop button stops`, `agents panel lists the session`, `open in terminal opens a terminal tab`. 끝나면 세션을 닫는다.
- 시안 비교(4.2절 컴포저 위치 x 324–1035, y 740–848, 말풍선·도구 카드 수치)를 Playwright로 잰다.
- `pnpm --filter @krill/desktop dist` 뒤 /Applications 재설치(실행 중이면 확인).
- 결과 문서: 기기별 적합성·e2e 결과, 버전 차이, 시안 비교, 남은 위험(B1c로), 내린 판단.

- [ ] **Step 1** `KRILL_E2E_HOST=<기기> pnpm --filter @krill/web e2e agent` 세 기기.
- [ ] **Step 2** 결과 문서·README.
- [ ] **Step 3: 커밋** — `docs(b1b): 에이전트 탭 실사용 점검 결과`, e2e는 `test(web): 에이전트 탭 e2e`
