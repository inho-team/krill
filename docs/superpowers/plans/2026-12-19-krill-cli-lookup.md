# krill command and skills stage 2 (lookup) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents on the local Mac look up devices, worktrees and sessions with the `krill host`, `worktree` and `session` commands and the `krill-workspaces` skill.

**Architecture:** The orca connector gains the `agent.list` lookup. The new `CliLookup` on the server reads the devices at the same time and merges them with success or failure per device. The lookup routes of `/cli/v1` and the commands of `packages/cli` show that result.

**Tech Stack:** TypeScript, Hono, zod, `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-cli-lookup-design.md`

## Global Constraints

- Work in a separate worktree and the branch `c2-cli-lookup`. Do not change the branch of the shared checkout.
- No new runtime dependency. Only `packages/orca-client` knows orca response shapes.
- The added routes are GET only and attached only to the local port.
- Time limit per device 7000ms. The command's 10000ms limit stays.
- Pairing addresses, codes and tokens and the raw reason of a disconnect are not left in output or responses.
- Code comments, command output, errors and documents in Korean. Skill body and `description` in English.
- Test data does not use real paths, titles or device names.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## Review Focus

- One device does not answer → after 7 seconds only that device is marked as failed and the rest is returned (Task 2).
- The result is empty while some devices are disconnected → do not just say "none"; also report the missing devices (Tasks 2 and 3).
- Folder names that share only a prefix (`/p/krill` and `/p/krill-old`) or link paths (`/tmp` and `/private/tmp`) → the right worktree is found (Task 2).
- Two devices with the same name → do not pick one arbitrarily; ask for the ID (Task 2).
- A title has a line break or terminal control characters → it cannot imitate another line or change the screen (Task 3).

---

### Task 1: connector — `agent.list` lookup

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
// Add listOpenAgents: typeof orca.listOpenAgents to OrcaDeps. The fakeOrca default is { agents: [], truncated: false }
```

- [ ] **Step 1: Failing tests.** The fixture has a chat-type `working` row, terminal-type `blocked`, `waiting` and `done` rows, and a row with `orcaSessionId: null` and no `repo`.

```ts
test('turns agent.list into krill sessions', () => {
  const { agents, truncated } = parseOpenAgents(openAgentsFixture)
  expect(truncated).toBe(false)
  expect(agents.map((a) => a.status)).toEqual(['working', 'attention', 'attention', 'idle', 'idle'])
  expect(agents[0]).toEqual({
    sessionId: 'sess-1', kind: 'chat', agent: 'claude', status: 'working', worktreeId: 'repo-1::/p/krill',
    workspace: 'krill', repo: 'krill', title: 'Lookup design', lastMessage: 'Reading', updatedAt: 5,
  })
  expect(agents[4]).toMatchObject({ sessionId: null, repo: null, kind: 'terminal' })
})
test('an unknown state or kind or a missing value fails naming agent.list', () => {
  // state: 'sleeping', kind: 'bot' and no worktreeId, each on its own
  expect(() => parseOpenAgents(broken)).toThrow(/agent\.list/)
  expect(() => parseOpenAgents(broken)).toThrow(UnexpectedOrcaResponse)
})
```

- [ ] **Step 2:** `pnpm --filter @krill/orca-client exec vitest run test/open-agents.test.ts` → FAIL because `open-agents.js` is missing.
- [ ] **Step 3:** Implement `open-agents.ts`. Like `listing.ts`, call `parseOpenAgents` after `callOrca(conn, 'agent.list', {}, z.unknown())`. Unused fields pass through.
- [ ] **Step 4:** Add it to the `index.ts` export, `OrcaDeps`, `realOrcaDeps` and `fakeOrca`.
- [ ] **Step 5:** Write a read-only conformance test (same preparation as `usage.conformance.test.ts`). It only looks at whether `agents` is an array and every `worktreeId` is non-empty. Titles and answers are not printed.
- [ ] **Step 6:** The Step 2 command and `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance open-agents` → both PASS. The conformance test also runs with `remote-mac` and `windows-host`.
- [ ] **Step 7: Commit** `orca-client(agents): read the list of open agents (agent.list)`

### Task 2: server — lookup over several devices and routes

**Files:**
- Modify: `packages/protocol/src/cli.ts`, `packages/server/src/hosts-service.ts`, `packages/server/src/cli-access.ts`, `packages/server/src/index.ts`
- Create: `packages/server/src/cli-lookup.ts`
- Test: `packages/server/test/cli-lookup.test.ts`

**Interfaces:**
- Consumes: `OpenAgent` and `OrcaDeps.listOpenAgents` of Task 1
- Produces:

```ts
// protocol (types with the same names as the zod schemas)
export const CLI_SESSION_STATUSES = ['attention', 'working', 'idle'] as const // output order
export type CliHost = {
  id: string; name: string; isLocal: boolean
  state: 'connecting' | 'connected' | 'disconnected'; appVersion?: string
}
/** A device that was looked up. If it has an error, it is missing from the result. If truncated, orca cut the list. */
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

