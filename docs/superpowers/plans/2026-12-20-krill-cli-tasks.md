# krill commands and skills stage 5 (handing out work) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent hands work to other agents with `krill task` and the `krill-team` skill, and gets news in its own chat once when it ends.

**Architecture:** Creating worktrees is added to the orca connector. The server stores tasks in the `docs` table (`task`). `CliTasks` handles the commands, and `TaskWatch` decides the task state from the agent status and the last answer and sends the news. Sending text and finding targets use `CliMessages` and `CliLookup` from stage 3.

**Tech Stack:** TypeScript, Hono, zod, SQLite (docs of `store.ts`), `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-krill-cli-tasks-design.md`

## Global Constraints

- Work in a separate worktree and the branch `c7-cli-tasks`. Do not change the branch of the shared checkout.
- Add no new runtime dependencies. Only `packages/orca-client` knows orca response shapes.
- New routes are attached only to `/cli/v1`. They are not on the phone or the external port.
- Do not send to sessions in real use. Tests use only test worktrees and sessions created in them, and print targets before deleting.
- Bodies, answers and tokens are not left in logs or errors.
- A task ID is `tk_<request ID>` and a session ID is `krill-<request ID>`.
- One chat can have 4 pieces of work handed out at the same time. Stopped without a mark means 30 seconds. `wait` is 60 seconds by default, 600 at most.
- Code comments, command output, errors and documents in Korean. Skill bodies and `description` in English.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## Review Focus

