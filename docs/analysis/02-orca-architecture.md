# orca architecture and feature analysis

Base commit: `stablyai/orca@2bff2a6317e7cfbd7edc011fe96d4649975b696e`

This commit is from 2026-12-18, v1.4.214 (`package.json:3`). All paths below are relative to the repository at this commit, and the local clone is at `docs/references/orca`. Some items come from the reports of three research subagents, and some of the key line numbers were compared with the original directly. Inferences are marked "(assumption)".

## Five-line summary

1. orca is an Electron 45 + React 19 + TypeScript monorepo. Non-test TS/TSX is about 2 million lines in `src/main` and about 1.74 million in `src/renderer` (measured with `wc`; whether generated code is included was not checked). On top of that come 2 Rust helpers (PTY host, file watching), Swift, PowerShell and Python computer-use helpers, a React Native mobile app, and a cloud relay and push.
2. Processes are divided into Electron main, renderer, a backend utilityProcess, a Node/Bun terminal daemon that lives on apart from the app, the Rust `orca-terminal-host`, the Rust `orca-sidecar`, and a headless `orcad` for remote use. They connect with NDJSON RPC (Unix sockets, named pipes) and E2EE WebSocket (phones, remote).
3. Agent state is judged through three routes. The first is hooks planted in agent CLI settings and received over local HTTP; OSC 7501 and the terminal title are supplementary. The Chat UI runs on the Claude Agent SDK, `codex app-server` and ACP, and can be switched with the terminal.
4. When a phone views a terminal, the desktop PTY shrinks to phone size, and the default is "keep phone size + Restore". Phone and desktop use X25519+HKDF E2EE and race a direct LAN connection against a cloud relay, using the faster one.
5. The weight comes from the Chromium multi-process model, several V8 isolates and a webview guest for every browser tab. orca itself puts effort into cutting memory with semi-space limits, glibc tunables, idle discard and Bun AOT. krill should take most of the feature model and drop the runtime structure.

---

## 1. Overall structure

### Languages and packages

- **Root (Electron app):** `src/main` (Node code shared by main, the daemon and orcad), `src/renderer` (React), `src/preload`, `src/shared`, `src/cli` (the `orca` CLI, `package.json:7`), `src/packages/process-host` (`pnpm-workspace.yaml:4-9`).
- **`native/`:** Rust `orca-terminal-host` and `orca-sidecar`, `worktree-cow-clone` in C, Swift `computer-use-macos` (`native/computer-use-macos/Package.swift:1`), PowerShell `computer-use-windows/runtime.ps1`, Python `computer-use-linux/runtime.py`, addons for Windows notifications and power, and others.
- **`mobile/`:** Expo 58 / React Native 0.88 (`mobile/package.json:40,73`). The terminal is xterm.js inside a WebView (`mobile/package.json:37,81`).
- **`cloud/`:** a separate pnpm workspace. It has the relay (director/cell), the push gateway and the connector contract (`cloud/README.md`). The hosted connector service itself, which receives Slack, Linear and GitHub events, is outside the repository.

### Process model

| Process | Role | Evidence |
|---|---|---|
| Electron main | Windows, IPC, assembling services | `src/main/index.ts` |
| renderer (+popout/space windows) | React UI, xterm.js, Monaco, browser `<webview>` | `src/renderer/*.html`, `BrowserPaneOverlayLayer.tsx:32` |
| backend utilityProcess | Runtime services. V8 semi-space of 4MB (usage) or 8MB (runtime) by role | `src/main/backend-desktop/backend-supervisor-child.ts:86-94` |
| Terminal daemon | Owns sessions, headless VT, scrollback. Survives after the app quits with `detached: true` | `src/main/daemon/launch/daemon-launched-child-spawn.ts:209-214` |
| `orca-terminal-host` (Rust) | Holds only OS PTY handles. No VT processing | `native/orca-terminal-host/README.md:3,40-44` |
| `orca-sidecar` (Rust) | File watching with FSEvents, inotify and RDCW, NDJSON stdio | `native/orca-sidecar/README.md:1-20` |
| computer-use sidecar + platform helpers | Accessibility tree, background input | `src/main/computer/computer-sidecar.ts:8-44` |
| `orcad` | Headless server (remote, WSL). Bun or Node | `src/main/orcad/main.ts` |
| Optional Bun AOT `orca-runtime` | Runs the daemon, backend, computer-sidecar and others as one Bun binary. Downloaded when needed | `src/shared/runtime/desktop-bun-aot-runtime.ts:26-29`, `src/main/runtime/bun-aot-runtime-manager.ts` |

