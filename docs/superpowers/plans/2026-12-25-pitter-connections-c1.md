# Pitter connections C1 (connection list and SSH terminal) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Attach to saved servers over SSH from the Mac window and the phone and use terminals. For a server whose host key changed, stop and tell the user.

**Architecture:** A new package `packages/connections` handles SSH connections and channels. The server stores the connection list in `pitter.db`, with secrets locked by the keychain. SSH terminals become a third source that `Terminals` routes to by the id prefix, and the screen uses the existing terminal tab as is.

**Tech Stack:** TypeScript, Hono, zod, SQLite (`storage/migrations.ts`), `ssh2` (candidate, checked in task 1), xterm.js, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-pitter-connections-design.md`

**Branch:** Tasks 1–4 in `feat/connections-c1` (merged as #157), task 5 in `feat/connections-terminal`. Another session uses the main checkout, so work in a separate worktree.

**Start condition:** Start after the screen merges in progress (`feat/orca-sidebars`, `feat/pitter-settings`, `feat/orca-ui`) are finished (user decision 2026-12-25). Tasks 1–4 do not change screen files, so they may be done first.

## Task 1: Checking the library and the test counterpart

This is a throwaway test. It is kept in `spikes/connections-ssh/` and not committed. The results are in design section 4.

- [x] `ssh2` 2.0.0 is MIT. It connects in Node and in the Node of Electron 45.8.2 without native modules.
- [x] Four kinds of authentication: password, private key (with and without passphrase), `ssh-agent`, keyboard-interactive.
- [x] Comparing host key fingerprints ourselves, resizing the window, several channels on one connection, keepalive.
- [x] The test sshd is started inside the tests with the server feature of `ssh2`.
- [x] Memory: 5–9MB when loaded, about 12MB per connection.
- [x] One-file esbuild bundle: it bundles only when `cpu-features` and `*.node` are left out. Added to the build script in task 5.
- [ ] Windows. Checked in CI.

## Task 2: Formats

- [x] `packages/protocol/src/connection.ts`: connection, create and edit input, state, host key, questions and answers, failure reasons.
- [x] `kind` accepts only `ssh`. An unknown value is an error.
- [x] The response format has no secrets. `saved` only tells whether there is one.
- [x] Exported from `index.ts` with tests (9).

## Task 3: Storage

- [x] `packages/server/src/connections-store.ts`: list, create, edit, delete. Deleting also deletes the secrets and any host key no other connection uses.
- [x] Storage uses the tables `connections`, `connection_secrets` and `connection_host_keys` made in step 4 of `storage/migrations.ts`.
- [x] Secrets are locked with `SecretBox` (`seal`, `open`) and kept as base64. It has the same shape as the desktop's `Cipher`. Passing it as a server start option is done in task 5.
- [x] Without a keychain, storing secrets is refused. They are not stored in plain text instead.
- [x] There is one host key per server address (`[name]:port`). Connections pointing to the same server share it, and it does not follow when the address changes.
- [x] For jump connections, a missing connection, itself and loops are refused. A connection that others jump through cannot be deleted.
- [x] Tests that look for plain text in the DB file and in responses for the screen (19).

## Task 4: SSH connection

`packages/connections` was made.

- [x] `SshLink`: attach, detach, state notifications, keepalive. On a drop it only notifies and does not reattach.
- [x] Host key: if there is no stored key or it differs, it stops before authentication starts and ends with a failure (`host_key`) holding the key seen and the old key. Different from the plan: it does not hold the connection while waiting for an answer, because the handshake time passes while a person answers. The server stores the answer and attaches again (task 5).
- [x] Failure reasons are told apart: `auth`, `key`, `host_key`, `dns`, `refused`, `timeout`, `lost`, `network`. Error texts have no secrets.
- [x] For servers that take the password only through a prompt, it answers with the password only to a single hidden prompt.
- [x] Shell channel: open (size, `TERM`), input, resize, close, exit value notification. The first output before a listener attaches is collected, and Hangul split into pieces is joined and decoded.
- [x] Tested with the test sshd (27). The three cases first, same and changed are included.
- [x] No code was taken from elsewhere, so no `NOTICE.md` was made.
- [x] Really attaching through a jump connection (done in task 5).
- [x] Reading a private key file (`keyPath`) and the `ssh-agent` socket path (done in task 5).

## Task 5: Carrying it in terminals

Branch `feat/connections-terminal`. The three screen merges of the start condition are all in `main`.

- [x] The id of an SSH terminal is `ssh:<session>`, and `ssh:<connection id>` goes in the place of `hostId`. Adding a separate field would have required changing all the keys of the relay, phone sizes and the screen store, so the existing place was used. `Terminals` treats the daemon and SSH as owners of the same shape.
- [x] Snapshots are made by the server drawing the screen along with `@xterm/headless` (5,000 lines of past output). For the daemon the Rust host makes them, so that code cannot be used. Only the server answers terminal queries.
- [x] Fitting to the phone size is done by the same code as for daemon terminals.
- [x] Without a viewing screen, the shell is cut after 5 minutes. This is to endure the phone app going to the background or the network changing (my call). At most 20 terminals in total. No setting to keep them longer was made. To be decided after use.
- [x] Routes: `/api/v1/connections` (list, create, edit, delete), `/:id/open`, `/answer`, `/:id/host-key`. Passwords not saved, private key passphrases and prompts from the server are asked in the answer to opening and continued with `/answer`. Answers are not stored.
- [x] Admin lock on the phone: creating, editing and deleting, opening production connections, accepting a changed host key. A connection that jumps through a production server also counts as production. Phone size notifications carry the terminal id, so the server lets only devices that have released the lock attach to production terminals.
- [x] Attaches through jump connections. Terminals of one connection share one SSH connection, which is cut when all are closed.
- [x] Reads private key files (including `~`, up to 32KB) and `ssh-agent` (`SSH_AUTH_SOCK`, the OpenSSH pipe on Windows). Attaching through a server with `ssh-agent` was not tested.
- [x] `cpu-features` and `*.node` were left out of the desktop build. The bundled file attached to the test sshd in Electron's Node, and RSS grew from 73MB to 79MB for one terminal.
- [x] 17 tests (`packages/server/test/ssh-terminals.test.ts`).

## Task 6: Screens

- [x] Places that check whether `terminalId` starts with `krill:` (9 in the web) also treat `ssh:` as not an orca terminal. The end reason `ssh_lost` shows "Reconnect".
- [x] A "Connections" button in `apps/web/src/chrome/AppRail.tsx`. A list by group in the left panel (status dot, production mark).
- [x] Window for creating and editing a connection: name, address, port, user, authentication method, group, color, production mark. Secret fields show empty after saving.
- [x] Host key window: the first time it shows the fingerprint, and if changed it shows the old and new fingerprints together. The default button is "Cancel".
- [x] Opening a connection makes a terminal tab. Production connections are marked by color on the tab. On a drop, the reason and "Reconnect" show inside the tab.
- [x] Phone: go to the connection list from More, and terminals use the existing phone terminal screen. Creating, editing, deleting and quick switching work too.
- [x] Texts (`ko.ts`, `en.ts`), mock API (`api/mock.ts`, `test/fake-client.ts`).
- [x] Screen tests at widths 820 and 1440. None was made for width 390. The native app covers the phone.

## Task 7: Check and documents

- [ ] `pnpm check`. After merging, check the CI of `main` (including Windows).
- [x] Open a connection and run a command in the iOS simulator and the Android emulator.
- [ ] Attach to one real server from the installed app. Ask the user which server to use. On a production server run only reading commands.
- [ ] Measure the memory of the whole app before and after connecting.
- [x] The results and limits were written in [analysis 53](../../analysis/53-connections-ssh.md) and added to the index.
- [ ] After the user tries it, settle the [C2 plan draft](2026-12-25-pitter-connections-c2.md).
