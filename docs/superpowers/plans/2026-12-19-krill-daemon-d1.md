# D1 krill daemon session engine implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build terminal sessions, reattaching, screen state and records in `packages/daemon`. Screen and input continue even if the daemon is killed.

**Architecture:** The host communication code confirmed in D0 is moved over, and per-session records (checkpoint + output log) and `SessionManager` are newly written on top. There is no network, registration or installation. D2 calls `SessionManager` and connects it to WebSocket.

**Tech Stack:** TypeScript, Node 24 or later, vitest, `@xterm/headless` 6.0.0, `@xterm/addon-serialize` 0.14.0, orca-terminal-host (Rust, pinned commit)

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (sections 4, 5, 7 and 8). D0 results: `docs/analysis/24-d0-windows-daemon.md`

## Global Constraints

- Work in the branch `d1-daemon`. No pushing (ask the user about pushing and merging).
- orca source is only read, at the pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`. The host is not modified.
- The host used for checks on the Windows host is the signed copy from orca 1.4.314, with SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`. Stop if it differs.
- On the Windows host, write nothing outside `%LOCALAPPDATA%\krill-d1\`. Do not touch orca apps, sessions or terminals in real use, or security settings.
- Product code does not end processes by PID. Terminals end only through the host's `terminateJob` and `dispose`. Tests end only processes they started.
- Do not use `rmSync` (Node 24.11.0 crashes on Hangul paths). Use `unlinkSync` or `rm` of `fs/promises`.
- Tokens, device names, user names and terminal content are not left in logs, results or commits. Data files have permission 0600 and folders 0700.
- Scrollback 5,000 lines, host idle exit 15 seconds.
- Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **The daemon dies while writing a record:** the cut last record must be dropped and the screen restored from the rest → Task 2
- **The daemon dies after the screen size changed:** lines must not wrap at the old size → Task 2
- **The shell keeps printing during reattaching:** output must not appear twice or change order → Task 4
- **Stored information is broken or missing but the shell is alive:** the shell must not be abandoned but must show in the list → Task 4
- **The disk is full and records cannot be written:** the terminal must stay usable, and it must be marked that records are missing → Task 3

## Reattach algorithm

Decided by experimenting first on the Mac with the real host (2026-12-19). When the output during the disconnect was 0.27MB or 2.7MB, all of it arrived after `resumeStream`. Over 4MiB, about the latest 4MiB arrived together with the number of discarded bytes. For live shells the replay buffer afterwards matched the end of the received output, and for ended shells the replay buffer was empty.

1. Attach with `hello {startBuffered: true}`.
2. For shells that **ended** during the disconnect, call `getReplayBuffer` first, because the host clears the replay buffer on resuming.
3. Switch every session to collecting output instead of processing it at once, then call `resumeStream`.
4. Call `getReplayBuffer` for each **live** shell. If output of that shell arrived between sending the request and the response, it may not match the replay buffer, so call again (up to 5 times).
5. Join with the disk record through `recover()`, then let the collected output flow. Only when the end of the record is confirmed inside the replay buffer is it taken that there is no missing section. Output over 512KiB is kept up to 4MiB, but `gap` is turned on because it cannot be proven that nothing is missing.

---

### Task 1: package and host communication

**Files:**
- Create: `packages/daemon/{package.json,tsconfig.json,vitest.config.ts,NOTICE.md}`, `packages/daemon/scripts/build-host.mjs`, `packages/daemon/src/host/{frame,process,client,startup-da1}.ts`
- Test: `packages/daemon/test/{frame,host-client,startup-da1}.test.ts`, `test/helpers.ts`, `test/global-setup.ts`
- Modify: `.github/workflows/ci.yml`, `CLAUDE.md` (one line for `packages/daemon` in the repository layout table)

**Interfaces:**
- Consumes: `spikes/d0-daemon/src/{frame,host-process,host-client,startup-da1}.ts` and their tests
- Produces:
  - `startHost(opts: { binary: string; dir: string; idleTimeoutMs: number }): Promise<{ endpoint: string; tokenPath: string }>`
  - `class HostClient extends EventEmitter<{ data: [ptyId: number, data: Buffer]; exit: [ptyId: number, exitCode: number]; close: [reason: string] }>`: `static connect(opts)`, `hello: HostHello`, `call<T>(command: object): Promise<T>`, `write(ptyId, data: Buffer): void`, `destroy(): void`
  - `class HostRefused extends Error`, `class StartupDa1`
  - Test helpers: `hostBinary`, `conptyDllPath`, `testDir(): string`, `waitFor()`, `testShell(cwd): { file; args; cwd }`, `printLine(a, b): string` (split so that `a+b` does not appear as is in the command line), `cleanup(dir)`

- [ ] **Step 1:** Move the three tests of D0 and change the imports to the new paths. Add a test to `frame.test.ts`: even if the 3 bytes of the Hangul `'가'` arrive split over **two data frames**, `Buffer.concat([a.data, b.data]).toString()` is `'가'`. Add to `host-client.test.ts`: `hello.pid` equals the real host PID (`process.kill(pid, 0)` succeeds), and the host starts in the folder `<testDir>/한글 폴더` too, whose name has a space and Hangul.
- [ ] **Step 2:** `pnpm --filter @krill/daemon test` → FAIL because the modules are missing
- [ ] **Step 3:** Move the source. Changes: the pipe name is `krill-host-<hash>`; `--pid-file` and `readPid` are removed and the PID comes only from `hello.pid`. If the Unix socket path is over 103 bytes it fails at once with `The host socket path is too long`. Use `call<T>` instead of `any`.
- [ ] **Step 4:** `build-host.mjs` is moved from D0. The output is `packages/daemon/out/host/<platform>/`, and on Windows it builds directly with MSVC. The clone location is looked for in the order `KRILL_ORCA_CLONE` → `docs/references/orca` of this checkout → the clone of the main checkout. `global-setup.ts` builds only when there is no output. If `cargo` is missing, it does not skip but fails with installation guidance.
- [ ] **Step 5:** Add `node-pty` 1.2.0-beta.19 as a devDependency to get the `conpty.dll` path for tests. Install scripts are not allowed.
- [ ] **Step 6:** Add `pnpm --filter @krill/daemon test` to the Windows job of CI. The macOS job is covered by `pnpm check`. Write the orca MIT notice and the pinned commit in `NOTICE.md`.
- [ ] **Step 7:** Tests and `pnpm check` → PASS. Commit `feat(daemon): host communication and package skeleton`

### Task 2: records and joining

**Files:**
- Create: `packages/daemon/src/{recover,session-log,screen}.ts`
- Test: `packages/daemon/test/{recover,session-log}.test.ts`

**Interfaces:**
- Produces:
  - `recover(input: { log: Buffer; received: Buffer; replay: Buffer; truncated: boolean }): { gap: boolean; rest: Buffer }`
  - `class Screen`: `constructor(cols, rows)`, `write(data: Buffer): void`, `resize(cols, rows): void`, `snapshot(): Promise<{ serialized: string; cols: number; rows: number }>` (holds only what was written before this call), `dispose()`
  - `class SessionLog`: `static open(dir: string): SessionLog`, `appendOutput(data: Buffer): void`, `appendResize(cols, rows): void`, `load(): { checkpoint?: Checkpoint; records: LogRecord[] }`, `tail(bytes: number): Buffer` (raw output including the previous generation), `beginRotate(): (checkpoint: Checkpoint) => void`, `shouldRotate: boolean`
  - `type Checkpoint = { serialized: string; cols: number; rows: number }`, `type LogRecord = { type: 'output'; data: Buffer } | { type: 'resize'; cols: number; rows: number }`

Record format: the files are `log-<generation>` and `checkpoint.json` (`{ generation, serialized, cols, rows }`). One record is `[u32 BE length][u8 kind (1 output, 2 size)][content]`. Over 4MiB the generation changes. On a change, writing starts at once in the new log file; when the snapshot is ready, the checkpoint is written to a temporary file, renamed to confirm it, and the file two generations back is deleted. The previous generation is kept for comparison when joining.

- [ ] **Step 1:** Write failing tests.
  - `recover`: ① a replay buffer whose start is not cut → `gap: false`, `rest` is everything after the log. ② the tail of the log appears once in a cut replay buffer → `gap: false`. ③ if there are bytes the old daemon received but could not record, they are filled from the replay buffer, not from `received`. ④ the replay buffer does not reach the end of the log and `received` is longer → `gap: true`, `rest` is `received`. ⑤ the tail of the log appears twice → `gap: true`. ⑥ both log and replay buffer empty → `gap: false`, empty `rest`
  - `session-log`: ① writing and reopening gives the same records. ② cutting the last record one byte shorter at a time leaves all earlier records intact, and records appended afterwards are read too (on opening, the cut tail is trimmed from the file). ③ reopening before the checkpoint is confirmed gives the same screen from the old checkpoint and the logs of two generations. ④ reopening after confirmation gives the same screen too, and `tail(524288)` continues across generations. ⑤ restoring a record changed from 80 to 40 columns gives a screen width of 40 with line content equal to the original screen.
- [ ] **Step 2:** Run → FAIL
- [ ] **Step 3:** Implement. `recover` uses `resumeFrom` of D0 and on failure gives the longer of `received` and `replay`. `Screen.snapshot` calls `SerializeAddon.serialize()` inside the callback of `terminal.write('', callback)`.
- [ ] **Step 4:** Run → PASS. Commit `feat(daemon): session records and joining`

### Task 3: session management

**Files:**
- Create: `packages/daemon/src/{session-manager,shells,index}.ts`
- Test: `packages/daemon/test/{session-manager,shells}.test.ts`

**Interfaces:**
- Consumes: all of Tasks 1 and 2
- Produces (the API D2 uses):
  - `SessionManager.open(opts: { binary: string; dir: string; conptyDllPath?: string; onHostLost(reason: string): void }): Promise<SessionManager>`
  - `list(): SessionInfo[]`, `create(opts: { cwd: string; worktreeId?: string; cols: number; rows: number; shell?: Shell }): Promise<SessionInfo>`, `write(id, data: string): void`, `resize(id, cols, rows): Promise<void>`, `close(id): Promise<void>`
  - `attach(id, sink: SessionSink): Promise<() => void>`: gives a snapshot once first, then every output exactly once. The returned function detaches.
  - `type SessionSink = { snapshot(s: Checkpoint): void; data(text: string): void; resize(cols: number, rows: number): void; exit(code: number | undefined): void }`
  - `type SessionInfo = { id: string; pid: number; cwd: string; worktreeId?: string; shell: string; createdAt: string; cols: number; rows: number; alive: boolean; exitCode?: number; gap: boolean }`
  - `type Shell = { file: string; args: string[] }`, `pickShell(canRun: (file: string) => Promise<boolean>): Promise<Shell>`

- [ ] **Step 1:** Write failing tests.
  - `shells`: `pwsh` if `canRun` is true for all, Windows PowerShell 5.1 if only `pwsh` is false, `cmd` if both are false. The PowerShell arguments **do not have** `-NoProfile` and do have the UTF-8 setting (`[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)`). `cmd` is `/k chcp 65001>nul`.
  - `session-manager` (real host): ① Hangul typed after creation arrives as `data`. ② when a second screen attaches while output continues, snapshot + output equals the content of the first screen (numbers 1–2000 printed, none missing or repeated). ③ even if Hangul is cut between chunks there is no `�` in `data`. ④ after `resize` the shell reports the new width, and `resize` arrives at the other screen too. ⑤ `close` removes it from the list and its session folder, and other sessions are unchanged. ⑥ when the shell ends with `exit 9`, `exit(9)` arrives and it stays in the list as `alive: false, exitCode: 9`. ⑦ even if writing records fails (injecting a write function into `SessionLog` that throws `ENOSPC`), output keeps coming and `gap: true` is set.
- [ ] **Step 2:** Run → FAIL
- [ ] **Step 3:** Implement. The session folder is `<dir>/sessions/<id>/` and the information file `session.json`. `gap` and `exitCode` are stored too. It is stored with `pid: 0` **before** sending `spawn` to the host, updated on the response, and the folder deleted on failure. Text for the screen is decoded with one `StringDecoder` per session. `attach` collects the output for that screen until the snapshot is ready and then gives it in order.
- [ ] **Step 4:** Run → PASS. Commit `feat(daemon): session management and several screens`

### Task 4: reattaching

**Files:**
- Create: `packages/daemon/src/restore.ts`, `packages/daemon/test/driver.ts` (tests only: starts `SessionManager` as a separate process and drives it with JSON lines)
- Modify: `packages/daemon/src/session-manager.ts`
- Test: `packages/daemon/test/restore.test.ts`

**Interfaces:**
- Consumes: `HostClient`, `recover`, `SessionLog`, `Screen`
- Produces: `planRestore(saved: SavedSession[], hello: HostHello): { live: Match[]; exited: Match[]; lost: SavedSession[]; unknown: HostSession[] }`, `type SavedSession = SessionInfo & { hostPid: number; ptyId: number }`

Matching: host PID, `ptyId` and shell PID must all be equal. If the stored `pid` is 0, it is matched by the session id in `meta`. `unknown` (a shell the host has but with no stored information) gets a new session made from the id in `meta`, is put in the list and marked `gap: true`. `lost` (a session the host has no record of) is `alive: false, gap: true` with no exit code. Once `gap` is on, it does not turn off again.

- [ ] **Step 1:** Write failing tests (all end the driver process with `SIGKILL` and start it again).
  1. Same PID, `gap: false`, output during the disconnect appears only once, and input works.
  2. About 2MB of output during the disconnect → the last 5,000 lines are there in order with none missing, and `gap: true`
  3. About 6MB of output during the disconnect → `gap: true`, the last line is there and input works.
  4. `exit 9` during the disconnect → the last output and `exitCode: 9`, `gap: false`
  5. A shell printing numbers every 10ms during reattaching → the numbers grow with none missing or repeated.
  6. Death after `resize` → the restored size is the changed size.
  7. `session.json` is broken → the shell appears in the list, input works and `gap: true`. The broken file remains as `session.json.broken`.
  8. The host dies too → `alive: false, gap: true`, and the last screen is visible.
  9. A session with `gap: true` is still `gap: true` after killing and starting the daemon once more.
  10. If the first driver is alive, the second is `HostRefused` and the first keeps working.
- [ ] **Step 2:** Run → FAIL
- [ ] **Step 3:** Implement as in "Reattach algorithm" above. If it does not become quiet after calling the replay buffer 5 times, use `received` and turn on `gap`.
- [ ] **Step 4:** Repeat the tests 5 times and see that all PASS. `pnpm check` → PASS. Commit `feat(daemon): reattaching after a daemon restart`

### Task 5: Windows check and documents

**Files:**
- Create: `packages/daemon/scripts/pack-check.mjs`, `packages/daemon/test/windows-check.ts`, `docs/analysis/25-d1-daemon.md` (the next number if it is already used)
- Modify: `docs/analysis/README.md`, sections 5 and 8 of the daemon design

**Interfaces:**
- Consumes: `test/driver.ts`, the test helpers of Task 1

- [ ] **Step 1:** Write the gates in `windows-check.ts`. The result is one JSON line per gate, with paths removed. Each gate finishes within 60 seconds.
  - `restore` (number 1 of Task 4), `overflow` (number 3), `exited` (number 4), `busy` (number 5), `resize` (number 6)
  - `close-leak`: create and **close** a terminal 100 times → 0 `OpenConsole`, `conhost` and shells left. Also record whether at least 1 descendant was found while the shell was up.
  - `paths`: when both the data folder and the executable folder are under `한글 폴더/` (a name with Hangul and a space), it starts and Hangul comes out.
  - `profile`: time to the first prompt of the default shell, which reads the profile. Measured 5 times, only recording the values (no pass criterion).
- [ ] **Step 2:** Run on the Mac first (`close-leak`, `paths`, `restore`, `exited`) → all `pass: true`
- [ ] **Step 3:** Download the official orca 1.4.314 installer into a new folder, unpack it without running it, and compare the SHA-256 of the host with the value in Global Constraints. Make the bundle with `pack-check.mjs <host>`. Node v24.11.0 and the ConPTY pair are included after checking hashes the same way as D0.
- [ ] **Step 4:** Open one terminal in the orca test repository on the Windows host, unpack the bundle in `%LOCALAPPDATA%\krill-d1\` and run the gates. Expected: everything except `profile` is `pass: true`. On failure, find the cause with superpowers:systematic-debugging. If security software blocks it, do not work around it.
- [ ] **Step 5:** After printing the targets, delete the bundle folder and the test terminal, and confirm that 0 processes remain.
- [ ] **Step 6:** Write the result document and replace "to be checked in D1" in sections 5 and 8 of the design with the results. `grep -rnE "/Users/|C:\\\\Users" docs/analysis/25-d1-daemon.md packages/daemon --exclude-dir=node_modules --exclude-dir=out` → no output. `pnpm check` → PASS. Commit `docs(daemon): D1 Windows check results`

## Passed on to D2

Network and device registration, cutting off slow screens (4MiB), answering terminal queries of programs when there is no screen at all, showing the text "Some output may be missing" on screen, and rules for who controls the size.
