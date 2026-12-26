# D2 krill daemon remote connection implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use Windows terminals held by the krill daemon on the Windows host together from the krill window on the local Mac and from a phone.

**Architecture:** The daemon opens a WebSocket only on `127.0.0.1:47810` and publishes it to the tailnet with `tailscale serve --tcp`. The krill server attaches at most one daemon connection per orca device, and a terminal id starting with `krill:` goes to the daemon instead of orca. Distribution to several screens uses the current `TerminalRelay` and `PhoneFit` as they are.

**Tech Stack:** TypeScript, Node 24 or later, `ws`, zod, vitest, React, xterm.js 6

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (sections 5, 7 and 8), `docs/superpowers/specs/2026-12-18-krill-design.md` (section 6). D1 results: `docs/analysis/25-d1-daemon.md`

## Global Constraints

- Work in the branch `d2-daemon-link`. Ask the user about pushing and merging.
- Do not change the orca app connection or the behavior of existing orca terminals. A device with no daemon connected behaves exactly as now.
- On the Windows host, write nothing outside `%LOCALAPPDATA%\krill\`. Do not touch the orca app and sessions in real use, the firewall or security settings. Add only the TCP `47810` entry to Tailscale serve and do not change existing entries. Do not use administrator rights.
- The host for the Windows host is the signed copy from orca 1.4.314, with SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`. Stop if it differs.
- Tokens, registration codes, device names, user names, tailnet addresses and terminal content are not left in logs, results or commits. Data files have permission 0600 and folders 0700.
- Do not use `rmSync` or `cpSync`. Product code does not end processes by PID.
- Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `b11-browser-tabs` also changes `ws.ts`, `index.ts`, `store.ts` and `App.tsx`. In these files change only the lines needed.

## Review Focus

- **The local Mac sleeps and wakes, or the tailnet drops:** it must attach again without the user doing anything, and the screen must not be doubled or empty → Task 3
- **A phone on a slow network watches a lot of output:** other screens and the shell must not stop, and the phone must catch up with the latest screen → Task 2
- **Several screens watch the same terminal:** answers to cursor queries must not go into the shell as input → Task 5
- **The orca app is off:** daemon terminals must stay visible and usable → Task 4
- **Opening a new terminal while the daemon is off:** it must not silently become an orca terminal but must say why → Task 4

## Facts checked beforehand (2026-12-19)

- The firewall of the Windows host is on for all three profiles, and inbound connections are at the default (blocked). The working account is not an administrator. `tailscaled.exe` is allowed. So the daemon does not open directly on the tailnet address but goes through `tailscale serve`. Tailscale is 1.104.5, and another serve entry (8444) already exists.
- The queries headless xterm answers are DSR (`CSI 5n`, `6n`, `?6n`), DA1, DA2, DECRQM and DECRQSS. It does not answer color queries (OSC 4, 10, 11), DA3, XTVERSION, window size or kitty keyboard queries.
- If `parser.registerCsiHandler` and `registerDcsHandler` return `true`, xterm does not answer.

## Decided here

- **Unit of connection:** the daemon attaches to an already registered orca device. It does not appear separately as a new device.
- **New terminals:** on a device with a daemon attached, the daemon creates them. If the daemon cannot be reached, an error is shown and no orca terminal is opened instead. Worktrees that are not drive paths (`C:\…`) (WSL) are created by orca. Continuing an agent in a terminal (`agent.terminal`) is also created by orca.
- **Ended terminals:** they stay dimmed in the list so that the last screen can be viewed, and are deleted when the user closes them.
- **Screens that fall behind:** if a connection falls over 4 MiB behind, output of that terminal is skipped, and a new snapshot is sent when it comes below 1 MiB. The connection is not cut. If it were, it could be cut again while receiving the large snapshot.
- **Color queries:** nobody answers them in krill terminals. Each screen has a different theme, so there could be several answers.

---