Note: the README of the Rust PTY host says it uses `portable-pty` (`native/orca-terminal-host/README.md:50`), but the code states that it calls `libc::openpty` directly and replaces portable-pty's `pre_exec` approach (`native/orca-terminal-host/src/unix_pty.rs:2,495`; the only Cargo dependencies are serde and libc). The README is outdated.

### IPC/RPC

- **Daemon and Rust PTY host:** `pty-bridge-v1` frames `[u32 len][u8 kind][payload]` with a 16MiB limit. They use a 0600 Unix socket, verification of the peer UID and a bearer token (`native/orca-terminal-host/README.md:9-12,48-57`).
- **CLI and app:** the auth token is read from `<userData>/orca-runtime.json` (`src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts:42-45`). The token is made with `randomBytes(24)` (`src/main/runtime/rpc/server/runtime-rpc-state.ts:87`). Requests are NDJSON `{id, authToken, method, params}` with a 1MiB limit (`src/cli/runtime/connection/transport.ts:242-257`). The directory of RPC method groups has 191 entries (`src/main/runtime/rpc/methods`).
- **Mobile and remote:** an E2EE handshake on top of WebSocket (see section 2.14 and the remote server model).

### Persistence

- Profile state is stored in SQLite as documents per domain, with a path for importing from the earlier JSON and a quarantine path for corruption (`src/main/persistence/profile-state/profile-state-sqlite-authority.ts:1-30`).
- orchestration data is kept in `orchestration.db` with `node:sqlite`. The schema has been migrated up to about v58 (`src/main/runtime/orchestration/db/orchestration-db-file.ts:4-6`).
- The usage cache is stored as gzipped JSON files (`src/main/claude-usage/store.ts:86`).

### Remote server model

- On a remote host, orcad runs all PTYs and agents, and the desktop only mirrors the screen with IDs of the form `remote:<handle>@@<env>` (`src/shared/remote-runtime/remote-runtime-pty-id.ts:2-3`).
- Installation uploads the bundle and a Node (or Bun) runtime over SSH. It has a fence, journal and rollback (`src/main/managed-server/install/orcad-remote-deploy.ts:1`).
- It is started with `nohup`/`setsid` and binds to `127.0.0.1` (`src/main/managed-server/install/orcad-remote-launch.ts:85-155`, `src/main/managed-server/lifecycle/orcad-managed-runtime-context.ts:35`).
- The desktop attaches through SSH local forwarding. If sshd refuses forwarding, it falls back to a `/dev/tcp` stdio bridge (`src/main/managed-server/lifecycle/orcad-managed-tunnel-transport.ts:1`, `src/main/managed-server/lifecycle/orcad-stdio-bridge-script.ts:25,104`).
- The remote WebSocket JSON RPC uses the same paired E2EE handshake as phones (`src/shared/remote-runtime/remote-runtime-client-handshake.ts`). The pairing offer of orcad accepts only loopback `ws:`/`wss:` and rewrites it to `127.0.0.1:<localForwardPort>` (`src/main/managed-server/lifecycle/orcad-tunneled-pairing.ts:9-35`).

---

## 2. Analysis by feature

### 2.1 Agent sessions

- **Two surfaces:** a launch is either `'chat' | 'terminal'` (`src/shared/agent-launch/contracts/agent-launch-surface.ts:2`).
- **Terminal:** runs in a PTY according to a CLI settings table per agent. Claude has `detectCmd: 'claude'`, the prompt as an argument after `--`, and a trust preflight (`src/shared/agent-launch/catalog/tui-agent-config.ts:17-34`).
- **Backends of Chat (structured):**
  - Claude uses `query()` of `@anthropic-ai/claude-agent-sdk`, and orca passes its own `spawnClaudeCodeProcess` and `canUseTool` (`src/main/claude/claude-stream-json-connection.ts:101-131`). The bundled CLI (about 95MB per platform) is left out and the user's `claude` is used (comment in `pnpm-workspace.yaml`, `ignoredOptionalDependencies`).
  - Codex runs `codex app-server` in a server pool (`src/main/codex/structured/launch/codex-structured-launch-resolution.ts:273`).
  - The rest are ACP agents (`src/main/acp/launch/acp-launch-registry.ts:57`).
  - Unsupported agents fall back to a terminal (`src/main/agent-launch/agent-launch-support-place.ts:21-30`).
