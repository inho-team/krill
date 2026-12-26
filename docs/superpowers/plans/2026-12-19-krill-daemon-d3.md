# D3 krill daemon installation and update implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The krill daemon starts by itself on signing in to the Windows host, and krill on the local Mac updates the daemon to a new version while terminals stay open.

**Architecture:** Task Scheduler starts a small watching program (launcher) without a window at sign-in. The launcher runs the daemon that `current.json` points to as a child, starts it again if it dies, switches to the new version when `current.json` changes, and rolls back to the previous version if the new one does not start. The krill app on the local Mac sends the one daemon file it carries (about 0.7MB) with the token of the already registered connection. The host holds the shells, so they keep running when the daemon changes.

**Tech Stack:** TypeScript, Node 24, Task Scheduler (`schtasks /XML`), `conhost --headless`, zod, vitest, React

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (sections 2, 6, 7 and 9). Earlier results: `docs/analysis/24-d0-windows-daemon.md`, `docs/analysis/30-d2-daemon-link.md`

## Global Constraints

- Work in the branch `d3-daemon-install`. Ask the user about pushing, merging and publishing a GitHub Release.
- On the Windows host, create or change only `%LOCALAPPDATA%\krill\` and the one Task Scheduler task `krill-daemon`. Do not touch other scheduled tasks, the orca app and sessions in real use, the firewall, security settings or other Tailscale serve entries. Do not use administrator rights.
- Do not reboot the Windows host or sign out. Check when the user does it.
- The host is the signed copy from orca 1.4.314, with SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`. Installation stops if it differs.
- Do not overwrite running files. Product code does not end processes by PID (only a child the launcher itself started is stopped, over IPC). Do not use `rmSync` or `cpSync`.
- Tokens, registration codes, device names, user names, tailnet addresses and terminal content are not left in logs, results or commits.
- The storage format of the data folder (`daemon-data`) must be readable by the previous version too, because there is rollback.
- Comments, documents and commits in Korean. `pnpm check` passes before committing. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **The new daemon dies or hangs as soon as it starts:** it must return to the previous version and terminals must continue without the user going to the Windows host → Task 2
- **The update file is cut off or damaged in transfer:** the current version must keep running and it must be possible to try again → Task 3
- **Tailscale starts later than the daemon right after a reboot:** the local Mac must attach later without anyone's help → Task 3
- **The install command is run twice or run again while it is on:** there must not be two daemons, and registrations and terminals must not disappear → Task 4
- **The user folder path has Hangul, spaces or `&`:** the scheduled task must be registered and run → Task 4

## Decided here

