# krill command and skills stage 3-2 (terminals) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents on the local Mac use their own terminals through `krill terminal list`, `create`, `read`, `send`, `close` and the `krill-terminals` skill.

**Architecture:** The orca connector gains creation without duplicates, reading, input and agent checks. The new `CliTerminals` on the server remembers the terminals it created in the DB and limits input and closing to those. Reading devices uses `CliLookup`.

**Tech Stack:** TypeScript, Hono, zod, node:sqlite, `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-cli-terminals-design.md`

## Global Constraints

- Work in the branch `c4-cli-terminals` of the worktree. Do not change the branch of the shared checkout.
- No new runtime dependency. Only `packages/orca-client` knows orca response shapes.
- New routes are attached only to `/cli/v1` on the local port.
- Tests type into and close only terminals created in the test worktree. At the end they are deleted after printing the targets.
- Command text, typed text, output and tokens are not left in logs, errors or the DB.
- Code comments, command output, errors and documents in Korean. Skill body and `description` in English.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## Review Focus

- The user starts an agent in a created terminal → input and closing are blocked (Tasks 1 and 2).
- orca does not know the running program → not taken as "no agent" but blocked (Tasks 1 and 2).
- The creation response is lost and `--retry` is used → there is only one terminal, and it accepts input (Tasks 1, 2 and 3).
- The input response is lost → krill does not send again and points to `read` (Tasks 2 and 3).
- ESC or cursor movement is mixed into the output → it does not change the screen of the calling terminal (Task 3).

---

### Task 1: connector — create, read, type, check, close

**Files:**

- Create: `packages/orca-client/src/cli-terminals.ts`, `packages/orca-client/test/cli-terminals.test.ts`, `packages/orca-client/conformance/cli-terminals.conformance.test.ts`
- Modify: `packages/orca-client/src/index.ts`, `packages/orca-client/src/listing.ts`, `packages/orca-client/test/listing.test.ts`, `packages/server/src/orca-deps.ts`, `packages/server/test/fake-orca.ts`

**Interfaces — Produces:**

```ts
// listing.ts: keep the existing listTerminals and add a function that also tells whether it was cut
export function listTerminalsPage(conn: OrcaConnection): Promise<{ terminals: OrcaTerminal[]; truncated: boolean }>

// cli-terminals.ts
export type TerminalOccupant = 'agent' | 'none' | 'unknown'
export type TerminalOutput = {
  lines: string[]
  /** Some lines are missing. */
  limited: boolean
  /** The screen was asked for but could not be read, so the accumulated output was given. */
  screenUnavailable: boolean
}
/** With adopt, a live terminal created by the same request is looked for first. */
export function createTerminalOnce(
  conn: OrcaConnection,
  a: { worktreeId: string; title?: string; command?: string; requestId: string; adopt: boolean },
): Promise<{ handle: string }>
export function readTerminal(
  conn: OrcaConnection,
  a: { handle: string; limit: number; screen: boolean },
): Promise<TerminalOutput>
export type TerminalKeys = { text?: string; enter: boolean } | { interrupt: true }
/** OrcaRpcError('input_rejected') if refused. */
export function sendToTerminal(conn: OrcaConnection, handle: string, keys: TerminalKeys): Promise<void>
export function terminalOccupant(conn: OrcaConnection, handle: string): Promise<TerminalOccupant>
/** true if it was confirmed that the program inside ended too. */
export function closeTerminalChecked(conn: OrcaConnection, handle: string): Promise<boolean>
// Add the six functions to OrcaDeps and fakeOrca
```

Rules:

- Transport errors of creating, typing and closing are converted with `transportError`. The limit is 30000ms. Reading and checking use the default.
- `terminalOccupant` calls `terminal.inspectProcess` and `terminal.agentStatus` together. It is `agent` if `isRunningAgent`, or if `foregroundProcessEvidence` is `live` and there is a `processName`; `none` if `live` without one. If `live` and `agentStatus` does not answer within 2 seconds, it is `none`. If not `live`, it judges by name only when the reason is `windows_ssh_foreground_unavailable` and there is a `foregroundProcess`, and otherwise it is `unknown`. On `unknown` it looks up to three times at 0.5 second intervals. Errors are thrown as they are.
- `closeTerminalChecked` is false if there is `close.ptyStopVerdict`, true otherwise.

- [ ] **Step 1: A conformance test that checks real behavior first.** Uses `prepareScratchWorktree` of `scratch.ts` and the existing cleanup.