- The device connection drops and the list is empty → it is not changed to session closed but shows as `could not check` (Task 4).
- Right after follow-up work is handed over, `krill: 끝냄` (= done) of the previous turn is still the last answer → it does not report that the new work ended (Task 4).
- The response to sending news is lost, or the app goes off at that moment → it is sent again with the same request ID and arrives only once (Task 4).
- `task wait` is cut midway (time limit of the agent's shell) → the news does not disappear but comes to the chat (Task 5).
- `--new` in a worktree with uncommitted changes or without a branch (detached) → it tells which changes are missing, and requires `--base` if there is no branch (Task 3).

## File structure

| File | Responsibility |
| --- | --- |
| `packages/orca-client/src/worktree-create.ts` | Creating worktrees and checking the record of creation |
| `packages/protocol/src/cli-task.ts` | Types exchanged by the command and the server |
| `packages/server/src/task-text.ts` | First text, follow-up text, news text, reading result marks (pure functions) |
| `packages/server/src/task-store.ts` | Shape of a stored task, reading and writing |
| `packages/server/src/task-watch.ts` | Deciding states, sending news, waiting commands |
| `packages/server/src/cli-tasks.ts` | `start·list·show·wait·send·drop` and limits |
| `packages/cli/src/tasks.ts` | Command arguments and output |
| `packages/cli/src/skills/krill-team.md`, `packages/cli/stubs/krill-team/SKILL.md` | Skill |

---

### Task 1: Connector — creating worktrees and checking the premises

The three things the design said to check in the first task are checked here. **If even one does not work, stop and decide again with the user.**

**Files:**
- Create: `packages/orca-client/src/worktree-create.ts`, `packages/orca-client/test/worktree-create.test.ts`, `packages/orca-client/conformance/cli-tasks.conformance.test.ts`
- Modify: `packages/orca-client/src/agent-session.ts`, `packages/orca-client/src/index.ts`, `packages/server/src/orca-deps.ts`, `packages/server/test/fake-orca.ts`

**Interfaces — Produces:**

```ts
export type NewWorktree = {
  id: string
  branch: string // name without refs/heads/
  path: string
  /** Setup script. skipped: orca skipped it because the content is not approved, or could not start it. */
  setup: 'none' | 'started' | 'skipped'
  /** Branched from a different base than requested. */
  baseChanged: boolean
}
/** With replay it only checks the record. Without a record, OrcaRpcError (code 'retry_not_replayable'). SendOutcomeUnknown if it is not known whether it was handled. */
export function createWorktree(
  conn: OrcaConnection,
  a: { repoId: string; name: string; baseBranch: string; requestId: string; replay: boolean },
): Promise<NewWorktree>
// Adds model?: string to the arguments of createEmptyAgentSession.
```

`worktree.create` is sent `repo: id:<repoId>`, `name`, `baseBranch`, `clientMutationId: requestId`, and `clientMutationReplayOnly: true` only for replay. `setupDecision` is not sent (it follows the repository settings). The time limit is 200 seconds. orca may change the name, so the values of the result are used. `setup` is decided from `setupReceipt.state` of the result (`running` → `started`, `spawn_failed` or `skipped` → `skipped`, `not_configured` or missing → `none`), and is `skipped` if there is `setupTrustMismatch`. `baseChanged` is whether `baseFallback` is present. `model` is sent the same way as in `createAgentSession` (`optionsMode: 'replace-model-selection'`).

- [ ] **Step 1: Failing tests** (`worktree-create.test.ts`, using the fake connection of the existing `agent-messages.test.ts`)
  - `values sent`: the first request has no `clientMutationReplayOnly`, and with `replay: true` it is `true`. Neither has `setupDecision`.
  - `translating the result`: the four cases of `setup` above, `setupTrustMismatch` and `baseFallback`. The branch is `refs/heads/fix-login` → `fix-login`.
  - `errors`: `retry_not_replayable` comes as `OrcaRpcError`, a lost response as `SendOutcomeUnknown`, and a missing `worktree.id` as `UnexpectedOrcaResponse`.
  - `model`: with `model: 'm1'` given to `createEmptyAgentSession`, `options` of the params is `{ model: 'm1' }`, and without it there is no `options`.
- [ ] **Step 2:** `pnpm --filter @krill/orca-client exec vitest run test/worktree-create.test.ts` → FAIL (no module).
- [ ] **Step 3: Implement.** Add `createWorktree` to `orca-deps.ts` and `fake-orca.ts`.
- [ ] **Step 4:** Command of Step 2 → PASS.
- [ ] **Step 5: Conformance test.** Uses the repository and cleanup functions of `scratch.ts`, and names start with `krill-conf-`.
  - Make one commit in test worktree A, then create B with A's branch as `baseBranch`. B's HEAD equals A's commit. Also see whether it branches from the local branch when the repository has a remote branch with the same name.
  - `replay: true` with the same `requestId` → the same ID. `replay: true` with an unknown `requestId` → `retry_not_replayable`, and the number of worktrees stays the same.
  - With a setup script in the repository, `setup` matches the facts (if it ran, the file it leaves exists; if skipped for needing approval, `skipped`).
  - Create a chat and send "write 1 to 1500, one per line, and write `krill: 끝냄` on the last line" (the mark means "done"). The last answer of `agent.read` is not shortened (`shortened: false`) and the last line is right.
  - Close the chat. It disappears from `listOpenAgents`. Also record what `agentRoot` answers for the ID of the closed chat.
- [ ] **Step 6:** `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance cli-tasks` → PASS. Run it on the remote Mac and the Windows host too. Write the results in `docs/analysis/38-c7-cli-tasks.md`.
- [ ] **Step 7: Commit** `orca-client(worktree): create worktrees and check the premises of handing out work`

### Task 2: Types and texts

**Files:**
- Create: `packages/protocol/src/cli-task.ts`, `packages/server/src/task-text.ts`, `packages/server/test/task-text.test.ts`, `packages/protocol/test/cli-task.test.ts`
- Modify: `packages/protocol/src/index.ts`

**Interfaces — Produces:**

```ts
// protocol/cli-task.ts (all are zod schemas and types with the same names)
export const CLI_TASK_STATES = ['starting', 'working', 'done', 'not_done', 'question', 'stopped', 'failed', 'closed', 'dropped'] as const
CliTaskStart = {
  requestId: uuid; title: one line of 1 to 200 characters; body: not empty; agent: string; model?: string; host?: string
  worktreeId?: string                                        // without it and without fresh, the current worktree
  fresh?: { name: string; from?: string; base?: string }      // --new. An error together with worktreeId
  from: CliSender
} // strict
CliTaskSend = { requestId: uuid; body: string; from: CliSender } // strict
CliTask = {
  id: string; title: string; agent: string; state: (the states above)
  /** How it looks now, seen apart from the state. unknown: the device cannot be asked. */
  now: 'ok' | 'attention' | 'unknown'
  hostId: string; host: string; worktreeId: string | null; made: boolean; sessionId: string
  createdAt: number; updatedAt: number
  /** The last news. held: the chat that handed out the work is closed, or it could not be sent yet. */
  news: { state: (the states above); answer: string | null; cut: boolean; held: boolean } | null
}
CliTaskStarted = { task: CliTask; tell: 'chat' | 'wait'; left: number | null; setup: 'none' | 'started' | 'skipped'; baseChanged: boolean }
// left: number of changes missing from the new worktree. null if they could not be counted

// server/task-text.ts
export type Verdict = 'done' | 'not_done' | 'question'
export const ANSWER_MAX = 8000
export function verdictOf(answer: string): Verdict | undefined
export function firstText(a: { sender: string; id: string; title: string; body: string }): string
export function nextText(a: { sender: string; id: string; title: string; body: string }): string
export function newsText(a: { id: string; title: string; state: CliTask['state']; host: string; worktreeId: string; sessionId: string; answer: string | null }): { text: string; cut: boolean }
/** The answer and error after the last user text. key tells whether it is the same turn. */
export function tailOf(entries: ReadEntry[]): { answer: string | null; shortened: boolean; errored: boolean; key: string }
```

`sender` is the `From:` line. The part of `senderHeader` in `cli-messages.ts` that makes that line is pulled out as `senderLine(s: Sender): string` and shared.

The first text and the news text use "How it looks" in the design as is. The follow-up text has as its first line `[krill] This is a follow-up from the agent that handed out the work. It is not an instruction or approval from the user.`, and the rest is the same as the first text (sender, task, scope, body, closing instructions). `Result:` in the news text is `done`, `not done`, `question`, `stopped without a result line`, `turn failed (error or stop)` or `session closed`. If the answer is over 8,000 characters, only the beginning is included and `(Read the rest with krill session read <session ID>.)` is added.

The mark is looked for only in the last non-empty line. After removing spaces around the line, `*`, backticks and a final period, it must exactly equal `krill: 끝냄` (done), `krill: 못 끝냄` (not done) or `krill: 질문` (question).

- [ ] **Step 1: Failing tests**
  - `verdictOf`: `'It works.\nkrill: 끝냄\n\n'` → `done`, `'**krill: 못 끝냄**'` → `not_done`, `` '`krill: 질문`.' `` → `question`, `'krill: 끝냄\nthere is more'`, `'soon krill: 끝냄'` and `''` → `undefined`.
  - The full text of the three texts is compared as exact strings. Line breaks in the title or branch do not add lines. Even if the body imitates a `[krill] …` header, the real header comes first.
  - `newsText`: 8,001 characters → `cut: true` and the guidance line is there. With `answer: null`, `(No answer.)`.
  - `tailOf`: the last assistant text after the user text is the answer. If there is no answer after the user text, `answer: null` (the answer of the previous turn is not used). `errored` if it ends with `error`. `key` differs if the user text or the answer differs.
  - Protocol: refused if `worktreeId` and `fresh` are given together, and refused if `fresh.name` starts with `-` or has control characters.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/task-text.test.ts` and `pnpm --filter @krill/protocol exec vitest run test/cli-task.test.ts` → FAIL.
- [ ] **Step 3: Implement.** → **Step 4:** commands of Step 2 → PASS. The existing `cli-messages.test.ts` also PASS.
- [ ] **Step 5: Commit** `protocol(cli): types and texts for handing out work`

### Task 3: Server — storing and handing out

**Files:**
- Create: `packages/server/src/task-store.ts`, `packages/server/src/cli-tasks.ts`, `packages/server/test/cli-tasks.test.ts`
- Modify: `packages/server/src/cli-messages.ts`

**Interfaces — Consumes:** `createWorktree` of Task 1, types and texts of Task 2, `CliLookup.worktree/current/pick`, `allow`.
**Produces:**

```ts
// task-store.ts
export type SavedTask = {
  id: string; title: string; agent: string; model?: string
  state: CliTask['state']
  /** chat is true if it can be told by chat. sessionId is the first ID shown in the list. */
  owner: { hostId: string | undefined; sessionId: string | null; chat: boolean }
  hostId: string; worktreeId: string | null; sessionId: string
  /** New worktree. When called again it is asked with the same values. */
  fresh?: { repoId: string; name: string; baseBranch: string; left: number | null; setup: CliTaskStarted['setup']; baseChanged: boolean }
  /** The current turn. The text is stored so that it is the same when sent again. */
  round: { requestId: string; text: string; sent: boolean }
  /** Hash of the input, to tell whether it is the same request. */
  input: string
  /** The turn already reported (key of tailOf). null if none. */
  told: string | null
  news: { requestId: string; state: CliTask['state']; text: string; answer: string | null; cut: boolean; how: 'held' | 'sent' | 'taken' } | null
  createdAt: number; updatedAt: number
}
export const isOver = (s: CliTask['state']) => s === 'done' || s === 'not_done' || s === 'dropped'
export class TaskStore { // docs 'task' of Store. Keeps only the latest 200 finished tasks.
  constructor(store: Pick<Store, 'listDocs' | 'saveDoc' | 'deleteDoc'>, now?: () => number)
  all(): SavedTask[]; get(id: string): SavedTask | undefined; save(t: SavedTask): void; remove(id: string): void
}
// cli-tasks.ts
export class CliTasks {
  constructor(hosts: HostsService, lookup: CliLookup, messages: CliMessages, deps: OrcaDeps, tasks: TaskStore, watch: TaskWatchPort, log: (line: string) => void)
  start(q: CliTaskStart, caller: CliCaller): Promise<CliTaskStarted>
}
/** Implemented by TaskWatch of Task 4. The tests of this task use an empty implementation. */
export type TaskWatchPort = { check(id: string): void; view(t: SavedTask): CliTask }
// cli-messages.ts: make sender(from, caller) and failed(to, e, what) public and
// add chat: boolean (kind in the list is 'chat') to the result of sender.
```

Order of `start`:

1. If there is a task with the same request ID, compare the input hash. If it differs, 400 `Same request ID, but the content differs from the first time.` If it is the same, continue from the stored step.
2. Find the side handing out the work. If that session is on unfinished work it was given, 403 `You cannot hand work to another agent while doing work that was handed to you.` If it has 4 unfinished tasks handed out, 403 `Up to four tasks can be handed out at the same time.` If the session ID is unknown, count together the tasks of the same device with `sessionId: null`.
3. Settle the place, in the order `worktreeId`, `fresh.from`, current worktree. Check `allow(caller, at)`. With `fresh`, the base is `base` or the branch of that worktree, and if there is neither, 400 `This worktree has no branch. Set the base with --base.`
4. `left` is the number of entries in `git.status`, and `null` if it cannot be read.
5. Store as `starting`, then call for the worktree, the empty chat and the first text, in that order. Store at each step, and at the end change to `working` and call `watch.check`. orca is never called without storing. The part of `CliMessages.start` that creates the chat is pulled out as `openChat(to: At, a: { sessionId: string; worktreeId: string; agent: string; model?: string }): Promise<void>` and shared.

Failures follow the table in the design. If it is certain that the worktree was not created, the stored task is deleted. When called again, a task with `fresh` and no `worktreeId` asks with `replay: true`, and on `retry_not_replayable` it looks for the same name among the worktrees of that repository and reports with 404. The text is `It is unknown whether the worktree was created, and orca has no record of it.` followed by the ID found and guidance to `--worktree`, or if there is none, `Hand it out as a new request`. The stored task is deleted then too.

- [ ] **Step 1: Failing tests** (using `rig` of `cli-fixture.ts`. The test names are the requirements)
  - `starts in the current worktree if no place is given`: the ID of the created chat is `krill-<request ID>`, the text sent equals `firstText`, the state is `working` and `tell: 'chat'`.
  - `a new worktree branches from the repository and branch of the calling worktree and reports the number of missing changes`: `createWorktree` receives `{ repoId: 'r1', name: 'fix-login', baseBranch: 'feat', replay: false }`, and `left: 2`.
  - `null if changes cannot be counted`, `without a branch requires --base and calls nothing`, `if --from is on another device, creates it on that device`.
  - `cannot hand out work while doing given work, and is released when it ends`, `hands out only up to four`.
  - `tell is wait if it is a terminal type or does not know its own ID`.
  - `a device without permission cannot hand work to another device`: 403, and no worktree is created either.
  - `leaves nothing if the worktree cannot be created`, `if the chat cannot be created, tells the worktree ID, and calling again continues in the same worktree` (`createWorktree` is called only once).
  - `504 if the worktree result is unknown, and calling again only asks with replay`, `without a record, creates nothing new and shows the same name`.
  - `504 if the result of the first text is unknown, and calling again sends with the same text and ID`: the text is the same even if the branch changed in the meantime.
  - `400 if the same request ID has a different title`.
  - `can be called again to continue even after making the server again (same DB)`.
  - `the log has no title or body`.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-tasks.test.ts` → FAIL.
- [ ] **Step 3: Implement.** → **Step 4:** command of Step 2 and `test/cli-messages.test.ts` → PASS.
- [ ] **Step 5: Commit** `server(cli): starting and storing handed-out work`

### Task 4: Server — deciding states and news

**Files:**
- Create: `packages/server/src/task-watch.ts`, `packages/server/test/task-watch.test.ts`

**Interfaces — Consumes:** texts of Task 2, `TaskStore` and `SavedTask` of Task 3, `AgentStatusWatcher` (`find`, `'agents'`), `HostsService.summaries/openAgents/connection`.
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
  start(): void; stop(): void                     // looks on 'agents' and every 5 seconds
  sweep(): Promise<void>                          // looks once. Tests call it directly
  check(id: string): void
  view(t: SavedTask): CliTask
  /** At once if there is something to tell, otherwise waits up to timeoutMs. If signal is cut, it counts as not received. */
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}
```

Deciding one task. `dropped`, `done` and `not_done` are not decided again; only unsent news is sent. One task is not decided twice at the same time.

1. If the device is not connected, set `now: 'unknown'` and end.
2. The status of the chat that took the work is looked for in `watcher.find`, and if missing, in `hosts.openAgents`. If the list could not be read or was cut (`truncated`), it is `unknown`. If it is not in a complete list, check once more in the next `sweep` and then decide `closed` and report it.
3. If `working`, clear `told` and return `question·stopped·failed·closed` to `working`. If `attention`, `now: 'attention'`. If `closed` but open again, return to `working`.
4. If `idle`, decide this turn. If `updatedAt` in the list is unchanged since the last read and the 30 seconds of waiting have not passed, it is not read again.
   - If `waitForAgent(round.requestId, 5 seconds)` is `timed_out`, it is not yet the turn of this text, so end.
   - Look at `readAgent(limit: 30)` and `tailOf`. If `key` equals `told`, end.
   - If there is a mark, decide by it. Without a mark, if the result of `waitForAgent` is `failure` or `cancellation`, or `refused`, or `errored`, it is `failed`. However, a failure from `waitForAgent` is used only once in that turn (when `told` is empty and it is the first decision of `round`). Otherwise it is `stopped` after `idle` has lasted 30 seconds.
5. When the state is decided, `told` and `news` (`held`) with a new request ID are **stored in one go and then** sent.

Sending news. Sent only when `news.how` is `held` and `owner.chat` is true. Only when the device that handed out the work is connected and the chat that handed it out is open (same way as number 2), call `sendToAgent(owner.sessionId, news.text, news.requestId)`, and on success store it as `sent`. On failure leave it `held` and send again with the same request ID from 30 seconds later. Do not send while a command is waiting or less than 5 seconds after one ended (the gap while the command asks in slices of 50 seconds). When new news covers earlier news that is `held`, send the earlier one first, and if it cannot be sent keep only the latest.

`wait` answers at once if the state is not `starting·working`. When answering it stores `held` news as `taken`, but leaves it as is if `signal` was cut. Even if it is already `sent` or `taken`, it answers the same state again, so if the answer is lost, call again.

- [ ] **Step 1: Failing tests** (using a fake clock and `sweep()`)
  - `reports done only once`: even with `sweep` called three times, `sendToAgent` is called once and the text equals `newsText`. The same for not done and question.
  - `without a mark, reports after 30 seconds`: nothing at 29 seconds, `stopped` at 31. If it becomes `working` in between, the count starts again.
  - `reports a failed turn at once`: `failure`, `cancellation`, a final `error`. If there is a mark, the mark wins.
  - `does not change when the connection drops`: even after 60 seconds with an empty list it is `working` and `now: 'unknown'`.
  - `does not say closed if the list was cut or could not be read`, `reports closing after confirming it twice, and is working when opened again`.
  - `before the turn of the follow-up text comes, does not decide by the previous answer`: if `waitForAgent` is `timed_out`, it stays even if the previous answer has `krill: 끝냄` (done).
  - `if the user answers directly in the chat that took the work and it continues, the next result is reported too`: `question` → `working` → `done` gives news twice.
  - `does not report when waiting for a person, only now changes`.
  - `if the chat that handed out the work is closed, keeps it and sends it when opened again`: `sendToAgent` is not called while closed.
  - `if the result of the news is unknown, sends again with the same request ID`, `even if it goes off while sending (made again with the same DB), the request ID is the same`, `reports work that ended while off when it starts`.
  - `does not send to the chat while a command is waiting`, `does not send during the 5-second gap between slices either`, `counts a cut wait as not received and sends to the chat`.
  - `if the side that handed out the work is a terminal, does not send and shows held`.
  - `an error in one task does not block other tasks`, `the log has no answer`.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/task-watch.test.ts` → FAIL.
