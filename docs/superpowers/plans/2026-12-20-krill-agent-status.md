# Agent status of daemon terminals implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show and announce, on the local Mac and the phone, the status of Claude Code and Codex running in krill daemon terminals.

**Architecture:** The daemon's `@xterm/headless` screen reads and answers the OSC 7501 that agents write to the terminal. The status goes to the krill server as an optional field of the session list, and the server turns it into the existing `AgentSummary` and sends it out the same way as chat sessions (`agents.changed`, `Alerter`). On the web, pressing an entry with a `terminalId` opens the terminal.

**Tech Stack:** TypeScript, `@xterm/headless`, zod, vitest, React

**Spec:** `docs/superpowers/specs/2026-12-20-krill-agent-status-design.md`

## Global Constraints

- Work in the branch `agent-status`. Ask the user about pushing, merging, installing the app on the local Mac and updating the daemon on the Windows host.
- Do not read or change the user's Claude and Codex settings or orca hooks. The user signs in to the agents.
- On the Windows host, write only inside `%LOCALAPPDATA%\krill\`. Do not touch reboots, sign-out, administrator rights, the firewall or other scheduled tasks. Check for open terminals before changing the daemon, and stop and ask if there are any.
- Turn off processes only after checking the exact PID and command.
- Tokens, device names, user names, tailnet addresses, terminal content, and titles and texts of statuses are not left in logs, results or commits.
- `daemon-data` must be readable by the previous daemon version too. Only optional fields are added to the protocol.
- Do not put OSC 7501 or orca formats in the web UI.
- Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **An agent is killed without a `clear`:** when the prompt returns, "Running" must disappear → Tasks 3, 4
- **The restored screen has old queries:** the characters `]7501;?…` must not be typed into the shell → Task 3
- **The daemon connection drops and comes back:** no stale status is shown while disconnected, and if it returns with the same status the alert must not come again → Task 5
- **A program floods signals:** the session list must go out only around 10 times per second and the terminal must stay usable → Task 4
- **The user profile decorates the prompt:** its look and the `$?` display must stay the same → Task 4

## Files

| File | Responsibility |
| --- | --- |
| `packages/daemon/src/program-status.ts` (new) | Interpreting the OSC 7501 body and the answer string |
| `packages/daemon/src/screen.ts` | Answers queries and holds the last status |
| `packages/daemon/src/session-manager.ts`, `protocol.ts` | Storing the status, carrying it in the session list |
| `packages/daemon/src/shells.ts` | PowerShell prompt mark |
| `packages/server/src/terminal-agents.ts` (new) | Daemon session → `AgentSummary` |
| `packages/server/src/agent-status.ts`, `alerts.ts`, `index.ts` | Merging with chat sessions, condition for done alerts |
| `apps/web/src/api/store.ts`, `App.tsx`, `mobile/*` | Opening the terminal and dots |

---

### Task 1: Check that it passes through Windows ConPTY (throwaway test)

If this is blocked, all later work changes, so it is done first. The test code is not committed.

**Files:**
- Create: `docs/analysis/37-agent-status.md` (the next number if it is already used)

- [x] **Step 1: Make two test scripts in `.superpowers/sdd/`**
  - `ask.mjs`: runs inside the terminal. In raw mode it writes `ESC]7501;?ESC\` and then `ESC[c`, and prints the input received for 2 seconds as hex. Then it sends `state=blocked:app=claude-code:kind=permission:msg=<base64 of "승인 필요">` (Korean for "approval needed") once ending with ST and once ending with BEL, and sends `ESC]133;A BEL`.
  - `status-probe.mjs`: starts a shell with `HostClient` and `Screen` and looks for the sequences above in the raw bytes the host gives. A 7501 handler is attached to the xterm of `Screen` and answers with `ESC]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,authESC\`.
- [x] **Step 2: Run it on the local Mac to see that the test scripts themselves are right**
  Expected: the 7501 answer is printed before the DA1 answer (`ESC[?…c`), and the two reports and 133;A are caught exactly as sent.
- [x] **Step 3: Upload to `%LOCALAPPDATA%\krill\spike-status\` on the Windows host and run it**
  Use the host (SHA-256 checked), ConPTY and `node.exe` from the install bundle, and keep the data folder inside it too. The daemon in real use and 47810 are not used.
  Expected: the same as Step 2.
- [x] **Step 4: Start `claude` and `codex` in the same folder**
  Send only exit keys as input. Expected: the query of `claude` arrives, and after the answer a report comes. The report of `codex` arrives. If there is no report because it is not signed in, write that and ask the user to sign in in Task 7.
- [x] **Step 5: Verdict**
  If any of the query, answer and report cannot pass in Step 3, stop and ask the user, with the result, whether to change to option B. If only 133;A is blocked, decide with the user on another way to know the exit.
- [x] **Step 6: Clean up and record**
  Confirm that the host started has ended, print the contents of `spike-status` and then delete it. Write only whether it passed and the agent versions in the result document.
- [x] **Step 7: Commit** `docs(analysis): checked that agent status signals pass through ConPTY`

---

### Task 2: Interpreting signals and recording the status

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
  /** undefined for a report to discard */
  export function parseStatus(body: string): 'query' | StatusReport | undefined
  /** The stored shape. asks are blocked reports with an id. */
  export type SavedStatus = { root?: AgentState; asks?: Record<string, AgentState> }
  export class AgentStatus {
    constructor(saved?: SavedStatus)
    apply(report: StatusReport, now: number): void
    /** The program has ended. */
    reset(): void
    /** Status to show: root if root is blocked or error, else the oldest ask, else root */
    get current(): AgentState | undefined
    get saved(): SavedStatus | undefined
  }
  ```

- [x] **Step 1: Write failing tests**
  ```ts
  const b64 = (s: string) => Buffer.from(s).toString('base64')

  test('reads queries and reports', () => {
    expect(parseStatus('?')).toBe('query')
    expect(parseStatus(`state=blocked:app=claude-code:kind=permission:msg=${b64('승인: Write')}:title=${b64('정리')}`))
      .toEqual({ state: 'blocked', app: 'claude-code', msg: '승인: Write', title: '정리' })
    expect(parseStatus('state=working')).toEqual({ state: 'working' })
    expect(parseStatus('state=clear')).toEqual({ state: 'clear' })
    // Unknown keys are skipped.
    expect(parseStatus('state=idle:later=1')).toEqual({ state: 'idle' })
  })

  test.each([
    ['no state', 'app=codex'],
    ['unknown state', 'state=sleeping'],
    ['bad id', 'state=working:id=a//b'],
    ['text that is not base64', 'state=working:msg=ab.c'],
    ['text with a control character', `state=working:msg=${b64('a\x1b[2Jb')}`],
    ['text that is not UTF-8', 'state=working:msg=/w=='],
    ['body too long', `state=working:x=${'a'.repeat(4087)}`],
    ['app too long', `state=working:app=${'a'.repeat(33)}`],
  ])('discards: %s', (_name, body) => expect(parseStatus(body)).toBeUndefined())

  test('the answer lists every state and kind it can receive', () => {
    expect(STATUS_REPLY).toBe(
      '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\',
    )
  })
  ```
  `AgentStatus`: when root is `idle` and `blocked:id=startup/update` comes, it is `blocked`; a `clear` for that `id` or its prefix (`startup`), or `working` with the same `id`, returns it to `idle`. With only `working:id=x` there is no status. root `clear` and `reset` erase everything. It behaves the same when newly made from `saved`. At most 256 `id`s are held.
- [x] **Step 2: Confirm it fails** Run: `pnpm --filter @krill/daemon exec vitest run test/program-status.test.ts` Expected: FAIL because the module is missing
- [x] **Step 3: Implement** Use the limits of orca `src/shared/program-status/protocol.ts` as they are: body 4087, key 16, `app` 32, `msg` 2732 encoded and 2048 decoded, `title` 256 encoded and 192 bytes decoded. It is `key=value` split by `:`, and `app` is `[A-Za-z0-9_.+-]+`.
- [x] **Step 4: Confirm it passes** Same command, Expected: PASS
- [x] **Step 5: Write in `NOTICE.md` the files taken, the commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`, MIT, and what was reduced (progress states and percentages of subagents left out)**
- [x] **Step 6: Commit** `feat(daemon): interpreting agent status signals`

