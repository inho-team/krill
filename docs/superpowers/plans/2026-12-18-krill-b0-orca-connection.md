# B0 orca connection verification implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With Node scripts, attach to the running orca apps on the local Mac and the remote Mac, actually check terminal subscription, input, resizing, the phone viewer and one native chat message, and settle the assumptions in sections 5.1, 5.3 and 6.4 of the design.

**Architecture:** This is a throwaway test. TypeScript probes go in `spikes/b0-orca/`. The orca client code is not copied; the clone at a pinned commit (`docs/references/orca/src`) is imported directly and bundled with esbuild. Each probe is one vitest test file that attaches to a real orca and separates pass from fail with assertions. Results go in `docs/analysis/10-b0-orca-connection.md`, and the design document is corrected.

**Tech Stack:** Node 26, TypeScript, pnpm 10, vitest, esbuild, `@xterm/headless` (checking snapshot replay), dependencies of the orca clone such as `zod` and `ws` (settled in Task 1).

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (section 7 B0, sections 5.1, 5.3, 6.4 and 6.3)

## Global Constraints

- Do not touch sessions in real use. Create only test repositories, worktrees, terminals and agent sessions, and delete them at the end.
- Do not start an `orca serve` only for krill. Attach to the running orca app (design 4.3).
- orca code is MIT and is used from the pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e` (`docs/references/orca`). The attribution and license notice goes in `spikes/b0-orca/NOTICE.md`.
- Pairing tokens, device tokens and the `authToken` in `orca-runtime.json` do not go in the repository. Credentials are kept only in `~/.krill-b0/hosts.json` (mode 0600). Tokens, host keys and absolute paths are masked in recorded response samples (fixtures).
- Documents and commit messages in Korean, commit format `area(scope): Korean summary`, no `/Users/` absolute paths in documents.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- When ending a local process, use only SIGTERM to the exact PID (`pkill -f` and `killall` are forbidden).
- The orca app on the local Mac, 1.4.310 (installed), differs from the clone commit. Write both in the result document.

## Facts already confirmed in the code (premises of the plan)

- The unix socket transport does not accept streaming methods (`allowStreaming: isBrowserEngineSidecarLaunch()` in `src/main/runtime/rpc/server/runtime-rpc-lifecycle.ts`). So the plan assumes that on the local Mac too, streams attach over WebSocket (`ws://0.0.0.0:6768`) + pairing. Task 2 settles this premise by measuring.
- WebSocket authenticates with a per-device token + E2EE (`runtime-rpc-websocket-dispatch.ts`). There are two kinds of pairing: `orca pair --address <address> --json` (access link for another Orca) and `--mobile` (phone, with an allowlist). krill starts with the access link, and if the phone viewer is refused, tries once more with `--mobile`.
- Ordinary requests: `sendRemoteRuntimeRequestOnSocket(connection, method, params, timeoutMs, ...)` (`src/shared/remote-runtime/requests/remote-runtime-request-socket.ts`).
- Streams: `subscribeRemoteRuntimeTransport(connection, method, params, timeoutMs, callbacks, options)` (`.../requests/remote-runtime-subscription-transport.ts`). The callbacks are `onResponse`, `onBinary`, `onError`, `onClose`.
- Pairing: `parsePairingCode` (`.../pairing/pairing.ts`), `exchangeRemotePairingTicket` (`.../pairing/remote-pairing-ticket-exchange.ts`), `pairedRuntimeConnectionFromOffer` (`.../pairing/paired-runtime-connection.ts`). An example of use in the CLI is `src/cli/runtime/pairing/runtime-remote-pairing.ts`.
- Parameter schemas: `src/shared/rpc-contract/terminal/terminal-stream-params.ts` (`TerminalSubscribe`, `TerminalResizeForClient`), `.../terminal-handle-params.ts` (`TerminalSend`). The rest (`terminal.create`, `agentSession.*`) are found under `src/shared/rpc-contract/`.
- A phone viewer subscription (`client.type: 'mobile'`) is refused with `binary_terminal_stream_required` without `capabilities.terminalBinaryStream: 1`.

