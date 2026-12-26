# krill Windows terminal daemon design

- Date: 2026-12-19
- Status: approved by the user (2026-12-19)
- Sources: source analysis of orca `2bff2a6317e7cfbd7edc011fe96d4649975b696e`, herdr-core `8789776`, t3code `c567c1a`, wmux(openwong2kim) `29dd0de`, swe-mux `d6747b7`. Results of running on Windows are in the [D0 test results](../../analysis/24-d0-windows-daemon.md)

## 1. Intent

Terminals on Windows devices are handled by the krill daemon instead of the orca app. Programs inside keep running even when krill quits or the daemon is updated, and the desktop and phone view the same terminal together.

This design changes two decisions in the [krill design](2026-12-18-krill-design.md).

- Section 2 non-goal "building our own terminal and PTY engine": krill handles this for Windows terminals only. Agent chats, worktrees, Git and files stay with orca.
- "Do not use Rust": orca's Rust host is used as an executable. krill code stays TypeScript.

"Do not run an `orca serve` just for krill" still holds. The host is not `orca serve` but a separate executable that only holds terminals.

## 2. Goals, non-goals, anti-goals

**Goals**
- On Windows, terminals created by krill survive quitting the krill app, a daemon crash and a daemon update.
- On reattaching, the screen and scrollback continue. If missed output went over the limit, krill says that a part is missing.
- Several screens (desktop, phone) view one terminal at the same time.
- After a reboot, the last screen record is shown.

**Non-goals**
- Replacing orca, moving existing orca terminals into the daemon
- Shipping a daemon for Linux, handling terminals on macOS (the macOS daemon handles only the screen module. User approval 2026-12-19, [screen module design](2026-12-19-krill-screen-design.md))
- Keeping processes after a reboot or sign-out, rerunning commands automatically
- WSL, Git Bash and ARM64 in the first version (agent status is added in the [status display design](2026-12-20-krill-agent-status-design.md))
- Replacing the host itself while keeping sessions

**Anti-goals**
- Someone without authentication, or another Windows user on the same PC, can get into a terminal.
- Output disappears silently.
- Cleanup kills a process krill did not start.

