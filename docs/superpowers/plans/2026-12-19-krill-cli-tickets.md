# krill command and skills stage 1 (tickets) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents on the local Mac read and create tickets and move them to Review with the `krill ticket` command and the `krill-tickets` skill.

**Architecture:** The krill server opens the command-only route `/cli/v1/tickets` on the local port and writes the address and token to `cli.json`. The new package `packages/cli` reads it and makes the calls. The desktop app carries both the command and the skill.

**Tech Stack:** TypeScript, Hono, zod, `node:util` parseArgs, esbuild, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-krill-cli-tickets-design.md`

## Global Constraints

- Start from main after `b7-workflows` is merged into it, because it changes the same `index.ts` and `tickets.ts`.
- Work in a separate worktree and the branch `c1-cli-tickets`. Do not change the branch of the shared checkout.
- No new runtime dependency.
- Code comments, command output, errors and documents in Korean. Skill body and `description` in English (the same way as the user's other agent skills).
- The token is not left in logs, errors or command output.
- Tests use only temporary data folders. The data of the installed app is not touched.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## Review Focus

- The app crashed and an old `cli.json` remains → a failed connection is explained as "the krill app is not running" (Task 2).
- The Codex sandbox blocks local connections (`EPERM`, `EACCES`) → distinguished from the app being off, with guidance to run again with escalated permissions (Task 2).
- A missing ticket, `KRL-0`, `krl-12` → a missing number is 404, a wrong key is a usage error, and lowercase is allowed (Tasks 1 and 2).
- The body is over 8000 characters or the file is missing → no ticket is created and the reason is given (Tasks 1 and 2).
- The app path has spaces or it runs through a link → works as is (Task 3).

---

### Task 1: server — command-only routes and `cli.json`

**Files:**
- Create: `packages/protocol/src/cli.ts`, `packages/server/src/cli-access.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/server/src/index.ts`
- Test: `packages/server/test/cli-access.test.ts`

**Interfaces — Produces:**

```ts
// protocol
export const CliConnection: z.ZodType<{ v: 1; url: string; token: string }>
export const CliTicketCreate // strict: title (required), body (optional). Same length limits as TicketInput
export const CliTicketUpdate // strict: status, link. At least one of the two required
export type CliTicket = {
  key: string; title: string; body: string; tag: string
  status: TicketStatus; assignee: string | null; link: string; updatedAt: number
}
export function parseTicketKey(s: string): number | undefined // /^KRL-([1-9]\d*)$/i