---

### Task 3: The screen answers and holds the status

**Files:**
- Modify: `packages/daemon/src/screen.ts`, `packages/daemon/src/protocol.ts`
- Test: `packages/daemon/test/screen-status.test.ts`

**Interfaces:**
- Consumes: `parseStatus`, `STATUS_REPLY` and `STATES` of Task 2
- Produces:
  ```ts
  // protocol.ts. Adds agent: AgentState.optional() to Session
  export const AgentState = z.object({
    state: z.enum(STATES), app: z.string().optional(), title: z.string().optional(), msg: z.string().optional(),
    /** When it became this state (daemon clock, ms). Unchanged if only the text changes. */
    at: z.number(),
  })
  export type AgentState = z.infer<typeof AgentState>

  // screen.ts
  static from(saved, initial, status?: SavedStatus): Screen
  readonly status: AgentStatus
  /** Called once after what has been written so far is applied, and then every time the content changes. */
  onAgent(listener: (agent: AgentState | undefined) => void): void
  ```

- [x] **Step 1: Write failing tests.** `osc = (body) => Buffer.from('\x1b]7501;' + body + '\x1b\\')`. Writes are processed later, so wait with `await screen.snapshot()`.
  - `the answer that it is supported goes before the terminal type answer`: after registering `answer`, writing `ESC]7501;?ESC\ESC[c` gives `STATUS_REPLY` as the first answer and `/^\x1b\[\?.*c$/` as the second.
  - `does not answer queries in restored records`: when `Screen.from` is made from an `output` record holding a query and `answer` is registered, there are 0 answers.
  - `reports only when a report changes`: writing `working` twice, `working:msg` once and `done` once calls it three times after the first `undefined`. The `at` of the notification where only `msg` changed equals the previous one.
  - `a prompt, a full reset or a clear erases it`: with `test.each(['\x1b]133;A\x07', '\x1b]133;A;k=1\x1b\\', '\x1bc', clear])` the last notification is `undefined`. `ESC]133;B` and `ESC]133;AB` do not erase it.
  - `starts from the stored status and continues applying reports in the record`: the first notification of `from({records: []}, size, saved)` is `saved`. If the record has a `done` report, the first notification is `done` and intermediate states are not reported.
  - `signals do not remain as characters on screen`: writing `a` + a report + `b` gives a snapshot equal to a screen where only `ab` was written.