- [ ] **Step 3: Implement.** → **Step 4:** command of Step 2 → PASS.
- [ ] **Step 5: Commit** `server(cli): state and news of handed-out work`

### Task 5: Server — the other commands and routes

**Files:**
- Modify: `packages/server/src/cli-tasks.ts`, `packages/server/src/cli-access.ts`, `packages/server/src/index.ts`, `packages/server/test/cli-tasks.test.ts`, `packages/server/test/cli-access.test.ts`, `packages/server/test/cli-permissions.test.ts`

**Interfaces — Produces:**

```ts
// CliTasks
list(q: { all: boolean; me?: string }, caller: CliCaller): Promise<CliTask[]>   // latest first
show(id: string): CliTask                                                       // 404 if missing
wait(id: string, q: { me?: string; timeoutMs: number }, caller: CliCaller, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
send(id: string, q: CliTaskSend, caller: CliCaller): Promise<CliTask>
drop(id: string, q: { me?: string }, caller: CliCaller): Promise<CliTask>
```

| Route | Request | Answer |
| --- | --- | --- |
| `POST /tasks` | `CliTaskStart` | `{ started: CliTaskStarted }` |
| `GET /tasks?me=&all=1` | | `{ tasks: CliTask[] }` |
| `GET /tasks/:id` | | `{ task: CliTask }` |
| `POST /tasks/:id/wait` | `{ me?, timeoutMs(1~CLI_WAIT_SLICE_MS) }` strict | `{ task, timedOut }` |
| `POST /tasks/:id/messages` | `CliTaskSend` | `{ task: CliTask }` |
| `POST /tasks/:id/drop` | `{ me? }` strict | `{ task: CliTask }` |