### Task 1: daemon connection test and design correction

If the network method does not work, everything after it changes, so it is checked first.

**Files:**
- Create: throwaway scripts in `.superpowers/sdd/` (not committed)
- Modify: `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (section 7)

- [ ] **Step 1:** On the Windows host, start from a test terminal a small WebSocket echo server that opens on `127.0.0.1:47810`. Save `tailscale serve status --json`, then run `tailscale serve --bg --tcp=47810 tcp://127.0.0.1:47810`. Expected: succeeds without administrator rights, and the existing 8444 entry is unchanged
- [ ] **Step 2:** From the local Mac, attach to `ws://<tailnet IPv4 of the Windows host>:47810` and measure round-trip times for 1 byte and 1 MiB. Expected: it connects and the content is equal
- [ ] **Step 3:** Undo with `tailscale serve --tcp=47810 off` and compare that the entries equal those before the start. On failure, stop and ask the user about the firewall rule option (administrator rights).
- [ ] **Step 4:** Change the first item of design section 7 to "the daemon opens only on `127.0.0.1` and is published only to the tailnet with `tailscale serve --tcp`. Funnel is not used", and write the reason. Commit `docs(daemon): tailscale serve chosen as the connection method`

### Task 2: daemon server and device registration

**Files:**
- Create: `packages/daemon/src/{protocol,clients,server,main}.ts`, `packages/daemon/scripts/bundle.mjs`
- Modify: `packages/daemon/package.json` (`./protocol` in `exports`, dependencies `ws` and `zod`), `packages/daemon/src/{session-manager,screen,index}.ts`
- Test: `packages/daemon/test/{clients,server,main}.test.ts`, `test/session-manager.test.ts`

**Interfaces:**
- Consumes: `SessionManager` of D1 (`open`, `list`, `create`, `write`, `resize`, `attach`, `close`, `destroy`)
- Produces:
  - `title: string` in `SessionInfo` (OSC title, the shell name if none, up to 200 characters, not stored)
  - `SessionManager.onChange(listener: () => void): () => void`: when the list or a title changes. Titles are reported at most once per second
  - `protocol.ts` (zod, shared with the server):
    - `ToDaemon`: `create {reqId, cwd, worktreeId?, cols, rows}`, `attach {id}`, `detach {id}`, `input {id, data}`, `resize {reqId, id, cols, rows}`, `close {reqId, id}`
    - `FromDaemon`: `hello {v: 1, platform, sessions}`, `sessions {sessions}`, `reply {reqId, ok: true, session?} | {reqId, ok: false, message}`, `snapshot {id, serialized, cols, rows, gap}`, `data {id, data}`, `resized {id, cols, rows}`, `exit {id, exitCode?}`, `gone {id}`
    - `encodeCode({address, port, secret}): string`, `decodeCode(text): {address, port, secret}`. The format is `krill-daemon://<address>:<port>/<base64url 16 bytes>`
  - `class Clients`: `createCode(): string` (10 minutes, only the hash stored in `code.json`), `claim(secret): { id: string; token: string }`, `verify(token): string | undefined`, `list()`, `revoke(id)`
  - `startDaemon(opts: { dir: string; binary: string; conptyDllPath?: string; port: number }): Promise<{ port: number; close(): Promise<void> }>`
  - Commands: `serve`, `pair`, `clients`, `revoke <id>`

- [ ] **Step 1:** Write `clients.test.ts`: a code is used only once. It is refused after 10 minutes. Five wrong tries discard the code. `clients.json` and `code.json` do not have the original token or code. `verify` is `undefined` even if another process runs `revoke` (the file is read again when it changes). A broken `clients.json` is not treated as an empty list but raises an error.
- [ ] **Step 2:** Write `server.test.ts` with the real host:
  - No token or a wrong one gives 401, and an `Origin` header (a browser) gives 403.
  - `POST /v1/claim` gives a token for a code, and `DELETE /v1/self` revokes that token.
  - Two connections attach to the same terminal and receive the same output, and if one drops the other goes on.
  - Even with a connection that does not read, other connections receive all output. When the stopped connection reads again it gets a new snapshot, and its screen equals the other connection's.
  - Attaching to an ended terminal gives `snapshot` and then `exit`. Attaching to a missing id gives `gone`.
  - Unknown messages and wrong sizes fail only that request, and the connection stays alive.
  - Within 2 seconds after `clients revoke`, that connection drops.