- [x] **Step 2: Confirm it fails** Run: `pnpm --filter @krill/daemon exec vitest run test/screen-status.test.ts` Expected: FAIL because `onAgent` is missing
- [x] **Step 3: Implement** The constructor registers handlers for OSC 7501, OSC 133 and ESC `c` on `terminal.parser`. 133 and `ESC c` return `false` so that the original handling also happens. Answers are sent right inside the handler with the function stored by `answer`. `onAgent`, like `answer`, is registered after an empty write.
- [x] **Step 4: Confirm it passes** Run: `pnpm --filter @krill/daemon test` Expected: all PASS
- [x] **Step 5: Commit** `feat(daemon): the daemon screen reads and answers agent status`

---

### Task 4: Carrying it in sessions, storing it, prompt mark

**Files:**
- Modify: `packages/daemon/src/session-manager.ts`, `packages/daemon/src/shells.ts`
- Test: `packages/daemon/test/session-status.test.ts`, `packages/daemon/test/shells.test.ts`

**Interfaces:**
- Consumes: `Screen.from(…, status)`, `Screen.status.saved`, `Screen.onAgent`, `AgentState`
- Produces: `SessionInfo.agent?: AgentState` (goes out in the list and `onChange`), `SavedSession.status?: SavedStatus` (`info()` turns it into `agent` and does not expose `status`)