## Review Focus

- **Connection drops while the orca app restarts or updates:** the probe must not hang but fail with the cause from `onClose`/`onError` → the `terminal stream reports close reason` test in Task 3.
- **Unknown response format:** if orca sends a changed response, do not pass over it silently but fail with the method name and the value received (design 6.3) → the `expectShape` test in Task 1.
- **Credential exposure:** fail if `hosts.json` is not 0600 or a token remains in a fixture → the storage tests in Task 2 and the fixture check in Task 6.
- **Leftovers after tests:** even on failure, no test terminal, agent session or worktree may remain → `afterAll` cleanup in Tasks 3, 4 and 5 and the leftover check in Task 6.
- **Phone size not restored:** if the original size does not come back after the phone viewer leaves, the desktop user is stuck in a small terminal → the `restore returns original size` test in Task 4.

---

### Task 1: probe skeleton and bundling the orca code

**Files:**
- Create: `spikes/b0-orca/package.json`, `spikes/b0-orca/tsconfig.json`, `spikes/b0-orca/vitest.config.ts`, `spikes/b0-orca/NOTICE.md`
- Create: `spikes/b0-orca/src/orca.ts` (re-exports the clone imports from one place)
- Create: `spikes/b0-orca/src/expect-shape.ts`
- Create: `spikes/b0-orca/scripts/bundle-report.mjs`
- Test: `spikes/b0-orca/test/bundle.test.ts`, `spikes/b0-orca/test/expect-shape.test.ts`

**Interfaces:**
- Produces:
  - What `src/orca.ts` re-exports: `sendRemoteRuntimeRequestOnSocket`, `subscribeRemoteRuntimeTransport`, `parsePairingCode`, `exchangeRemotePairingTicket`, `pairedRuntimeConnectionFromOffer`, and the types `PairedRuntimeConnection`, `RuntimeRpcResponse`, `RemoteRuntimeTransportSubscription`.
  - `expectShape<T>(method: string, value: unknown, schema: z.ZodType<T>): T` — if it does not match, throws `UnexpectedOrcaResponse` (fields `method`, `received`, `issues`).
  - `scripts/bundle-report.mjs` → `spikes/b0-orca/out/bundle-report.json`: `{ inputsFromClone: number, externalPackages: string[], unresolved: string[] }`.

- [ ] **Step 1: Write the tests**

```ts
// test/bundle.test.ts
test('orca client entry bundles with no unresolved imports', async () => {
  const report = await runBundleReport()          // run scripts/bundle-report.mjs, then read the JSON
  expect(report.unresolved).toEqual([])
  expect(report.inputsFromClone).toBeGreaterThan(0)
  expect(report.externalPackages).toContain('zod')
})
// test/expect-shape.test.ts
test('expectShape throws with method and received value on mismatch', () => {
  expect(() => expectShape('terminal.create', { nope: 1 }, z.object({ handle: z.string() })))
    .toThrow(UnexpectedOrcaResponse)
  try { expectShape('terminal.create', { nope: 1 }, z.object({ handle: z.string() })) }
  catch (e) { expect(e.method).toBe('terminal.create'); expect(e.received).toEqual({ nope: 1 }) }
})
```

- [ ] **Step 2: Confirm they fail**

Run: `cd spikes/b0-orca && pnpm install && pnpm vitest run test/bundle.test.ts test/expect-shape.test.ts`
Expected: FAIL (module missing)

- [ ] **Step 3: Implement**