- [ ] **Step 3:** Run the tests → FAIL because the modules are missing
- [ ] **Step 4:** Implement. It opens only with `server.listen(port, '127.0.0.1')`. It pings every 15 seconds and drops a connection with no answer for 30 seconds. Received messages are up to 2 MiB. Tokens are accepted only in `Authorization: Bearer`. Comparison uses `timingSafeEqual`.
- [ ] **Step 5:** `main.test.ts`: on losing the host, open connections close with 1012 and it starts again with a new host, with old sessions shown as ended. `pair` writes the code in the same folder as the running daemon and prints only the one code line on stdout. If the port is already in use, it does not move to another port but exits.
- [ ] **Step 6:** Implement `main.ts`. On Windows `serve` runs `tailscale serve --bg --tcp=47810 tcp://127.0.0.1:47810`, and on failure logs the reason and accepts only local connections. The address of `pair` comes from `tailscale ip -4` and can be changed with `--address`. The default data folder is `%LOCALAPPDATA%\krill\daemon-data`.
- [ ] **Step 7:** `bundle.mjs` bundles into one `out/app/daemon.mjs`. Tests and `pnpm check` → PASS. Commit `feat(daemon): remote access and device registration`

### Task 3: daemon connection of the krill server

**Files:**
- Create: `packages/server/src/{daemon-connection,daemon-links,daemon-routes}.ts`
- Modify: `packages/server/src/index.ts`, `packages/protocol/src/hosts.ts`, `packages/server/package.json`
- Test: `packages/server/test/{daemon-connection,daemon-links}.test.ts`, `test/fake-daemon.ts`

**Interfaces:**
- Consumes: `@krill/daemon/protocol`, `Store.listDocs/saveDoc/deleteDoc`
- Produces:
  - `class DaemonConnection extends EventEmitter<{ change: [] }>`: `state: 'connecting' | 'connected' | 'disconnected'`, `reason?: string`, `platform?: string`, `sessions: SessionInfo[]` (keeps the last list even when disconnected), `create({cwd, worktreeId, cols, rows}): Promise<SessionInfo>`, `open(id, sink: TerminalStreamSink): TerminalStreamHandle`, `input(id, data)`, `resize(id, cols, rows): Promise<void>`, `closeSession(id): Promise<void>`, `stop()`
  - `class DaemonLinks extends EventEmitter<{ change: [hostId: string] }>`: `link(hostId, code): Promise<void>`, `unlink(hostId): Promise<void>`, `get(hostId): DaemonConnection | undefined`, `start()`, `stop()`
  - `HostSummary.daemon?: { state: 'connecting' | 'connected' | 'disconnected'; reason?: string }`
  - `PUT /api/v1/hosts/:id/daemon {code}`, `DELETE /api/v1/hosts/:id/daemon` (only on the local window API)

- [ ] **Step 1:** Write tests with `fake-daemon.ts`, which answers according to the protocol:
  - When the connection drops it reattaches at intervals of 1, 2, 5 and 10 seconds (10 seconds from then on). An `open` that was open does not end but receives a new `onSnapshot`.
  - `input` and `create` while disconnected fail with `Cannot connect to the krill daemon`. They are not delivered late after reattaching.
  - With no ping for 30 seconds it is taken as disconnected and reattaches (sleep of the local Mac). The time is shortened in tests.
  - On 401 it does not retry and shows `It must be registered again`.
  - `exit` and `gone` become `onEnd({reason: 'end'})`. `gap` is carried on the snapshot.
  - An unknown message disconnects with an error holding its kind.
