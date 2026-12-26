# B1b agent tab implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inside the krill app, start structured agent sessions (native chat, Claude Code and Codex) of orca on each device, send follow-ups, approve, stop and choose models, and see and attach to running sessions per device in the Agents panel on the left.

**Architecture:** Extends the B1a structure as it is. `packages/orca-client` gains `agent-session.ts` (calls and subscriptions) and `agent-items.ts` (translating orca items → krill items). `packages/server` gains `AgentStatusWatcher`, which subscribes to `agentSession.subscribeStatus` per device, and `AgentRelay`, which lets several screens share a session subscription. `packages/protocol` gains `agent.*` messages. In `apps/web`, tabs gain `kind: 'agent'`, and `AgentPane` (conversation list, tool cards, approval cards, composer) and the Agents panel are built.

**Tech Stack:** Same as B1a (no new dependencies).

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` section 7 B1 (agent part), sections 6.1 and 6.3. Screen dimensions are in `docs/analysis/01-design-mockup.md` 4.0.3 (Agents tab), 4.2 (agent) and 4.5 (+ menu). The orca API is in "orca API summary" of this plan (clone survey, 2026-12-19) and section 4 of `docs/analysis/10-b0-orca-connection.md`.

## Global Constraints

- All Global Constraints of the B1a plan (code rules, commit format, personal data, pinned orca commit, 127.0.0.1, unknown responses as errors, mockup dimensions, process ending rules, protection of sessions in real use).
- The web UI does not know the orca item format. Translation of orca journal items → krill `AgentItem` lives only in `packages/orca-client`.
- What really works in the composer: send, stop, approval (`Allow`/`Deny`), choosing model and effort. The attachment, voice and permission buttons are only drawn (pressing them shows "next bundle") (design section 7 B1).
- Until there is a team concept, Agents on the left groups running sessions by device (design section 7 B1).
- Agents of the conformance tests are created only in the test worktree and closed at the end. Only prompts with short answers are used (they spend tokens of the user's account).
- client capabilities (minimum): `agent-session.structured.v1`, `agent-session.structured.claude.v1`, `agent-session.structured.registered-agents.v1`, `agentSession.create.message.v1`, `agent-session.turn-item.v1`, `agent-session.commands-on-request.v1`. New keys of a capability the host has not declared are not sent (host params are strict).

## orca API summary (survey of clone 2bff2a63)

- Write methods take `envelope {sessionId, clientOperationId, expectedRuntimeFence, payloadFingerprint}`. The fingerprint is `structuredAgentSessionPayloadFingerprint({method, sessionId, fields})` (fields = everything except the envelope). The operation id is `createStructuredAgentSessionOperationId(randomUuid)`. The fence is the `fence` of the last snapshot, batch or write response.
- List: the `agentSession.subscribeStatus` stream — `snapshot {sessions}`, `status {session}`, `removed {sessionIds}`, `end`. summary: `sessionId, workspaceId, agent, status('working'|'attention'|'idle'|null), latestPrompt, lastAssistantMessage?, model?, effort?, awaitsApproval?, conversationName?, updatedAt`.
- Create: `agentSession.create` = `structuredAgentSessionCreateParams({sessionId, worktree:'id:<wt>', agent, firstMessage, options?, optionsMode?, randomUuid})`. Response `{sessionId, fence, page}`.
- Subscribe: `agentSession.subscribe {sessionId}` — `snapshot {page, fence}`, `batch {batch:{items, removedItemIds}, fence?, latestTurn?, working?, contextUsage?}`, `reset {page, fence}`, `end`. batch items are the whole current state, replaced by the larger `revision` of an `itemId`. Clean up with `agentSession.unsubscribe`.
- Follow-up: `agentSession.send` = `structuredAgentSessionMessageSendMutation({sessionId, clientOperationId, expectedRuntimeFence, body})`.
- Stop: `agentSession.cancel`, fields `{}` (host `agent-session.conversation-stop.v1`), otherwise `{turnId: latestTurn.turn.turnId}`.
- Approve: `agentSession.respondToApproval`, fields `{itemId, expectedRevision, optionId}`, **the fingerprint method is `agentSession.respondTo:approval`**.
- Model: `agentSession.options {sessionId}` → `{models:[{id,label,isDefault,defaultEffort?,efforts:[{value,label}]}], current:{model?,effort?}}`; before a new session, `agentSession.modelCatalog {agent, worktree}`. Change with `agentSession.setOption`, fields `{key:'model'|'effort', value}`.
- Agent list: `agentSession.agents {}` → `{agents:[{agent}]}`.
- Close: `agentSession.close {sessionId}` (history stays).
- Item body: `message` (role `user|assistant|reasoning|tool|system`, blocks `text|tool-call|tool-result|image-ref|…`), `tool-call {name,input,state,output?}`, `diff {path,patch}`, `approval {title,toolName,detail,options[{id,label,intent}],resolution{state}}`, `question`, `status {text,tone}`, `turn {turnId,state}`, orca cards.
- Raw terminal: a chat session has no PTY. orca opens a terminal that continues the CLI with the provider session id (`providerSession` of `agentSession.history`).

## Review Focus

- **Approval fingerprint method:** computing the fingerprint of `respondToApproval` with the method name gets refused → Task 1 `fingerprints approval with respondTo:approval`, denying an approval in the Task 4 conformance test.
- **Reapplying a batch:** an old revision of the same itemId arriving later must not overwrite (the answer would appear to go backwards) → Task 3 `keeps higher revision`.
- **Unknown item kinds:** if a new body kind arrives from a new orca version, it must not disappear from the screen but show as "Unknown item: <kind>" → Task 1 `maps unknown body kind visibly`.
- **Two screens on the same session:** when two desktop windows (or a phone later) look at the same session, there is one orca subscription, and a screen that comes late receives all current items → Task 3 `shares one orca subscription`.
- **Old hosts (1.4.295):** when attaching to an existing session on a host without `subscribe-installs-host.v1`, if items do not arrive, subscribe again after `agentSession.hold` → attaching to an existing session on the remote Mac in Task 4.

---

### Task 1: orca connector — agent session calls, subscriptions, item translation

**Files:**
- Modify: `packages/orca-client/src/orca.ts`, `src/orca-runtime.ts` (export and declare the fingerprint, operation id and send helpers)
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
- `mapAgentItem(raw: unknown): AgentItem` (krill format, protocol type), `mapAgentSummary(raw): OrcaAgentSummary`

- [ ] **Step 1: Tests** — `agent-items.test.ts`: `maps user and assistant text` (blocks text joined), `maps reasoning`, `maps tool-call item and message tool block` (name, input summary, state, output head), `maps approval with options and pending state`, `maps diff path`, `maps status and turn`, `maps unknown body kind visibly` (kind `'unknown'`, the original kind in `label`). `agent-session.test.ts`: `fingerprints approval with respondTo:approval` (the fingerprint of params received through a fake callOrcaRaw equals `structuredAgentSessionPayloadFingerprint({method:'agentSession.respondTo:approval',…})`), `stop uses empty fields with conversation-stop capability`, `stop sends turnId without it`, `status stream maps snapshot/status/removed`, `agent stream ends on unknown frame with method name`.
- [ ] **Step 2: Confirm they fail** — `pnpm --filter @krill/orca-client test` → the new tests fail.
- [ ] **Step 3: Implement** — the Interfaces above. Calls pass `capabilities: AGENT_CLIENT_CAPABILITIES` to `callOrca`/`callOrcaRaw`. A write response `{ok:false, refusal}` becomes `OrcaRpcError(method, refusal.code, refusal.message)`. Subscriptions use `orca.subscribeRemoteRuntimeTransport(..., { clientCapabilities })`.
- [ ] **Step 4: Confirm they pass** — same command → PASS, `pnpm --filter @krill/orca-client typecheck` passes.
- [ ] **Step 5: Commit** — `feat(orca-client): agent session calls, subscriptions and item translation`

### Task 2: protocol — agent messages

**Files:** Create `packages/protocol/src/agent.ts`; Modify `src/terminal.ts` (merge ClientMessage and ServerMessage), `src/index.ts`; Test `packages/protocol/test/agent.test.ts`

**Interfaces (Produces):**
- `AgentItem = { id; revision; kind: 'user'|'assistant'|'reasoning'|'tool'|'approval'|'question'|'diff'|'status'|'turn'|'unknown'; text?; tool?: { name; input; state: 'running'|'completed'|'failed'; output? }; approval?: { title; detail?; options: { id; label; intent }[]; state: 'pending'|'resolved'; selected? }; label? }`
- `AgentSummary = { hostId; sessionId; worktreeId; agent; status: 'working'|'attention'|'idle'|'unknown'; title; lastMessage?; model?; effort?; updatedAt }`
- Screen → server: `agent.create {reqId, hostId, worktreeId, agent, text, model?, effort?}`, `agent.attach {reqId, hostId, sessionId}`, `agent.detach`, `agent.send {hostId, sessionId, text}`, `agent.stop`, `agent.approve {hostId, sessionId, itemId, revision, optionId}`, `agent.options {reqId, hostId, sessionId?, agent?, worktreeId?}`, `agent.setOption {hostId, sessionId, key: 'model'|'effort', value}`, `agent.close`, `agent.terminal {reqId, hostId, sessionId}` (open a raw terminal)
- Server → screen: `agents.changed {hostId, sessions: AgentSummary[]}`, `agent.created {reqId, hostId, sessionId}`, `agent.snapshot {hostId, sessionId, items, working, fence}`, `agent.items {hostId, sessionId, items, removed, working?, contextPercent?}`, `agent.ended {hostId, sessionId, reason}`, `agent.optionsResult {reqId, models: AgentModel[], current: {model?, effort?}}`, `agent.terminalOpened {reqId, hostId, terminalId}`

- [ ] **Step 1: Tests** `parses agent client messages`, `rejects send over 256k`.
- [ ] **Step 2: Confirm they fail → Step 3: Implement → Step 4: Pass** — `pnpm --filter @krill/protocol test`.
- [ ] **Step 5: Commit** — `feat(protocol): agent session messages`

### Task 3: server — status watching and agent relay

**Files:** Create `packages/server/src/agent-status.ts`, `src/agent-relay.ts`; Modify `src/orca-deps.ts`, `src/ws.ts`, `src/index.ts`, `src/hosts-service.ts` (connect and disconnect events); Test `test/agent-status.test.ts`, `test/agent-relay.test.ts`, `test/ws-agent.test.ts`

- `AgentStatusWatcher`: runs `subscribeAgentStatus` when a device becomes connected and closes it when it disconnects. It holds a session map per device and emits `agents.changed` when it changes. A newly attached screen is sent the current list. When a stream ends, it subscribes again after 5 seconds (only while the device is connected).
- `AgentRelay`: one orca subscription per session. It holds the item map (itemId → largest revision), fence, working and turnId. A screen that comes late gets `agent.snapshot`, then `agent.items`. When the last screen leaves, the subscription is closed (gen guard, the same way as the B1a relay). Writes (send, stop, approve, setOption) use the fence held by the relay and update it with the response fence.
- `agent.terminal`: gets the provider id with `agentProviderSession`, creates a terminal in the worktree of that session and runs the command (claude: `claude --resume <id>`, codex: `codex resume <id>`). Another agent or no id is an error.

- [ ] **Step 1: Tests** `agent-status`: `publishes snapshot per host`, `applies status and removed`, `stops when host disconnects`. `agent-relay`: `shares one orca subscription`, `late viewer gets current items`, `keeps higher revision`, `applies removed`, `closes orca stream when last viewer leaves`, `send uses latest fence`. `ws-agent`: `agent.create replies created`, `agent.approve reaches orca`.
- [ ] **Step 2: Confirm they fail → Step 3: Implement → Step 4: Pass** — `pnpm --filter @krill/server test`.
- [ ] **Step 5: Commit** — `feat(server): agent status watching and session relay`

### Task 4: conformance tests — real orca agents (three devices)

**Files:** Create `packages/orca-client/conformance/agent.conformance.test.ts`; Modify `conformance/scratch.ts` (cleaning up test sessions)

In the test worktree: `lists agents includes claude`, `creates claude session with first message and gets assistant text` (prompt "Reply with exactly: OK"), `sends follow-up` (same form), `stops a running turn`, `approval appears and deny resolves it` (prompt "Use the Bash tool to run: echo krill-approval" — if an approval card arrives in the default permission mode, refuse it with the Deny optionId; if not, it is because of the permission settings of this device, so record it and skip), `options lists models`, `closes session`. At the end, all created sessions are closed.

- [ ] **Step 1** `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance` (3 devices). On failure, fix the translation of Task 1 (RED→GREEN is pinned as a unit test by moving a sample of the real response to `test/fixtures/agent.ts` with fake values).
- [ ] **Step 2: Commit** — `test(orca-client): agent session conformance tests`

### Task 5: screen — agent tab, Agents panel, + menu

**Files:** Modify `apps/web/src/api/store.ts`, `src/api/client.ts` (no change expected), `src/App.tsx`, `src/terminal/NewTabMenu.tsx`, `src/chrome/Header.tsx`, `src/chrome/TabRow.tsx` (dot color of agent tabs), `src/i18n/en.ts` and `ko.ts`; Create `src/agent/AgentPane.tsx`, `src/agent/AgentItems.tsx`, `src/agent/Composer.tsx`, `src/agent/ModelMenu.tsx`, `src/chrome/AgentsPanel.tsx`; Test `test/store-agent.test.ts`, `test/agent-pane.test.tsx`, `test/agents-panel.test.tsx`

- Tab: `Tab = TerminalTab | { id; kind: 'agent'; hostId; sessionId; agent; title }`. Tab dot: attention → `#F2685E`, working → accent, none otherwise.
- store: `agents: Record<hostId, AgentSummary[]>` (agents.changed), `startAgent(ref, agent, text)`, `attachAgent(hostId, sessionId)`, `connectAgent(hostId, sessionId, sink)` (reconnects and reattaches like connectPane of B1a), `sendAgent`, `stopAgent`, `approve`, `agentOptions`, `setAgentOption`, `openAgentTerminal`.
- AgentPane (section 4.2): conversation list max 760 centered; user bubble on the right, r12 `var(--active)`; answer avatar 24 r6 with the engine mark; tool card (`Tool` mono 11 → command mono 12 → state on the right `Done` green/`Running` muted/`Failed` redtext); approval card (title, detail mono, option buttons — allow kinds accent, reject kinds outlined); reasoning is one collapsed line (`Thinking…`), status is one muted line, unknown is `Unknown item: <kind>`. When a new item arrives it scrolls to the bottom (stays put if the user has scrolled up).
- Composer (composer in section 4.2): textarea of 2 lines, Enter sends (⇧Enter for a line break, Enter during IME composition is ignored), the attachment, permission and voice buttons show "next bundle", the model button (mark, model label, effort label, ⌄) → ModelMenu (model list, effort list of the chosen model), a context ring (contextPercent, empty if none), a stop button while working and otherwise a send button (↑).
- First screen of a new session: the tab opens first with an empty conversation + composer (placeholder `Ask <agent> anything`), and `agent.create` goes out at the first send.
- Agents panel (the body of the Agents tab in 4.0.3 as a session list): device header row (collapse, name, number of sessions), session row (avatar 30 circle = engine mark color, line 1 title 13/600 + state badge + engine mark, line 2 last message 12 truncated, redtext if need). Pressing it runs attachAgent. The count is the panel tab `Agents N`.
- + menu (section 4.5): in the Start agent group, the agents the host has (claude → `Claude Code` C, codex → `Codex` X, gemini → `Gemini CLI` G; only these three from the `agentSession.agents` result of the selected worktree's device); in the Attach group, attention and working sessions (at most 5, dot color, hint `Needs you`/`In progress`).
- Header `Needs you` pill: number of attention sessions (hidden at 0).
- Tab context menu (agent tab): `Open in terminal` (agent.terminal), `Close session` (agent.close).

- [ ] **Step 1: Tests** store: `agents.changed fills agents per host`, `startAgent opens tab then creates on first send`, `connectAgent applies snapshot then items by revision`, `reattaches agent tab after websocket reconnect`, `approve sends option`. pane: `renders user bubble, assistant text, tool card, approval buttons`, `enter sends and shift-enter adds line`, `ignores enter while composing`, `shows stop while working`, `unknown item is visible`. panel: `groups sessions by host with badges`, `needs-you count in header`.
- [ ] **Step 2: Confirm they fail → Step 3: Implement → Step 4: Pass** — `pnpm --filter @krill/web test`, `pnpm check`.
- [ ] **Step 5: Commit** — `feat(web): agent tab, Agents panel, agents in the + menu`

### Task 6: real-use check, e2e, result document

**Files:** Create `apps/web/e2e/agent.spec.ts`, `docs/analysis/12-b1b-agent-tab.md`; Modify `apps/web/e2e/real-server.ts` (if needed), `docs/analysis/README.md`

- e2e (real server + orca on the device, test worktree): `starts claude and shows answer`, `follow-up appears`, `stop button stops`, `agents panel lists the session`, `open in terminal opens a terminal tab`. The session is closed at the end.
- Mockup comparison (composer position of section 4.2 x 324–1035, y 740–848, bubble and tool card dimensions) is measured with Playwright.
- Reinstall in /Applications after `pnpm --filter @krill/desktop dist` (check if it is running).
- Result document: conformance and e2e results per device, version differences, mockup comparison, remaining risks (to B1c), calls made.

- [ ] **Step 1** `KRILL_E2E_HOST=<device> pnpm --filter @krill/web e2e agent` on three devices.
- [ ] **Step 2** Result document and README.
- [ ] **Step 3: Commit** — `docs(b1b): results of the real-use check of the agent tab`; e2e as `test(web): agent tab e2e`