`src/orca.ts` imports with the relative path `../../../docs/references/orca/src/shared/...`. `bundle-report.mjs` bundles `src/orca.ts` with esbuild `bundle: true, platform: 'node', metafile: true, packages: 'external'` and takes the number of clone input files and the external package names from the metafile. If the clone has tsconfig path aliases, match them with esbuild `alias`. External packages go in the `package.json` dependencies (versions equal to the clone's `package.json` and lockfile). `NOTICE.md` has the orca repository address, the pinned commit and the full MIT text.

- [ ] **Step 4: Confirm they pass**

Run: `pnpm vitest run test/bundle.test.ts test/expect-shape.test.ts`
Expected: PASS. Note `inputsFromClone` and `externalPackages` in `out/bundle-report.json` for the result document.

- [ ] **Step 5: Commit**

```bash
git add spikes/b0-orca .gitignore
git commit -m "chore(b0): orca connection probe skeleton and client bundle"
```
(Add `spikes/b0-orca/node_modules/` and `spikes/b0-orca/out/` to `.gitignore`)

---

### Task 2: pairing and connection check (locally on the Mac)

**Files:**
- Create: `spikes/b0-orca/src/hosts.ts`, `spikes/b0-orca/src/connect.ts`, `spikes/b0-orca/src/local-socket.ts`
- Create: `spikes/b0-orca/scripts/pair.mjs` (CLI: `node scripts/pair.mjs <hostName> '<orca://pair?...>'`)
- Test: `spikes/b0-orca/test/hosts.test.ts`, `spikes/b0-orca/probes/connect.probe.test.ts`

**Interfaces:**
- Consumes: `src/orca.ts` and `expectShape` from Task 1
- Produces:
  - `type B0Host = { name: string; connection: PairedRuntimeConnection; pairedAt: string; pairingKind: 'access-link' | 'mobile' }`
  - `loadHost(name: string, home = defaultB0Home()): B0Host` / `saveHost(host: B0Host, home = defaultB0Home()): void` — `~/.krill-b0/hosts.json`, file 0600 and folder 0700. Can be changed with the `KRILL_B0_HOME` environment variable.
  - `pairFromCode(name: string, code: string, kind: B0Host['pairingKind']): Promise<B0Host>` — `parsePairingCode` → check host capabilities with `status.get` → `exchangeRemotePairingTicket` → `saveHost`.
  - `call<T>(host: B0Host, method: string, params: unknown, schema: z.ZodType<T>, timeoutMs = 15_000): Promise<T>` — `OrcaRpcError(method, code, message)` on a failed response.
  - `callLocalSocket(method: string, params: unknown): Promise<RuntimeRpcResponse<unknown>>` — one request with the unix transport and `authToken` from `orca-runtime.json` (the format follows `src/cli/runtime/connection/transport.ts`).

- [ ] **Step 1: Write the tests**

```ts
// test/hosts.test.ts (a temporary folder as KRILL_B0_HOME)
test('saveHost writes hosts.json with mode 0600 and loadHost round-trips', ...)
  // expect((statSync(file).mode & 0o777)).toBe(0o600); expect(loadHost('mac')).toEqual(host)
test('loadHost throws naming the host when missing', ...)
  // toThrow(/mac-mini/)
// probes/connect.probe.test.ts (target chosen with the B0_HOST environment variable)
test('status.get over paired websocket returns runtimeId and app version', ...)
  // result.runtimeId string, app version string → save out/observed/<host>-status.json
test('local unix socket answers status.get but refuses terminal.subscribe', ...)  // only on the local Mac
  // status.get ok === true; terminal.subscribe has ok === false or the connection ends. Record exactly what is received
```

- [ ] **Step 2: Confirm they fail**

Run: `pnpm vitest run test/hosts.test.ts`
Expected: FAIL (module missing)

- [ ] **Step 3: Implement `hosts.ts`, `connect.ts`, `local-socket.ts`, `scripts/pair.mjs`**

The `status.get` response schema is written in zod with only the fields the probe uses from `RuntimeStatus` in `src/shared/remote-runtime/session-graph/runtime-session-contracts.ts` (other fields use `.passthrough()`).

- [ ] **Step 4: Confirm the unit tests pass**

Run: `pnpm vitest run test/hosts.test.ts`
Expected: PASS

- [ ] **Step 5: Pair the local Mac**

Run: `orca pair --address 127.0.0.1 --json` → with the code it prints, `node scripts/pair.mjs macbook '<code>'`
Expected: `macbook` saved in `~/.krill-b0/hosts.json`. One new device appears in the paired device list in the orca app settings (check with `orca pair devices --json` and note the device ID — it is revoked in Task 6).

- [ ] **Step 6: Run the probes**

Run: `B0_HOST=macbook pnpm vitest run probes/connect.probe.test.ts`
Expected: both PASS. If the second test shows "subscribing works over the unix socket too", do not leave it as a failure; record the observation as is and change the conclusion of section 5.1 in the result document (changing the test assertion to one that records observations is allowed).

- [ ] **Step 7: Commit**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): orca pairing and connection probe"
```

---

### Task 3: test workspace and terminal probe

**Files:**
- Create: `spikes/b0-orca/scripts/scratch-setup.sh` (`scratch-setup.sh create|destroy`)
- Create: `spikes/b0-orca/src/terminal.ts`
- Test: `spikes/b0-orca/probes/terminal.probe.test.ts`

**Interfaces:**
- Consumes: `call`, `loadHost`, `expectShape`, `subscribeRemoteRuntimeTransport`
- Produces:
  - Test workspace rules: register `~/krill-b0-scratch` on the target device (an empty git repository with 1 commit) with `orca repo add`, and create a worktree with `orca worktree create --repo path:<that path> --name krill-b0 --setup skip --json`. Pass the worktree ID to the probe in the `B0_WORKTREE` environment variable. `destroy` goes in the order `orca worktree rm`, `orca repo hide`, delete the folder (there is no CLI to delete a repository registration, so it only gets as far as hiding).
  - `createScratchTerminal(host, worktree): Promise<string>` → terminal handle
  - `openTerminalStream(host, handle, opts: { clientId: string; type: 'desktop' | 'mobile'; cols?: number; rows?: number }): Promise<TerminalStream>`
  - `type TerminalStream = { firstFrame: Promise<unknown>; output(): string; waitFor(text: string, ms: number): Promise<void>; closed: Promise<{ code?: number; reason?: string }>; close(): void }`
  - `sendLine(host, handle, text: string): Promise<void>` (`text` + `enter: true` of `terminal.send`)
  - `closeTerminal(host, handle): Promise<void>`

- [ ] **Step 1: Write the tests**

```ts
// probes/terminal.probe.test.ts — beforeAll: createScratchTerminal, afterAll: closeTerminal (even on failure)
test('subscribe delivers an initial frame', ...)
  // save firstFrame to out/observed/<host>-terminal-first-frame.json (tokens and paths masked)
