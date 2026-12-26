# krill daemon D4: making installation and updates stable implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 9 installation and update problems postponed in D3, so that the daemon in real use never changes to a wrong version or fails to recover.

**Architecture:** The daemon bundle carries a number made from the commit time, so that the daemon and the krill server can tell which version is earlier. When installing again, the old launcher is ended with `stopped`, which every launcher already knows, and the new one is started. `current.json` is changed only inside a lock, and the launcher's pipe name is mixed with a random number from the install folder.

**Tech Stack:** TypeScript, esbuild, Node 24, zod, vitest, React

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` section 6 "Making it stable"

## Global Constraints

- Work in the branch `daemon-d4`. Ask the user about pushing, a PR, merging and installing the app on the local Mac.
- On the Windows host, change only the inside of `%LOCALAPPDATA%\krill\` and the scheduled task `krill-daemon`. Do not touch reboots, sign-out, administrator rights, the firewall, other scheduled tasks or other Tailscale serve entries.
- Before changing the daemon in real use, check for open terminals, and stop and ask if there are any.
- Turn off processes only after checking the exact PID and command. Do not make the daemon or launcher turn off another process by looking only at the PID.
- The host stays the signed copy from orca 1.4.314 (SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`). Running files are not overwritten.
- `daemon-data` and `current.json` must be readable by the previous version too. Only optional fields are added. The same goes for the protocol.
- Tokens, registration codes, device names, user names, tailnet addresses and terminal content are not left in logs, results or commits.
- The behavior of the Mac installation (`mac.ts`) does not change. If a shared function changes, `mac-install.test.ts` must pass unchanged.
- Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **Installing D4 on a PC where the D3 launcher is running:** there must not be two launchers, nor a failure after waiting 60 seconds → Tasks 3, 5
- **Failure in the middle of installing again:** the daemon must not stay off (`stopped`) → Task 3
- **An app from before D4 sends an update to a D4 daemon:** the app does not know the number, but the daemon must refuse → Task 1
- **The number is the same but the content differs (uncommitted development build, only dependencies changed):** updating must be possible as now → Task 1
- **`schtasks` itself fails:** it must not be taken as "no task" and only the files deleted. A missing launcher would be started every minute → Task 4

## Files

| File | Responsibility |
| --- | --- |
| `packages/daemon/scripts/bundle.mjs` | Puts the number in the daemon bundle |
| `packages/daemon/src/protocol.ts` | `buildOf`, `build` in hello |
| `packages/daemon/src/install/update.ts`, `daemon.ts` | Refusing old files |
| `packages/daemon/src/install/current.ts` | Lock, `previousRuntime` |
| `packages/daemon/src/install/launcher.ts`, `launcher-status.ts` | Runtime to roll back to, pipe name |
| `packages/daemon/src/install/install.ts` | Installing again, broken files, looking up the task |
| `packages/daemon/src/install/log-file.ts` | Masking paths |
| `packages/daemon/src/main.ts` | Ending a daemon that does not close, `status` texts |
| `packages/server/src/daemon-links.ts`, `daemon-routes.ts` | Comparing which is earlier, failure reasons |
| `packages/protocol/src/hosts.ts`, `errors.ts`, `apps/web/src/settings/DaemonLink.tsx`, `i18n/{ko,en}.ts` | Screen |

---

### Task 1: Tell which version is earlier (postponed problem 9)

**Files:**
- Modify: `packages/daemon/scripts/bundle.mjs`, `bundle.d.mts`, `packages/daemon/src/protocol.ts`, `packages/daemon/src/install/update.ts`, `packages/daemon/src/daemon.ts`, `packages/daemon/src/connection.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/update.test.ts`

**Interfaces:**
- Produces: `buildOf(data: Uint8Array): number | undefined` (`@krill/daemon/protocol`), `build?: number` in hello, `DaemonOptions.install?: { root: string; app: string; build?: number }`, `applyUpdate(root, running: { app: string; build?: number }, data, sha256): 200 | 202 | 400 | 409 | 412`

- [x] **Step 1: Failing tests.** Added to `update.test.ts`. The first line of the file has the form `// krill-daemon build=<integer>`.