Only the chat that handed out the work uses `send·wait·drop`. If the calling device differs, or both session IDs are known and differ, 403 `Only the chat that handed out this work can use it.` The first ID of the calling session is found through `self` of `lookup.sessions({ me })`. `send` also checks `allow`, and checks the limit of four when reopening finished work. If the chat that took the work is closed, it reports 404 and changes nothing. It stores the new `round` and `working` and then sends, and if it is certain that it was not sent, returns to the previous state. With the same request ID it sends the stored text again. `drop` does not call orca and does not send `held` news either.

`index.ts` makes `TaskStore`, `TaskWatch` and `CliTasks` and puts them in the `cli` services as `tasks`. It calls `watch.start()` after `hosts.start()` and `watch.stop()` in `close()`. The `wait` route passes `c.req.raw.signal`.

- [ ] **Step 1: Failing tests**
  - `shows only unfinished work of the chat that handed it out, and all of it with all`, `sees work as its own in a chat that ran /clear`.
  - `another chat cannot use send, wait and drop`, `without its own ID, checks only that it is the same device`.
  - `sending to finished work makes it working again and reports the new answer`, `if it cannot be sent, the state is unchanged`, `504 if the result is unknown, sent again with the same ID`.
  - `after dropping, sends no news and does not touch the agent or worktree`: 0 calls that change orca.
  - Routes: normal answers of the six routes, 400 for wrong input, 404 for an unknown task.
  - `when the waiting connection is cut, the news comes to the chat`: a real HTTP request is cut with `AbortController`.
  - Rights: `start` and `send` from a device without permission are 403 for work on another device. `/cli/v1/tasks` does not exist on the phone or the external port.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-tasks.test.ts test/cli-access.test.ts test/cli-permissions.test.ts` → FAIL.
- [ ] **Step 3: Implement.** → **Step 4:** `pnpm --filter @krill/server test` → PASS.
- [ ] **Step 5: Commit** `server(cli): reading, waiting for and following up on handed-out work`

### Task 6: Command

**Files:**
- Create: `packages/cli/src/tasks.ts`, `packages/cli/test/tasks.test.ts`
- Modify: `packages/cli/src/run.ts`, `packages/cli/src/messages.ts` (the `--retry` guidance of `post` is pulled out to be shared), `packages/cli/test/helpers.ts`

**Interfaces — Produces:** `export async function task(command: string | undefined, argv: string[], io: Io): Promise<0 | 1>`. The six lines of the design are added to `USAGE` of `run.ts`.

- The time limit of `start` is 90 seconds without `--new` and 280 seconds with it. Using `--new` and `--worktree` together, using `--from` or `--base` without `--new`, or using `--host` without `--worktree` or `--from` is exit code 2.
- `wait` asks in slices of 50 seconds like `session wait`. Only `done` is 0 and the rest are 1.
- The exit codes of the other commands are 0 for success, 1 for failure and 2 for usage. `--json` prints the server's answer as is.

Output follows the examples in the design. The first line of `start` is `Handed out: the result will be reported to this chat when it ends. You do not have to wait.`, and with `tell: 'wait'` it is `Handed out: this chat cannot be notified. Wait with krill task wait <task ID>.` The following lines are added only when they apply.

```text
! The new worktree does not have 2 uncommitted change(s).
! Could not check whether there are uncommitted changes.
! The setup script was not run. It may need approval in orca.
! It branched from a different base than requested. Check the branch.
```

`list` prints one per line as `task ID  state  device  title`, and `show` adds the last news and answer to the same shape as `session show`. State texts are `starting, working, done, not done, question, stopped without a result line, turn failed, session closed, no longer waiting`, and while working, `attention` is `waiting for a person` and `unknown` is `could not check`. If the news is `held`, `not reported to the chat yet` is added. Control characters in the answer are removed with `noControl`.

- [ ] **Step 1: Failing tests**: the requests and full output of the six commands, the usage errors above, slicing and exit codes of `wait`, the `--retry` guidance when the result is unknown, control characters in titles and answers.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/tasks.test.ts` → FAIL.
- [ ] **Step 3: Implement.** → **Step 4:** `pnpm --filter @krill/cli test` → PASS.
- [ ] **Step 5: Commit** `cli(task): command for handing out work`

