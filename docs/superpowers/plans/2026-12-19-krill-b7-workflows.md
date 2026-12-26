# B7 workflow implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create and edit a node graph workflow per team and member, and when it is on, have the server really run the steps on ticket events, time or a manual run.

**Architecture:** Workflows and run records are kept in SQLite `docs` (kind `workflow`, `workflowRun`). The runner (`WorkflowEngine`) is on the server. It listens to ticket events and the agent status subscription (`AgentStatusWatcher`), and an agent step sends a prompt to the member's session and waits until that session finishes the work. The screen receives graphs and run state through WS `workflows.changed` snapshots. The desktop shows a full-screen node editor (mockup 4.11 and 4.12), and mobile a vertical step list (mockup 5.15 and 5.16).

**Tech Stack:** zod(protocol), Hono·node:sqlite(server), React 19(web), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (workflows are krill's own state), mockup `docs/analysis/01-design-mockup.md` sections 4.11, 4.12, 5.15 and 5.16.

## Global Constraints

- The web UI does not know orca formats. Creating and sending to sessions is done only by the server through `OrcaDeps`.
- Unknown node kinds or wrong settings are not passed over silently. The run fails with an error holding the node id and kind.
- Tests do not touch orca sessions in real use. The real-device e2e uses only test worktrees.
- Code comments, documents and commits in Korean. `pnpm check` before committing.
- Personal data (tokens, device names, user names) is not left in logs or captures.

## Decisions (what the mockup does not settle)

1. One workflow per owner (team or member). The name dropdown of the mockup is kept as a rename input.
2. If nothing is stored when first opened, it is made from a template. For a team, `team.workflow` (release → mockup n1–n8 "Release pipeline", review → 4 ticket review steps, blank → one Manual run); for a member, mockup a1–a9 "Personal routine". Member slots of the template are filled with real members of that team (from the front), and `assignee` if there are none.
3. Nodes that can run:
   - Trigger: ticket created, state changed, assignee set, Schedule (every day at HH:MM or every N minutes), Manual run.
   - Agent: a chosen member, the ticket's assignee, the team lead (Assign, Request review and Lead distributes all run the same way).
   - Flow: Condition (compares ticket tag and state → yes/no), Parallel (passes through), Loop (again up to N times, then done), Wait (seconds).
   - Human: Human check (Approve/Reject), Ask with options (a branch per option).
   - Action: Change ticket status, Phone alert (a notice on every screen; the web push bundle attaches here), HTTP request (POST JSON, 10 seconds).
   - Git commit and push, Create PR and Shell command are handed to a chosen member (or the member of the previous agent step) with fixed instructions. This follows the design that krill is a layer above orca and agents do the actual work.
4. Nodes that cannot run: the PR opened and review triggers, the Webhook trigger. They are off in the palette as "Coming soon", and turning on or test-running a workflow with such a node is refused (400 with the node id).
5. Joining rule: a node with two or more incoming lines is deferred until the preceding nodes that are still running or waiting in this run finish. Back lines (reject, again) do not block it.
6. Completion of an agent step: it ends when, after sending, the session has shown `working` once and is then no longer `working`. On `attention` the step is `waiting` (Needs you). Exceeding the time limit (default 30 minutes) is a failure.
7. When the server starts again, runs that were in progress are closed as `failed` ("stopped because the server restarted").
8. The latest 20 run records per workflow.
9. Mobile goes as far as the step list and Test, On and Human decisions. `+ Add step` lets you choose a kind and attaches it after the last step. Free editing is on the desktop.

## Review Focus

- In a graph with a back line (Human check reject → earlier agent), a run does not go on forever: without a Loop it goes around only when a person presses Reject. Over 100 node visits it fails.
- A workflow is edited, turned off or deleted during a run: the run in progress goes to the end with a copy of the graph from when it started, and on deletion the run is closed as `canceled`.
- The member of an agent step was deleted or there is no default space: that step fails with the reason.
- The same ticket event matches several workflows that are on: one run is created for each. A ticket state changed by a run does not trigger the same workflow again (events raised by the run itself are skipped).
- In the editor, connecting a line to itself or the same as an existing line: ignored.

---

### Task 1: protocol workflow types, templates, order

**Files:**
- Create: `packages/protocol/src/workflow.ts`, `packages/protocol/test/workflow.test.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/protocol/src/messages.ts`

**Interfaces:**
- Produces:
  - `NODE_KINDS`: list of node kinds. Each entry is `{ kind, group: 'trigger'|'agent'|'flow'|'human'|'action', runnable: boolean }`. Kind names: `trigger.ticket`, `trigger.schedule`, `trigger.manual`, `trigger.pr`, `trigger.webhook`, `agent.assign`, `agent.review`, `agent.lead`, `flow.condition`, `flow.parallel`, `flow.loop`, `flow.wait`, `human.check`, `human.ask`, `action.git`, `action.pr`, `action.status`, `action.shell`, `action.notify`, `action.http`.
  - `WorkflowNode {id, kind, title, x, y, config: Record<string, unknown>}`, `WorkflowEdge {id, from, to, label?: string}`.
  - `Workflow {id, scope: 'team'|'member', ownerId, name, on, nodes, edges, updatedAt}`, `WorkflowInput` (zod, strict, nodes ≤60, lines ≤120).
  - `RunStep = 'running'|'waiting'|'done'|'failed'|'skipped'`, `WorkflowRun {id, workflowId, trigger: string, ticketId: string|null, status: 'running'|'waiting'|'done'|'failed'|'canceled', steps: Record<nodeId, RunStep>, need?: {nodeId, options: string[], prompt}, error?: string, startedAt, endedAt?}`.
  - `WorkflowsSnapshot {workflows, runs}`, `WorkflowServerMessage 'workflows.changed'` and `'workflow.notice' {text}`.
  - `workflowTemplate(scope, kind: TeamWorkflow|'routine', people: {id,name}[]): Pick<Workflow,'name'|'nodes'|'edges'>`.
  - `orderSteps(wf): WorkflowNode[]`: breadth first from the trigger, back lines ignored, unreachable nodes at the end.
  - `unrunnable(wf): WorkflowNode[]`, `nodeSummary(node, names): string` (secondary text on mobile).

- [ ] Step 1: tests — the release template has 8 nodes and 1 trigger, routine has 9; `orderSteps` does not follow the reject line; `unrunnable` picks `trigger.pr`; `WorkflowInput` refuses an unknown kind.
- [ ] Step 2: `pnpm --filter @krill/protocol test` → confirm it fails.
- [ ] Step 3: implement.
- [ ] Step 4: confirm it passes, then commit `protocol(workflow): workflow types, templates and step order`.

### Task 2: server workflow storage, REST, WS

**Files:**
- Create: `packages/server/src/workflows.ts`, `packages/server/test/workflows.test.ts`
- Modify: `teams-routes.ts`, `http.ts`, `ws.ts`, `external.ts`, `index.ts`, `test/external.test.ts`

**Interfaces:**
- Produces: `WorkflowsService extends EventEmitter`. Methods: `snapshot()`, `ensure(scope, ownerId)` (makes and stores one from a template if missing), `save(id, input)`, `setOn(id, on)` (`TeamBadInput` if there are nodes that cannot run), `delete(id)`, `forOwner`, `addRun`/`updateRun` (only the latest 20 kept). A `'workflows'` event on change.
- When a team or member is deleted, its workflow is deleted too (`teams` `'memberDeleted'`, new `'teamDeleted'`).
- REST: `GET /api/v1/workflows`, `POST /api/v1/workflows/ensure {scope, ownerId}`, `PUT /api/v1/workflows/:id`, `POST /:id/on {on}`, `POST /:id/run`, `POST /api/v1/runs/:id/decide {option}`, `POST /api/v1/runs/:id/cancel`. All return a snapshot.

- [ ] Step 1: tests — ensuring a template twice gives one; on is refused with nodes that cannot run; at the 21st run record the oldest drops out; the workflow is deleted when its team is deleted; a snapshot when a WS connects.
- [ ] Step 2: confirm failure. Step 3: implement. Step 4: pass and commit `server(workflow): workflow storage, REST and WS`.

### Task 3: server runner

**Files:**
- Create: `packages/server/src/workflow-engine.ts`, `packages/server/test/workflow-engine.test.ts`
- Modify: `tickets.ts` (event `'ticketEvent' {kind: 'created'|'status'|'assigned', ticket, by?: runId}`), `index.ts`

**Interfaces:**
- Consumes: `WorkflowsService` of Task 2, `TicketsService.patch(id, p, by?)`, `TeamsService.member/bindSession`, `OrcaDeps.createAgentSession`, `AgentRelay.send/setFence`, the watcher `'agents'` event and `find(hostId, sessionId)`.
- Produces: `WorkflowEngine` — `run(workflowId, trigger, ticketId?)`, `decide(runId, option)`, `cancel(runId)`, `tick(now)` (Schedule), `recover()`. Dependencies are taken in the constructor and replaced with fakes in tests. Notices are the `'notice'` event.

- [ ] Step 1: tests (fake agents and clock):
  - When a ticket's state changes to progress, the workflow that is on with that condition runs.
  - An agent step goes on after seeing working→done.
  - `need` appears at a Human check, and on Reject it follows the reject line.
  - The joining node after Parallel runs once, only when both branches have finished.
  - An event changed by action.status does not call its own run again.
  - Without a default space, the reason for failure is left.
  - Over 100 visits it fails.
  - recover closes running as failed.
  - Schedule every day at 09:00 runs only once in that minute.
- [ ] Step 2: confirm failure. Step 3: implement. Step 4: pass and commit `server(workflow): workflow runner`.

### Task 4: web store, client, mock

**Files:** `apps/web/src/api/client.ts`, `store.ts`, `mock.ts`, `apps/web/test/fake-client.ts`, `apps/web/test/store-workflows.test.ts`

**Interfaces:**
- Produces: store `workflows`, `runs`, `ensureWorkflow(scope, ownerId): Promise<string|undefined>`, `saveWorkflow`, `setWorkflowOn`, `runWorkflow`, `decideRun`, `cancelRun`, `editor: {workflowId} | null`, `openWorkflow(scope, ownerId)`, `closeWorkflow()`. The notice `workflow.notice` is shown through Notices.
- mock: the mockup's Release pipeline and Personal routine and one run (mockup badge state).

- [ ] Step 1: tests — snapshot applied, openWorkflow opens the editor after ensure, a notice becomes an alert.
- [ ] Step 2–4: confirm failure, implement, pass and commit `web(workflow): workflow store, client and mock`.

### Task 5: desktop editor

**Files:** Create `apps/web/src/workflow/{WorkflowEditor.tsx, Canvas.tsx, Palette.tsx, Properties.tsx, RunsBar.tsx, kinds.tsx}`, test `apps/web/test/workflow-editor.test.tsx`. Modify `App.tsx`, `AgentsPanel.tsx`, `MemberDialog.tsx`, `TeamDialog.tsx`, i18n.

- Dimensions of mockup 4.11 (overlay z 46, palette 210, properties 300, node 200×64, stage 830×600 or more with scrolling).
- Adding by dragging from the palette or clicking. Moving nodes by dragging, connecting by dragging from an output port to an input port, deleting with Delete, clicking a line and then Delete.
- The properties panel has fields per kind. Variable chips `{{ticket.key}}`, `{{ticket.title}}`, `{{ticket.body}}`.
- Top bar: close, Teams/Agent scope, choosing the owner, name, On, Test run, Save (only when something was edited).
- The Recent runs bar at the bottom: run list, node badges of the selected run, buttons for waiting Human decisions, cancel.
- Turns on the team and member workflow buttons, Edit workflow, and "Create and edit workflow" in the team dialog.

- [ ] Step 1: tests — the team button opens the editor; clicking the palette adds a node and Save calls PUT; with nodes that cannot run, On is off and shows the reason; the Human decision button calls decide.
- [ ] Step 2–4: confirm failure, implement, pass and commit `web(workflow): desktop workflow editor`.

### Task 6: mobile step list

**Files:** Create `apps/web/src/mobile/WorkflowScreen.tsx`, test `apps/web/test/mobile-workflow.test.tsx`. Modify `TeamsScreen.tsx`, `MobileApp.tsx`.

- Dimensions of mockup 5.15. Turns on the `Workflow` button in the team header of the Teams screen. The Agent workflow from the member sheet.
- Test, the On switch, waiting Human decisions, `+ Add step` (kind sheet).

- [ ] Step 1: tests — the step order follows orderSteps; Test calls run; Add step connects after the last one.
- [ ] Step 2–4: confirm failure, implement, pass and commit `web(workflow): mobile workflow step list`.

### Task 7: e2e and result document

**Files:** `apps/web/e2e/workflows-mock.spec.ts`, `apps/web/e2e/workflows.spec.ts`, `docs/analysis/18-b7-workflows.md`, `docs/analysis/README.md`

- mock: opening the editor, adding a node, saving, mobile list.
- Real device (local Mac): one member, the team's default space (test worktree), the workflow [ticket status → progress] → [agent "Reply with exactly PONG"] → [action.status review]. Moving a ticket to In progress makes the run done and the ticket goes to Review. Clean up.

- [ ] Run, document, commit `docs(b7): workflow results and e2e`.