test('send echoes a unique marker back on the stream', ...)
  // marker = `krill-b0-${randomUUID().slice(0,8)}`; sendLine(`echo ${marker}`); waitFor(marker, 5000)
test('initial snapshot replays into @xterm/headless', ...)
  // after the marker is printed, open a new subscription and write the snapshot in the first frame to a headless Terminal → the buffer text contains marker
test('desktop viewport change resizes the pty', ...)
  // cols 100 rows 30 with the viewport of the desktop subscription (or terminal.updateViewport) → sendLine('stty size') → '30 100'
test('terminal stream reports close reason', ...)
  // closeTerminal while subscribed → closed resolves within 10 seconds and has a code or reason
```

- [ ] **Step 2: Confirm they fail**

Run: `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/terminal.probe.test.ts`
Expected: FAIL (module missing)

- [ ] **Step 3: Implement `scratch-setup.sh` and `terminal.ts`**

Whether the first frame of the stream arrives as a JSON response (`onResponse`) or binary (`onBinary`) is observed and recorded. Parsing of binary frames follows `src/main/runtime/rpc/methods/terminal/terminal-subscribe-binary-live.ts` and `src/shared/remote-runtime/protocol/runtime-binary-channel.ts`. The desktop subscription does not turn on `capabilities.outputAck` (outside the scope of B0; write "flow control not verified" in the result document).

- [ ] **Step 4: Confirm they pass on the local Mac**

Run: `scripts/scratch-setup.sh create` → `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/terminal.probe.test.ts`
Expected: 5 PASS. If the snapshot test fails, record the format received and write "not xterm serialization, conversion needed in B1" in the result document (disproving the assumption of section 5.3 is a result too).

- [ ] **Step 5: Commit**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): terminal subscription, input and size probe"
```