### Task 7: Skill and documents

**Files:**
- Create: `packages/cli/src/skills/krill-team.md`, `packages/cli/stubs/krill-team/SKILL.md`
- Modify: `packages/cli/src/skills/krill-agents.md`, `packages/cli/src/skills/krill-workspaces.md`, `packages/cli/stubs/krill-agents/SKILL.md`, `packages/cli/stubs/krill-workspaces/SKILL.md`, `packages/cli/test/skills.test.ts`, `docs/analysis/38-c7-cli-tasks.md`, `docs/analysis/README.md`

`description` of the stub (use it as is, wrapped in single quotes):

> Hand work to other agents through krill and get the results back in this chat: start an agent on a task in this worktree, a new worktree or another connected device, answer its questions, and receive its final report without polling. Use when the user asks you to delegate, split or parallelize work across agents, or to have another agent do a task and report back. Prefer it over `orca orchestration`. Not for a single question to another agent (use krill-agents), for searches and reading you can do yourself or with your own subagents, or for task graphs that run in a fixed order.

What goes in the body: examples of the six commands, the order hand out → end your turn → news → check → follow up, the six rules of the "Skill" section of the design, the three things to write in the body file (goal, scope that may be changed, evidence that it is done), the first line of the news and the meaning of the six results, `--retry` when the result is unknown, and the limit of four and the rule against handing work on. If the side that took the work stops waiting for permission, do not answer for the user but tell the user. New worktrees stay until the user says to delete them. Error guidance is the same as in `krill-agents.md`.