- **Judging state:** there are four states, `working/blocked/waiting/done` (`src/shared/agent-status/contracts/agent-status-types.ts:32`).
  1. **Hooks:** UserPromptSubmit, Stop, PreToolUse, PermissionRequest and others are planted in the settings of the Claude family (`src/main/claude/hooks/claude-managed-hook-events.ts:20-58`). The script POSTs to a local HTTP server with `ORCA_AGENT_HOOK_PORT/_TOKEN` from the PTY env (`src/main/agent-hooks/server/server-runtime-env.ts:13-28`).
  2. **OSC 7501 "Program Status Protocol":** fills the gap when hooks are off or on a new SSH host (`src/shared/program-status/osc-scanner.ts`).
  3. **Terminal title glyph:** the last resort (`src/main/runtime/terminal/output/terminal-title-observation.ts:60`).
  - Hooks cannot be replaced with OSC because OSC has no prompt, tool input or session id.
- **Transcripts:** it tails JSONL in `<claudeConfigDir>/projects` for Claude and `sessions` for Codex. It also handles WSL, SSH and zstd-compressed files (`src/main/native-chat/session-file-resolver.ts:40-47`, `src/main/native-chat/transcript-watch.ts:1-25`).
- **Switching surfaces:** each tab has `viewMode: 'terminal'|'chat'` (`src/shared/workspace-layout/workspace-layout-command-types.ts:45`). There is also a path for taking over a conversation that ran in the TUI into a structured session (`src/main/native-chat/conversation-adoption/structured-agent-session-history-adoption.ts:1`).

### 2.2 Terminal

- **renderer:** xterm.js 6.1 beta with the addons webgl (lazy loaded), fit, image, ligatures, search, serialize and unicode11 (`package.json:304-313`). Many of them are patched (`patchedDependencies` in `pnpm-workspace.yaml`).
- **scrollback:** 5,000 rows by default, with a range of 1k~50k (`src/shared/terminal/replay/terminal-scrollback-policy.ts:1-3`). The snapshot limit is 5MB, and the daemon history is a 5MB log and 200MB of checkpoints (`src/main/daemon/history/storage/terminal-history-file-limits.ts:1-5`).
- **Reconnecting:** the daemon makes a snapshot with `@xterm/headless` and serialize (`src/main/daemon/emulation/headless-emulator-snapshot.ts`), and a cold restore replays it in 64KB pieces (`src/main/daemon/history/restoration/cold-restore-replay-writer.ts:3-6`).
- **live handover:** when the daemon is upgraded, the Rust host buffers output (up to 4MiB per PTY) and the new daemon takes over with `claimController` (`native/orca-terminal-host/README.md:12`, `src/main/daemon/launch/daemon-live-handover.ts`). The rules for owning socket paths are in `src/main/daemon/AGENTS.md`. The key ones are "do not take undecidable for dead", "link → rename, no unlink" and "no sweeper".
- **Boundary of the Rust host:** each PTY has a 16MiB write queue and a dedicated writer thread, so it does not stop on XOFF or SIGSTOP. It ends by itself 15 seconds after the last PTY ends (`native/orca-terminal-host/README.md:12-21`). To keep this boundary, CI checks for forbidden tokens and a dependency on `alacritty_terminal` (`native/orca-terminal-host/README.md:44`).

### 2.3 Worktrees