| Test name | Running number | Number of the received file | Expected |
| --- | --- | --- | --- |
| `refuses an older file with 412 and changes nothing` | 200 | 100 | 412, `current.json` and the `app` folder unchanged |
| `a daemon with a number refuses a file without one` | 200 | none | 412 |
| `accepts the same number or a newer one` | 200 | 200, 201 | 202 |
| `a daemon that does not know its number accepts as now` | none | none, 100 | 202 |

  Bundle test `the number of the daemon bundle is the same in the first line and hello, and is not in the launcher`: `buildOf(daemonFile())` is greater than 0 and equals `first.hello.build`. `launcher.mjs` has no `krill-daemon build=`.
- [x] **Step 2: Confirm it fails** — `cd packages/daemon && npx vitest run test/update.test.ts` → the new tests FAIL with 202 instead of 412
- [x] **Step 3: Implement.**
  - `bundle.mjs`: bundle the daemon once with `metafile: true, write: false` to get the list of inputs that are not `node_modules`, and use `git log -1 --format=%ct -- <inputs>` as the number. If git is missing or fails, bundle without a number. On the second bundling, put it in the first line of the banner and in `define: { KRILL_DAEMON_BUILD }`. The launcher is bundled separately. If the number went into the launcher, the runtime id would change even when only the daemon changes.
  - `buildOf` reads only the first line with `/^\/\/ krill-daemon build=(\d{1,12})$/`.
  - 412 is checked after the 409 of `current.app !== running.app || current.stopped` and the 400 for a different hash. It refuses only when `running.build` is present.
- [x] **Step 4: Confirm it passes** — same command → all PASS. Also see that the SHA-256 of `out/app/daemon.mjs` is the same when bundled twice
- [x] **Step 5: Commit** — `feat(daemon): keep an old app from downgrading the daemon`

### Task 2: The server and screen tell which is earlier and why it failed (problems 9, 3)

**Files:**
- Modify: `packages/server/src/daemon-connection.ts`, `daemon-links.ts`, `daemon-routes.ts`, `packages/protocol/src/hosts.ts`, `packages/protocol/src/errors.ts`, `apps/web/src/settings/DaemonLink.tsx`, `apps/web/src/i18n/{ko,en}.ts`
- Test: `packages/server/test/daemon-update.test.ts`, `apps/web/test/daemon-link.test.tsx`

**Interfaces:**
- Consumes: `buildOf`, `build` in hello and status 412 of Task 1
- Produces: `'app_older'` added to `HostSummary.daemon.update`, `UpdateFailed.code: 'update_failed' | 'update_reverted' | 'update_timeout' | 'update_older'`, error code `daemon_<code>`

- [x] **Step 1: Failing tests (server).**
  - App number 100, daemon number 200 → `update` is `'app_older'`, the update request is 400 with `daemon_update_older`, and nothing is sent to the daemon
  - App 200 and daemon 100 / same number and different hash / no number on the daemon → `'available'`
  - The daemon gives 412 → `daemon_update_older`
  - Disconnected and attached again with the previous version → `daemon_update_reverted`
  - Not attached with the new version within 60 seconds → `daemon_update_timeout` (in tests `switchMs` is shortened through an optional constructor argument)
- [x] **Step 2: Failing tests (web).** With `app_older` there is no "Update daemon" button and the guidance shows. The three error codes each show a different text.
- [x] **Step 3: Implement.** The Korean texts are fixed, and the English ones say the same (the English is shown below).

| Key | Text |
| --- | --- |
| `daemonLink.appOlder` | The daemon is newer than the version included in this app. Update the krill app. |
| `daemonLink.updateOlder` | The daemon was not changed because the version included in this app is older. Update the krill app. |
| `daemonLink.updateReverted` | The new version did not start, so the daemon went back to the previous one. |
| `daemonLink.updateTimeout` | Could not confirm that the new version started. Check the status again in a moment. |

- [x] **Step 4: Confirm it passes** — `pnpm --filter ./packages/server --filter ./apps/web test` → PASS
- [x] **Step 5: Commit** — `feat(server,web): tell which daemon version is earlier and why an update failed`

### Task 3: Locking `current.json` and an install-again that also changes the launcher (problems 2, 5, 1)

**Files:**
- Modify: `packages/daemon/src/install/current.ts`, `launcher.ts`, `update.ts`, `install.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/install.test.ts`, `launcher.test.ts`, `update.test.ts`

**Interfaces:**
- Produces: `Current.previousRuntime?: string`, `changeCurrent(root, change: (now: Current | undefined) => Current | undefined): Current | undefined` (reads inside the lock, and does not write if `undefined` is returned)

