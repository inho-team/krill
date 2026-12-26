# B1a foundation and desktop terminal implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With one krill app (Electron) installed on the local Mac, open and use the orca terminals of the local Mac, the remote Mac and the Windows host in real time inside the mockup's chrome (header, Spaces on the left, tab row, status bar).

**Architecture:** pnpm workspace. `packages/orca-client` is the orca connector that turns the B0 probe code into product code (the orca clone at a pinned commit bundled with esbuild). `packages/server` is a Node server (Hono + ws) running inside Electron main that translates orca RPC into krill API v1 of `packages/protocol`. `apps/web` (React + Vite + xterm.js) knows only the krill API. `apps/desktop` starts the server and handles the window and tray.

**Tech Stack:** Node 26 (development), Electron 45 (running), TypeScript strict, pnpm workspace, Hono 5 + `@hono/node-server`, `ws`, `zod`, `node:sqlite`, React 19, Vite 8, `@xterm/xterm` 6, `@fontsource/*`, vitest, `@testing-library/react`, Playwright (screen comparison), oxlint, prettier.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (sections 4, 5, 6.1, 6.3, 7 B1, 8 and 9). Screen dimensions are in `docs/analysis/01-design-mockup.md` and orca behavior in `docs/analysis/10-b0-orca-connection.md`.

**Splitting B1 (user decision, 2026-12-19):** B1a, this plan → install, use and give feedback → B1b agent tab → B1c mobile, external authentication, phone size. B1a does not include the agent tab, external exposure, authentication or mobile layout.

## Global Constraints

- Code rules (user approved, 2026-12-19): TypeScript `strict`, oxlint + prettier, vitest, commit only when `pnpm check` (type check, lint, formatting, tests) passes. Code comments in Korean.
- Documents and commits in Korean, commit format `area(scope): Korean summary`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No `/Users/` absolute paths in documents. Tokens, pairing codes, device names and user names are not left in commits, logs or screenshots (B0 risk 6).
- orca code: MIT, pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` (`docs/references/orca`). Source and full text in `packages/orca-client/NOTICE.md`. Verified orca apps 1.4.310 (local Mac) and 1.4.295 (remote Mac), runtime protocol 3.
- Do not start an `orca serve` only for krill. Attach to the running orca app. The local Mac is attached by pairing too (`orca pair --address 127.0.0.1`) (design 5.1).
- The server opens only on `127.0.0.1` (external exposure is B1c).
- The web UI does not know orca formats. Every krill API item carries a `hostId` (design 6.1).
- Unknown orca responses are not passed over silently: an error with the method name and the value received is raised up to the screen (design 6.3).
- Screens follow the mockup's dimensions, colors and text exactly (`01-design-mockup.md` sections 3, 4.0, 4.1 and 4.5, and "Easy to get wrong" in section 7.1). Fonts Inter, Noto Sans KR and JetBrains Mono are all bundled in 400, 500, 600 and 700. Korean and English, defaulting to the OS language.
- Tabs inside one window. Do not open several windows.
- macOS signing is `--adhoc` (Developer ID later).
- When ending a local process, only SIGTERM to the exact PID (`pkill -f` and `killall` are forbidden).
- Tests do not touch orca sessions in real use. Conformance tests create and delete only test repositories, worktrees and terminals. The cleanup script prints targets before deleting, and deletes only when the id ends with the test path and it is not the main worktree (B0 incident).

## Review Focus

- **Another web page attaches to the local server:** no site the user opened in a browser may attach to `ws://127.0.0.1:<port>` and use a terminal. Refused without a session token that changes on every run and an Origin check → Task 4 `rejects websocket without session token`, `rejects foreign origin`.
- **orca app restart or update, device sleep:** when a connection drops, only that device changes to "Disconnected" and reconnecting is attempted. Open terminal tabs are restored from a snapshot when attached again → Task 3 `reconnects with backoff after close`, Task 6 `reattaches tab after host reconnect`.
- **Terminals with a lot of output:** with `cat` of a large file or a build log, server memory must not grow without end and the screen must not freeze. If the browser-side WS buffer goes over the limit, that tab is cut off and attached again → Task 4 `drops and resubscribes slow client`.
- **Unverified orca versions:** a different version gives only a warning and stays usable. If a response shape differs, the screen shows which method differs → Task 3 `flags unverified version`, Task 5 version warning state.
- **Korean input (IME) and paste:** Hangul composition and multi-line paste in xterm must go to orca only once each → Task 6 `sends composed hangul once`, `pastes multiline as one send`.