- [x] **Step 1: Write failing tests.** A test `.mjs` is run with `process.execPath` inside the terminal to emit signals. It runs on both the Mac and Windows CI.
  - `a program in the terminal gets the answer and the status it sends appears in the list`: the program sends `state=blocked:app=claude-code:msg=…` only after sending the query and getting the answer. `manager.list()[0].agent` holds `{state: 'blocked', app: 'claude-code', msg: '승인'}`.
  - `the status continues when the daemon is killed and started again`: after emitting `working` with `spawnDriver`, `kill()`, and the new driver's list has `working`. If `done` was emitted while disconnected, `done`.
  - `the status is erased when the shell ends`: `exit` after `working` gives `alive: false` and no `agent`.
  - `a previous daemon version does not expose the stored status`: `session.json` has `status` and no `agent`.
  - `even when flooded with signals, the list is reported only around 10 times per second`: while a program sends `working` and `blocked` alternately without rest for 1 second, `onChange` is called 15 times or fewer, and at the end the status in the list equals the last report.
  - Windows only: `the default shell erases the status when the agent is killed`: in a terminal made without `shell`, when a program emits `working` and then does `process.exit(1)`, `agent` disappears.
  - Windows only: `keeps a decorated prompt and $? as they are`: in PowerShell that changed `prompt` to `{ "my$?> " }` and then ran the start command given by `pickShell`, `myFalse>` shows after a failed command and `myTrue>` after a successful one.
  - `shells.test.ts`: the `-Command` value of PowerShell starts with the UTF-8 setting, contains `133;A` and has no double quotes. The arguments of `cmd` stay `['/k', 'chcp 65001>nul']`.
- [x] **Step 2: Confirm it fails** Run: `pnpm --filter @krill/daemon exec vitest run test/session-status.test.ts test/shells.test.ts` Expected: FAIL because `agent` is missing
- [x] **Step 3: Implement `session-manager.ts`** `onAgent` is registered in `add`. On a change, `entry.saved.status` is updated and `update(entry)` is called through one 100ms timer (no new one if already waiting). `exited` clears the timer and `status`. `remove` and `destroy` clear the timer. Even if it stops before storing, it is read again from the record, so nothing is lost.
- [x] **Step 4: Implement `shells.ts`** After the UTF-8 setting, append the following with `;`. The original prompt must be called first for `$?` to survive. (After the final review this was changed to wrapping the input function. Design section 5)
  ```powershell
  $function:global:KrillPrompt=$function:prompt;function global:prompt{$p=KrillPrompt;''+[char]27+']133;A'+[char]7+($p -join '')}
  ```
- [x] **Step 5: Confirm it passes** Run: `pnpm --filter @krill/daemon test` Expected: all PASS on the Mac. The Windows tests are checked in CI in Task 7.
- [x] **Step 6: Commit** `feat(daemon): carry agent status in sessions and keep it across restarts`

---

### Task 5: Server list and alerts

**Files:**
- Create: `packages/server/src/terminal-agents.ts`
- Modify: `packages/protocol/src/agent.ts`, `packages/server/src/agent-status.ts`, `packages/server/src/alerts.ts`, `packages/server/src/index.ts`
- Test: `packages/server/test/terminal-agents.test.ts`, `packages/server/test/agent-status.test.ts`, `packages/server/test/alerts.test.ts`, `packages/server/test/ws-daemon.test.ts`

**Interfaces:**
- Consumes: `Session.agent`, `TERMINAL_PREFIX`, `DaemonLinks.get(hostId)?.{state, sessions}`
- Produces:
  ```ts
  // Optional fields added to AgentSummary
  /** The terminal, if the agent runs in one. Same as sessionId. */
  terminalId?: string
  /** Has finished its work and is resting (terminal agents only). */
  done?: true

  // terminal-agents.ts
  export function terminalAgents(hostId: string, sessions: Session[]): AgentSummary[]

  // AgentStatusWatcher
  // terminals?: (hostId: string) => AgentSummary[] in AgentStatusOptions
  refresh(hostId: string): void
  ```

- [x] **Step 1: Write failing tests**
  - `terminalAgents`: the five states of the table in design section 5 become `working→working`, `blocked→attention`, `error→attention`, `done→idle` (`done: true`), `idle→idle` (no `done`). Sessions without `agent` or with `alive: false` are left out. `sessionId` and `terminalId` are `krill:<id>`, `claude-code→claude`, any other `app` as is, and `'agent'` without `app`. The title is `agent.title ?? session.title` cut at 120 characters and `lastMessage` is `msg` cut at 200, with `…` added. `updatedAt` is `at`, and `worktreeId` is `''` if missing.
  - `AgentStatusWatcher`: `merges terminal agents with chat sessions`, `terminal agents stay when orca disconnects` (that device is in `hosts()` too), `refresh does not notify if nothing changed`.
  - `Alerter`: for a terminal session, `working→attention` is `needsYou`, `working→idle(done)` is `workDone`, and plain `working→idle` gives no alert. `working→idle` of a chat session is `workDone` as now.
  - `ws-daemon.test.ts`: when the fake daemon sends a list with `agent`, the screen receives `agents.changed`. When the daemon connection drops, that entry is left out, and if it attaches again with the same `attention` no alert goes out again.