- **Creation:** it runs `git worktree add --no-track -b` (`src/main/git/worktrees/creation/worktree-add.ts:73-100`). There is a fast path that uses CoW templates through APFS `clonefile` or Linux `FICLONE` (`native/worktree-cow-clone/main.c:1-20,765`).
- **Names:** random names of sea creatures. A deleted name is not used again, because using the same cwd would expose earlier agent records (`src/shared/worktree/naming/worktree-name-suggestion.ts:30-40`).
- **Removal:** it is renamed within the same volume and then deleted in the background (`src/main/workspaces/removal/worktree-trash.ts:1`).
- **`orca.yaml`:** has `setup/initialize/refresh/archive` hooks, `defaultTabs`, `secrets` and shared directories (`src/shared/workspace-setup/orca-yaml-hook-types.ts:15-43`).
- **Folder workspaces:** a folder that is not git can be a workspace too (`src/shared/folder-workspaces/folder-workspace-types.ts:18-35`).

### 2.4 git

- **git commands:** it runs the git CLI without a library. status is `--porcelain=v2` (`src/main/git/source-control/status/status-porcelain-stream.ts:17`), and file contents are read with a `git cat-file --batch` pool (`src/main/git/source-control/diffs/git-cat-file-batch-pool.ts`).
- **Hosting services:** GitHub uses `gh pr create` (`src/main/github/client/create/create-github-pull-request.ts:93-110`) and GitLab uses `glab`. There are folders for Bitbucket, Gitea and Azure DevOps too.
- **Watching PR CI:** `PRWatchService` (`src/main/github/pr-watch/pr-watch-service.ts:2-4`).
- **Screens:** the diff is Monaco DiffEditor (`src/renderer/src/components/editor/diff/monaco-view/DiffViewer.tsx:6`). git status is polled by the renderer (`src/renderer/src/components/right-sidebar/source-control/sync/useGitStatusPolling.ts`).

### 2.5 browser

- **Hosting pages:** an Electron `<webview>` is opened per worktree. Reparenting destroys the guest, so tabs are moved only with CSS (`src/renderer/src/components/browser-pane/assemble-chrome/BrowserPaneOverlayLayer.tsx:32,69`). Headless orcad uses a hidden `BrowserWindow` (`src/main/browser/backends/offscreen-browser-backend.ts:34`).
- **Profiles:** one partition per profile (`src/shared/browser/profiles/browser-profile-scope.ts:36-37`). Chrome and Edge cookies are decrypted with the keychain and imported (`src/main/browser/cookies/sources/browser-cookie-source-profiles.ts:57-72`).
- **Extensions and passwords:** loading extensions (`src/main/browser/extensions/profile-sessions/browser-extension-session-load.ts:64`), and a password vault encrypted with the OS secret store (`src/main/browser-passwords/browser-password-vault-file.ts:56-102`).
- **Memory:** under heavy memory pressure, pages hidden for 10 minutes or more are released one by one (`src/main/browser/guest-lifecycle/browser-page-urgent-discard.ts:4-6`). There is a Memory Saver setting too.

### 2.6 browser use

- **Flow:** CLI `browser.*` RPC → the app → runs the npm `agent-browser` 0.45.0 binary with `execFile` (`package.json:314`, `src/main/browser/agent-browser/helper-process/agent-browser-bridge-raw-process.ts:26-37`).
- **CDP:** it opens no remote debugging port. For each guest it sets up a loopback `CdpWsProxy` with a token on `webContents.debugger` and passes it with `--cdp` (`src/main/browser/cdp/transport/cdp-ws-proxy.ts:1-30`, `src/main/browser/agent-browser/protocol/agent-browser-passthrough-arguments.ts:62`).
- **Safeguards:** blocking storage-wipe, preventing focus stealing, and masking passwords in accessibility snapshots (`src/main/browser/cdp/snapshots/password-ax-mask.ts`).
- Playwright is used only for E2E tests (assumption).

### 2.7 computer use

- **Flow:** CLI → `computer.*` RPC. The `desktop-control` permission is needed (`src/main/runtime/rpc/methods/computer/computer.ts:43-48`). It then goes to the sidecar → the platform helper.
- **macOS(Swift `Orca Computer Use.app`):**
  - The tree and actions use the AX API (`native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift:374,1395`).
  - Capture uses ScreenCaptureKit, or `CGWindowListCreateImage` if that fails (`native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift:3938-3964`).
  - Input is sent without taking focus, through `CGEvent.postToPid` and the private SkyLight framework (`native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/BackgroundInputTransport.swift:97-113`).
  - The snapshot cache is limited to 32 entries and 2 minutes (`native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/ComputerSnapshotCachePolicy.swift:4-5`).