---

### Task 1: repository skeleton, code rules, project CLAUDE.md

**Files:**
- Create: `package.json` (root, private, `packageManager: pnpm@10.x`), `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `tsconfig.base.json`, `.oxlintrc.json`, `.prettierrc.json`, `vitest.workspace.ts`, `CLAUDE.md`
- Create: `packages/protocol/package.json`, `packages/protocol/src/index.ts`, `packages/protocol/test/smoke.test.ts`
- Modify: `.gitignore`(`node_modules/`, `dist/`, `out/`, `*.db`, `test-results/`)

**Interfaces:**
- Produces: root script `pnpm check` = `pnpm -r typecheck && oxlint && prettier --check . && pnpm -r test`. Each package has `typecheck` (`tsc --noEmit`) and `test` (`vitest run`) scripts. The package names are `@krill/protocol`, `@krill/orca-client`, `@krill/server`, `@krill/web`, `@krill/desktop`.

- [ ] **Step 1: Failing test** — `packages/protocol/test/smoke.test.ts`: `import { API_VERSION } from '../src/index.js'; expect(API_VERSION).toBe(1)`.
- [ ] **Step 2: Confirm it fails** — Run: `pnpm install && pnpm check` → Expected: FAIL (`API_VERSION` missing).
- [ ] **Step 3: Implement** — `export const API_VERSION = 1`. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `module` and `moduleResolution` `NodeNext` (the web overrides with `Bundler`), `target` `ES2024`. oxlint defaults + `typescript` and `react` plugins. prettier: `semi: false`, `singleQuote: true`, `printWidth: 120` (the B0 code style). `prettier` ignores `docs/references`, `spikes` and `pnpm-lock.yaml`. `CLAUDE.md` has the rules from Global Constraints (language, commits, paths and personal data, orca notice, ending by PID, test cleanup, `pnpm check`) and the repository layout (design section 8). The cleanup script rules and "do not touch orca sessions in real use" are written there too.
- [ ] **Step 4: Confirm it passes** — Run: `pnpm check` → Expected: PASS.
- [ ] **Step 5: Commit** — `chore(repo): pnpm workspace, code rules and project CLAUDE.md`

---

### Task 2: orca-client package (promoting the B0 code)

**Files:**
- Create: `packages/orca-client/{package.json,tsconfig.json,NOTICE.md}`
- Create: `packages/orca-client/src/{orca.ts,orca-runtime.ts,expect-shape.ts,errors.ts,rpc.ts,pairing.ts,terminal-stream.ts,index.ts}`
- Create: `packages/orca-client/scripts/{bundle.mjs,esm-banner.mjs}`
- Test: `packages/orca-client/test/{bundle.test.ts,expect-shape.test.ts,terminal-stream.test.ts,pairing.test.ts}`

Move and fix the relevant files of `spikes/b0-orca/src`. `spikes/b0-orca` stays as it is (record of a throwaway test).

**Interfaces:**
- Consumes: nothing (only the clone)
- Produces(`@krill/orca-client`):
  - `type OrcaConnection = PairedRuntimeConnection` (re-export of the clone's type)
  - `class OrcaRpcError extends Error { method: string; code: string }`, `class UnexpectedOrcaResponse extends Error { method: string; received: unknown; issues: unknown }`
  - `expectShape<T>(method: string, value: unknown, schema: z.ZodType<T>): T`
  - `callOrca<T>(conn: OrcaConnection, method: string, params: unknown, schema: z.ZodType<T>, opts?: { timeoutMs?: number; capabilities?: readonly string[] }): Promise<T>`
  - `pairFromCode(code: string): Promise<{ connection: OrcaConnection; status: OrcaStatus }>` — does not store (the server does). `configureRemoteRuntimeE2EEV2HostLatch(dir)` is wrapped as `setOrcaClientHome(dir: string): void`.
  - `openTerminalStream(conn, handle, opts: { clientId: string; cols: number; rows: number }, sink: TerminalStreamSink): TerminalStreamHandle`
    - `type TerminalStreamSink = { onSnapshot(s: { serialized: string; cols: number; rows: number; cwd?: string }): void; onData(chunk: string): void; onResize(r: { mode: string; cols: number; rows: number }): void; onEnd(why: { code?: number; reason?: string; error?: string }): void }`
    - `type TerminalStreamHandle = { close(): void }`
    - The first frame and later frames are checked with zod. An unknown `type` ends with `onEnd({ error })` (not passed over silently).
  - `const VERIFIED_ORCA = { appVersions: ['1.4.295', '1.4.310'], runtimeProtocol: 3 }`, `checkOrcaVersion(status: OrcaStatus): { verified: boolean; appVersion: string; protocol: number }`
  - `type OrcaStatus` (zod schema `OrcaStatusShape`, only the `status.get` fields krill uses: app version, protocol version, `runtimeId`)

- [ ] **Step 1: Failing tests** — move B0's `bundle.test.ts` (including loading in plain node), `expect-shape.test.ts` and `stream-end.test.ts`, and add:
  - `terminal-stream.test.ts`: `maps scrollback/data/fit-override-changed/end frames to sink calls`, `ends with method and frame on unknown frame type`, `ends with close code and reason on socket close`.
  - `pairing.test.ts`: `checkOrcaVersion marks 1.4.310 protocol 3 verified and 1.4.400 unverified`.
- [ ] **Step 2: Confirm they fail** — Run: `pnpm --filter @krill/orca-client test` → Expected: FAIL (module missing).
- [ ] **Step 3: Implement** — bundling is the same as B0's `scripts/bundle-report.mjs` (CJS banner, external `tweetnacl`, `ws`, `zod`). The output is `packages/orca-client/out/orca.mjs`, rebuilt in `pretest` and `prebuild`. The `src/` code is B0's `connect.ts` and `terminal.ts` refined to the interfaces above. The name of the version field in `status.get` is taken from `spikes/b0-orca/observed/*-status.json` and used in the schema.
- [ ] **Step 4: Confirm they pass** — Run: `pnpm --filter @krill/orca-client test && pnpm check` → Expected: PASS.
- [ ] **Step 5: Commit** — `feat(orca-client): move the B0 connection code to a package and add stream checks`

---

### Task 3: device connection management and lists (repositories, worktrees, terminals)

**Files:**
- Create: `packages/orca-client/src/{host-connection.ts,listing.ts}`
- Create: `packages/orca-client/conformance/{conformance.test.ts,scratch.ts}`, `packages/orca-client/vitest.conformance.config.ts`
- Test: `packages/orca-client/test/{host-connection.test.ts,listing.test.ts}`

**Interfaces:**
- Consumes: all of Task 2
- Produces:
  - `type HostState = { kind: 'connecting' } | { kind: 'connected'; version: ReturnType<typeof checkOrcaVersion> } | { kind: 'disconnected'; reason: string; retryAt: number }`
  - `class HostConnection extends EventEmitter` — `constructor(conn: OrcaConnection, opts?: { backoffMs?: number[] })`, `start(): void`, `stop(): void`, `state: HostState`, event `'state'`. The connection is checked with `status.get`. When it drops, it retries with `backoffMs` (default `[1000, 2000, 5000, 10000, 30000]`, repeating the last value). Every 30 seconds it checks with `status.get` that it is alive.
  - `listRepos(conn): Promise<OrcaRepo[]>`, `listWorktrees(conn, repoId?): Promise<OrcaWorktree[]>`, `listTerminals(conn): Promise<OrcaTerminal[]>`, `createTerminal(conn, worktreeId: string, title?: string): Promise<{ handle: string }>`, `sendInput(conn, handle, text: string, clientId: string): Promise<void>` (`terminal.send`, `enter: false`, `client: { id, type: 'desktop' }`, `OrcaRpcError` if refused), `updateViewport(conn, handle, cols, rows, clientId)` (`terminal.updateViewport`), `closeTerminal(conn, handle)`.
  - `OrcaRepo = { id; name; path; hidden }`, `OrcaWorktree = { id; repoId; branch; path; isMain; displayName? }`, `OrcaTerminal = { handle; worktreeId; title }` — only the fields of the real responses that krill uses. Schemas use `.passthrough()`.

- [ ] **Step 1: Observe response shapes** — pair with orca on the local Mac (`orca pair --address 127.0.0.1 --json`; the code is not printed but passed straight to `pairFromCode`), then call `repo.list`, `worktree.list`, `terminal.list`, `terminal.updateViewport` and the first `layout.subscribe` event once each, and save them in `packages/orca-client/test/fixtures/` with the masking rules of B0's `observe.ts`. Move B0's `fixtures-clean` test to confirm that no device names, paths or user names remain. Decide here whether `layout.subscribe` reports repository, worktree and terminal changes: if it does, use it; if not, poll every 5 seconds (write the result in the commit message and in the Task 8 result document).
- [ ] **Step 2: Failing tests** — `listing.test.ts`: `parses repo/worktree/terminal fixtures`, `throws UnexpectedOrcaResponse naming worktree.list on missing id`. `host-connection.test.ts` (injecting a fake `callOrca`): `emits connected with version on status.get`, `reconnects with backoff after close` (checking 1000 and 2000ms with a fake clock), `flags unverified version`.
- [ ] **Step 3: Confirm they fail** — Run: `pnpm --filter @krill/orca-client test` → FAIL.
- [ ] **Step 4: Implement** — as in the interfaces above. For the conformance tests (`conformance/`), move only what B1a uses from the B0 probes: after pairing `status.get`; create a terminal in the test worktree → first subscription frame → input → marker output → `updateViewport` → closing gives `end`; the shapes of the three lists. The target is chosen with the environment variable `KRILL_CONFORMANCE_HOST` (stored device name). Creating and deleting test repositories and worktrees is `scratch.ts` (the fixed filter of B0's `scratch-setup.sh`, printing targets before deleting).
- [ ] **Step 5: Confirm they pass** — Run: `pnpm --filter @krill/orca-client test` → PASS. Run: `pnpm --filter @krill/orca-client conformance` (local Mac) → PASS, then confirm 0 test worktrees and terminals.
- [ ] **Step 6: Commit** — `feat(orca-client): device connection retries and repository, worktree and terminal lists`

---

### Task 4: krill API v1 and the server

**Files:**
- Create: `packages/protocol/src/{hosts.ts,tree.ts,terminal.ts,errors.ts}` (zod schemas + types)
- Create: `packages/server/src/{index.ts,store.ts,hosts-service.ts,terminal-relay.ts,http.ts,ws.ts,local-pairing.ts}`
- Test: `packages/server/test/{store.test.ts,http.test.ts,ws.test.ts,terminal-relay.test.ts}`

**Interfaces:**
- Consumes: `@krill/orca-client`(Task 2·3), `@krill/protocol`
- Produces:
  - `startKrillServer(opts: { dataDir: string; port?: number; webRoot?: string; sessionToken: string }): Promise<{ url: string; close(): Promise<void> }>` — `127.0.0.1`, default port `47800` (the next free port if in use). Serves the static files in `webRoot` and the API below.
  - Storage `store.ts`: `node:sqlite`, `<dataDir>/krill.db` (file 0600, folder 0700). Table `hosts(id TEXT PRIMARY KEY, name TEXT, connection TEXT, paired_at TEXT, is_local INTEGER)`. `connection` is the orca pairing information (JSON). `orca-client/` is created in `dataDir` and given to `setOrcaClientHome`.
  - HTTP (all need `Authorization: Bearer <sessionToken>` or a `krill_session` cookie with the same value):
    - `GET /api/v1/hosts` → `HostSummary[]` = `{ id, name, isLocal, state: 'connecting'|'connected'|'disconnected', appVersion?, verified?, reason? }`
    - `POST /api/v1/hosts` `{ name, pairingCode }` → `HostSummary`. The code is not stored and not written to logs.
    - `POST /api/v1/hosts/local` → runs `orca pair --address 127.0.0.1 --json` on orca of the local Mac and registers it as "This computer" (`local-pairing.ts`, run with `execFile`, the printed code is used only in memory).
    - `DELETE /api/v1/hosts/:id` → deletes the stored information (the response text explains how to revoke the pairing on the orca side).
    - `GET /api/v1/hosts/:id/tree` → `TreeRepo[]` = `{ id, name, worktrees: { id, branch, isMain, displayName, terminals: { id, title }[] }[] }`
  - WS `GET /api/v1/ws?token=<sessionToken>`, only the server's own address is allowed as `Origin`. Messages (`packages/protocol/src/terminal.ts`, `{ v: 1, ... }`):
    - Screen→server: `terminal.open { reqId, hostId, worktreeId, title? }`, `terminal.attach { reqId, hostId, terminalId, cols, rows }`, `terminal.input { hostId, terminalId, data }`, `terminal.resize { hostId, terminalId, cols, rows }`, `terminal.detach { hostId, terminalId }`, `terminal.close { hostId, terminalId }`
    - Server→screen: `terminal.opened { reqId, hostId, terminalId }`, `terminal.snapshot { hostId, terminalId, serialized, cols, rows }`, `terminal.data { hostId, terminalId, data }`, `terminal.ended { hostId, terminalId, reason }`, `hosts.changed { hosts: HostSummary[] }`, `tree.changed { hostId }`, `error { reqId?, code, message, orcaMethod? }`
  - `TerminalRelay`: several screen connections share one orca subscription (key `hostId/terminalId`; the orca subscription closes when the last screen leaves). The orca `clientId` is `krill-desktop`. If the `bufferedAmount` of a screen's WS exceeds 4 MiB, that screen's attach is cut off and `terminal.ended { reason: 'slow-client' }` is sent (the screen attaches again).

- [ ] **Step 1: Failing tests**
  - `store.test.ts`: `creates krill.db with mode 0600`, `round-trips host connection`.
  - `http.test.ts`: `rejects request without session token` (401), `lists hosts with state`, `does not log pairing code` (no code string in the log collector).
  - `ws.test.ts`: `rejects websocket without session token`, `rejects foreign origin` (`Origin: https://example.com` → connection refused), `rejects message with unknown type with error`.
  - `terminal-relay.test.ts` (injecting a fake orca stream): `two viewers share one orca subscription`, `closes orca subscription when last viewer leaves`, `drops and resubscribes slow client`, `forwards orca end as terminal.ended`.
- [ ] **Step 2: Confirm they fail** — Run: `pnpm --filter @krill/server test` → FAIL.
- [ ] **Step 3: Implement** — as in the interfaces above. `hosts-service.ts` holds the `HostConnection` of each device and sends `hosts.changed` to every screen when a state changes. Tree changes are detected in the way decided in Task 3 (`layout.subscribe` or polling every 5 seconds) and `tree.changed` is sent.
- [ ] **Step 4: Confirm they pass** — Run: `pnpm --filter @krill/server test && pnpm check` → PASS.
- [ ] **Step 5: Check with a real orca** — start the server with a test `dataDir` (`/tmp/krill-b1a-dev`), register the local Mac (`POST /api/v1/hosts/local`), then with a small Node script (`packages/server/scripts/smoke.mjs`) open a terminal in the test worktree and see that the `echo` marker arrives as `terminal.data`. At the end, delete the terminal and test worktree, confirm the server PID and end it with SIGTERM.
- [ ] **Step 6: Commit** — `feat(server): krill API v1, device storage, terminal relay`

---

### Task 5: web UI chrome (mockup tokens, fonts, language, header, Spaces on the left, tab row, status bar)

**Files:**
- Create: `apps/web/{package.json,vite.config.ts,index.html,tsconfig.json}`
- Create: `apps/web/src/{main.tsx,App.tsx}`, `apps/web/src/theme/{tokens.css,fonts.ts,icons.tsx}`, `apps/web/src/i18n/{index.ts,en.ts,ko.ts}`
- Create: `apps/web/src/api/{client.ts,store.ts}`
- Create: `apps/web/src/chrome/{Header.tsx,LeftPanel.tsx,SpacesTree.tsx,TabRow.tsx,StatusBar.tsx,AddHostDialog.tsx,EmptyState.tsx}`
- Create: `apps/web/public/krill-mark.svg`
- Test: `apps/web/test/{i18n.test.ts,store.test.ts,SpacesTree.test.tsx,TabRow.test.tsx,StatusBar.test.tsx}`, `apps/web/e2e/chrome.spec.ts`

**Interfaces:**
- Consumes: `@krill/protocol`, the server API (Task 4)
- Produces:
  - `useKrill()` state (a light external store + `useSyncExternalStore`): `hosts: HostSummary[]`, `trees: Record<hostId, TreeRepo[]>`, `tabs: Tab[]`, `activeTabId`, actions `openTerminal(hostId, worktreeId)`, `attachTerminal(hostId, terminalId)`, `closeTab(tabId)`, `addHost(name, code)`, `addLocalHost()`.
  - `type Tab = { id: string; kind: 'terminal'; panes: Pane[]; sizes: number[] }`, `type Pane = { hostId: string; terminalId: string; title: string }`
  - `t(key: MessageKey, vars?): string` — `MessageKey` is a type made from the keys of `en.ts`, so a key missing from `ko.ts` is a type error.
  - `KrillClient` (`api/client.ts`): reads the session token from `window.krill.sessionToken` put in by Electron (Task 7), or from the `?token=` query during development.

What is built in B1a from the mockup and what is postponed:

| Area | B1a | Postponed |
|---|---|---|
| Header | Logo mark 34×20, `krill`, settings button (pressing it says "next bundle") | The `Needs you` pill is hidden at 0 (my call, filled in B1b) |
| Left panel | Tab row `Agents` and `Spaces`; the Spaces body with real data: device → repository → worktree → terminals of that worktree. `Add space` `+` is the add device dialog | The `Agents` body is a "next bundle" empty state |
| Center | Tab row (all of section 4.0.4), empty state `No open tabs`, `+ Open new tab` | |
| Right panel | In a 340px space, the tab row `Tickets`, `Files`, `Git` and a "next bundle" empty state | Content |
| Status bar | `krill v<app version>`, number of open terminals, number of connected remote devices (plug) | Usage chips, reload, caffeinate, running servers (my call: B1a does not look for a way to get these from orca) |

Screens not in the mockup (the B1a part of the B1 list in design section 7) are made with the mockup tokens and the dialog frame of 4.0.7: the add device dialog (name + pasting a pairing code; a "Connect this computer" button if the local Mac is missing; guidance to run `orca pair --address <tailnet address> --json` on each device), the empty state with 0 devices, a disconnected device row (retry time), a warning for unverified orca versions (a badge on the device row of the tree + the version in a tooltip), and a notice for orca response errors (including the method name).

Narrow windows (my call, Q14): the minimum window size is 1160×700. It cannot get narrower than 1160, so `flex-wrap` wrapping does not occur. The body height grows with the window height (not fixed at 820).

- [ ] **Step 1: Failing tests**
  - `i18n.test.ts`: `ko has every en key` (the key sets are equal at runtime too), `defaults to ko when navigator.language is ko-KR and en otherwise`.
  - `store.test.ts`: `closing active tab activates last tab` (section 4.0.4), `hosts.changed replaces host list`, `tree.changed refetches only that host`.
  - `SpacesTree.test.tsx`: `renders host > repo > worktree > terminal rows`, `main worktree uses default-branch icon and 600 weight`, `shows disconnected host with retry time`, `shows unverified version badge`.
  - `TabRow.test.tsx`: `close button visible on every tab with aria-label "Close {name} tab"`, `active tab has 2px accent top border and bg background`.
  - `StatusBar.test.tsx`: `shows version, open terminal count and remote host count`.
  - `e2e/chrome.spec.ts` (Playwright, 1440×900, a Vite preview with a fake API): `chrome regions match mockup sizes` — header 48, left 260, right 340, tab row 40, status bar 30, root font 13px, and with `getComputedStyle` whether Inter and JetBrains Mono are really loaded (`document.fonts.check`).
- [ ] **Step 2: Confirm they fail** — Run: `pnpm --filter @krill/web test && pnpm --filter @krill/web e2e` → FAIL.
- [ ] **Step 3: Implement** — the 36 color tokens (dark and light) are moved to `tokens.css` exactly as in the table of section 3.1 of `01-design-mockup.md` (B1a turns on only dark; light has only variables). For fonts, add 400, 500, 600 and 700 of `@fontsource/inter`, `@fontsource/noto-sans-kr` and `@fontsource/jetbrains-mono`. Icons move the paths of section 3.6 to `icons.tsx`. Scrollbars hidden (section 3.8). The logo `krill-mark.svg` comes from the logo sheet of the original mockup (Drive, "krill ADE layout improvements"). English text is the mockup's original, and Korean text is newly written (polite informal style, buttons as nouns — for example `No open tabs` → `열린 탭이 없어요`, `Open new tab` → `새 탭 열기`).
- [ ] **Step 4: Confirm they pass** — Run: `pnpm --filter @krill/web test && pnpm --filter @krill/web e2e && pnpm check` → PASS.
- [ ] **Step 5: Compare side by side with the mockup** — with Playwright MCP, open `ce2d926c` of the mockup HTML (desktop, terminal) at 1440×900 and capture it, and look at it next to the B1a screen of the same size (fake data: 2 repositories, 5 worktrees, 5 tabs). Use items 1, 4, 6, 8 and 14 of section 7.1 of `01-design-mockup.md` as a checklist and write the results in the Task 8 result document. Capture files are not committed.
- [ ] **Step 6: Commit** — `feat(web): mockup chrome and Spaces tree, adding devices, Korean and English`

---

### Task 6: terminal tab (xterm.js, split, + new tab menu)

**Files:**
- Create: `apps/web/src/terminal/{TerminalPane.tsx,xterm-theme.ts,SplitView.tsx,NewTabMenu.tsx,input.ts}`
- Modify: `apps/web/src/api/store.ts`, `apps/web/src/chrome/TabRow.tsx`
- Test: `apps/web/test/{input.test.ts,SplitView.test.tsx,NewTabMenu.test.tsx,store-terminal.test.ts}`, `apps/web/e2e/terminal.spec.ts`

**Interfaces:**
- Consumes: WS messages of Task 4, `useKrill`, `Tab` and `Pane` of Task 5
- Produces: `TerminalPane({ pane })` — when attached, sends `terminal.attach`, replays `serialized` of the received `terminal.snapshot` with `term.write`, and continues with `terminal.data`. The size is measured with `@xterm/addon-fit`, and `terminal.resize` is sent when it changes (batched over 100ms). On `terminal.ended { reason: 'slow-client' }` or a device reconnecting (changing to `connected` in `hosts.changed`), it clears the screen and attaches again.
  - `createInputBatcher(send: (data: string) => void): { push(data: string): void }` — gathers `term.onData` within 16ms and sends it at once (so that paste and IME composition are not split into several messages).

Behavior:
- Tab name: the terminal title, or `<shell> · <repository name>` if none (the mockup's `zsh · st` form). The device name is only in the tooltip.
- Pressing a terminal row in the Spaces tree attaches that terminal as a new tab (or goes to the tab if already open). `+` on a worktree row (visible only on hover, my call) or `Terminal` in the tab row's `+` menu creates a new terminal in the selected worktree (or the last selected one if none).
- `+` menu (section 4.5): only `Terminal` (`` ⌃` ``) in the `Open new` group works. `Browser`, `Start agent` and `Attach to a running agent` are dimmed with a "next bundle" tooltip.
- Split (Q5 and Q9, the B1 list of the design): `Split right` on the right of the tab row adds a new pane to the right inside the current tab (a new terminal in the same worktree). The vertical divider between panes is dragged to resize (minimum pane width 240px). Panes have no header (mockup). The focused pane is distinguished not only by the divider color but by the blinking cursor (my call). `More tabs` is a popover listing overflowing tabs.
- Closing a tab sends only `terminal.detach`. The orca terminal is not closed (it is shared with the orca app). Actually ending a terminal is `Close terminal` in the tab's context menu (`terminal.close`, without confirmation, my call — the same weight as `exit` in the shell).
- The terminal font is JetBrains Mono 12.5px, line height 1.7 (section 4.1), and colors are an xterm theme made from the mockup tokens.

- [ ] **Step 1: Failing tests**
  - `input.test.ts`: `sends composed hangul once` (a composition flow such as `push('ㅎ')`, `push('한')` reproduced from recorded xterm `onData` → the final string once), `pastes multiline as one send`.
  - `store-terminal.test.ts`: `reattaches tab after host reconnect`, `resubscribes after slow-client end`, `closing tab sends detach not close`.
  - `SplitView.test.tsx`: `split right adds pane with new terminal in same worktree`, `drag clamps pane width to 240`.
  - `NewTabMenu.test.tsx`: `only Terminal item is enabled`, `menu closes and new tab becomes active`.
  - `e2e/terminal.spec.ts` (real server + orca on the local Mac, test worktree): `typed command output appears`, `resizing window resizes pty` (the `stty size` result changes), `snapshot restores after reload`.
- [ ] **Step 2: Confirm they fail** — Run: `pnpm --filter @krill/web test` → FAIL.
- [ ] **Step 3: Implement** — as above.
- [ ] **Step 4: Confirm they pass** — Run: `pnpm --filter @krill/web test && pnpm check` → PASS. Run: `KRILL_E2E_HOST=macbook pnpm --filter @krill/web e2e terminal` → PASS, then 0 test worktrees and terminals.
- [ ] **Step 5: Commit** — `feat(web): xterm terminal tab, split view, new tab menu`

---

### Task 7: Electron desktop app (embedded server, window, tray, installed app)

**Files:**
- Create: `apps/desktop/{package.json,electron-builder.yml,tsconfig.json}`, `apps/desktop/src/{main.ts,preload.ts,window-state.ts,tray.ts,menu.ts}`, `apps/desktop/build/icon.icns`
- Test: `apps/desktop/test/{window-state.test.ts,main-smoke.test.ts}`

**Interfaces:**
- Consumes: `startKrillServer` (Task 4), the `apps/web` build output (`apps/web/dist`)
- Produces: `krill.app` (installed in `/Applications` on the local Mac). `preload.ts` exposes `window.krill = { sessionToken, appVersion, platform }` (`contextIsolation: true`, `nodeIntegration: false`).

Behavior:
- At startup it makes a session token with `crypto.randomBytes(32)`, starts the server with `dataDir = app.getPath('userData')`, and the window opens `http://127.0.0.1:<port>/`. There is one window. Default 1440×900, minimum 1160×700; position, size and maximized state are remembered in `window-state.json`.
- Closing the window leaves the app in the menu bar tray (design 5.2). Tray menu: `Open krill`, one line of connection state per device, `Quit`. The Dock icon shows only while the window is open (my call).
- Menu and shortcuts: `⌘T` (new terminal), `⌘W` (close tab), `` ⌃` `` (new terminal), `⌘,` (settings, only a notice for now), `⌘Q` (quit).
- The app icon is made from the mockup's `krill-app-icon.svg`.
- Packaging: `electron-builder --mac dir`, then `codesign --force --deep --sign -` (adhoc). `main-smoke.test.ts` checks that `node:sqlite` works in Electron 45 main. If it does not, stop and report (do not quietly switch to another store).

- [ ] **Step 1: Failing tests** — `window-state.test.ts`: `restores saved bounds and clamps to min size`, `ignores bounds outside every display`. `main-smoke.test.ts` (Playwright `_electron`): `app starts server, window loads chrome, node:sqlite works`, `closing window keeps process alive in tray`.
- [ ] **Step 2: Confirm they fail** — Run: `pnpm --filter @krill/desktop test` → FAIL.
- [ ] **Step 3: Implement** — as above.
- [ ] **Step 4: Confirm they pass** — Run: `pnpm --filter @krill/desktop test && pnpm check` → PASS.
- [ ] **Step 5: Build the installed app** — Run: `pnpm --filter @krill/desktop dist` → `apps/desktop/dist/mac-arm64/krill.app`. Check the adhoc signature with `codesign -dv`. With the user's permission, copy it to `/Applications/krill.app`.
- [ ] **Step 6: Commit** — `feat(desktop): the Electron app embeds the server and stays in the tray`

---

### Task 8: connecting three devices, real-use check, result document

**Files:**
- Create: `docs/analysis/11-b1a-desktop-terminal.md`
- Modify: `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-18-krill-design.md` (only what B1a settled, after user approval)

- [ ] **Step 1: Connect devices** — in the installed krill, attach the local Mac with "Connect this computer". For the remote Mac, run `orca pair --address <tailnet address of the remote Mac> --json` there and paste the code into the add device dialog (run over SSH on the remote Mac; the code is not printed on screen but passed by clipboard or pipe). The Windows host needs its orca app running. If there is no way to run `orca pair` on the Windows host (a remote shell or similar), ask the user for that one step.
- [ ] **Step 2: Conformance tests** — for each of the three devices, `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance` → PASS, then confirm 0 test worktrees and terminals.
- [ ] **Step 3: Check scenario (done by me)** — on each of the three devices: repositories, worktrees and terminals appear in the Spaces tree → open a terminal tab → type a command and see output → split → resize the window → close the tab and attach again from the tree → the same terminal is unchanged in the orca app. Quit and reopen the orca app on the remote Mac to see the disconnected mark and reconnection. The screen does not freeze with large output (`seq 1 2000000`). Korean input. Switching the language.
- [ ] **Step 4: Measure** — measure the idle footprint of the whole app (main, renderer, GPU) with the method of section 8.3 of `09-desktop-stack-spike.md` (0 and 3 terminal tabs).
- [ ] **Step 5: Result document** — `11-b1a-desktop-terminal.md`: result table per device, results of the mockup comparison checklist, measurements, the `layout.subscribe` decision, remaining risks (passed on to B1b and B1c), and a list of the calls I made. Sentences to go in the design document are written separately for user approval.
- [ ] **Step 6: Commit** — `docs(b1a): results of the real-use check of the desktop terminal`
- [ ] **Step 7: Real use by the user** — stop here. The B1b plan is written after the user has used it for a few days and given feedback.
