# D0 Windows daemon probe implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the orca Rust host for Windows, run it on the Windows host, and judge with 6 gates whether terminals survive when the daemon dies or changes.

**Architecture:** This is a throwaway test. `spikes/d0-daemon/` holds a host client and a minimal daemon. After it passes first on macOS (Unix socket), the same tests are bundled into one folder and run on the Windows host.

**Tech Stack:** TypeScript, Node 24 or later, vitest, esbuild, `@xterm/headless`, Rust 1.88 (`x86_64-pc-windows-gnu`, mingw)

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (sections 4, 5 and 8)

## Global Constraints

- orca source is only read, at the pinned commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`. The clone is not modified, and build output also goes outside the clone (`spikes/d0-daemon/out/`).
- Another session is using the main checkout, so work in a separate worktree and the branch `d0-daemon`.
- On the Windows host, write nothing outside `%LOCALAPPDATA%\krill-d0\`. Do not touch orca apps, sessions or terminals in real use.
- End only PIDs started by the test, after confirming the executable path and start time. Do not use `taskkill /IM`, `pkill -f` or `killall`.
- Tokens, pairing codes, device names and user names are not left in logs, results or commits.
- No administrator rights, no Task Scheduler registration, no firewall change, no opening of external ports.
- Comments, documents and commits in Korean. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No pushing.

## Review Focus

- **More than 4 MiB of output while there is no daemon:** it must not continue silently but report the number of missing bytes → Task 2
- **The shell ends while there is no daemon:** the exit code must arrive when attached again → Task 2
- **A new daemon starts while the old one is alive:** it must be refused, not take over silently → Task 2
- **Hangul is cut at a frame boundary:** characters must not break → Task 1
- **Spaces and Hangul in the profile path:** the host must start → Task 4

---

### Task 1: building the host, and the client

**Files:**
- Create: `spikes/d0-daemon/{package.json,tsconfig.json,vitest.config.ts,NOTICE.md,.gitignore}`
- Create: `spikes/d0-daemon/scripts/build-host.mjs`, `spikes/d0-daemon/src/{frame.ts,host-client.ts,host-process.ts}`
- Test: `spikes/d0-daemon/test/{frame.test.ts,host-client.test.ts}`

**Interfaces:**
- Produces:
  - `encodeJson(command: object): Buffer`, `encodeWrite(ptyId: number, data: Buffer): Buffer`, `class FrameDecoder { push(chunk: Buffer): HostFrame[] }`
  - `type HostFrame = { kind: 'json'; value: unknown } | { kind: 'data'; ptyId: number; data: Buffer }`
  - `startHost(opts: { binary: string; dir: string; idleTimeoutMs: number }): Promise<{ endpoint: string; tokenPath: string; pid: number }>`
  - `HostClient.connect(opts: { endpoint: string; tokenPath: string; startBuffered: boolean }): Promise<HostClient>`
  - `HostClient`: `hello: { pid: number; nextPtyId: number; sessions: HostSession[]; exitedSessions: { ptyId: number; exitCode: number }[] }`, `call(command: object): Promise<any>`, `write(ptyId: number, data: Buffer): void`, `on('data' | 'exit' | 'close', …)`, `destroy(): void`
  - `type HostSession = { ptyId: number; pid: number; cols: number; rows: number; isAlive: boolean; meta?: string }`

- [ ] **Step 1: Write the frame tests**

```ts
test('joins a frame that arrives in pieces', () => {
  const frame = Buffer.from([0, 0, 0, 11, 0x82, 0, 0, 0, 7, 0, 0, 0, 0, 0xed, 0x95, 0x9c])
  const d = new FrameDecoder()
  expect(d.push(frame.subarray(0, 14))).toEqual([])
  expect(d.push(frame.subarray(14))).toEqual([{ kind: 'data', ptyId: 7, data: Buffer.from('한') }])
})
test('a length over 16 MiB is an error', () => {
  expect(() => new FrameDecoder().push(Buffer.from([0x01, 0, 0, 1, 0x81]))).toThrow(/16777217/)
})
test('write frame', () => {
  expect(encodeWrite(7, Buffer.from('a'))).toEqual(Buffer.from([0, 0, 0, 5, 0x02, 0, 0, 0, 7, 0x61]))
})
```

- [ ] **Step 2: Confirm failure** — `cd spikes/d0-daemon && pnpm install --ignore-workspace && pnpm vitest run test/frame.test.ts` → FAIL because the module is missing

- [ ] **Step 3: Implement `frame.ts`.** The header is `[u32 BE length][u8 kind]`. The kinds are `0x01` command JSON, `0x02` write, `0x81` event JSON, `0x82` output (`[u32 ptyId][i32 fgPgid][bytes]`).

- [ ] **Step 4: Confirm it passes** — same command → 3 PASS

- [ ] **Step 5: Write `build-host.mjs`.** It runs `cargo build --release --locked --manifest-path <clone>/native/orca-terminal-host/Cargo.toml --target-dir out/target`. With the argument `--windows` it adds `--target x86_64-pc-windows-gnu`. It fails if the clone HEAD differs from the pinned commit. The result is copied to `out/host/<darwin|win32>/orca-terminal-host[.exe]` and its SHA-256 printed.

Run: `node scripts/build-host.mjs && out/host/darwin/orca-terminal-host --version`
Expected: `orca-terminal-host 0.2.0`

Run: `node scripts/build-host.mjs --windows && file out/host/win32/orca-terminal-host.exe`
Expected: `PE32+ executable (console) x86-64`. If the build fails, write the error in the result document, stop and ask the user (alternative: GitHub Actions `windows-2025`, which needs approval to push).

- [ ] **Step 6: Write tests with the real host (`host-client.test.ts`).** Each test uses `/tmp/krill-d0-<random>`.

```ts
test('starts a shell and does input and output', async () => {
  const { client } = await start()
  await client.call({ op: 'spawn', ptyId: 1, file: SHELL, args: SHELL_ARGS, cols: 80, rows: 24, meta: '{"sessionId":"s1"}' })
  client.write(1, Buffer.from(PRINT_MARKER))
  expect(await outputUntil(client, 1, '한글-42')).toContain('한글-42')
})
test('a wrong token is refused', async () => {
  const { endpoint } = await start()
  await expect(HostClient.connect({ endpoint, tokenPath: WRONG_TOKEN, startBuffered: false })).rejects.toThrow('unauthorized')
})
```

- [ ] **Step 7: After confirming failure, implement `host-process.ts` and `host-client.ts`.** The address is `\\.\pipe\krill-d0-<first 12 characters of the SHA-256 of dir>` on Windows and `<dir>/h.sock` on macOS. The token is 32 random bytes in hex, file permission 0600. The host arguments are `--listen`, `--token-file`, `--pid-file`, `--idle-timeout-ms`, and on Windows only `--kill-on-close-job`. `detached: true`, `stdio: 'ignore'`, `windowsHide: true`, `unref()`. It waits up to 30 seconds until connected.

- [ ] **Step 8: Confirm it passes** — `pnpm vitest run` → 5 PASS. Confirm through the pid file that no host started by the tests remains.

- [ ] **Step 9: Commit** — `git add spikes/d0-daemon && git commit -m "spike(daemon): build of the orca terminal host and a client"`

### Task 2: a minimal daemon that attaches again

**Files:**
- Create: `spikes/d0-daemon/src/{session-store.ts,daemon-main.ts}`
- Test: `spikes/d0-daemon/test/reattach.test.ts`

**Interfaces:**
- Consumes: `startHost` and `HostClient` of Task 1
- Produces:
  - `SessionStore.open(opts: { binary: string; dir: string; conptyDllPath?: string }): Promise<SessionStore>` — attaches if there is a host, starts one if not.
  - `SessionStore`: `list(): Session[]`, `create(opts: { file: string; args: string[]; cwd: string }): Promise<Session>`, `write(id: string, text: string): void`, `screen(id: string): Promise<string>`, `close(id: string): Promise<void>`, `destroy(): void`
  - `type Session = { id: string; pid: number; alive: boolean; exitCode?: number; droppedBytes: number }`
  - `daemon-main.ts <dir> <binary>`: takes one-line JSON commands on stdin (`create|write|screen|list|close`) and answers with one-line JSON on stdout. When ready, `{"ready":true,"pid":N}`. It does not end when stdin closes.

- [ ] **Step 1: Write the tests.** The daemon starts as a separate process, and `SIGKILL` to its PID makes an abnormal end.

```ts
test('attaches to the same shell again even after the daemon is killed', async () => {
  const a = await spawnDaemon(dir)
  const s = await a.create()
  await a.write(s.id, DELAYED_PRINT) // prints 'GAP-42' after 1 second
  await a.kill()
  await sleep(2000)
  const b = await spawnDaemon(dir)
  expect((await b.list())[0]).toMatchObject({ id: s.id, pid: s.pid, alive: true, droppedBytes: 0 })
  expect(count(await b.screen(s.id), 'GAP-42')).toBe(1)
  await b.write(s.id, PRINT_MARKER)
  await waitFor(async () => expect(await b.screen(s.id)).toContain('한글-42'))
})
test('a shell that ended while there was no daemon gives its exit code', async () => {
  // exit 9 after 1 second → kill the daemon → start again after 2 seconds
  expect((await b.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9 })
})
test('output over 4 MiB reports the missing amount', async () => {
  // 6 MiB of output while there is no daemon
  expect((await b.list())[0].droppedBytes).toBeGreaterThan(0)
})
test('a second daemon is refused while the daemon is alive', async () => {
  await expect(spawnDaemon(dir)).rejects.toThrow('controller_already_connected')
  expect((await a.list())[0].alive).toBe(true)
})
```

`PRINT_MARKER` is made so that the result string is not in the command line itself (for example `$((40+2))`), so that the input echo is not wrongly counted as output.

- [ ] **Step 2: Confirm failure** — `pnpm vitest run test/reattach.test.ts` → FAIL

- [ ] **Step 3: Implement.** The order of attaching is `hello {claimController: false, startBuffered: true}` → `getReplayBuffer` for each live terminal (response `dataBase64`) → `resumeStream` (response `droppedBytesByPty`). `resumeStream` is called for a host started for the first time too. The pairs of session id and ptyId are also written to `<dir>/sessions.json` so that the id of an ended terminal is known. The screen is kept with one `@xterm/headless` per terminal, and the size uses the value given by `hello`. Output is written to xterm as raw bytes.

- [ ] **Step 4: Confirm it passes** — `pnpm vitest run` → 9 PASS

- [ ] **Step 5: Commit** — `git commit -m "spike(daemon): attach again to live shells after a daemon restart" -- spikes/d0-daemon`

### Task 3: gate runner and the Windows bundle

**Files:**
- Create: `spikes/d0-daemon/src/gates.ts`, `spikes/d0-daemon/scripts/pack-windows.mjs`

**Interfaces:**
- Consumes: `daemon-main.ts` of Task 2
- Produces: `gates.mjs [--only <name>]` → one line `{"gate":string,"pass":boolean,"detail":object}` per gate. Exit code 1 if any fails.

- [ ] **Step 1: Write `gates.ts`.** It uses `/bin/sh` on macOS and `powershell.exe -NoLogo -NoProfile` on Windows.

| Gate | What it does | Pass condition |
| --- | --- | --- |
| `reattach` | Restart after killing the daemon | Same PID, `GAP-42` once, `droppedBytes` 0 |
| `launcher-exit` | An intermediate program starts the daemon and exits | Host and shell PIDs still alive after 5 seconds |
| `swap-version` | Bundles in the folders `v1` and `v2`; after ending the `v1` daemon, start with `v2` | Same PID, input works |
| `first-prompt` | Measures from shell creation to the first prompt 10 times | Maximum 2,000 ms or less |
| `korean` | Prints Hangul and emoji through a pipe, moves to a folder with a Hangul name | Screen strings exactly equal |
| `ctrl-c` | `\x03` while a long command runs | Prompt back within 3 seconds |
| `leak` | Creates a shell 200 times → `exit` | Number of descendant processes of the host equal to before the start |
| `close-tree` | `close` on a shell that started a child process | The child PID also ends within 5 seconds |

Processes are examined on Windows with `ProcessId`, `ParentProcessId`, `ExecutablePath` and `CreationDate` of `Get-CimInstance Win32_Process`. Results have only file names, not full paths.

- [ ] **Step 2: Add the DA1 answer.** For the `first-prompt` gate, if the first output of a new shell has `\x1b[c`, `session-store.ts` writes `\x1b[?61;4c` once and does not pass the query to the screen. Only on Windows.

Tests (added to `reattach.test.ts`): `stripStartupDa1('\x1b[cPS>')` is `{ rest: 'PS>', reply: '\x1b[?61;4c' }` and `stripStartupDa1('PS>')` is `{ rest: 'PS>' }`.

- [ ] **Step 3: Check on macOS** — `pnpm vitest run` → 10 PASS, `node out/gates.mjs` → all 8 lines `"pass":true`

- [ ] **Step 4: Write `pack-windows.mjs`.** `out/krill-d0-win.zip` holds `node.exe`, `gates.mjs`, `daemon-main.mjs`, `bin/orca-terminal-host.exe`, `bin/conpty/{conpty.dll,OpenConsole.exe}`. Node is the Windows x64 zip of nodejs.org, checked against `SHASUMS256.txt`. ConPTY is taken from `third_party/conpty/*/win10-x64/` of npm `node-pty@1.2.0-beta.19` without running its install script. Downloaded files are unpacked in a new empty folder. The SHA-256 of each file is written in `manifest.json`.

Run: `node scripts/pack-windows.mjs && unzip -l out/krill-d0-win.zip`
Expected: the 6 files above and `manifest.json`

- [ ] **Step 5: Commit** — `git commit -m "spike(daemon): gate runner and Windows bundle" -- spikes/d0-daemon` (`git add` new files first)

### Task 4: running the gates on the Windows host

**Files:**
- Create: `spikes/d0-daemon/observed/windows-gates.jsonl`

ssh is closed on the Windows host. Run by opening one test terminal through the remote environment bound to orca on the local Mac (the way of `docs/analysis/11-b1a-desktop-terminal.md`).

- [ ] **Step 1: Preliminary check.** In the test terminal, check the Windows build number, CPU type, PowerShell version and that `%LOCALAPPDATA%\krill-d0` does not exist. If it is not x64 or the folder already exists, stop and ask the user.

- [ ] **Step 2: Deliver the bundle.** Open a temporary file server only on the tailnet address of the local Mac and serve the zip at an unguessable path. Fetch it on the Windows host and check every SHA-256 of `manifest.json`. Right after the download, end the temporary server with SIGTERM to its PID only.

- [ ] **Step 3: Run the gates.** Unpack in `%LOCALAPPDATA%\krill-d0\시험 폴더\` (a Korean folder name meaning "test folder") to check a path with a space and Hangul at the same time.

Run: `.\node.exe gates.mjs`
Expected: all 8 lines `"pass":true`, exit code 0

If security software blocks a file, do not work around it. Record the message and tell the user.

- [ ] **Step 4: Check survival after the orca terminal ends.** Leave the daemon and a shell running and close the test orca terminal. In a new test terminal, start the daemon again and see whether it attaches to the same shell PID. It may fail if orca ends the whole Job when closing a terminal. In that case, record it separately from running directly from Explorer.

- [ ] **Step 5: Compare with the system ConPTY.** Turn off the use of `bin/conpty`, run `first-prompt`, `korean` and `leak` again and record them together.

- [ ] **Step 6: Clean up.** End the processes started by the test after confirming path and start time, print the folder to delete, and delete only `%LOCALAPPDATA%\krill-d0` and the test terminals. Confirm 0 processes remain.

- [ ] **Step 7: Save the results and commit.** Confirm there are no names, paths or addresses, then `git add spikes/d0-daemon/observed && git commit -m "spike(daemon): Windows gate results"`

### Task 5: verdict and documents

**Files:**
- Create: `docs/analysis/24-d0-windows-daemon.md`
- Modify: `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`, `docs/superpowers/specs/2026-12-18-krill-design.md`

- [ ] **Step 1: Write the result document.** Write the result of each gate, the Windows build, the comparison of bundled and system ConPTY, the memory of the host and daemon, failures and causes, what could not be checked, and the risks passed on to D1. The evidence and commits from the survey of orca, herdr-core, wmux and t3code are left here too.

- [ ] **Step 2: Update the design.** Fix what measurement changed in sections 4, 5 and 8 of the daemon design. Add "Windows terminals are an exception: see the daemon design" to the non-goals of section 2 of the krill design. If gates 1–3 failed, do not change the design and ask the user whether to switch to plan B.

- [ ] **Step 3: Check** — `grep -rnE "/Users/|C:\\\\Users" docs/analysis/24-d0-windows-daemon.md spikes/d0-daemon/observed` → no output, `pnpm check` at the repository root → passes

- [ ] **Step 4: Commit** — `git add docs && git commit -m "docs(daemon): D0 Windows probe results reflected in the design"`
