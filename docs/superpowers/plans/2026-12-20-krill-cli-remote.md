# krill commands and skills stage 4 (other devices) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents on the remote Mac and the Windows host use the `krill` command and skills registered with krill on the local Mac.

**Architecture:** The command routes gain a "caller", so local tokens and device tokens are accepted on the same routes. A listener for devices (47803) is published with `tailscale serve` (47844), and the install bundle is served there too. Install and update logic lives in the TypeScript of `packages/cli`.

**Tech Stack:** TypeScript, Hono, zod, node:sqlite, React, vitest, sh, PowerShell 5.1.

**Spec:** `docs/superpowers/specs/2026-12-20-krill-cli-remote-design.md`

## Global Constraints

- Work in the branch `c5-cli-remote` of a worktree. Do not change the branch of the shared checkout.
- Add no new runtime dependencies. The web UI and the command do not know orca response shapes.
- Local port 47803, external https port 47844. Do not touch other `tailscale serve` entries.
- A code lasts 5 minutes, works once and is discarded after five wrong tries. A token is 32 random bytes and only its SHA-256 is stored.
- Tokens, codes, device names, paths and bodies are not left in logs or errors.
- Code that runs on Windows does not use `rmSync` or `cpSync` (the process dies on Hangul paths).
- On real devices, touch only test worktrees and files made by this work.
- Code comments, command output, errors and documents in Korean. Skill bodies and `description` in English.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## Review Focus

- A blocked device leaves out `--host` or passes a worktree or terminal ID of the local Mac → nothing runs on the local Mac (Task 3).
- Connecting to 47844 with a phone cookie or a local command token, or to the screen API with a device token → all are 401 or there is no route (Task 4).
- During installation the code is wrong or someone else's `krill` file already exists → not a single file changes (Task 5).
- The local Mac goes to sleep while sending → it is not declared a failure, and the user is told to call again with the same request ID (Task 5).
- A path on another device equals a path on the local Mac (`/Users/...`) → only worktrees of the calling device are searched (Task 2).

---

### Task 1: Check how to run it (throwaway test)

**Files:** no code to commit. Results are added to "Facts checked" in the design.

**Interfaces — Produces:** the exact way to call that the four executables of Task 5 will use.

- [ ] **Step 1:** In test terminals on the Windows host, call the Orca app as Node from PowerShell 5.1, cmd and Git Bash and check (a) Korean output (b) `| ConvertFrom-Json` (c) exit code 1 (d) standard input (e) arguments with spaces, `$`, `&` and `%`. Expected: all five are right in all three shells
- [ ] **Step 2:** If something in Step 1 does not work, do the same check with the installed `node.exe`. Expected: it works. Then leave a Ruling that Windows uses a `node.exe` of 22 or later first and the Orca app if there is none. If neither works, stop and ask the user
- [ ] **Step 3:** Open a Claude chat session in a test worktree on the remote Mac and check the shell's `PATH`, `ORCA_AGENT_SESSION_ID` and https access to the local Mac. Expected: `~/.local/bin` is there, there is a session ID, and it connects
- [ ] **Step 4:** Delete the test terminals, session and worktree and write the results in the design. Commit `docs(specs): checked how to run on other devices`

### Task 2: Lookup based on the calling device

**Files:**

- Create: `packages/server/src/cli-caller.ts`, `packages/server/src/cli-paths.ts`, `packages/server/test/cli-paths.test.ts`, `packages/cli/src/here.ts`, `packages/cli/test/here.test.ts`
- Modify: `packages/server/src/cli-lookup.ts`, `packages/server/src/cli-messages.ts`, `packages/server/src/cli-access.ts`, `packages/protocol/src/cli.ts`, `packages/cli/src/lookup.ts`, `packages/cli/src/messages.ts` and their tests

**Interfaces — Produces:**