- **No new signing.** Every executable is already signed (`node.exe` by OpenJS, ConPTY by Microsoft, the host by orca's SignPath). All ran on the Windows host with Smart App Control on. What krill makes is only `.mjs` files, so no signing is needed. This is decided again when we have to build and distribute a host different from orca's.
- **The license is not a condition of this bundle.** It is not needed because we do not apply for free signing. Notices for orca, Node.js and ConPTY, which are distributed together, are included.
- **Two folders.** Design section 6 put everything in each version, but only the daemon file changes often and `node.exe` is 90MB, so they are split.

  ```
  %LOCALAPPDATA%\krill\
    daemon\
      current.json                 {"runtime","app","previous"?,"stopped"?}
      runtime\<id>\                node.exe, launcher.mjs, bin\(host, conpty), notice files
      app\<id>\daemon.mjs
      daemon.log, daemon.log.1     up to 1MB each
    daemon-data\                   registrations and terminal records (as in D2)
  ```

- **Versions are told apart by file hash.** The id in `app` is the first 12 digits of the SHA-256 of `daemon.mjs`. If the one carried by the krill app differs from the running one, there is an "Update available".
- **Updates start with a button.** It shows on the device row in settings, and nothing is updated by itself.
- **A remote update changes only the daemon file.** Node, the host and the launcher change by running the install command again. A running host is used as is until it ends by itself when there are no terminals.
- **If the launcher dies:** the daemon closes too, and the 1-minute repetition trigger of the scheduled task starts it again (Task 1 confirmed it comes back within 2 seconds to 1 minute and attaches to the same shell). While it is running nothing happens because of `IgnoreNew`. `conhost` always returns exit code 0, so Task Scheduler's "restart on failure" cannot be used. This is the same way as t3code.
- **Permissions:** a daemon update needs a registered token. Whoever has the token can already run anything in a terminal, so permissions do not grow. It cannot be done from a phone (API for the local window only).

---

### Task 1: automatic start test

If the scheduled task does not work, the structure after it changes, so it is checked first.

**Files:**
- Create: throwaway scripts in `.superpowers/sdd/` (not committed)
- Modify: `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` (section 6)

- [x] **Step 1:** Register the task `krill-daemon-probe` with XML on the Windows host. The current user in `LogonTrigger` and `Principal`, `LogonType` `InteractiveToken`, `RunLevel` `LeastPrivilege`, `MultipleInstancesPolicy` `IgnoreNew`, `ExecutionTimeLimit` `PT0S`, runs on battery too. The action is `conhost.exe --headless "<node.exe>" "<test file>"`. Expected: it registers without administrator rights
- [x] **Step 2:** Run it with `schtasks /Run`. Expected: no window opens, and there is a record of the test file exchanging IPC with a child Node
- [x] **Step 3:** Close the orca test terminal that commanded the registration and run. Expected: the test process is alive
- [x] **Step 4:** Start the host and a shell from the test process, end only the test process and run it again. Expected: it attaches again to the shell with the same PID
- [x] **Step 5:** Run the D1 check bundle with the official `node.exe` of Node 24.24.0 (SHA-256 `48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e`). Expected: passes. On failure, keep 24.11.0 and leave it as a Ruling
- [x] **Step 6:** Delete the test task and files and compare that the list of scheduled tasks equals the one before the start. If Steps 1–4 fail, stop and ask the user about the Startup folder option
- [x] **Step 7:** Fix the folder layout and signing items of design section 6 to match "Decided here" above. Commit `docs(daemon): D3 install layout and signing policy decided`

### Task 2: launcher

**Files:**
- Create: `packages/daemon/src/install/current.ts`, `packages/daemon/src/install/launcher.ts`, `packages/daemon/src/install/log-file.ts`
- Modify: `packages/daemon/src/main.ts`, `packages/daemon/src/daemon.ts`, `packages/daemon/scripts/bundle.mjs`
- Test: `packages/daemon/test/launcher.test.ts`

**Interfaces:**
- Produces:
  - `Current = { runtime: string; app: string; previous?: string; stopped?: boolean }`, `readCurrent(root): Current | undefined`, `writeCurrent(root, c: Current): void` (written to a temporary file and renamed). An id must match `/^[0-9a-z.-]{1,40}$/`
  - `runLauncher(opts: { root: string; dataDir: string; healthyMs?: number; pollMs?: number; backoffMs?: number[]; args?: string[] }): Promise<void>`. It ends when `stopped` is set
  - IPC between daemon and launcher: daemon → `{type: 'ready'}` (after attaching to the host and opening the port), launcher → `{type: 'stop'}`. The daemon also closes itself when IPC is cut
  - Bundle output `out/app/launcher.mjs`

- [x] **Step 1: Failing tests.** A fake `daemon.mjs` (a few lines that write a start record to a file) runs as a real Node process. `healthyMs`, `pollMs` and `backoffMs` are given short.

```ts
test('starts the daemon again when it dies')                      // starts: ['a', 'a']
test('when current.json changes, tells it to stop and then starts the new version') // ['a', 'a clean exit', 'b']
test('rolls back to the previous version if the new one dies before sending ready')
  // current.app === 'a', previous === undefined, the last of starts is 'a'
test('rolls back if the new version does not send ready within the time limit')
test('with no version to roll back to, keeps starting it again at growing intervals')
test('a version that has sent ready once is not rolled back even if it dies later')
test('leaves the current daemon alone when current.json is broken')
test('closes the daemon and ends when stopped is set')
test('the daemon also closes itself when the launcher is killed')
test('when the log file passes 1MB, keeps only one and starts a new one')
```

- [x] **Step 2:** Run and confirm failure. Expected: no `runLauncher`
- [x] **Step 3:** Implement. `current.json` is read every `pollMs` (default 2 seconds). A clean exit waits up to 10 seconds after the IPC `stop`, and after that `kill()` is used only on the `ChildProcess` it started itself. The default `healthyMs` is 30 seconds. The launcher uses only Node built-in modules
- [x] **Step 4:** If the first start of `daemon.ts` fails, set `closing = true` so that no daemon without a port remains (postponed from D2). Write the test `the process ends if the host is lost during the first start` first
- [x] **Step 5:** Tests pass, `pnpm check`, commit `feat(daemon): launcher that watches the daemon and rolls it back`

### Task 3: the daemon receives a new version

**Files:**
- Create: `packages/daemon/src/install/update.ts`
- Modify: `packages/daemon/src/daemon.ts`, `packages/daemon/src/connection.ts`, `packages/daemon/src/protocol.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/update.test.ts`, `packages/daemon/test/main.test.ts`

**Interfaces:**
- Consumes: `readCurrent` and `writeCurrent` of Task 2
- Produces:
  - `app?: string` added to `hello`. Only a daemon started by the launcher sends it. Without it, the daemon cannot be updated remotely
  - `POST /v1/update`: `Authorization: Bearer`, the body is `daemon.mjs` as is (up to 8MiB), header `x-krill-sha256`. Responses are 202 (received), 200 (already that version), 400 (hash differs), 401, 403 (has Origin), 409 (started without a launcher, or an earlier update is in progress), 413
  - `installApp(root: string, data: Buffer, sha256: string): string` (id). It writes to `app\<id>.tmp`, reads it back to check the hash, then renames it

- [x] **Step 1: Failing tests**

```ts
test('puts the received file in a new folder and changes current')      // previous is the old app
test('gives 400 if the hash differs, with current and the app folders unchanged')
test('if sending is cut off, nothing changes and it can be sent again')
test('refuses without a token or with an Origin')           // 401, 403
test('gives 413 over 8MiB')
test('a daemon started without a launcher gives 409 and has no app in hello')
test('keeps only the current and previous versions and deletes old app folders')   // goes on if it cannot delete
test('retries at intervals when tailscale serve fails') // fake exec: succeeds after 2 failures
```

- [x] **Step 2:** Confirm failure and implement. The tailscale retry intervals are 5 seconds, 15 seconds, then every 60 seconds, stopping on success. If the port is in use elsewhere, it does not retry
- [x] **Step 3: A test that checks with the real bundle** `the same shell continues when the real daemon is updated`: start daemon A with the launcher and keep printing output in a shell. Send daemon B, which differs only in content, with `/v1/update`. Attach again and check that the shell PID is the same, no number is missing and `hello.app` is B. Then send a file that ends as soon as it starts, and check that it returns to B and the same shell continues
- [x] **Step 4:** `pnpm check`, commit `feat(daemon): receive a new version from a connected krill`

### Task 4: install, uninstall, install bundle

**Files:**
- Create: `packages/daemon/src/install/install.ts`, `packages/daemon/src/install/task-xml.ts`, `packages/daemon/scripts/pack-install.mjs`
- Modify: `packages/daemon/src/main.ts`, `packages/daemon/scripts/pack-check.mjs` (downloading and hash checks pulled out for shared use), `packages/daemon/NOTICE.md`
- Test: `packages/daemon/test/install.test.ts`

**Interfaces:**
- Consumes: `Current` of Task 2, `installApp` of Task 3
- Produces:
  - Commands `install`, `uninstall [--data]`, `status`. When done, `install` points to the `pair` command, which makes a registration code
  - `taskXml(opts: { userId: string; conhost: string; node: string; launcher: string; root: string }): string`
  - `pack-install.mjs <host>` → `out/krill-daemon-win-x64.zip` and `manifest.json` (SHA-256 per file)

- [x] **Step 1: Failing tests.** File work is done in a temporary folder and `schtasks` with a fake runner.

```ts
test('the scheduled task XML starts the launcher without a window when this user signs in and every minute')
test('spaces, Hangul and & in paths do not break in the XML')          // read back and compared with the original path
test('changes nothing if a file hash of the bundle differs from the manifest')
test('stops if the host hash differs from the fixed value')
test('registrations and terminal records are unchanged after installing twice')
test('installing again while it is on changes only current and the launcher takes over')
test('uninstall deletes the task and the daemon folder and keeps the data')  // the data too with --data
test('does not overwrite another scheduled task with the same name')
```

- [x] **Step 2:** Confirm failure and implement. The XML is written in UTF-16LE with a BOM, registered with `schtasks /Create /TN krill-daemon /XML <file> /F`, then `/Run`. The task's action points to `node.exe` and `launcher.mjs` in the selected runtime folder. `uninstall` writes `stopped`, deletes after the launcher has ended, and turns off the 47810 entry of `tailscale serve` only when it points to this daemon. If terminals remain, it tells how many will end and requires `--yes`
- [x] **Step 3:** The task XML of t3code was used as a reference, so write the source (MIT, `c567c1a`) in `NOTICE.md`. Put the orca, Node.js and ConPTY notices in the install bundle
- [x] **Step 4:** `pnpm check`, commit `feat(daemon): install and uninstall commands and the install bundle`

### Task 5: updating from the krill app

**Files:**
- Modify: `apps/desktop/scripts/build.mjs`, `apps/desktop/electron-builder.yml`, `apps/desktop/src/main.ts`, `packages/server/src/index.ts`, `packages/server/src/daemon-connection.ts`, `packages/server/src/daemon-links.ts`, `packages/server/src/daemon-routes.ts`, `packages/server/src/hosts-service.ts`, `packages/protocol/src/hosts.ts`, `packages/protocol/src/errors.ts`, `apps/web/src/api/client.ts`, `apps/web/src/api/mock.ts`, `apps/web/src/settings/DaemonLink.tsx`, `apps/web/src/i18n/{ko,en}.ts`
- Test: `packages/server/test/daemon-update.test.ts`, `packages/server/test/fake-daemon.ts`, `apps/web/test/daemon-link.test.tsx`

**Interfaces:**
- Consumes: `hello.app` and `POST /v1/update` of Task 3
- Produces:
  - `KrillServerOptions.daemonFile?: string` (path of the `daemon.mjs` carried by the app). Without it, updates are not shown
  - `HostSummary.daemon.update?: 'available' | 'updating' | 'manual'`. `manual` is a daemon without `hello.app`, which must be installed on the Windows host
  - `POST /api/v1/hosts/:id/daemon/update` → 202. Error code `daemon_update_failed`. Works only in the local window

- [x] **Step 1: Failing tests**

```ts
// server
test('tells there is an update if the version differs from the one in the app')   // no update if equal
test('an update sends the file and hash, and is done when it attaches again with the new version')
test('reports a failure if it returned to the previous version')             // a failure if the new app is not seen within 60 seconds
test('terminals being viewed do not close during an update')
test('a registered phone cannot update')                // 403
// web
test('pressing the update button shows progress and it goes away when done')
test('on failure shows the reason and a button to try again')
test('tells how to proceed for a daemon that needs installing')
```

- [x] **Step 2:** Confirm failure and implement. The description beside the button is "Open terminals keep running."
- [x] **Step 3:** Check the screens at 1440×900 and 390×844. Run `pnpm check` and the mock e2e, and commit `feat(daemon): update the daemon from krill`

### Task 6: installation on the Windows host and real check

**Files:**
- Create: `docs/analysis/NN-d3-daemon-install.md` (the next free number when merging)
- Modify: `docs/analysis/README.md`, section 8 of the design

- [x] **Step 1:** See whether the daemon now running (`daemon\dev`) has open terminals. If so, stop and ask the user. If not, confirm the executable path and command and end only that process
- [x] **Step 2:** Move the install bundle over the tailnet, check the hashes and run `install`. Expected: the daemon starts, and the krill registered before attaches without registering again
- [x] **Step 3: Done when.** With a program that keeps printing numbers and `claude` running in terminals, update from krill on the local Mac. Expected: they keep running with the same PID, no number is missing and the screen continues. Measure how long it was cut off
- [x] **Step 4:** Send a test version that cannot start. Expected: it returns to the previous version and the screen reports the failure
- [x] **Step 5:** Kill only the daemon. Expected: it starts again by itself and the terminals continue. End the launcher and start it again with `schtasks /Run`. Expected: the same
- [x] **Step 6:** Close all terminals and look at the memory and remaining processes of the launcher, daemon and host. Delete the `daemon\dev` folder (print the list before deleting)
- [x] **Step 7:** Write the result document and commit. Leave the reboot check as "check when the user reboots", and write what to look at (the daemon starts, the local Mac attaches, old terminals show as ended records)
- [ ] **Step 8:** Ask the user: push and PR, installing the app on the local Mac, and whether to put the install bundle on a GitHub Release

## Not done in this plan

Automatic updates, running commands of restored terminals again, checks on ARM64 and Windows 10, WSL and Git Bash shells, signing of a host we build, repository license, distribution for macOS and Linux