---

### Task 4: phone viewer probe

**Files:**
- Modify: `spikes/b0-orca/src/terminal.ts` (mobile subscription options, `resizeForClient`)
- Test: `spikes/b0-orca/probes/phone-viewer.probe.test.ts`

**Interfaces:**
- Consumes: `openTerminalStream(..., { type: 'mobile' })`, `createScratchTerminal`, `sendLine` from Task 3
- Produces: `resizeForClient(host, handle, clientId: string, size: { cols: number; rows: number } | 'restore'): Promise<unknown>` (`terminal.resizeForClient`, `mode: 'mobile-fit' | 'restore'`)

- [ ] **Step 1: Write the tests**

```ts
test('mobile subscribe without binary capability is refused', ...)
  // type 'mobile' without capabilities → 'binary_terminal_stream_required' in the error message
test('mobile subscribe with terminalBinaryStream receives output', ...)
  // capabilities.terminalBinaryStream = 1, the marker echo is visible in the stream
test('mobile-fit shrinks the pty to phone size', ...)
  // resizeForClient(clientId, { cols: 40, rows: 20 }) → stty size → '20 40'
test('restore returns original size', ...)
  // record stty size before starting → resizeForClient(clientId, 'restore') → the same value
test('leaving without restore: observe auto-restore timing', ...)
  // after mobile-fit, close only the subscription and record stty size every 10 seconds for 70 seconds → out/observed/<host>-auto-restore.json (no assertion, observation)
```

- [ ] **Step 2: Confirm they fail**

Run: `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/phone-viewer.probe.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement**

If the mobile subscription is refused with a permission error under access-link pairing, pair a separate `macbook-mobile` host with `orca pair --mobile --address 127.0.0.1 --json` (`pairingKind: 'mobile'`) and run only the tests of this file with that host. Record which one worked.

- [ ] **Step 4: Confirm they pass**

Run: same as above
Expected: the first 4 PASS, and the fifth creates an observation file. During mobile-fit, take a screenshot of the orca app window on the local Mac with `orca computer` and record whether the Take back/Restore banner appeared (the screenshot is not committed; it is only described in the result document).

- [ ] **Step 5: Commit**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): phone viewer subscription and phone size probe"
```

---

### Task 5: native chat probe

**Files:**
- Create: `spikes/b0-orca/src/agent-session.ts`
- Test: `spikes/b0-orca/probes/agent-session.probe.test.ts`

**Interfaces:**
- Consumes: `call`, `subscribeRemoteRuntimeTransport`, `B0_WORKTREE`
- Produces:
  - `createChat(host, worktree, agent: 'claude' | 'codex'): Promise<string>` (`agentSession.create`) → session ID
  - `openChatStream(host, sessionId): Promise<{ events: unknown[]; waitForText(text: string, ms: number): Promise<void>; close(): void }>` (`agentSession.subscribe`)
  - `sendChat(host, sessionId, text: string): Promise<void>` (`agentSession.send`)
  - `closeChat(host, sessionId): Promise<void>` (`agentSession.close`)

- [ ] **Step 1: Write the tests**

```ts
// beforeAll: createChat(..., 'claude'), afterAll: closeChat (even on failure)
test('agentSession.subscribe delivers events for the new session', ...)
  // save the first event to out/observed/<host>-chat-first-event.json
test('sent message gets an assistant reply containing the marker', ...)
  // sendChat('Reply with exactly: krill-b0-ok'); waitForText('krill-b0-ok', 120_000)
  // save all received events to out/observed/<host>-chat-events.json (including a list of event kinds: messages, tool calls, approvals)
```