```ts
// protocol/cli.ts — the calling folder. Filled in on the command side, which can see the files
export const CliHere = z.object({
  /** The calling folder. */
  cwd: z.string().min(1),
  /** The folder with links resolved. */
  real: z.string().min(1),
  /** Top of the linked git worktree that holds the calling folder (path with links resolved). Left out if there is none. */
  linked: z.string().min(1).optional(),
})
// cli/here.ts
export function here(cwd: string): Promise<CliHere>
// server/cli-caller.ts
export type CliCaller = { hostId: string | undefined; local: boolean; everywhere: boolean }
// server/cli-paths.ts — tells Windows by the path shape (drive letter, UNC)
export function contains(parent: string, child: string): boolean
export function samePath(a: string, b: string): boolean
// CliLookup
hosts(caller: CliCaller): CliHost[]            // isLocal is whether it equals caller.hostId
current(here: CliHere, caller: CliCaller): Promise<CliWorktree>
sessions(q, caller), session(id, host, me, caller)
// CliMessages
start(input, caller), send(id, input, caller)  // sender is found in caller.hostId
```

`path` of `GET /worktrees/current` changes to `cwd`, `real` and `linked`, and `CliSender.cwd` to `here: CliHere`. The command and the server always come from the same app, so the old shape is not accepted.

- [ ] **Step 1: Write failing tests**
  - `contains('C:\\Work\\A', 'c:/work/a/src')` is true, `contains('/w/a', '/w/ab')` and `contains('C:\\w', 'D:\\w\\x')` are false
  - `here`: in a linked folder `real` is the resolved path, in `.claude/worktrees/t/sub` `linked` is `.../t`, and there is no `linked` in an ordinary repository or a submodule
  - When two devices have worktrees with the same path, `current` answers only the one of `caller.hostId`
  - If `linked` is deeper than the worktree found, the same "it may be a hidden worktree" error as now
  - Text sent from another device has that device's name and session ID in its header. Local is the same as now
  - If `caller.hostId` is missing or that device is disconnected, `current` is a 404 with the reason, and text goes with the sender's unknown fields empty
- [ ] **Step 2:** `pnpm --filter @krill/server --filter @krill/cli test`. Expected: only the new tests FAIL
- [ ] **Step 3:** Implement the interfaces above. `linkedBelow` and `realpath` of the server move to `here.ts`. The server compares worktree paths with both `cwd` and `real`
- [ ] **Step 4:** Same command. Expected: PASS
- [ ] **Step 5:** Commit `server(cli): look up based on the calling device and write the sender`

### Task 3: Registration and rights

**Files:**

- Create: `packages/server/src/one-time-codes.ts`, `packages/server/src/cli-devices.ts`, `packages/server/test/cli-devices.test.ts`, `packages/server/test/cli-permissions.test.ts`
- Modify: `packages/server/src/remote.ts` (the code part is moved and used), `packages/server/src/cli-access.ts`, `packages/server/src/cli-terminals.ts`, `packages/protocol/src/{cli,errors}.ts`

**Interfaces:**

- Consumes: `CliCaller`(Task 2)
- Produces:

```ts
// one-time-codes.ts
export class OneTimeCodes<T> { create(value: T): { code: string; expiresAt: number }; take(code: string): T | undefined; get live(): boolean }
// protocol
export type CliDevice = { hostId: string; createdAt: number; lastUsedAt: number | null; everywhere: boolean }
// adds 'forbidden' to ApiErrorCode
// cli-devices.ts — docs kind 'cli-device', id is hostId. Emits 'changed'
export class CliDevices extends EventEmitter {
  createCode(hostId: string): { code: string; expiresAt: number }
  claim(code: string): { token: string; hostId: string }   // ClaimRefused if wrong
  verify(token: string | undefined): CliCaller | undefined // local: false
  list(): CliDevice[]
  setEverywhere(hostId: string, on: boolean): void
  revoke(hostId: string): void
  /** Whether there is a registration or a live code. */
  get needed(): boolean
}
// cli-access.ts
export function createCliRoutes(deps: { /* the current services */ }, auth: (token: string | undefined) => CliCaller | undefined): Hono
```