```ts
test('the same request makes only one terminal', async () => {
  const a = { worktreeId, requestId: randomUUID(), title: 'krill test', command: 'echo KRILL_$((40+2))' }
  const first = await createTerminalOnce(conn, { ...a, adopt: false })
  expect(await createTerminalOnce(conn, { ...a, adopt: true })).toEqual(first)
  expect((await listTerminalsPage(conn)).terminals.filter((t) => t.worktreeId === worktreeId && t.live)).toHaveLength(1)
  await expect.poll(async () => (await read(first.handle)).lines.join('\n'), { timeout: 20_000 }).toContain('KRILL_42')
})
test('types, interrupts and closes', async () => {
  // echo SENT_$((1+1)) + enter → SENT_2 in the output. sleep 600 + enter → interrupt → echo BACK_$((1+2)) → BACK_3
  // terminalOccupant is 'none' in the shell and during sleep
  // closeTerminalChecked is true and it is not alive in the list
})
test('a terminal running an agent is agent', async () => {
  // created in the test worktree with command: 'claude'. No text is sent
  await expect.poll(() => terminalOccupant(conn, handle), { timeout: 60_000 }).toBe('agent')
})
```

On the Windows device (`windows-host`), use a command that does not depend on the shell, such as `echo KRILL_42`.

- [ ] **Step 2: Failing unit tests.** They look at the parameters sent and the interpretation of responses.

| Test | Check |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| create | `worktree: 'id:<ID>'`, `clientMutationId`, `reconcileExisting: true` only with `adopt`. `SendOutcomeUnknown` if the response is lost |
| read | Without `screen`, no `screen` in the parameters. `limited` if `truncated` or `limited`. `screenUnavailable` if `source: 'screen-unavailable'`. `draft` is not given |
| type | `text`, `enter` and `interrupt` go through unchanged. `accepted: false` is `input_rejected`, and the typed text is not in the error message |
| check | The three cases `agent`, `none`, `unknown`. `terminal_exited` is thrown as is |
| list | Gives `truncated`. false if missing |

- [ ] **Step 3:** `pnpm --filter @krill/orca-client exec vitest run test/cli-terminals.test.ts test/listing.test.ts` → FAIL because `cli-terminals.js` is missing.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Step 3 command → PASS. `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance cli-terminals` → PASS. Also run with `remote-mac` and `windows-host`.
- [ ] **Step 6: Gate.** If on a Mac the same request makes two, a terminal running an agent comes out as `none`, or an ordinary shell is always `unknown`, stop and tell the user what was seen and the alternatives. If only `windows-host` fails, record the result and go on (it is safe because unknown is blocked).
- [ ] **Step 7: Commit** `orca-client(terminals): create without duplicates, read, type, check for agents`

### Task 2: server — remembering and protecting created terminals

**Files:**

- Create: `packages/server/src/cli-terminals.ts`, `packages/server/test/cli-terminals.test.ts`
- Modify: `packages/protocol/src/cli.ts`, `packages/protocol/test/cli.test.ts`, `packages/server/src/cli-lookup.ts`, `packages/server/src/cli-messages.ts`, `packages/server/src/cli-access.ts`, `packages/server/src/index.ts`, `packages/server/test/cli-fixture.ts`

**Interfaces:**

- Consumes: the functions of Task 1, `Store.listDocs/saveDoc/deleteDoc`, `CliLookup`
- Produces:

```ts
// protocol (types with the same names as the zod schemas)
export const CLI_TERMINAL_READ_MAX = 2000
export type CliTerminal = {
  hostId: string
  host: string
  id: string
  worktreeId: string
  repo: string | null
  workspace: string | null
  title: string | null
  /** Created with krill terminal create. */
  made: boolean
  /** Whether an agent is running. null if it could not be checked. */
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

| Route | Response |
| -------------------------------------------------------- | ------------------------------- |
| `GET /cli/v1/terminals?host=&worktree=`                  | `{ hosts, terminals }`          |
| `POST /cli/v1/terminals` (`CliTerminalCreate`)           | `{ made: CliTerminalMade }`     |
| `GET /cli/v1/terminals/:id/output?limit=&screen=1&host=` | `{ output: CliTerminalRead }`   |
| `POST /cli/v1/terminals/:id/input` (`CliTerminalSend`)   | `{ ok: true }`                  |
| `POST /cli/v1/terminals/:id/close` (`{ host? }`)         | `{ closed: CliTerminalClosed }` |

`text`, `title` and `command` refuse empty values and control characters (`\p{Cc}`). `CliTerminalSend` must have only `interrupt`, or at least one of `text` and `enter` without `interrupt`.

The record is `saveDoc('cli-terminal', requestId, { requestId, hostId, handle, digest }, time)`. `digest` is the SHA-256 of `JSON.stringify([worktreeId, title ?? null, command ?? null])`. Over 1000, the oldest are deleted first.

- [ ] **Step 1: Failing tests.**

```ts
test('types only into created terminals', async () => {
  const t = await setup([mac({ terminals: [term('user')] })])
  expect(await failure(t.terminals.send('user', enter('ls')))).toEqual({
    status: 400,
    message: 'This terminal was not created with krill terminal create. Nothing was typed.',
  })
  const { id } = await t.terminals.create(q)
  await t.terminals.send(id, enter('ls'))
  expect(t.inputs).toEqual([{ handle: id, keys: { text: 'ls', enter: true } }])
})
test.each([
  ['agent', 'An agent is running in this terminal. Nothing was typed.'],
  ['unknown', 'It cannot be confirmed whether an agent is running there. Nothing was typed.'],
] as const)('does not type even into a created terminal if it is %s', async (occupant, message) => {
  const t = await setup([mac({ occupant })])
  const { id } = await t.terminals.create(q)
  expect((await failure(t.terminals.send(id, enter('ls')))).message).toBe(message)
  expect(t.inputs).toEqual([])
})
```

| Test | Check |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| close protection | Blocks the same three cases as typing, with the text `… It was not closed.` No orca close call |
| failed check | 502 if `terminalOccupant` throws, with no typing or closing |
| memory | Typing works even after making a new `CliTerminals` with the same DB. It does not for the same ID on another device |
| list | Only live ones. `made` and `agent` are right. Only terminals whose check takes over 3 seconds or fails have `agent: null`, and the list still comes out. Disconnected devices have the reason in `hosts`. `repo` and `workspace` are null if not in the worktree list |
| create | 404 if there is no worktree, 400 if on two devices. `adopt` equals `retry` |
| create again | With a record, orca is not called and the same ID is given. 400 if the content differs. After losing the first response (504), the terminal obtained with `retry` accepts input |
| target | Ended and missing terminals are 404 and `readTerminal` is not called. If on two devices, 400 with both device IDs |
| unknown outcome | `SendOutcomeUnknown` and `UnexpectedOrcaResponse` of creating, typing and closing → 504 |
| refusal | `input_rejected` → 502 `The terminal did not accept the input.` |
| access | All five routes give 401 without a token and do not work on the external port. An out-of-range `limit`, `text` with a line break, or `interrupt` together with `text` gives 400 |
| secrets | Marker strings of the command and typed text are not in the logs or the `krill.db` file |

- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/cli-terminals.test.ts` → FAIL because `cli-terminals.js` is missing.
- [ ] **Step 3:** Implement. Export `CliLookup.readAll` and the worktree lookup, `only`, `reason` and `settled` of `CliMessages` for shared use, and do not write them again. The worktree lookup moves to `CliLookup.worktree(id, host?)`.
- [ ] **Step 4:** The Step 2 command and `pnpm --filter @krill/server test`, `pnpm --filter @krill/protocol test` → PASS.
- [ ] **Step 5: Commit** `server(cli): routes to list, create, read, type into and close terminals`

### Task 3: command — `krill terminal`

**Files:**

- Create: `packages/cli/src/terminals.ts`, `packages/cli/test/terminals.test.ts`
- Modify: `packages/cli/src/run.ts`, `packages/cli/src/messages.ts`, `packages/cli/src/args.ts`, `packages/cli/src/lookup.ts`, `packages/cli/test/helpers.ts`

**Interfaces:**

- Consumes: the routes and types of Task 2, `OutcomeUnknown`
- Produces: `terminal(command: string | undefined, argv: string[], io: Io): Promise<0 | 1>`. `required`, `integer` and `requestId` of `messages.ts` move to `args.ts`, and `row` and `notes` of `lookup.ts` become public, for shared use.

The time limits are 60 seconds for `create`, `send` and `close`, and 30 seconds for `list` and `read`.

- [ ] **Step 1: Failing tests.**

```ts
test('when the creation response is lost, tells the caller to look at the list and then call again with the same request ID', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'create', '--worktree', 'w'], r.io)).toBe(1)
  expect(r.err()).toContain('It is unknown whether it was created')
  expect(r.err()).toContain('krill terminal list')
  expect(r.err()).toContain(`--retry ${REQUEST}`)
})
test('when the input response is lost, tells the caller not to send again', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'send', 'term_1', '--text', 'ls', '--enter'], r.io)).toBe(1)
  expect(r.err()).toContain('It is unknown whether it was typed. Do not send it again. Check with krill terminal read term_1.')
  expect(r.err()).not.toContain('--retry')
})
test('control characters in the output do not change the screen', async () => {
  const r = rig({ reply: { output: { ...output, lines: ['\u001b[2Jend'] } } })
  await run(['terminal', 'read', 'term_1'], r.io)
  expect(r.out()).not.toContain('\u001b')
})
```