## 3. Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. TypeScript daemon + orca Rust host (chosen)** | Terminals can survive replacing the daemon. Handles many ConPTY special cases. MIT | Needs a Rust build, and krill builds the reattach part |
| B. Run `herdr-core` | Session persistence is implemented | 0.x preview, ships x64 only, Apache-2.0 notice, detects status only through OSC 7501 |
| C. TypeScript + node-pty | The simplest | Terminals end when the daemon dies. The shell exit leak (node-pty #965) is unresolved |

The user chose A, and A was confirmed after all D0 gates passed.

## 4. Structure

```
local Mac krill server ── WebSocket(tailnet) ──► krill daemon (Windows, TypeScript)
   │                                        │ named pipe + token
   └── orca app (unchanged)                 ▼
                                   orca-terminal-host.exe(Rust)
                                            └ ConPTY ► PowerShell …
```

**Host**: holds only the shell process and its input and output. It rarely changes. Only one peer (the daemon) can connect at a time.

**Daemon**: handles the session list, screen state, records, sending to several screens, and authentication. It may change often.

**krill server**: treats the daemon as one more source of terminals. The web UI does not know the format differences between orca and krill terminals.

### Facts confirmed in the host

- It keeps the shell when the connection drops suddenly and collects up to the latest 4 MiB of output per terminal. Separately, it holds the latest 512 KiB for replay (`native/orca-terminal-host/src/server.rs:11-12`).
- The `hello` response to the next connection has the live terminals, the terminals that ended while there was no connection, and the `meta` stored for each terminal (up to 16 KiB). Ended records are deleted after 5 minutes (`server.rs:13`).
- orca's app code uses this list only for handover during updates. No flow was found that reattaches after the daemon dies.
- The host test that checks reconnecting after a drop is Unix only (`tests/pty_bridge_integration.rs:864`). On Windows it was checked directly in D0 and passed.
- The pipe allows only the current user's SID and refuses remote connections.
- Calling `getReplayBuffer` cuts the collected output to the latest 512 KiB and also reduces the count of dropped bytes (`server.rs:735-752`). The loss value reported by the host cannot be trusted alone.
- Older hosts lack `meta`, `getReplayBuffer` and the Ctrl+C fix, yet have the same version, 0.2.0. krill pins the verified host by file hash. The verified one is the host in orca 1.4.314, and its hash is in the D0 test results.

## 5. Behavior rules

### Reattaching
1. When the daemon starts, it connects to the host with `hello {startBuffered: true}`. If there is no host, it starts one.
2. The session information the daemon saved on disk (session id, orca worktree id, start folder, shell, creation time) is the original. It attaches only to terminals whose host PID, terminal id and shell PID all match. `meta` is compared as an extra check when present.
3. For each terminal, it reads the disk record, receives the collected output with `resumeStream`, then compares with `getReplayBuffer`. In the opposite order, only the latest 512 KiB of collected output remains. Shells that ended while disconnected are an exception: resuming clears the replay buffer, so `getReplayBuffer` is called first.
4. The disk record and replay buffer are lined up and joined. They count as continuous only when the whole overlap matches and there is exactly one possible position. If they do not join, or the record could not be written or read, or there is too much output to compare, or the host has no record of that terminal, a part is treated as missing. If a part is missing, the screen shows "Some output may be missing". This mark is saved and is not cleared when the daemon restarts.
5. Terminals that are alive in the host but have no saved information also appear in the list and can be used.

### Screen and records
- The daemon keeps the screen with `@xterm/headless` and sends a serialized snapshot to newly attached screens. This is the format krill screens already use.
- Scrollback is 5,000 lines per terminal (builder's call).
- The daemon writes the records itself. They are split into a checkpoint and a log of the output after it, and a log with a cut-off tail is read only up to the intact part (builder's call).

### Size and several screens
- The screen that acted last decides the size. Phone size and restoring follow the current krill rules (krill design, section 6.4).
- One slow screen does not block other screens or the shell. For a connection more than 2 MiB behind, the daemon skips that terminal's output and sends a new snapshot when it drops below 512 KiB. The connection is not closed. Between the krill server and the screens, only the lagging screen is cut off and reattached, as now.
- When the size changes, the other screens watching get a new snapshot and draw at the real size. While a phone uses phone size, the desktop also shows that size.

### Where they appear
- Opening a new terminal on a Windows device with a connected daemon creates it in the krill daemon. orca terminals already open still show and can be used (builder's call).
- A terminal starts in the worktree folder reported by orca and appears under that worktree. If the orca app is off or the worktree is not in the list, they are grouped as "krill terminals" under the same device (builder's call). Since orca reports the worktree folder, a new terminal cannot be opened while the orca app is off.
- Opening a new terminal while the daemon is off shows the reason and does not fall back to an orca terminal. Worktrees inside WSL are opened by orca.

### Shell
- Picks the first one that actually runs, in the order `pwsh` → Windows PowerShell 5.1 → `cmd`. Input and output are UTF-8, set with a startup command after the user profile is loaded.
- `conpty.dll` and `OpenConsole.exe` ship together as a pair. If they do not work, the ConPTY built into Windows is used.
- Tool folders such as `%USERPROFILE%\.local\bin` are appended to PATH only when they exist. This prevents `claude` from not being found when its installer does not register it in the user PATH. orca also adds it for its terminals.
- The daemon answers right away to the DA1 query a new ConPTY sends at startup. The query may not come in the first output chunk, so chunks are joined when looking for it. If it is missed, the first prompt takes more than 5 seconds.
- The daemon's screen always answers terminal queries such as cursor position. They must be answered even with no screen watching, and only once even with several. krill screens do not send their own responses in krill terminals. Queries in restored old output are not answered.

### Ending
- When the user closes a terminal, its process tree is ended.
- When there are no terminals and no daemon attached, the host ends by itself.
- Processes are never killed by PID alone. The executable path and start time are checked together.

## 6. Install and update

- It installs in `%LOCALAPPDATA%\krill\daemon\`, split in two (decided in D3). Electron is not included (builder's call).
  - `runtime\<id>\`: `node.exe`, `launcher.mjs`, the host, the ConPTY pair, notice files. Changes only when the install command is run again.
  - `app\<id>\daemon.mjs`: a single daemon file (about 0.7MB). The connected krill sends new versions.
  - `current.json`: the runtime and app in use, and the previous version to go back to.
- The launcher starts the daemon as a child. If the daemon dies it is started again, if `current.json` changes it switches to the new version, and if the new version does not start it goes back to the previous one.
- No new signature is obtained (decided in D3). `node.exe` is signed by OpenJS, ConPTY by Microsoft and the host by orca's SignPath, and all of them run on a PC with Smart App Control on. krill produces only `.mjs` files, which need no signature. If we ever build and ship the host ourselves, decide again.
- Node's `rmSync` and `cpSync` are not used, because the process dies on paths with Korean characters.
- A new version is unpacked into a new folder and switched to after its hash is checked. Running files are not overwritten.
- The daemon can be replaced at any time. The host is replaced only when there are no terminals.
- Task Scheduler starts the launcher at sign-in. It checks again every 1 minute, revives the launcher if it died, and does nothing if it is running. Administrator rights are not used. If the daemon were started inside an orca terminal, closing that terminal would end the daemon and shells with it, so the first start right after installing also happens outside a terminal.
- Signing out or rebooting ends the programs, and after the next sign-in only the records are shown.

### Hardening (decided in D4)

- **Which version is newer:** the daemon file contains a number. It is the time (in seconds) of the last commit that changed the krill source bundled in that file. The daemon does not accept a remote file with a smaller number than its own or without a number. If the krill app's own file is older, it asks you to update the app instead of showing the update button. Daemons without a number are sent files as now. To downgrade on purpose, use the install command on that PC.
- **Reinstalling:** when the runtime changes, the launcher is replaced too. The running launcher is ended with `stopped`, the task is registered again and started right away. The host holds the shells, so they continue. On failure, the previous version is started again.
- **`current.json`:** a lock file is held while it is read, changed and written. Even if the file is corrupted, stopping and removing work with the values reported by the running launcher.
- **Launcher pipe name:** a random file in the install folder (`launcher.id`) is mixed in, so that another user on the same PC cannot guess the name from the folder path alone and take it first. If there is no random file, the old name is used.
- **Records:** `daemon.log` writes the user folder path as `~`.

## 7. Security

- The daemon listens only on `127.0.0.1:47810` and is exposed only to the tailnet with `tailscale serve --tcp`. It does not listen on `0.0.0.0`, and Funnel is not used. Tailscale encrypts the transport. Listening directly on the tailnet address is blocked by Windows Firewall, and allowing it needs administrator rights. It was confirmed on the Windows host that serve works without administrator rights (user approval 2026-12-19).
- krill on the local Mac registers once with a one-time code and gets a token per device. The daemon stores only token hashes. Devices can be removed.
- The host token is a 32-byte random value kept in a folder only the current user can read.
- Tokens, registration codes, device names and terminal content are not left in the daemon log.

## 8. Bundles

| Bundle | Content | Done when |
| --- | --- | --- |
| **D0** | Throwaway test. Build the host for Windows and check survival, Korean text and leaks on the Windows host | All gates below pass (passed 2026-12-19) |
| D1 | `packages/daemon`: sessions, reattaching, screen state, records | After force-killing the daemon, the screen and input continue. The mark for output over the limit and the exit code of ended shells are also checked on Windows ([results](../../analysis/25-d1-daemon.md)) |
| D2 | Remote connection, device registration, krill server connection | The local Mac and the phone use the same Windows terminal together ([results](../../analysis/30-d2-daemon-link.md)) |
| D3 | Install, automatic start, update | Programs keep running when the daemon is updated with terminals open ([results](../../analysis/34-d3-daemon-install.md)) |
| D4 | Hardening install and update | An old app cannot downgrade the daemon, and reinstalling with terminals open replaces everything including the launcher |

The D1–D3 plans are written after seeing the D0 results. From after D2, it is used for real and feedback is collected.

**D0 gates**
1. After force-killing and restarting the daemon, it attaches to the shell with the same PID and receives the output from the disconnected time.
2. The host and shell survive when the program that started the daemon ends.
3. Swapping the executable folder for a new version and starting the daemon still attaches to the existing shells.
4. The first prompt appears within 2 seconds.
5. Korean input and output are not corrupted, and Ctrl+C works.
6. After opening and closing a shell 200 times, no `OpenConsole`, `conhost` or shell processes remain.

If any of 1–3 fails and a small fix does not solve it, ask the user whether to switch to option B.

## 9. Licenses

The pinned commit of the orca host source and the MIT notice go in `packages/daemon/NOTICE.md`. If the signed host is taken from an orca release, the release version and file hash are written there too. Notices for the ConPTY and Node.js shipped with it are included. If t3code or wmux code is taken, its source is recorded in the same file.

The krill repository has no license yet. Applying for free code signing for open source needs an OSI license, so the user decides before D3.

## 10. Left to the builder

The detailed message format between the daemon and the krill server, the checkpoint interval, log size, retry interval.