// server
export const CLI_FILE = 'cli.json'
export function writeCliConnection(dataDir: string, c: CliConnection): void
export function removeCliConnection(dataDir: string, token: string): void
export function mountCliRoutes(app: Hono, o: { token: string; tickets: TicketsService; teams: TeamsService }): void
```

Routes and responses: `GET /cli/v1/tickets?status=` → `{ tickets: CliTicket[] }`. `GET /cli/v1/tickets/:key`, `POST /cli/v1/tickets`, `PATCH /cli/v1/tickets/:key` → `{ ticket: CliTicket }`. Errors are the existing `ApiError`.

- [ ] **Step 1: Write failing tests.** Start `startKrillServer` with a temporary `dataDir` and call it with the token of `cli.json`.
  - `cli.json is 0600 and does not hold the session token`: `mode & 0o777 === 0o600`, no `TOKEN` in the content, no file after shutdown.
  - `the command token works only on the ticket routes`: `/cli/v1/tickets` 200, `/api/v1/hosts` and `/api/v1/tickets` 401. Without a token or with the session token, `/cli/v1/tickets` 401.
  - `creates, reads and moves a ticket`: POST → `KRL-1`, `todo`; PATCH `{status:'review', link:'PR #52'}` → both values applied; 1 item in `GET ?status=review`; `GET krl-1` 200.
  - `the assignee comes out as the member name`: `assignee === 'Seoha'` for a ticket assigned to a member.
  - `refuses wrong requests`: `KRL-0` 400, `KRL-99` 404, an empty PATCH, an unknown state, a body of 8001 characters and `title` in PATCH 400, DELETE 404.
  - `a changed ticket reaches the screen`: the screen WS receives `tickets.changed` and the state is `review`.
  - `the external port has no command routes`: open the external port the way `external.test.ts` does and POST with the command token → the number of tickets does not grow.
- [ ] **Step 2:** `pnpm --filter @krill/server test -- cli-access` → fails because there is no `cli.json`.
- [ ] **Step 3: Implement.** The token is `randomBytes(32).toString('hex')`, compared with `sameToken`. `mountCliRoutes` attaches only to the local app, before static file handling, and ends the rest of `/cli/*` with 404 `not_found`. The file is written to a 0600 temporary file in the same folder and then renamed. It is written after the server has its port, and deleted on shutdown only when the token is its own.
- [ ] **Step 4:** The same command passes.
- [ ] **Step 5:** After `pnpm check` passes, commit `server(cli): command-only ticket routes and connection file`.

### Task 2: `packages/cli` — ticket commands and skill output

**Files:**
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/src/main.ts`, `run.ts`, `client.ts`, `skills.ts`, `packages/cli/src/skills/krill-tickets.md`, `packages/cli/stubs/krill-tickets/SKILL.md`
- Test: `packages/cli/test/run.test.ts`, `packages/cli/test/skills.test.ts`

**Interfaces:**
- Consumes: `CliConnection`, `CliTicket`, `CliTicketCreate`, `CliTicketUpdate`, `parseTicketKey` of Task 1.
- Produces:

```ts
export type Io = {
  out(s: string): void; err(s: string): void
  env: NodeJS.ProcessEnv; home: string
  stdin(): Promise<string>; fetch: typeof fetch
}
export function run(argv: string[], io: Io): Promise<0 | 1 | 2>
```

The location of the connection file is `KRILL_USER_DATA`, or `<home>/Library/Application Support/krill` if missing. Skills are read from `new URL('./skills/', import.meta.url)`.

- [ ] **Step 1: Write failing tests.** Uses a fake `fetch` and temporary folders.
  - The four commands call with the right method, path, body and Bearer header and return 0. `--json` prints only one JSON equal to the server response.
  - The human `list` prints `KRL-12  review  title  assignee` on one line, and `No tickets.` if there are none.
  - `--body-file -` reads stdin, and a path reads the file. A missing file gives 1 without calling `fetch`.
  - create without a title, an empty update, `KRL-0`, and unknown options and commands give 2 without calling `fetch`.
  - A missing `cli.json` and `ECONNREFUSED` give 1, `The krill app is not running. Open the app and try again.`
  - `EPERM` and `EACCES` (reading the file and the `cause` of `fetch`) give 1, `The sandbox blocked the connection to krill. Run the same command again with escalated permissions.`
  - A server 404 gives 1 with the server message. In every case the output has no token.
  - `skills list` prints `krill-tickets`, and `skills get krill-tickets` the whole body. `skills get ../x` gives 2.
  - The subcommands and options of every `krill ticket` example in the body exist in the real parser. The frontmatter `name` of the stub is `krill-tickets`, and it holds `krill skills get krill-tickets`.
- [ ] **Step 2:** `pnpm install && pnpm --filter @krill/cli test` → fails because the module is missing.
- [ ] **Step 3: Implement.** The `description` of the stub is fixed as follows.

```text
Read and update krill tickets (KRL-n) through the krill CLI. Use when a task names a KRL-n ticket, when work that came from a krill ticket is finished, or when the user asks to list or create krill tickets. Not for Linear, Jira or GitHub issues.
```

  The body holds the rules of the spec's "Skills" section in the order Read first, Start, Finish, Blocked, Create, Safety, Errors. Create says to use it only when the user asks.
- [ ] **Step 4:** The same command passes.
- [ ] **Step 5:** After `pnpm check` passes, commit `cli(tickets): krill ticket command and skill`.

### Task 3: putting the command in the desktop app

**Files:**
- Create: `apps/desktop/cli/krill` (sh with execute permission)
- Modify: `apps/desktop/scripts/build.mjs`, `apps/desktop/electron-builder.yml`, `apps/desktop/package.json`
- Test: `apps/desktop/test/cli-launcher.test.ts`, `apps/desktop/test/main-smoke.test.ts`

**Interfaces:**
- Consumes: `packages/cli/src/main.ts`, `packages/cli/src/skills/`, `packages/cli/stubs/`.
- Produces: `krill.app/Contents/Resources/cli/{krill,krill.mjs,skills/,stubs/}`.

- [ ] **Step 1: Write failing tests.**
  - `runs through a link and a path with spaces`: in a temporary `My Apps/krill.app/Contents` layout, place the launcher script and a fake `MacOS/krill` that prints its arguments as they are, and run it through a relative link in another folder. The arguments received are `Resources/cli/krill.mjs`, `ticket`, `create`, `--title`, `two words`, and the environment has `ELECTRON_RUN_AS_NODE=1` and no `NODE_OPTIONS`. The exit code is passed on unchanged.
  - `main-smoke`: while the app is up, running `out/cli/krill.mjs ticket list --json` with the same `KRILL_USER_DATA` gives `{"tickets":[]}`.
- [ ] **Step 2:** `pnpm --filter @krill/desktop test` → fails because there is no launcher script.
- [ ] **Step 3: Implement.** `build.mjs` bundles the CLI as ESM `out/cli/krill.mjs` and copies the launcher script, `skills` and `stubs` to `out/cli`. `electron-builder.yml` puts `out/cli` in `extraResources` as `cli` and leaves it out of `files`.
- [ ] **Step 4:** The same command passes.
- [ ] **Step 5:** After `pnpm --filter @krill/desktop dist`, `apps/desktop/dist/mac-arm64/krill.app/Contents/Resources/cli/krill skills get krill-tickets` prints the body, and `codesign --verify --deep --strict apps/desktop/dist/mac-arm64/krill.app` succeeds.
- [ ] **Step 6:** After `pnpm check` passes, commit `desktop(cli): include the krill command and skills in the app`.

### Task 4: real check and documents

**Files:**
- Create: `docs/analysis/19-c1-cli-tickets.md` (the next number if it is already used at merge time)
- Modify: `docs/analysis/README.md`, `CLAUDE.md` (`packages/cli` in the repository layout table), `docs/superpowers/specs/2026-12-18-krill-design.md` (link to the new design in the later bundles)

- [ ] **Step 1: Get user approval.** After checking where the current installed app is, show every path to be changed: replacing the installed app, the `~/.local/bin/krill` link, the `~/.agents/skills/krill-tickets` copy, the `~/.claude/skills/krill-tickets` link. If the same name already exists, ask instead of overwriting.
- [ ] **Step 2: Install only the approved items.** `command -v krill` and `krill ticket list` succeed in a new orca terminal.
- [ ] **Step 3: Check with Claude.** Create a test worktree and the test ticket `C1 test: read the first line of README`. With the kanban open, send Claude only `Handle KRL-n`. Check that it loads the skill, reads the ticket and moves it to Review, and that this shows in the kanban without a reload.
- [ ] **Step 4: Check with Codex.** Do the same with a new test ticket and record whether the sandbox guidance is needed.
- [ ] **Step 5: Clean up.** Print the targets first and delete only the test tickets, sessions and worktree created this time.
- [ ] **Step 6:** Write in the result document what was built, what was left out, the number of tests and the real results of the two agents. After `pnpm check` passes, commit `docs(cli): ticket command check results`.