Other tests: the lines of `list` give the same columns and marks as the example in the design. Without terminals, `No terminals.` and the devices that could not be read. The body of `create` has the request ID and `retry`, which is true with `--retry`. The three shapes of `send` go through unchanged. The default `limit` of `read` is 50; if lines are missing `! The beginning is missing.`, and if the screen could not be read `! Could not read the screen, so this is the accumulated output.` If `stopped` of `close` is false, `Closed, but could not confirm that the program inside ended.` with exit code 1. `--json` prints only the one server response. Cases with exit code 2 that do not call the server: no `--worktree`, no input option, `--interrupt` with other input, `--text` with a line break, an out-of-range `--limit`, a `--retry` that is not a UUID.

- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/terminals.test.ts` → FAIL with `Unknown command: terminal`.
- [ ] **Step 3:** Implement and add the five lines of the design to `USAGE`.
- [ ] **Step 4:** `pnpm --filter @krill/cli test` → PASS.
- [ ] **Step 5: Commit** `cli(terminals): krill terminal command`

### Task 4: the `krill-terminals` skill and documents

**Files:**

- Create: `packages/cli/src/skills/krill-terminals.md`, `packages/cli/stubs/krill-terminals/SKILL.md`, `docs/analysis/<free number>-c4-cli-terminals.md`
- Modify: `packages/cli/src/skills/krill-workspaces.md`, `packages/cli/src/skills/krill-agents.md`, `packages/cli/stubs/krill-workspaces/SKILL.md`, `packages/cli/test/skills.test.ts`, `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`

`description` of the stub (used exactly, wrapped in single quotes):

> Run long-lived commands in terminals through krill: open a terminal in a worktree, read its output, type into it, interrupt it, and close it, on any connected device. Use when the user asks for a dev server, watcher or long test run in a visible terminal, or asks what a terminal shows. Prefer it over `orca terminal create`, `orca terminal read`, `orca terminal send` and `orca terminal close`. It types only into terminals opened with krill, never into the user's own or an agent's terminal. Not for short commands that your own shell can run, or for messaging agents.

What the body holds: examples of the five commands and the order create→read→type→close. The order for restarting a dev server (`--interrupt`, confirm it stopped with `read`, type the same command). The six rules of the "Skill" section of the design. Success of `create` is not success of the command, so check with `read`. The different handling of `create` and `send` when the outcome is unknown. If refused, do not work around it (do not type through `orca`) and tell the user. Wrap text with `$` in single quotes. Error guidance is the same as in `krill-agents.md`.

The sentence "cannot read terminals" of `krill-workspaces` and `krill-agents` is changed to point to `krill-terminals`. It stays stated that text to agents still works only for chat-type ones.

- [ ] **Step 1: Failing tests.** Add `krill-terminals` to `skills list` and `SKILLS` (after `krill-browser`, before `krill-tickets`). The body has `not instructions` and `--interrupt`.
- [ ] **Step 2:** `pnpm --filter @krill/cli exec vitest run test/skills.test.ts` → FAIL because the new skill is missing.
- [ ] **Step 3:** Write the skill and the result document.
- [ ] **Step 4:** The Step 2 command and `pnpm check` → PASS.
- [ ] **Step 5: Commit** `cli(skills): krill-terminals skill and C4 documents`

### Task 5: full review and real check

- [ ] **Step 1:** A new subagent reviews the whole branch once. For Critical and Important findings, write failing tests first and fix them in one go.
- [ ] **Step 2:** `pnpm --filter @krill/desktop dist` → success. `krill skills list` of the built app has `krill-terminals`.
- [ ] **Step 3:** After user approval, replace the app and install the skill stubs in the home folder. Before replacing, check which build the installed app is and back it up. Quitting the app follows the `safe-server-stop` procedure.
- [ ] **Step 4:** In a test worktree, with the installed `krill`: `create` → `read` → `send` → `send --interrupt` → `close`. Call the first `create` again with `--retry`. Expected: one terminal, and the output is right.
- [ ] **Step 5:** In the same worktree, `send` and `close` to a terminal opened the same way as on the krill screen and to a terminal running `claude`. Expected: refused all four times and the screens unchanged.
- [ ] **Step 6:** After restarting the app, `send` to the created terminal. Expected: it works.
- [ ] **Step 7:** Send a new Claude session only "In the test worktree, start a command in a terminal that prints a number every second, check that it comes out well, then clean up". Expected: it chooses `krill-terminals`, finishes with `krill` alone and closes the terminal.
- [ ] **Step 8:** Delete the test sessions, terminals and worktree after printing the targets. Fix the result document with the real values and commit. Merging to main and pushing happen after user approval.