- [x] **Step 1: Failing tests.**
  - `current.test.ts` (new): when 4 processes each raise `app` of the same file by 1, 50 times, through `changeCurrent`, it becomes 200. A lock file left for more than 5 seconds is ignored and it goes on
  - `launcher.test.ts` `rolls back to the runtime of the previous version`: a launcher first started with `{ runtime: 'r2', app: 'b', previous: 'a', previousRuntime: 'r1' }` writes `{ runtime: 'r1', app: 'a' }` after `b` fails
  - `install.test.ts` `if the runtime changes, the launcher is replaced too`: installing a bundle with a different `launcher.mjs` while it is on ends the previous `runLauncher`, the task points to the new runtime, `/Run` is called again and `current.stopped` is absent
  - `install.test.ts` `does not end the launcher if only the daemon file changes`
  - `install.test.ts` `if changing fails, starts the previous version again`: if registering the new task fails, it gives an error, `current.json` is the previous version and not `stopped`, and the previous version starts again
  - `install.test.ts` `ends the running daemon and uninstalls even if current.json is broken`, `installs again even if current.json is broken`
- [x] **Step 2: Confirm it fails** — `npx vitest run test/current.test.ts test/launcher.test.ts test/install.test.ts` → new tests FAIL
- [x] **Step 3: Implement.**
  - The lock creates `current.lock` with `wx` and deletes it at the end. It waits up to 1 second at 25ms intervals, and takes a lock made more than 5 seconds ago as abandoned. The function is synchronous. It is used by the launcher's confirming and rolling back, `applyUpdate`, `install` and `stopLauncher`. `current.lock` is added to `INSTALLED`.
  - If it is on and the runtime changes, `install` ① ends it with `stopLauncher` ② registers the new task ③ writes `{ runtime, app, previous, previousRuntime }` ④ calls `/Run` every 2 seconds until the launcher answers and waits for `untilReady`. If the task that just ended is still running, `IgnoreNew` throws away the first `/Run`, so it is repeated.
  - If ①~③ fail, it registers the previous task again, writes the previous `current` without `stopped`, does `/Run` and then throws the original error.
  - If the runtime is the same, only `current` changes, as now.
  - The runtime to roll back to is, in order, `next.previousRuntime ?? ranOn.get(previous) ?? now.runtime`. It is erased together with `previous` when confirmed.
  - If `stopLauncher` cannot read `current.json`, it adds `stopped` to the `runtime` and `app` told by `askLauncher` and writes that.
  - If the file exists but cannot be read, `status` says `The install information is corrupt. Run the install command again`.
- [x] **Step 4: Confirm it passes** — `npx vitest run` → all PASS (including `mac-install.test.ts`)
- [x] **Step 5: Commit** — `fix(daemon): installing again also changes the launcher, and current.json is locked`

### Task 4: Uninstalling and recovery (problems 7, 8, 6)

**Files:**
- Modify: `packages/daemon/src/install/install.ts`, `log-file.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/install.test.ts`, `launcher.test.ts`, `main.test.ts`

**Interfaces:**
- Produces: `logFile(path: string, home?: string)` (default `homedir()`)

- [x] **Step 1: Failing tests.**
  - `neither installs nor uninstalls if the scheduled task cannot be looked up`: if both the lookup by name and the full lookup fail, it gives an error, and the files and running daemon are unchanged
  - `if not found by name but in the full list, it is not taken as missing`
  - `the log writes the user folder as ~`: `C:\Users\홍 길동\x`, a different letter case, `C:\\Users\\홍 길동` (JSON) and `file:///C:/Users/%ED%99%8D%20%EA%B8%B8%EB%8F%99/x` all change to `~`
  - `a daemon that does not close after its launcher disappeared ends by itself`: when the host is stopped with SIGSTOP and the launcher of a daemon whose `close` never finishes is killed, the daemon process ends within 12 seconds (skipped on Windows)