- **Windows:** 3,083 lines of UIAutomation PowerShell (`native/computer-use-windows/runtime.ps1`). **Linux:** AT-SPI Python (`native/computer-use-linux/runtime.py:28-46`).

### 2.8 bot

- **Definition:** a bot is a named agent persona. Its home is a folder workspace in `~/.orca/bots`, and it has Slack, Linear, GitHub, Discord, Telegram and Lark connections (`src/shared/bots/bot-record-schemas.ts:153-215`). In v1 it is local-only, without remote support (`src/shared/bots/bot-record-schemas.ts:157-158`).
- **How messages are received:**
  - Telegram: local long polling (`src/main/telegram/telegram-poller.ts:170`).
  - iMessage: reads `chat.db` and sends with `osascript` (`src/main/imessage/messages-sender.ts:56`).
  - Lark: WebSocket(`src/main/lark/lark-ws-client.ts`).
  - Slack, Discord, Linear and GitHub: received by held poll from a cloud connector operated by orca (`src/main/connector-cloud/connector-poll-client.ts:1`).
- **Driving the agent:** everything comes together in `ExternalConversationSeam` → `sendAgentTurn` and is delivered to a structured session or a terminal prompt (`src/main/runtime/orchestration/turn-delivery/send-agent-turn.ts:1,115`).

### 2.9 orchestration

- **Storage:** `orchestration.db` (node:sqlite). It has a 32MiB page cache, reduced after 60 idle seconds (`src/main/runtime/orchestration/db/orchestration-db.ts:46,123`).
- **Tables:** `tasks` (deps JSON, 6 states), `dispatch_contexts` (heartbeat, circuit breaker), `decision_gates`, `messages` (worker_done, escalation, question and so on) (`create-graph-tables-sql.ts:152-252`, `create-core-tables-sql.ts:23-53`, both under `src/main/runtime/orchestration/db/` (assumption: the exact subfolder was not checked)).
- **DAG:** a task becomes `ready` only when every task it depends on is completed (`src/main/runtime/orchestration/db/tasks/task-store.ts:58-72`).
- **coordinator tick:** handle unread mail → gates → dispatch up to `maxConcurrent` → check for convergence (`src/main/runtime/orchestration/coordinator/coordinator.ts:164-240`).
- **`worker_done`:** it must name the exact Dispatch and give `--outcome`, and is accepted only if sent from that pane (`src/cli/specs/orchestration-send-spec.ts:25-31`).

### 2.10 cli

- **Entry point:** `src/cli/index.ts:10-31` → `COMMAND_SPECS` (`src/cli/cli-main.ts:13,25`).
- **Connection:** the socket `o-<pid>-<suffix>.sock` or `\\.\pipe\orca-…` (`src/main/runtime/rpc/server/runtime-rpc-socket-metadata.ts:69-75`). Untrusted directories are refused (`src/cli/runtime/connection/transport.ts:62`). If the runtime restarts it waits, and it pins the runtime ID (`src/cli/runtime/connection/local-runtime-send.ts:41-70`).
- **Remote:** with `ORCA_PAIRING_CODE` it attaches over WebSocket (`src/cli/runtime/client.ts:70-79`).
- **Command groups:** browser, computer, worktree, terminal, orchestration, automations, serve/pair, emulator, Jira, Linear, Slack and others (`src/cli/specs/`).

### 2.11 agent usage

- **Tokens and cost:** it scans local files. Claude JSONL (`src/main/claude-usage/transcript-file-discovery.ts:7-8`), Codex rollouts (`src/main/codex-usage/codex-session-file-discovery.ts:72-73`) and OpenCode SQLite (`src/main/opencode-usage/opencode-database-discovery.ts:94`) are read on from byte-offset checkpoints in a worker thread (`src/main/usage/source-input/jsonl/jsonl-file-checkpoint.ts:10-20`).
- **Rate limits:** it calls provider APIs. Claude uses `api.anthropic.com/api/oauth/usage` with keychain OAuth (`src/main/rate-limits/providers/claude/claude-oauth-usage-request.ts:24`), and Codex uses `chatgpt.com/backend-api/wham/usage` or `account/rateLimits/read` of `app-server` (`codex-rate-limit-probe.ts:264`, under `src/main/rate-limits/providers/`). It could not be confirmed whether these are officially documented APIs (assumption: private endpoints).