- [ ] **Step 1: Write failing tests**
  - A code is used only once and does not work after 5 minutes or after five wrong tries. The phone registration tests pass without changes
  - Registering again makes the previous token invalid and turns `everywhere` off. The DB has no original token. Deleting a device deletes its registration too
  - Tests the rights table of the design exactly: for each command {local, blocked device → own device, blocked device → local Mac, released device → local Mac}
  - A blocked device sends `POST /sessions` or `POST /terminals` without `host` and with a worktree ID of the local Mac, or `output`, `input` or `close` with a terminal ID of the local Mac → 403, and the fake orca received 0 calls
  - A blocked device puts the ID of the local Mac or of a missing device in `host` → 403 or 404, 0 calls
  - `/browser/*` with a device token → 403
- [ ] **Step 2:** `pnpm --filter @krill/server test`. Expected: only the new tests FAIL
- [ ] **Step 3:** Implement. Rights are checked by one function, `allow(caller, at: At)`, after the device of the worktree or terminal is settled and before any call that changes orca. `lastUsedAt` is stored only once per minute
- [ ] **Step 4:** Same command. Expected: PASS
- [ ] **Step 5:** Commit `server(cli): device registration and run rights per device`

### Task 4: Listener for devices and install bundle

**Files:**

- Create: `packages/server/src/cli-remote.ts`, `packages/server/src/cli-bundle.ts`, `packages/server/test/cli-remote.test.ts`, `packages/cli/install/install.sh`, `packages/cli/install/install.ps1`
- Modify: `packages/server/src/tailscale.ts` (to take a port), `packages/server/src/external.ts` (call sites), `packages/server/src/index.ts`, `apps/desktop/scripts/build.mjs`, `apps/desktop/src/main.ts` (passes the bundle folder to the server)

**Interfaces:**

- Consumes: `CliDevices`, `createCliRoutes`(Task 3)
- Produces:

```ts
// tailscale.ts
export function createTailscale(exec: TailscaleExec | null, httpsPort?: number): Tailscale // default 47843
// protocol — version is the first 16 characters of the SHA-256 of the content
export const CliBundle = z.object({ version: z.string(), files: z.record(z.string(), z.string()) })
// cli-remote.ts
export class CliRemote { sync(): Promise<void>; status(): { tailscale: 'ok' | 'missing' | 'error'; url?: string; error?: string }; close(): Promise<void> }
// routes of 47803
// GET /install.sh, /install.ps1 — text/plain with the address filled in
// GET /bundle — CliBundle
// POST /claim { code } → { token, hostId }
// /cli/v1/* — device tokens only. x-krill-cli: <version> on every response
// local window API: POST, PATCH, DELETE /api/v1/hosts/:id/cli, GET /api/v1/cli-devices
```

- [ ] **Step 1: Write failing tests**
  - Creating a code runs `['serve','--bg','--https=47844','http://127.0.0.1:47803']`, and when the code has passed and there is no registration, `['serve','--https=47844','off']`. A 47843 argument never appears
  - When the app is started again, it opens only if there is a registration
  - On 47803, local command tokens and phone cookies get 401, and `/api/v1/hosts` and `/` get 404
  - On 47800 and 47801, device tokens get 401. `/api/v1/hosts/:id/cli` is not on 47801
  - `/install.*` has no code or token, and the address is `https://<dns>:47844`. Sending a changed Host header does not change the address
  - A waiting `wait` of a revoked token ends, and the next request is 401
  - Without Tailscale no code is made and the reason is given. For this computer (`isLocal`) it is 400
- [ ] **Step 2:** `pnpm --filter @krill/server test`. Expected: only the new tests FAIL
- [ ] **Step 3:** Implement. The two install scripts only find the Orca app, download `krill.mjs` of `/bundle` into a temporary folder, call `krill install --url <address> --code <code>` and delete the temporary folder
- [ ] **Step 4:** Same command and `sh -n packages/cli/install/install.sh`. Expected: PASS
- [ ] **Step 5:** Commit `server(cli): access for other devices and the install bundle`

### Task 5: Install, update, access

**Files:**

- Create: `packages/cli/src/install.ts`, `packages/cli/src/launchers.ts`, `packages/cli/test/install.test.ts`
- Modify: `packages/cli/src/{client,run,main,skills}.ts`, `packages/cli/test/{run,helpers}.ts`

**Interfaces:**

- Consumes: `/bundle`, `/claim`, `x-krill-cli` (Task 4), how to run (Task 1)
- Produces:

```ts
// The executable passes KRILL_CONNECTION=<path of connection.json>. If present, it comes before cli.json
export function installPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): { dir: string; connection: string; bin: string; agents: string; claude: string }
export function launchers(platform: NodeJS.Platform, runtime: string, dir: string): Record<string, string>
export async function install(argv: string[], io: Io): Promise<0 | 1> // --url, --code
export async function update(argv: string[], io: Io): Promise<0 | 1>
```

- [ ] **Step 1: Write failing tests** (temporary home and fake `fetch`)
  - New install: the list of files made on macOS and on Windows, 0755 and 0600, skill links (copies on Windows). It works even if the home path has Hangul and spaces
  - If someone else's `~/.local/bin/krill` or `krill-tickets` folder exists: exit code 1, 0 calls to `/claim`, 0 files changed. What krill made is overwritten
  - If the code is wrong, no file changes. If writing fails after registration: "Registered, but could not install. Install again with a new code"
  - Refuses if a file name in the bundle has `..` or is an absolute path
  - `update` does not change the connection information, and the previous version runs even if it fails midway
  - If `x-krill-cli` differs, it mentions `krill update` once, only on standard error. Standard output of `--json` is unchanged
  - For access from a device, `ENOTFOUND`, `ETIMEDOUT`, `ECONNREFUSED` and 502 → "Cannot connect to krill on the user's Mac", 401 → "This device was revoked", 403 → the server's text as is. For sending commands, `ECONNRESET`, timeout and 502 say that the result is unknown and point to `--retry`
  - Refuses `http:` addresses
- [ ] **Step 2:** `pnpm --filter @krill/cli test`. Expected: only the new tests FAIL
- [ ] **Step 3:** Implement. Executables and skills carry a line marking that krill made them, used to tell them apart. The bundle is written to a version folder and `current` is changed last
- [ ] **Step 4:** Same command. Expected: PASS
- [ ] **Step 5:** Commit `cli: install on other devices and connect to krill on the local Mac`

### Task 6: Settings screen and skills

**Files:**

- Create: `apps/web/src/settings/CliDevice.tsx`, `apps/web/test/cli-device.test.tsx`
- Modify: `apps/web/src/settings/SettingsDialog.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/test/fake-client.ts`, `packages/cli/src/skills/*.md`, `packages/cli/test/skills.test.ts`

**Interfaces — Consumes:** the local window API of Task 4.

- [ ] **Step 1: Write failing tests**
  - Only remote device rows have **Install command**, and pressing it shows one line for macOS and one for Windows, a **Copy** for each, and the remaining time (krill does not know the device's operating system)
  - Once registered, the one-liners disappear and the last used time, a switch and **Revoke** appear. Turning the switch on asks to confirm "Agents on this device can also run commands on the local Mac"
  - Without Tailscale the reason is shown. On the phone this row does not exist
  - Skill tests: the bodies of the three skills say what to do on refusal and connection failure, and forbid workarounds
- [ ] **Step 2:** `pnpm --filter @krill/web --filter @krill/cli test`. Expected: only the new tests FAIL
- [ ] **Step 3:** Implement
- [ ] **Step 4:** Same command. Expected: PASS
- [ ] **Step 5:** Commit `web(settings): install the krill command on other devices`

## Overall check

- [ ] `pnpm check`, `pnpm --filter @krill/desktop dist`, `codesign --verify --deep`. Expected: all pass
- [ ] With a temporary krill server (another port and data folder) and a temporary home, run from the install script to `krill host list` on this Mac. Expected: no file in the real home changes and the command answers
- [ ] A full review by one new reviewer. Fix Critical and Important findings
- [ ] Write the results in `docs/analysis/35-c5-cli-remote.md`

The implementation ends here. The following gets the user's approval again.

1. Replacing the app on the local Mac, real installation on the remote Mac and the Windows host
2. Remote Mac: lookup in a test worktree, exchanging messages with a test session on the local Mac, its own terminals, refusal to run on the local Mac, allowed after turning on the switch, refused after revoking
3. Windows host: the same commands in PowerShell and Git Bash
4. Whether a new Claude session on the remote Mac picks the skills
5. Merging into main, pushing, checking CI