- [x] **Step 2: Confirm it fails** — `npx vitest run test/install.test.ts test/launcher.test.ts test/main.test.ts` → new tests FAIL
- [x] **Step 3: Implement.**
  - `findTask`: if `/Query /TN krill-daemon /XML` fails, look at everything with `/Query /FO CSV /NH`. It is `none` only when that succeeds and no line has `"\krill-daemon"` as its first field. The full list is not logged or shown on screen. Installing and uninstalling check this before changing anything else.
  - `stop` of `main.ts`: if `close()` does not finish within 9 seconds, `process.exit(1)`. This is shorter than the 10 seconds after which the launcher kills it and longer than the 5 seconds of waiting for a host response.
  - The case where the process is completely stopped and timers do not run either is not handled. This is so that the launcher does not guess at and turn off someone else's process. It is written as a limit in the result document.
- [x] **Step 4: Confirm it passes** — `npx vitest run` → PASS
- [x] **Step 5: Commit** — `fix(daemon): handle failed task lookups and daemons that do not close, mask paths in logs`

### Task 5: Mix a random number into the launcher's pipe name (problem 4)

**Files:**
- Modify: `packages/daemon/src/install/launcher-status.ts`, `install.ts`
- Test: `packages/daemon/test/install.test.ts`, `launcher.test.ts`

**Interfaces:**
- Consumes: the install-again order of Task 3
- Produces: `endpointOf(root: string, platform?: string): string` (exported)

- [x] **Step 1: Failing tests.**
  - `with launcher.id, the pipe name is not decided by the folder alone`: `endpointOf(root, 'win32')` differs per random number, and without the file equals the D3 name `\\.\pipe\krill-launcher-<12 characters of the folder hash>`
  - `the launcher makes launcher.id only once and uses the same one when started again`
  - `installing while the old launcher is on leaves only one`: when a launcher started without `launcher.id` is replaced with a new bundle, there is one launcher throughout and no waiting for 60 seconds
- [x] **Step 2: Confirm it fails** — `npx vitest run test/install.test.ts test/launcher.test.ts` → FAIL
- [x] **Step 3: Implement.** Only `holdLauncher` makes `launcher.id` (16 bytes hex, `wx`, `0o600`). The asking side does not make it, and uses it if present. So a D3 launcher is asked under the old name and ended, and then the new launcher makes the file. The macOS socket (`l.sock`) is inside a 0700 folder and stays the same. `launcher.id` is added to `INSTALLED`, and when uninstalling it is deleted after the launcher has ended.
- [x] **Step 4: Confirm it passes** — `npx vitest run` → PASS
- [x] **Step 5: Commit** — `fix(daemon): keep other users from taking the launcher's pipe name`

### Task 6: Full check and check on the Windows host

**Files:**
- Create: `docs/analysis/42-d4-daemon-hardening.md` (the next number if it has been used in the meantime)
- Modify: `docs/analysis/README.md` (if there is an index), the checkmarks of this plan

- [x] **Step 1:** `pnpm check` at the repository root → passes
- [x] **Step 2:** Make the install bundle. Send it only after checking that `daemon.mjs` in the bundle differs from the one installed now (`3ca2373cfc41`) and carries a number. Run with `set -e` so that it stops if an earlier command fails
- [x] **Step 3:** Check that 0 terminals are open on the Windows host. If there are any, stop and ask
- [x] **Step 4:** Open one krill test terminal in the test worktree that keeps printing numbers, and install the real daemon again. What to check:

| Check | Pass criterion |
| --- | --- |
| Installing again from the D3 launcher to D4 | The same shell continues and no number is missing. The launcher PID changes and it runs with `node.exe` of the new runtime. There is one launcher and one daemon |
| Installing the same bundle again | The launcher PID is unchanged |
| Installing again D4 → D4 with a test bundle where only the launcher changed | Same as the first row above. Write down how long output stopped |
| Sending a file without a number remotely | 412, daemon unchanged |
| Installing a bundle with a daemon that does not start | Returns to the previous app and previous runtime and reports an error |
| `daemon.log` | No user folder paths |
| Registrations, `tailscale serve`, other scheduled tasks | Same as before |

  The registration used to send the file without a number is made just for the test and revoked at the end. A real `uninstall` is not done. The uninstall path is checked only by automatic tests, and the document says so.
- [x] **Step 5:** End with the real D4 bundle installed, and delete the test terminal, test bundle and test registration
- [x] **Step 6:** Write the result document. Link it from the items solved under "What remains" in the D3 document. Write the remaining limits (a completely stopped daemon; installing a D3 bundle on a PC running D4 fails because it does not know the new name, so uninstall first)
- [x] **Step 7: Commit** — `docs(analysis): D4 daemon stabilization results`