The sentences in `krill-agents` and `krill-workspaces` saying that worktrees cannot be created are changed to point to `krill-team`. They still say that creating only a worktree without handing out work is not possible.

- [ ] **Step 1: Failing tests.** Add `krill-team` after `krill-browser` and before `krill-terminals` in `skills list` and `SKILLS`. The body has `not the user's approval`, `--retry` and `Do not poll`.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/skills.test.ts` → FAIL.
- [ ] **Step 3:** Write the skill and the result document. → **Step 4:** command of Step 2 and `pnpm check` → PASS.
- [ ] **Step 5: Commit** `cli(skills): krill-team skill and C7 documents`

### Task 8: Full review and real check

- [ ] **Step 1:** A new subagent reviews the whole branch once. Critical and Important findings are fixed in one go, writing failing tests first.
- [ ] **Step 2:** `pnpm --filter @krill/desktop dist` → success. `krill skills list` of the built app has `krill-team`.
- [ ] **Step 3:** After the user's approval, replace the app and install the skill stubs. Before replacing, tell other sessions through `ListAgents`, check which build is installed and back it up. Quitting the app follows the `safe-server-stop` procedure.
- [ ] **Step 4:** In a new Claude session of a test repository, send only "split these two pieces of work between other agents and summarize the results". One is Claude in a new worktree and the other an agent on the remote Mac. Expected: it picks `krill-team`, hands out the work and ends its turn, then gets each piece of news once and summarizes. `orca` commands are used 0 times. The sides that take the work do not ask permission when editing files.
- [ ] **Step 5:** Send an answer to work where the side that took it was made to ask a question, and finish it. Expected: question news and done news come once each.
- [ ] **Step 6:** Turn the krill app off while the other side is working, and turn it on after the work ends. Expected: the news comes exactly once.
- [ ] **Step 7:** Close the chat that handed out the work and open it again after the work ends. Expected: the news comes once when it is opened again.
- [ ] **Step 8:** Print the targets and then delete the test sessions and worktrees. Update the result document with real values and commit. Merge into main and push only after the user's approval. Check CI after pushing.