- [ ] **Step 2: Confirm they fail**

Run: `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/agent-session.probe.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement**

Parameter and response schemas are decided by reading the agentSession contracts under `src/shared/rpc-contract/` and `src/main/runtime/rpc/methods/agent-conversations/`. Client capabilities pass the same set as `AGENT_READ_CLIENT_CAPABILITIES` in `src/cli/runtime/connection/websocket-transport.ts`. No model is given (host default).

- [ ] **Step 4: Confirm they pass**

Run: same as above
Expected: 2 PASS

- [ ] **Step 5: Commit**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): native chat message probe"
```

---

### Task 6: the same probes on the remote Mac, cleanup, recording results

**Files:**
- Create: `spikes/b0-orca/scripts/check-fixtures.mjs`
- Create: `docs/analysis/10-b0-orca-connection.md`
- Modify: `docs/analysis/README.md` (add 10 to the document list)
- Modify: `docs/superpowers/specs/2026-12-18-krill-design.md` (settle sections 5.1, 5.3 and 6.4, record the verified version in section 6.3)
- Create: `spikes/b0-orca/test/fixtures-clean.test.ts`

**Interfaces:**
- Consumes: all probes of Tasks 2–5

- [ ] **Step 1: Write the fixture check test**

```ts
test('observed fixtures contain no tokens, host keys or absolute home paths', ...)
  // in all of out/observed/*.json, values of /Users\//, /deviceToken|authToken|publicKeyB64/ are nothing but '<redacted>'
```

- [ ] **Step 2: Prepare and pair the remote Mac**

Open a terminal on the remote Mac with `orca terminal create --environment 'remote-mac'`, and run there the same commands as `scripts/scratch-setup.sh create`, and `orca pair --address <tailnet address of the remote Mac> --json` (read the pairing code from the terminal output and leave it in neither the repository nor logs). On the local Mac, `node scripts/pair.mjs remote-mac '<code>'`.
Expected: `remote-mac` saved in `hosts.json`.

- [ ] **Step 3: Run the probes on the remote Mac**

Run: `B0_HOST=remote-mac B0_WORKTREE=<id> pnpm vitest run probes/` (the unix socket test is only for the local Mac and is skipped)
Expected: the same results as Tasks 2–5. Record any differences.

- [ ] **Step 4: Clean up**

On both, `scratch-setup.sh destroy`, find the krill-b0 device with `orca pair devices --json` and `orca pair revoke <id>`, `rm -rf ~/.krill-b0`.
Expected: no krill-b0 entries in `orca terminal list --json` and `orca worktree list --json`. No krill-b0 in the paired device list.

- [ ] **Step 5: Confirm the fixture check passes**

Run: `pnpm vitest run test/fixtures-clean.test.ts`
Expected: PASS. Of the samples in `out/`, only the masked ones for the result document are moved to `spikes/b0-orca/observed/` and committed.

- [ ] **Step 6: Write the result document**

Write in `docs/analysis/10-b0-orca-connection.md`: the targets (devices, orca app versions, clone commit), a result table per probe (pass/fail/observation), 3 settled items (5.1 local connection path, 5.3 snapshot format, 6.4 phone viewer path and the kind of pairing needed), the number of clone files bundled and external packages (Task 1), and the risks B1 takes over (flow control not verified, binary frame format, version differences and so on).

- [ ] **Step 7: Update the design document**

Replace the text "(assumed, checked in B0)" in sections 5.1, 5.3 and 6.4 with the results, and add "verified orca version: <version>, clone commit: <commit>" to section 6.3. If a result is large enough to change the design (for example, the local Mac needs pairing too), show the changed sentences to the user first and get approval.

- [ ] **Step 8: Commit and push**

```bash
git add spikes/b0-orca docs/analysis docs/superpowers/specs/2026-12-18-krill-design.md
git commit -m "docs(b0): orca connection verification results and settled design"
git push origin main
gh run list --limit 3
```