### 2.12 cli update

- **The app itself:** `electron-updater` + GitHub releases (`src/main/updater/releases/updater-release-feed-fetch.ts:7`).
- **Installing the `orca` command:** a symlink in `/usr/local/bin` or `~/.local/bin`; on Windows, the user PATH in the registry (`src/main/cli/installation/cli-install-location.ts:91-95`, `src/main/cli/command-paths/windows-user-path-registry.ts`).
- **Agent CLIs:** there is a definition per agent (`claude update`, `codex update`, `opencode upgrade`) (`src/main/agent-cli-update/agent-cli-update-agents.ts:123-175`). The latest version is checked in npm, Homebrew and the ACP registry (`src/main/agent-cli-update/agent-cli-latest-release.ts:52,109-120`), and there is an npm age gate. The first check is 15 seconds after startup and then every hour, skipped while an agent is working. It needs consent (`src/main/agent-cli-update/agent-cli-schedule.ts:52,73`).
- **Managed copies:** a copy managed by orca is used only when the user has no installation (`src/main/managed-agent-cli/managed-agent-cli-registry.ts:1`).

### 2.13 caffeinate

- **Modes:** `on/off/auto` (`src/shared/app-lifecycle/computer-awake-mode.ts:1`). auto prevents sleep if at least one agent is running (`src/main/power/agent-awake-service.ts:262`). The state comes from hooks and is considered stale after 2 hours (`src/main/power/agent-awake-status-lease.ts:3,5`).
- **Means per platform:**
  - Common: `powerSaveBlocker` (`src/main/power/electron-awake-blocker.ts:1,17`).
  - macOS: `/usr/bin/caffeinate -i -s [-d] -w <pid>`(`src/main/power/macos-system-sleep-assertion.ts:79-81`).
  - Windows: on Windows 11 powerSaveBlocker is not a system request, so a separate `PowerSetRequest` addon is used (`native/windows-power/src/addon.cc:18-21`).
  - Linux: `systemd-inhibit`(`src/main/power/linux-lid-sleep-assertion.ts:96-104`).

### 2.14 Mobile and phone-sized terminals

- **pairing:** the QR is `orca://pair?code=<base64url JSON>` and holds the endpoint, deviceToken, a pinned Curve25519 host key, the scope and an optional relay block (`src/shared/remote-runtime/pairing/pairing.ts:27-39`). An invite lasts at most 10 minutes (`mobile-relay-pairing-offer.ts:11-17`).
- **Racing LAN and relay:** the direct and relay candidates probe at the same time, and the first to succeed is used. In a tie the direct connection wins (`mobile/src/pairing/pairing-candidate-race.ts:42-100`). Later route changes have hysteresis (`mobile/src/transport/connection/mobile-endpoint-hysteresis.ts:1-17`). The default desktop port is 6768 (`src/main/runtime/rpc/server/runtime-rpc-pairing-types.ts:24`).
- **E2EE:** an X25519 shared secret → HKDF-SHA256 makes 2 keys, one per direction, and a session id (`src/shared/remote-runtime/e2ee/paired-e2ee-v2-key-schedule.ts:9-29`). It rejects a host key mismatch and a v1 downgrade (`src/shared/remote-runtime/e2ee/paired-e2ee-client-handshake.ts:28-41`).
- **How it resizes:** in `auto` mode, when a phone subscribes, the desktop reference size is saved and the terminal is resized to `{kind:'phone', cols, rows}` (`src/main/runtime/terminal/layout/mobile-terminal-subscribe-internal.ts:43-123`). With several phones, the size follows the last one operated (`src/main/runtime/terminal/layout/mobile-terminal-unsubscribe.ts:18-50`).
- **When the phone leaves:** after a grace of 250ms, if auto-restore is null (the default, "keep phone size"), the size is kept until Restore is pressed (`src/main/runtime/terminal/layout/mobile-terminal-unsubscribe.ts:99-102`). With a value, a timer restores it, in a range of 5 seconds~1 hour (`src/main/runtime/terminal/layout/terminal-desktop-reclaim.ts:4-6`). The choices in the UI are keep/1/5/30 minutes (`src/renderer/src/components/settings/mobile/mobile-auto-restore-options.ts:3-35`).
- **Desktop overlay:** "Restore", "Restore all", and "Take back" while the phone is in control (`src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx:24,96-145`).
- **Phone UI:** the terminal is xterm.js inside a WebView (`mobile/src/terminal/webview/TerminalWebView.tsx:9,37`). There is a native Chat UI (`mobile/src/session/native-chat/MobileNativeChatView.tsx`).