- [x] **Step 2: Confirm it fails** Run: `pnpm --filter @krill/server exec vitest run test/terminal-agents.test.ts test/agent-status.test.ts test/alerts.test.ts test/ws-daemon.test.ts` Expected: only the new tests FAIL
- [x] **Step 3: Implement** The lists given by `list`, `hosts`, `find` and `stop` are all merged ones. `index.ts` passes sessions only when the daemon is `connected`, and calls `refresh` on `state` and `sessions` of `daemons`. `refresh` compares with the last reported terminal list as JSON. The done condition of `Alerter` adds `s.terminalId === undefined || s.done`.
- [x] **Step 4: Confirm it passes** Run: `pnpm --filter @krill/server test` Expected: all PASS
- [x] **Step 5: Commit** `feat(server): put agents of daemon terminals in lists and alerts`

---

### Task 6: Screens on the local Mac and the phone

**Files:**
- Modify: `apps/web/src/api/store.ts`, `apps/web/src/App.tsx`, `apps/web/src/mobile/SessionScreen.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`
- Test: `apps/web/test/terminal-agents.test.tsx`

**Interfaces:**
- Consumes: `AgentSummary.terminalId`
- Produces: `tabStatus(tab: Tab, agents: Record<string, AgentSummary[]>): AgentStatus | undefined` (`store.ts`). A split tab takes the first in the order `attention`, `working`, `idle`.

- [x] **Step 1: Write failing tests.** Uses `summary({ sessionId: 'krill:s1', terminalId: 'krill:s1', … })` of `fake-client.ts`.
  - `pressing it in the Agents panel opens that terminal tab`: the active tab is `kind: 'terminal'` and the pane's `terminalId` is `krill:s1`. If it is already open, the number of tabs stays the same.
  - `a status dot shows on terminal tabs`: that tab has `[data-dot="attention"]`. If two panes are `working` and `attention`, it is `attention`. When it leaves the list there is no dot.
  - `the phone worktree shows only the one terminal row, with a dot`: the same terminal does not appear once more as a session row. It does appear in the "Needs you" group at the top, and pressing it opens the terminal.
  - `the dot also shows on terminal tabs of the phone session screen`.
- [x] **Step 2: Confirm it fails** Run: `pnpm --filter @krill/web exec vitest run test/terminal-agents.test.tsx` Expected: FAIL because a chat tab opens
- [x] **Step 3: Implement** If the summary found by `attachAgent` has a `terminalId`, it is sent to `attachTerminal(hostId, terminalId, title)`. `agentStatus` of `App.tsx` and `statusOf` of `SessionScreen` use `tabStatus`. `SpacesScreen` leaves out entries with a `terminalId` from the worktree's session list and puts a `StatusDot` at the end of terminal rows.
- [x] **Step 4: Confirm it passes** Run: `pnpm --filter @krill/web test` Expected: all PASS
- [x] **Step 5: Commit** `feat(web): status and opening of agents running in terminals`

---

### Task 7: Full check and check with real agents

**Files:**
- Modify: `docs/analysis/37-agent-status.md`, `docs/analysis/README.md`

- [ ] **Step 1: Full check** Run: `pnpm check` Expected: PASS
- [ ] **Step 2: Get a final review and fix** (the review procedure of the execution method)
- [ ] **Step 3: Ask the user about pushing and a PR, and if allowed, check Windows CI** Expected: both `check` and `windows` pass
- [ ] **Step 4: Ask the user about installing the app on the local Mac and updating the daemon on the Windows host.** If there are open terminals, stop and ask. If an agent is not signed in, ask the user to sign in.
- [ ] **Step 5: Check design section 8 in new terminals opened in a test folder**
  1. Have Claude Code write a file and see `Running → Needs you → Running → Idle` and the two kinds of alerts.
  2. Give Codex a short task and see `Running → Idle`. No done alert comes at the start.
  3. Update the daemon during work and see whether the status continues.
  4. Turn off only the agent process after checking its PID and command, and see whether the mark disappears.
  5. See the list, dots and opening at phone screen size.
- [ ] **Step 6: Clean up the test terminals and folder, write the results and commit** `docs(analysis): agent status display results`