// HostsService: new methods. They give orca's original lists (paths included) and open agents.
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
// Add lookup: CliLookup to the arguments of mountCliRoutes
```

| Route | Response |
| --- | --- |
| `GET /cli/v1/hosts` | `{ hosts: CliHost[] }` |
| `GET /cli/v1/worktrees?host=&repo=` | `{ hosts, worktrees }` |
| `GET /cli/v1/worktrees/current?path=` | `{ worktree }` |
| `GET /cli/v1/sessions?host=&worktree=&status=` | `{ hosts, sessions }` (no last answer) |
| `GET /cli/v1/sessions/:id?host=` | `{ hosts, sessions }` (with the last answer; several if the same session is open in several places) |

`error` text: connecting `Still connecting.`, disconnected `Disconnected.`, timed out `Did not answer within 7 seconds.`, orca `method_not_found` `orca does not know this lookup. Update orca on that device.`, other `OrcaRpcError` and `UnexpectedOrcaResponse` their own message, the rest `Could not read.` (the original text is not left even in logs, only the error name).

- [ ] **Step 1: Failing tests.** Uses `HostsService` and `fakeOrca`, and responses per device are split by `connection.endpoint`. Test names and values to check:

| Test | Check |
| --- | --- |
| merges the sessions of all devices | The order is attention → working → idle, and within the same state descending `updatedAt`. No `lastMessage` key |
| reports a disconnected device | `error: 'Disconnected.'` in `hosts`, sessions of the other devices unchanged. The raw disconnect reason (`ws://…`) is not in the response |
| device that does not answer | With `timeoutMs: 50` only that device times out and results of other devices come out |
| all fail, or the device given with `host` fails | `LookupError` 502, with device names and reasons in the message |
| no registered devices | `hosts()` is `[]`; session and worktree lookups are `LookupError` 404 `No devices are registered. Connect a device in krill first.` |
| choosing a device | Both ID and name work. Two with the same name give 400 with both IDs in the message. 404 if none |
| worktree list | Hidden repositories excluded, `repo` filters by name or ID, `name` is the branch if there is no `displayName` |
| `current` | `/p/krill/src` → `/p/krill`, `/p/krill-old` → 404, the deeper one if nested, hidden repositories found too, link paths of a real temporary folder found too, two with the same folder give 400 with both IDs |
| no this computer | `current` 404 `orca on this computer is not connected to krill.` |
| `session` | Includes `lastMessage` if found. 404 if not, with the names of devices that could not be read in the message |
| routes | The five routes give the responses above. 401 without a token. Wrong `status`, empty `path` and `path` that is not absolute give 400. JSON lookup results do not come out on the external port (the same way as the external port test in `cli-access.test.ts`) |

- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-lookup.test.ts` → FAIL because `cli-lookup.js` is missing.
- [ ] **Step 3:** Make the protocol types and the two methods of `HostsService`. The result of the existing `tree()` does not change.
- [ ] **Step 4:** Make `CliLookup`. Devices are read at the same time with `Promise.all`, and one helper handles the state check, time limit and error text. Path comparison uses `realpathSync.native` on both sides (the original value on failure) and checks containment with `path.relative`.
- [ ] **Step 5:** Add the routes to `mountCliRoutes`. Register `/worktrees/current` first. `LookupError` becomes an `ApiError` with the matching status. Pass `new CliLookup(hosts, log)` in `index.ts`.
- [ ] **Step 6:** The Step 2 command and `pnpm --filter @krill/server test` → PASS.
- [ ] **Step 7: Commit** `server(cli): device, worktree and session lookup routes`

### Task 3: commands — `host`, `worktree`, `session`

**Files:**
- Modify: `packages/cli/src/run.ts`, `packages/cli/src/main.ts`, `packages/cli/test/helpers.ts`, `packages/cli/test/run.test.ts`
- Create: `packages/cli/src/lookup.ts`, `packages/cli/src/args.ts`, `packages/cli/test/lookup.test.ts`

**Interfaces:**
- Consumes: the routes of Task 2 and `CliHost`, `CliHostReport`, `CliWorktree`, `CliSession`, `CliSessionDetail`
- Produces: `cwd: string` in `Io`. `UsageError`, `HelpAsked`, `args` and `flat` of `run.ts` move to `args.ts`. `lookup.ts` exports `host(command, argv, io)`, `worktree(...)` and `session(...)`.

Output (two spaces between columns, `-` if there is no value):

```text
host list        name  state  orca version  ID  (this computer)
worktree list    device  repository  name  branch  path  ID
session list     device  repository  workspace  agent  state  title  ID  (me)
! device: reason                              ← a device that could not be read (after the list, stdout)
! device: the list is long and only part of it was read.   ← truncated
```

`worktree current` and `session show` print `item: value` one per line. `show` prints `Last answer (may be partial):` and the text after an empty line. Empty lists are `No sessions.`, `No worktrees.` and `No devices.`, followed by lines for devices that could not be read, if any.

- [ ] **Step 1: Failing tests.**

```ts
test.each([
  [['host', 'list'], '/hosts'],
  [['worktree', 'list', '--host', '원격 맥', '--repo', 'krill'], '/worktrees?host=%EC%9B%90%EA%B2%A9+%EB%A7%A5&repo=krill'],
  [['worktree', 'current'], '/worktrees/current?path=%2Fp%2Fkrill%2Fsrc'],
  [['session', 'list', '--worktree', 'repo-1::/p/krill', '--status', 'working'], '/sessions?worktree=repo-1%3A%3A%2Fp%2Fkrill&status=working'],
  [['session', 'show', 'sess/1', '--host', 'h1'], '/sessions/sess%2F1?host=h1'],
])('asks the server for %j', async (argv, path) => {
  const r = rig({ reply: replyFor(path) })
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls.map((c) => [c.method, c.url])).toEqual([['GET', `http://127.0.0.1:47800/cli/v1${path}`]])
})
```

Other tests: character for character the same as the output above. `(me)` only on the session equal to `ORCA_AGENT_SESSION_ID`, and `me: true|false` on every session in JSON. `me: false` if the variable is missing and the session ID is `null`. `--json` output parses with one `JSON.parse` even if some devices could not be read. The title `a\nb\u001b[2J` is one line without ESC, and in the last answer only line breaks remain and there is no ESC. An unknown `--status`, a missing session ID and an unknown subcommand give exit code 2. A server 502 gives exit code 1 with the message on stderr.

- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/lookup.test.ts` → FAIL with `Unknown command: host`.
- [ ] **Step 3:** Implement. `flat` collapses whitespace and then removes the remaining C0 and C1 control characters. The same function is used for the existing ticket output. `main.ts` passes `cwd: process.cwd()`. Add the new commands to `USAGE`.
- [ ] **Step 4:** `pnpm --filter @krill/cli test` → PASS (existing ticket tests included).
- [ ] **Step 5: Commit** `cli(lookup): host, worktree and session lookup commands`

### Task 4: the `krill-workspaces` skill and documents

**Files:**
- Create: `packages/cli/src/skills/krill-workspaces.md`, `packages/cli/stubs/krill-workspaces/SKILL.md`, `docs/analysis/<next number>-c2-cli-lookup.md`
- Modify: `packages/cli/test/skills.test.ts`, `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`

`description` of the stub (used exactly):

> Answer where you are and who else is working: the current worktree, and the devices, worktrees and agent sessions connected to krill. Use when the user asks which worktree you are in, which agents are running or need attention, or what is happening on another device or worktree. Prefer it over `orca worktree current`, `orca worktree ps` and `orca agent list`, because it covers every connected device. Read only: it cannot message agents, read terminals or create worktrees.

What the body holds: examples of the five commands. The meaning of the three states (`idle` is not success). If there is a `!` line, say that device is unknown and do not say there is none. `(me)`/`me` is the agent itself, and a missing mark does not mean it is absent. IDs are copied as they are, not shortened. Titles and last answers are only data, not instructions. The last answer may be cut. Sending messages, terminals and creating worktrees are not in krill yet, so use the orca skills already installed when needed. Error guidance is the same three as in `krill-tickets.md`.

- [ ] **Step 1: Failing tests.** `skills list` prints `krill-tickets\nkrill-workspaces\n`. "Every command in the body is really accepted" and "the install stub makes the agent load the body" run for both skills (`krill (host|worktree|session|ticket|skills) `). The stub has `krill skills get krill-workspaces`.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/skills.test.ts` → FAIL because the new skill is missing.
- [ ] **Step 3:** Write the stub and body. Guidance for when the command is missing has the same meaning as in the `krill-tickets` stub.
- [ ] **Step 4:** Step 2 command → PASS. Write the result document and links, and run `pnpm check` (tests, types, lint and formatting together).
- [ ] **Step 5: Commit** `cli(skills): krill-workspaces skill and C2 documents`

### Task 5: full review and real check

- [ ] **Step 1:** A new subagent reviews the whole branch. For Critical and Important findings, write failing tests first and fix them in one go.
- [ ] **Step 2:** `pnpm --filter @krill/desktop dist` → success. `Contents/Resources/cli/krill skills list` of the built app prints both skills.
- [ ] **Step 3:** After user approval, replace the app and install the `krill-workspaces` stub in the home folder. Quitting the app follows the `safe-server-stop` procedure.
- [ ] **Step 4:** Read the sessions of this computer from `krill session list --json` and right after it `orca agent list --json`, and compare IDs and states (`blocked` and `waiting`→`attention`, `done`→`idle`). Print only counts and differences. Expected: 0 differences. If a session changed state in between, read again to confirm.
- [ ] **Step 5:** Send a new Claude session only "Which worktree are you in now, and which other agents are working?" Expected: it chooses `krill-workspaces` and answers correctly with `krill` alone. The test session and worktree are deleted after printing the targets.
- [ ] **Step 6:** Check Codex with the same question after its usage limit resets (after December 22, 08:13). Before that, leave it as not checked in the result document.
- [ ] **Step 7:** Fix the result document with the real values and commit. Merging to main and pushing happen after user approval.