### 2.15 Notifications

- **Sources:** `agent-task-complete`, `terminal-bell` (`src/shared/notifications/notification-settings-types.ts:65`).
- **On the desktop:** tray mark → fan-out to phones → suppressed while focused → cooldown for repeated notifications (`src/main/notifications/notification-delivery-service.ts:134-262`).
- **Phone push:** the host authenticates to the gateway with an X25519 challenge (`push-host-proof.ts:1-15`, under `src/main/runtime/push/` (assumption)). There are `full/redacted/disabled` modes (`src/main/runtime/push/mobile-push-delivery-policy.ts:7-40`).
- **Checking the macOS permission:** there is a separate Swift helper that reads the notification permission (`native/notification-status-macos/main.swift:1-20`).

---

## 3. Memory and performance characteristics

### Why it is heavy

- **Chromium multi-process model:** there are main, GPU, renderer (per window) and utility processes, and a webview guest renderer for every browser tab. The app itself counts main/renderer/other and the daemon separately (`src/main/memory/app-memory-buckets.ts:22-50`).
- **Several V8 isolates:** main, the backend utility, the usage utility, the daemon and worker threads each start V8.
  - "V8's default CodeRange uses about 600MB of address space per worker" → limited to 64MB (`src/main/worker-threads/worker-thread-spawn.ts:10-12`).
  - The measured value for a worker is under 100MB (`src/main/worker-threads/worker-thread-spawn.ts:20`).
- **Measured runtime overhead (code comments):**
  - Halving the semi-space saves about 30MB of idle RSS (`src/main/managed-server/install/orcad-remote-launch.ts:81`).
  - About 70MB stuck in glibc arenas is recovered with an mmap threshold: orcad 232→192MB, daemon 79→71MB (idle, WSL) (`src/main/memory/host-malloc-tunables.ts:1-5`).
  - A Node bridge is about 50MB against about 5MB for bash `/dev/tcp` (`src/main/managed-server/lifecycle/orcad-stdio-bridge-script.ts:89`).
  - Loading Zod alone takes about 12MB of RSS (`src/shared/ai-vault/search/ai-vault-search-request-parse.ts:185`).
  - One idle writer thread takes about 13~15MB (`src/main/orcad/profile-state/orcad-profile-state-startup.ts:13`).
- **Amount of code:** non-test TS is about 4 million lines (`src/main`+`src/renderer`+`src/shared`, measured as above). There are dozens of ratchet scripts just for shrinking the eager boot graph (`check:*-ratchet` in `package.json`). The structure raises startup cost and resident heap (assumption).

### What it does to reduce this

- A single Bun AOT runtime (`src/shared/runtime/desktop-bun-aot-runtime.ts:26-29`).
- PTYs and file watching split off into Rust.
- Idle and urgent discard in the browser, and shrinking the SQLite cache when idle.
- Memory diagnostics in the app: `src/main/memory/*`, a hang watchdog (`src/main/hang-watchdog/`).

### What this means for krill

The idle cost of orca is a few hundred MB for the Electron baseline, plus 70~80MB for the daemon and about 190MB for orcad (assumption). If krill goes with a single Rust daemon and a native GUI, this difference is its largest advantage (assumption).

---

## 4. License

- **Repository:** MIT, "Copyright (c) 2026 Lovecast Inc." (`LICENSE:1-3`). `cloud/` follows the root MIT too (`cloud/README.md`).
- **Main dependencies:** there is no `node_modules`, so these could not be checked directly and rest on general knowledge (assumption).
  - Electron, xterm.js, node-pty, Monaco, TipTap, ssh2, React, zustand: MIT.
  - tweetnacl: Unlicense.
  - `agent-browser`: Apache-2.0.
  - `@anthropic-ai/claude-agent-sdk`: Anthropic commercial terms ("SEE LICENSE IN README"). The conditions for redistribution and embedding have to be checked.