- [ ] **Step 2:** `daemon-links.test.ts`: a code is refused if the address is not in `100.64.0.0/10` or `127.0.0.1` (so that the token does not go out unencrypted). Connection information is stored in `docs`, and it attaches again after the server restarts. Deleting a device deletes its daemon connection too. `unlink` tries to revoke the token on the daemon and succeeds even if the daemon is off. Codes and tokens are not in logs, responses or errors. On the external (phone) API both routes are 404.
- [ ] **Step 3:** Run the tests → FAIL, implement → PASS, `pnpm check`. Commit `feat(server): krill daemon connection and registration`

### Task 4: terminal routing and lists

**Files:**
- Create: `packages/server/src/terminals.ts`
- Modify: `packages/server/src/{ws,index,hosts-service,terminal-relay}.ts`, `packages/protocol/src/{terminal,tree}.ts`
- Test: `packages/server/test/{terminals,ws-daemon}.test.ts`, `test/terminal-relay.test.ts`

**Interfaces:**
- Consumes: `OrcaDeps`, `HostsService`, `DaemonLinks`
- Produces:
  - `class Terminals`: `open(hostId, worktreeId, title?): Promise<string>`, `openStream(hostId, terminalId, {cols, rows}, sink): Promise<TerminalStreamHandle>`, `input(hostId, terminalId, data): Promise<void>`, `viewport(hostId, terminalId, cols, rows): Promise<void>`, `fit(hostId, terminalId, size | 'restore')`, `close(hostId, terminalId): Promise<void>`. Ids starting with `krill:` go to the daemon, and the rest to the current orca calls
  - `ended?: true` on `TreeTerminal`, `kind?: 'krill'` on `TreeRepo`
  - `gap?: true` and `answered?: true` on `terminal.snapshot` (the server side answers terminal queries)

- [ ] **Step 1:** `terminals.test.ts`:
  - A device with a daemon attached creates a daemon terminal at the worktree's path and gives `krill:<session id>`. If the daemon is disconnected it is an error and `createTerminal` is not called. If `platform: 'win32'` and the path is `/home/x`, orca creates it. A device without a daemon is the same as now.
  - Phone size: a desktop `viewport(120x30)` after `fit(40x20)` is only remembered, and `fit('restore')` returns to 120x30. If the desktop has never viewed it, it returns to the size before the phone attached.
- [ ] **Step 2:** Add to `terminal-relay.test.ts`: a screen that attaches after the size changed receives a new snapshot, not the old one (turn on `overflow` in `onResize`). A new snapshot that comes from the daemon reattaching goes to every viewing screen.
- [ ] **Step 3:** List tests: daemon sessions appear with orca terminals under the worktree with the same `worktreeId`. If there is no matching worktree or orca is disconnected, they appear in the `kind: 'krill'` group. Even on a device where orca is disconnected, `tree` succeeds if there are daemon sessions. When the daemon list changes, `tree` is emitted without waiting 5 seconds.
- [ ] **Step 4:** `ws-daemon.test.ts`: a local screen and a device screen attach to the same `krill:` terminal and do input and output together, and the size returns when the phone leaves.
- [ ] **Step 5:** Run → FAIL. Implement and change the terminal calls of `ws.ts` to `Terminals` (moving `sendInputWithFallback` too). PASS without changing existing server tests, `pnpm check`. Commit `feat(server): daemon terminals on the same path as orca terminals`

### Task 5: screen