- **Rust helpers:** serde, libc, notify, inotify and regex are all of the MIT/Apache kind (`native/orca-terminal-host/Cargo.toml`, `native/orca-sidecar/Cargo.toml`).
- **Note:** macOS computer-use uses the private SkyLight framework (`native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/BackgroundInputTransport.swift`). It is not a license problem but a risk for distribution and compatibility.

---

## 5. Conclusion: suggestions for krill

### To take as is (design concepts)

1. **The boundary that keeps the PTY host thin:** "it handles only PTY handles, processes and write queues, with no VT processing or domain concepts", the handover that passes handles on a daemon upgrade, and ending itself when idle. This contract holds whether it is a module in the krill daemon or a separate binary (`native/orca-terminal-host/README.md:40-44`).
2. **Rules for owning socket endpoints:** `src/main/daemon/AGENTS.md`. They bear directly on krill's principle of cleaning up daemons of earlier generations, and "no sweeper" and "undecidable ≠ dead" can be used as they are.
3. **Three levels of agent state:** hook → OSC 7501 → title. The reason is worth taking too (only hooks give the prompt and session id).
4. **The policy for resizing to phone size:** saving the reference size, priority to the last operator, keeping by default with Restore, a timer of 5 seconds~1 hour, and ignoring resize echoes. It is practically the same as krill's settled decision.
5. **Racing LAN and relay, with hysteresis**, E2EE that splits keys per direction with X25519+HKDF, and a QR with host key pinning.
6. **caffeinate:** `auto` = number of running agents > 0. The means per platform (`PowerSetRequest` on Windows).
7. **The orchestration schema:** tasks/dispatch/gates/messages, verifying the sender of `worker_done`, and the circuit breaker. One SQLite is enough.
8. **Running the git and gh CLIs**, CoW worktree cloning, and not reusing deleted names.

### To change for krill

- **headless VT:** one Rust VT (for example alacritty_terminal or vte) replaces `@xterm/headless` and handles both daemon snapshots and client rendering (assumption: better for memory).
- **Chat UI backends:** the Claude Agent SDK is for Node only, so in Rust it is better to attach directly to process protocols such as `claude -p --output-format stream-json` (assumption), `codex app-server` and ACP. Tailing transcripts stays.
- **Usage:** keep the JSONL offset checkpoints. Make calls to private rate-limit APIs an optional feature.
- **browser use:** the structure tied to agent-browser and the Electron webview CDP proxy cannot be ported as is. It has to change to an external Chromium started when needed + CDP (assumption).

### To avoid

- **Electron and a webview per tab:** the main cause of memory use. The browser has to be taken out of the resident features and started when needed.
- **Several V8 runtimes, the double runtime of Bun and Node, a scale of about 4 million lines, and dozens of ratchets to prevent regressions.**
- **Connectors (Slack, Linear, GitHub) that depend on a cloud operated by orca, and the relay director/cell infrastructure:** too much for a single person.
- **Private OS APIs (SkyLight):** whether to accept the risk of breakage has to be decided.

### To ask the user

1. Scope of the browser feature: whether a built-in browser window is needed, or browser use by agents (headless, run when needed) is enough.
2. Chat UI backend: whether to go with CLI stream-json and ACP over the Claude Agent SDK (needs Node). The SDK license has to be checked too.
3. Phone connection: whether to operate a relay ourselves like orca (the user's server can double as the relay; see `src/main/orcad/orcad-relay.ts:3-9`), or only connect directly over LAN and Tailscale. Where to put the push gateway (which keeps the APNs key).
4. Bot channels: whether to do only Telegram and iMessage, which work with local polling, or also channels such as Slack that need a cloud connector.
5. computer use: whether to use private APIs for background input on macOS. Whether to unify the Windows and Linux helpers in Rust.
6. Whether to use private provider APIs for looking up agent rate limits (risk with their terms).
7. Limits for terminal scrollback and history: orca has 5,000 rows by default and 200MB of history checkpoints. They have to be decided together with krill's memory target.