**Files:**
- Create: `apps/web/src/terminal/{mute-replies.ts,GapBanner.tsx}`, `apps/web/src/settings/DaemonLink.tsx`
- Modify: `apps/web/src/terminal/TerminalPane.tsx`, `apps/web/src/api/{store,client,mock}.ts`, `apps/web/src/chrome/SpacesTree.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`, `apps/web/src/settings/SettingsDialog.tsx`, `apps/web/src/i18n/{ko,en}.ts`
- Test: `apps/web/test/{mute-replies,daemon-terminal,daemon-link}.test.tsx`

**Interfaces:**
- Consumes: `terminal.snapshot.gap/answered`, `TreeTerminal.ended`, `TreeRepo.kind`, `HostSummary.daemon`, the two routes of Task 3
- Produces: `muteReplies(term: Terminal, answered: () => boolean): void`

- [ ] **Step 1:** `mute-replies.test.tsx` (with the devDependency `@xterm/headless`): if `answered` is true, `onData` is not called for DSR, DA1, DA2, DECRQM, DECRQSS or the `?` queries of OSC 4, 10, 11 and 12. OSC 11 that **sets** a color, arrow keys, mouse reports and paste are unchanged. If false, it answers as now.
- [ ] **Step 2:** `daemon-terminal.test.tsx`: with `gap: true`, "Some output may be missing" (ko: "일부 출력이 빠졌을 수 있습니다") shows above the terminal, and closing it removes it only in that tab. Ended terminals show dimmed and can be opened. The `kind: 'krill'` group shows only terminals under "krill terminals" without worktree rows, with no new terminal button and no Git selection. A device where orca is disconnected still reads the list if it has a daemon. The phone list is the same.
- [ ] **Step 3:** `daemon-link.test.tsx`: the device row in settings has a "Connect krill terminals" button (only in the local window). Entering a code shows the connection state, and "Disconnect" runs after one confirmation. The reason for a failure is shown and the code in the input is cleared.
- [ ] **Step 4:** Run → FAIL, implement → PASS. Put one Windows device with a daemon attached in the mock data and check the screens at 1440×900 and 390×844 (captures not committed). `pnpm check`. Commit `feat(web): connecting krill terminals, missing output notice, ended terminals`

### Task 6: real device check and finishing

**Files:**
- Create: `packages/server/test/daemon-e2e.test.ts`, `docs/analysis/30-d2-daemon-link.md`
- Modify: `docs/analysis/README.md`, sections 5 and 8 of the design, `.github/workflows/ci.yml` (only if needed)

- [ ] **Step 1:** `daemon-e2e.test.ts` (Mac, real daemon and host with a real krill server): register → create a terminal → write from two screens → kill the daemon process and start it again → keep typing on the same screen. If the host is not built, it does not skip but fails.
- [ ] **Step 2:** Unpack `node.exe`, the daemon bundle, the signed host and ConPTY in `%LOCALAPPDATA%\krill\daemon\dev\` on the Windows host. Start it once with WMI `Win32_Process.Create`, confirmed in D0, so that it lives outside the orca terminal. Automatic start is not registered (D3).
- [ ] **Step 3:** From the local Mac, attach with a development krill server (separate data folder and port), check, and record the values:
  - The median of 20 measurements each, on an orca terminal and a krill terminal, of the time from typing a character until it appears on screen
  - Using the same terminal together from the window on the local Mac and a phone-size screen (iOS simulator), and restoring the size after the phone leaves
  - Whether Ctrl+C works during pouring output such as `yes`, and whether other screens do not stop
  - Restart after killing the daemon, automatic reattaching after Tailscale drops
  - Korean input, and whether the `claude` and `codex` screens do not break and no odd characters are typed
- [ ] **Step 4:** Write the result document and align the design. `pnpm check` → PASS. Commit `docs(daemon): D2 check results`
- [ ] **Step 5:** Ask the user: push and PR, installing in the krill app on the local Mac, and whether to leave the daemon on the Windows host for real use. If not, close the daemon and delete the folder and the serve entry.

## Left for D3

Automatic start, behavior after a reboot, installation and updates, signing for distribution, repository license
