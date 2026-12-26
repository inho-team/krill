# herdr and herdr-core analysis

- herdr base commit: `fc0f99a5c54e40e60270c4f91c20ebaef03bb924`
- herdr-core base commit: `87897769d249586853732804463d7932d8b5fcde`
- For reference: herdr-app `11ca88ff7f968cf7bb6503b9707893ebb7b53bef`
- For reference: local ghostty clone `2b913a8b7ff2c81b557519511e8b2549bc4b0092`

The `vendor/ghostty` submodule of herdr-core (pinned commit `1e5cdb865807abc990181efb8ebfa9122955cce2`) is not checked out. The OSC 7501 parser was therefore checked in the local ghostty clone. `path:line` in the text is relative to the root of each repository.

## Five-line summary

1. Both repositories are Apache-2.0. herdr (Herdr 1) is a TUI multiplexer whose server handles workspaces, tabs, panes and rendering. herdr-core (`hc`) is its successor, a "terminal runtime that does not draw", and herdr-app (a gpui desktop) attaches to it as a client.
2. herdr-core splits processes into three. The holder process owns the PTYs and keeps a 1MB tail of raw output. The core daemon keeps screen state and scrollback (5MB by default) with libghostty-vt. A viewer receives the raw byte stream and parses it itself.
3. The protocol has two modes: a JSON-RPC 2.0 line mode and a `[channel u32][kind u8][len u32]` frame mode. It has credit-based flow control, a size model in which "the leader viewer decides the grid size", and an automatically generated OpenRPC schema. It matches krill's daemon–client boundary almost as is.
4. The two decide agent state in opposite ways. herdr 1 uses screen regex manifests for 22 agents plus hook integration, while herdr-core accepts only values reported by the program itself through OSC 7501 (Program Status Protocol). For remote access there is an SSH stdio tunnel and an iroh network (QUIC, E2EE, PQ hybrid).
5. krill can study or port parts of herdr-core's structure (separate holder; frame, credit and leader size model; OSC 7501; how state is stored). The server-side rendering and TUI coupling of herdr 1 are better avoided. There are no measured memory values, because the repositories have no measurements and the binaries are not installed.

---

## 1. What the repositories are, how they relate, how they are built

### 1.1 herdr (Herdr 1)
- It consists of the single crate `herdr` 0.9.5 and `crates/ghostty-vt`. Its description is "terminal workspace manager for AI coding agents" (`herdr/Cargo.toml:1-10`, `:23-25`). It is about 305,000 lines of Rust, of which `src/client` is 67,000, `src/app` 39,000 and `src/server` 30,000.
- Main dependencies: ratatui and crossterm (TUI), a vendored and patched portable-pty (`Cargo.toml:39`, `:58`), interprocess (local sockets), bincode (internal wire) and tokio. On Linux it also uses zbus (to delay logind shutdown) (`Cargo.toml:62-65`).
- **Process model**: a background server and a thin client (TUI).
  - The server draws into a "virtual ratatui Buffer" and sends frames to clients (`src/server/headless.rs:1-15`).
  - The client diffs the received frame and blits it to the real terminal (`src/client/mod.rs:1-13`, `src/protocol/render_ansi.rs:1-15`).
  - There are two sockets: `herdr.sock` for the JSON API and `herdr-client.sock` for the binary protocol (`src/server/headless.rs:5-6`).
- **In migration**: AGENTS.md says it is moving to a "server-owned runtime protocol with the TUI as one client" and asks for new features to be divided into server facts and TUI presentation state (section "Runtime/client boundary guardrail" of `herdr/AGENTS.md`). As a result there are "client-owned shell" endpoints. They use a generation 1 contract and codec names such as `shell.surface.v1` (`src/protocol/endpoint.rs:14-33`). The internal binary protocol is `PROTOCOL_VERSION = 22` and the frame limit is 2MB (`src/protocol/wire.rs:20-24`).
- **Session model**: session (a named server namespace) > workspace > tab > pane (a real terminal, in a split layout tree) (`docs/next/website/src/content/docs/concepts.mdx`, `src/workspace.rs:176-207`).
- **Persistence**: the layout is saved in `~/.config/herdr/session.json`. The pane screen history, `session-history.json`, is off by default (`src/persist.rs:1-5`, `session-state.mdx`). Up to 48 layout snapshots are kept at 15-minute intervals (`session-state.mdx`). Restarting the server loses the processes and brings back only the layout.

### 1.2 herdr-core (`hc`)
- It is a virtual workspace with two crates, `herdr-core` (binary) and `ghostty-vt` (FFI bindings) (`herdr-core/Cargo.toml`, `crates/herdr-core/Cargo.toml`). It is about 64,000 lines, a good part of which is tests.
- The rules about its identity are in AGENTS.md.
  - "Core is a runtime, not a multiplexer. If a feature only makes sense with a layout or a workspace to return to, it does not belong here."(`herdr-core/AGENTS.md:24-25`)
  - "Fresh code. Do not copy from Herdr 1"(`:29`)
  - "Status comes only from OSC 7501. No screen detection, no agent registry"(`:34`)
  - "Lean, KISS"(`:42`)
- **The process model has 3 layers**.
  1. **holder**: "owns every PTY, is every program's parent, always reads output. … No parsing, no policy. It keeps a ~1 MB tail per terminal so a core that crashed can rebuild screens, and restarts a crashed core itself." (`crates/herdr-core/src/holder.rs:1-4`, `TAIL_BYTES = 1 << 20` `:17`). One holder runs per build. When a new build starts, the previous holder goes into the DRAIN state and ends when its last terminal ends (`holder_proto.rs:22-23`, `runtime/holders.rs:5-27`).
  2. **core daemon**: one per session. This is guaranteed by the `core.lock` file lock, and it opens a Unix socket (a named pipe on Windows) (`server.rs:1-2`, `:63-67`). tokio uses the **`new_current_thread`** runtime (`server.rs:88`). It has one libghostty-vt screen per live terminal (`runtime.rs:1-2`, `State.screens` `:57`).
  3. **viewer/client**: the CLI (`hc attach`), herdr-app and apps you build yourself. herdr-app uses the frame mode over the stdio of an `hc connect` subprocess (`herdr-app/src/hc.rs:1-2`). The only methods it uses are `terminal.*`, `doc.get/set` and `events.subscribe` (`herdr-app/src/hc.rs:241`).
- **core ↔ holder wire**: the format is `[kind u8][terminal u32 LE][len u32 LE][payload]`. Control messages are JSON and terminal bytes are sent raw. Messages include SPAWN, INPUT, RESIZE, SIGNAL, FOREGROUND and DRAIN (`holder_proto.rs:1-32`).
- **Data model**: there is no workspace and no layout. There are only flat terminal records (id `t7`, name, label, parent/children, keep, status) (`terminals.rs:1-2`). Client state such as layouts is left as opaque JSON "documents" (`doc.get/set`, optimistic versions, 1MiB per document, `docs.json`) (section "Documents" of `schema/README.md`). herdr-app saves its layout as a document named `"herdr-app"` (`herdr-app/src/mirror_sync.rs:77`, `:95`).
- **API**: 49 methods by OpenRPC (`schema/hc.openrpc.json`). They are hello, server.\*, network.\*, terminal.run/list/get/kill/rm/keep/label/read/attach/send/wait/keys/interrupt/put\*, stream.open, machine.exec/add/…, file.read/write/edit, doc.\* and events.subscribe. The schema is generated from Rust types and compared with `released.openrpc.json`, and a test fails if a change breaks backward compatibility (`schema/README.md:1-20`).
- **Persistence** (section "State and endpoints" of `docs/security.md`):
  - Under `~/.local/state/herdr-core/<session>/`, `terminals.json` (the registry, written atomically, saved within 2 seconds of a change `runtime.rs:204`)
  - `screens/<id>.snap` (ghostty snapshot encoding, `runtime.rs:286-295`, `:408-409`)
  - `docs.json`, `peers.json`, logs
  - State files are not encrypted.

### 1.3 How they relate
The herdr-core documents call herdr 1 "Herdr 1" and forbid copying its code. The next generation is herdr-core (runtime) and herdr-app (GUI) (assumption: the herdr 1 TUI appears to be in maintenance). The herdr 1 endpoints have a "Cloud" connection kind, so the two appear to connect through the iroh network (`src/protocol/endpoint.rs:1-9`), but the connection path was not checked.

---

## 2. Terminal implementation

### 2.1 PTY
- **herdr 1**: it uses a patched portable-pty. A problem loading the Windows ConPTY DLL was fixed (`vendor/portable-pty.patches.md`). On Unix each pane has a poll-based actor thread `herdr-pty-<pane>` and a wake pipe (`src/pty/actor/unix.rs:433-436`).
- **herdr-core**: without an external PTY crate, it implements `platform/unix.rs` (openpty, process groups, termios) and `platform/windows_pty.rs` (ConPTY, job object) itself (`platform/unix.rs:1`, `platform/windows_pty.rs:1`). The holder has **3 OS threads** per terminal: the input writer (`holder.rs:394-401`; the reason is "a program that stops reading blocks only itself" `:25-26`), pump (reader) and reap (waiter) (`holder.rs:421-423`).

### 2.2 VT parser and screen state
- Both repositories statically link **libghostty-vt** (Zig, Ghostty, MIT).
  - herdr 1 vendors a distribution tarball and adds local patches, for example a modifyOtherKeys query (`vendor/libghostty-vt.patches.md`, base `44f2a44d…`).
  - herdr-core has upstream master as a submodule and compiles it with Zig 0.16 at build time (`crates/ghostty-vt/build.rs:1-70`, `-Doptimize=ReleaseFast -Dcpu=baseline`).
- The herdr-core bindings wrap only the calls it needs (`crates/ghostty-vt/src/lib.rs:1`).
  - Calls used: `ghostty_terminal_new/vt_write/resize/snapshot_encode/decoder`, key and mouse encoder (`lib.rs:191-275`)
  - Query responses, XTVERSION, size reports, color themes, the **OSC 7501 callback** (`OPT_PROGRAM_STATUS = 46` `:44`, `on_program_status` `:336-349`)
  - The scrollback limit is in bytes (`OPT_SCROLLBACK_MAX_BYTES` `:51`, `:417`).
- **relay** (`relay.rs:1-8`): every byte goes through the core screen. Every byte is sent to viewers too, except for queries the core has already answered (so they are not answered twice). Kitty graphics are handled the other way round, and the viewer answers.
- As a result **the screen is parsed twice.** The core parses once (for read, wait, first paint and state), and the viewer (`ghostty-sys` in herdr-app) parses the raw bytes again to draw (assumption: the herdr-app side was checked only through its dependencies and the structure of hc.rs).

### 2.3 Scrollback and history
- herdr-core: it has `history_mb`, 5MB per terminal by default (`config.rs:75-77`), and separately the holder tail of 1MB per terminal.
- `stitch.rs` reads the history of full-screen apps (alt screen) by scrolling and joining pages (`stitch.rs:1-2`). It is used to extract the history of an agent TUI as text.
- herdr 1: `scrollback_limit_bytes`, 10,000,000 by default (`src/config.rs:76`, `src/config/model.rs:1054-1056`).

### 2.4 Why sessions survive when a client disconnects
- herdr 1: the server process owns the PTYs, so they keep running after a detach. On update, `--handoff` passes PTY fds to the new server in SCM_RIGHTS bundles of 64 (`src/server/handoff.rs:20-29`). This is Unix only.
- herdr-core: there is one more layer. Even if the core restarts, updates or crashes, **the holder keeps holding the PTYs.** A new core finds and adopts every live holder socket at startup (`runtime/holders.rs:36-60`) and rebuilds the screens from the holder tail. If the holder itself died (a reboot, for example), `--keep` terminals are recovered with a new shell. The original command is not run again. The backoff is 1.5, 3, 6, 12, 30 and 60 seconds (section "Events" of `schema/README.md`). With `restore_screen = true`, the previous screen is shown above a divider (`README.md`).

### 2.5 Resizing and multiple clients
- herdr 1: each client can view a different tab. When they view the same tab, "the last one to focus, select, or interact with it controls that tab's pane sizes" (section "Client and server" of `concepts.mdx`).
- **The herdr-core leader model** (sections "Attach streams" and "Ordered size control" of `schema/README.md`, `viewers.rs:460-500`):
  - There is one grid per terminal. Attaching, typing, RESIZE and gaining focus take control.
  - When the leader leaves, the size stays and control becomes vacant.
  - An observer can neither type nor resize.
  - Attaching with `resumed: true` joins quietly and does not take control away.
  - The `SIZE_CONTROL` frame (kind 7) announces a size change at an exact position in the byte stream, so viewer and core can reflow with the same grid.
  - `size` in FACTS does not take control and only updates the "preferred size".
  - Automatic query responses are sent as `AUTOMATIC_INPUT` (kind 6). They do not take control and do not count as "human activity".
- Flow control: the initial credit is 256KiB, and a viewer more than 4MiB behind gets a repaint instead of the backlog. A slow stream does not block channel 0 (`wire.rs:28-33`).
- **How this maps to krill**: the behavior settled for krill, "mobile shrinks the desktop terminal to phone size; on leaving it is kept or restored after N minutes; Restore on the desktop", matches this leader model. When the phone attaches and takes control, the grid shrinks and the desktop receives SIZE_CONTROL. Restore is the desktop taking control back with RESIZE. "Restore after N minutes" has to be added by krill as its own policy (assumption).

---

## 3. Agent integration

### 3.1 herdr 1: inferring from several sources
- The states are `Idle/Working/Blocked/Unknown`, and the UI adds `done` (finished but not seen yet) (`src/detect/mod.rs:9-20`, `concepts.mdx`).
- There are three sources: the foreground process, the screen manifest and integrations (hooks). It also accepts OSC 7501 reports (`ProgramStatus`, `detect/mod.rs:22-27`) and arbitrates by priority.
- **Screen manifests**: TOML rules for 22 agents (claude, codex, gemini, cursor, opencode, …) (`src/detect/manifests/`). Claude, for example, is judged by the braille spinner in the OSC title and an "esc to interrupt" regex on the bottom 12 lines (`src/detect/manifests/claude.toml:1-40`). The rules are updated remotely from the catalog `herdr.dev/agent-detection/index.toml` (`src/detect/manifest_update.rs:16`). AGENTS.md itself shows the maintenance burden of fixing manifests every time an agent UI changes (section "Agent Detection Updates" of `herdr/AGENTS.md`).
- **Installing integrations**: a hook script is installed in the settings of each agent (`src/integration/assets/claude/herdr-agent-state.sh`). For example, the Claude `SessionStart` hook reports the session id and transcript path with `herdr pane report-agent-session --agent-session-id`. This is used to resume the agent after a restart (`src/agent_resume.rs`).
- **Notifications**: it uses built-in mp3 sounds (`src/sound.rs:1-3`), client toasts (`src/server/notifications.rs`), OSC notifications sent to the outer terminal (Ghostty, iTerm2, kitty, WezTerm) (`src/terminal_notify.rs:11-32`) and Windows toasts (windows `UI_Notifications` in `Cargo.toml`).
- Plugins consist of a manifest and arbitrary argv commands, and the whole CLI is the API (`plugins.mdx`).

### 3.2 herdr-core: stores only reported values
- State comes only from OSC 7501. A record is `state` (idle/working/done/blocked/error/clear), `kind` (permission/question/auth), `progress`, `id`, `app`, `title` and `message` (`crates/ghostty-vt/src/lib.rs:289-305`), stored exactly as reported (`status.rs:1-3`). A `turn` counter goes up by one every time the root leaves `working`. A program that does not report has no state (`README.md:151-153`).
- The protocol is defined in Ghostty upstream (`ghostty/src/terminal/osc/parsers/program_status.zig:1-23`). Example: `ESC ] 7501 ; state=working:app=cargo:progress=40 ESC \`. Queries (`?`) are supported too.
- **Features for agents working together**:
  - `hc run --bg`, `send`, `wait`, `read`, templates (roles)
  - Parent–child relations. When a child enters an attention state or ends, a "note" is typed into the input of the parent agent (`notes.rs:1-2`).
  - The input queue keeps send, keys and human input from mixing (`input.rs:1-2`).
  - **draft wait**: if a person has unfinished input, it waits up to 60 seconds before sending (section "Draft wait" of `README.md`).
  - It reads the foreground process and cwd about twice a second (`foreground.rs:1-3`).
- **OSC 7577 resume**: a program reports its own resume argv. Reports are authenticated by HMAC with a token from an environment variable, and timestamps may be off by ±60 seconds (`resume.rs:1`, `:14`, `resume/protocol.rs` tests). Even an authenticated report alone does not run anything.
- State events flow through the `events.subscribe` stream. It has seq and a 15-second heartbeat, and gives a `missed` snapshot to a client that falls behind. OS notifications are left to clients, not done by the core (assumption: no call for OS notifications was found in the core source).

---

## 4. Remote access, authentication, platforms, updates

### 4.1 Remote access
- **herdr 1**: it bridges the thin client over the stdio of an SSH command (`src/remote/attach.rs:1`, `src/remote/host.rs:1`).
- **herdr-core, SSH**: `hc machine add user@host` can install or copy hc on the other device, and then `ssh … hc connect` tunnels the same frame protocol. Remote terminals are merged into local lists and events under addresses like `box/t3` (`docs/machines.md`, `remote.rs:1-4`). SSH handles authentication and encryption, and the core adds no separate layer (section "Remote trust" of `docs/security.md`).
- **herdr-core, network(iroh)**: "Decentralized admin-device network membership, E2EE QUIC transport, and hosted/self-hosted relay coordination."(`network.rs:1-2`)
  - The ALPNs are `herdr-core/1` and `herdr-net/1`. The QUIC TLS key exchange is forced to `X25519MLKEM768` (PQ hybrid) (`network/net.rs:15-30`).
  - Membership is a signed chain. The operations are genesis, add_member, revoke, set_admin, set_policy, set_expiry and set_relays, with at most 256 members (`network/chain.rs:11-34`).
  - The invite code `herdr-invite/2:` carries admin, ttl and the inbound/outbound scope (`cli/network.rs:20-50`).
  - The default is the hosted `cloud.herdr.dev` and public relays in the EU and US (`network.rs:46-47`). A self-hosted relay can be chosen too (`cli/network.rs:72-118`). The `herdr-relay` binary is not in this repository.
  - Without joining, no network task is started (`network/supervisor.rs:97-101`).

### 4.2 Local authentication
- There is no separate password. All processes of the same account are inside the trust boundary.
- Unix: state and socket directories are created as 0700. Where AF_UNIX is blocked, it falls back to loopback TCP, keeps a 256-bit secret in a 0600 file and authenticates with a mutual HMAC-SHA256 challenge (`platform/unix_tcp.rs:1-6`).
- Windows: the named pipe ACL is limited to the current account and SYSTEM, and it uses an integrity label (section "Who can connect" of `docs/security.md`).

### 4.3 Platforms
- herdr-core is distributed for Linux and macOS (x86_64, aarch64; static on Linux) and Windows x86_64 (`README.md`).
- macOS: a one-off launchd job separates it from the app coalition so the core does not die when the app quits (`platform/macos_launchd.rs:1-2`). There is also handling of loginwindow shutdown (`platform/macos_shutdown.rs:1-2`) and a signed `Herdr Core.app` bundle (`platform/macos_bundle.rs:1`).
- Linux: it uses a systemd user service and linger (`platform/systemd.rs:1-4`, `docs/machines.md`).
- Windows: it uses ConPTY, job objects and an estimate of the foreground process (`platform/windows_foreground.rs:1-3`).
- Code per OS is kept only in `platform/` (rule "Gate per OS" in `herdr-core/AGENTS.md`). This is the same as krill's "platform isolation" rule.

### 4.4 Updates
- **herdr 1**: it fetches the manifest with a `curl` subprocess. In the background it only shows a notice (`src/update.rs:1-7`). It passes PTY fds with `--handoff`.
- **herdr-core**: it checks the manifest at `releases.herdr.dev` and SHA-256, using the external commands curl, shasum and tar. The reason is "no HTTP or crypto code in hc for something run this rarely" (`releases.rs:1-4`). An update restarts only the core, and the holder keeps the terminals.
- The manifest has no separate signature. On macOS the Apple team ID of the bundle is checked with codesign. Windows signing is conditional (section "Updates and signing" of `docs/security.md`).
- Only an intended restart does a handoff; SIGTERM does not (`restart.rs:1`).

---

## 5. Memory and performance, dependencies, license

### 5.1 Evidence for the memory design (herdr-core)

| Item | Value/choice | Evidence |
|---|---|---|
| Async runtime of the core | tokio current_thread | `server.rs:88` |
| Core screen history per terminal | Limit of 5MB by default (setting `history_mb`) | `config.rs:75-77` |
| Holder tail per terminal | Fixed at 1MB | `holder.rs:17` |
| Holder threads per terminal | 3 (input, pump, reap) | `holder.rs:394-423` |
| Viewer stream | credit 256KiB, repaint beyond 4MiB | `wire.rs:28-30` |
| Frame payload limit | 16MiB | `wire.rs:8` |
| Remote mirror limit | 1024 terminals, 4MiB in total | `remote.rs:704-709` |
| Plain event queue | 1024 | `events.rs:14` |
| CSI/string parser limit | 64B / 512B | `relay.rs:24-25` |
| Network | Not started unless joined | `network/supervisor.rs:97-101` |
| Release profile | fat LTO, codegen-units 1, strip | `herdr-core/Cargo.toml` |

- There are 2 resident processes by default (core + holder), and during an update the previous holder remains. A GUI such as herdr-app is separate.
- In the worst case about 6MB of buffers are taken per terminal (5MB screen + 1MB tail) (assumption: the real RSS depends on how ghostty allocates pages).
- An inefficiency that stood out: `Core::settings()` reads config.toml from disk again on every call. `history_bytes()` takes this path too (`runtime.rs:268-276`).
- herdr 1 requires a rule on "multiplicative performance paths" (bytes, events, renders × pane × client) and a benchmark of 1 pane against 15 panes (section "Multiplicative performance paths" of `herdr/AGENTS.md`). The CHANGELOG has several entries on saving memory too (`herdr/CHANGELOG.md:48`, `:198`). The server renders for each client, so its resident cost is larger by structure (assumption).
- **No measured values**: neither repository has RSS measurements. hc and herdr are not installed on the device used for the analysis and the ghostty submodule is empty, so nothing was built or measured directly.

### 5.2 Dependencies
- The Cargo.lock of herdr-core has 436 packages. iroh, noq (QUIC), aws-lc-rs, rustls and hyper account for most of them (`crates/herdr-core/Cargo.toml:13-31`).
- herdr 1 has 297.
- The build **needs Zig 0.16** (libghostty-vt).

### 5.3 License and reuse
- herdr, herdr-core and herdr-app are all **Apache-2.0** (`LICENSE`, the license field in `Cargo.toml`). The code can be copied or modified. The conditions are including a copy of the LICENSE, keeping the NOTICE and marking changes in modified files (Apache 2.0 section 4).
- libghostty-vt (Ghostty) is **MIT** (`ghostty/LICENSE`). portable-pty is MIT.
- The allow list in herdr-core's deny.toml is Apache-2.0, LLVM-exception, BSD-2/3, ISC, MIT, Unicode-3.0, Unlicense and Zlib, with **CDLA-Permissive-2.0** (Mozilla CA data, webpki-roots) as an exception (`herdr-core/deny.toml`). If krill takes in the iroh and rustls family, the user has to be asked first whether this license (and the licenses of the aws-lc family) is on krill's allow list (rule in CLAUDE.md).
- Practical limits: herdr-core code uses `expect`, `unwrap_or_else`, `unsafe impl Send` and index access (for example `runtime.rs:300`, `viewers.rs:462`, `ghostty-vt/src/lib.rs:322`). It therefore does not pass krill's lint as is (no unwrap, expect or indexing; unsafe must be reported to the user). **Porting the design and rewriting it to krill's rules, not copying it as is**, is realistic.

---

## 6. Conclusion: what krill should do

### 6.1 To take or adapt
1. **Separate holder**: make the PTY owner a small process apart from the daemon. Terminals then survive a daemon upgrade or crash. krill's "cleaning up daemons of the previous generation" fits herdr-core's DRAIN (the previous holder ends when its last terminal ends). The holder is a resident process too, though. The user has to judge whether it conflicts with krill's rule "no resident helper processes" (6.3 below).
2. **Wire design**: a JSON-RPC line mode and a frame mode with a 9-byte header, credit per channel, repaint when behind, and JSON for the CLOSE reason. It is suitable as a draft of krill's protocol crate. The compatibility discipline, such as "API only grows" and the test against the released schema, is worth taking too.
3. **The leader size model with SIZE_CONTROL and AUTOMATIC_INPUT**: it directly supports krill's settled decision on "shrinking to phone size and Restore".
4. **Raw byte relay**: have the viewer receive raw bytes and parse them itself. It matches krill's principle that the daemon does not draw. The daemon has a screen for read, wait, judging state and the first paint.
5. **libghostty-vt**: it is MIT and has OSC 7501, snapshot encode and decode, key and mouse encoders and scrollback limited by bytes. The daemon and the desktop client can use the same parser. It does bring in the Zig toolchain and FFI unsafe.
6. **Opaque documents** (`doc.get/set` with version CAS): a way for the daemon to keep presentation state such as layouts without interpreting it. It is a storage method that fits krill's rule "shared runtime facts in the daemon, presentation in the client".
7. **Devices for agents working together**: the input queue, draft wait (protecting human input), parent notes, the turn counter and `--keep` recovery are worth studying for krill's orchestration design.
8. **Remote access**: tunneling the same protocol over SSH stdio is the cheapest and simplest way. The iroh-based E2EE membership chain is a reference implementation for krill's "direct connection + E2EE" direction.

### 6.2 To avoid
- herdr 1's **server-side ratatui rendering and frame diffs per client**: it goes against krill's principle ("the daemon does not draw"), and resident memory and CPU grow with the number of clients.
- herdr 1's way of **judging state only by screen regex manifests**: it has to be fixed whenever an agent UI changes and depends on a remote catalog. The evidence is that herdr-core dropped it on purpose (`AGENTS.md:34`).
- Do not copy the **missing signature** of the update manifest (only SHA-256 is checked).
- Do not copy the **plaintext storage** of the state directory (secrets can remain in screen snapshots).
- Putting the bundle of iroh and aws-lc dependencies (assumed to be about 140 more packages) into the default build. If it is used, consider separating it as a feature.

### 6.3 Questions that need a decision from the user
1. **A resident holder and krill's rules**: should there be a holder? Sessions survive, but there is one more resident process. If so, it has to be decided whether to allow it on the condition that it "ends when there are no terminals".
2. **How to judge agent state**: whether to use only OSC 7501, or to keep hooks and screen inference as support like herdr 1. It could not be confirmed whether Claude Code or Codex emits OSC 7501 by default (assumption: it probably has to be emitted through hooks).
3. **Data source of the mobile Chat UI**: neither repository gives structured conversation data. All there is are `terminal.read`, stitched text and the `transcript_path` that herdr 1 receives through hooks. krill needs separate parsing of transcript files (ai layer).
4. **Adopting libghostty-vt**: whether to accept the Zig build dependency and FFI unsafe (with the duty to report where it is used) or go with a pure Rust parser.
5. **Extending the license allow list**: if the iroh and rustls family is taken in, whether to accept licenses outside krill's allow list such as CDLA-Permissive-2.0.
6. **Whether to port code directly**: it is legally possible under Apache-2.0. Many parts do not fit krill's lint, so it has to be decided whether to write new code from the design alone or adapt the code with a NOTICE.
7. **Measuring**: whether, before deciding, to build or install hc in an isolated session (`HC_SESSION`, scratch XDG) and measure core and holder RSS with 1 and 15 terminals. It was not measured this time.

## Main files checked

Paths are relative to the root of this repository.

- `docs/references/herdr-core/AGENTS.md`, `README.md`, `schema/README.md`, `docs/security.md`, `docs/machines.md`, `deny.toml`
- `docs/references/herdr-core/crates/herdr-core/src/{holder.rs,holder_proto.rs,runtime.rs,runtime/holders.rs,server.rs,wire.rs,viewers.rs,relay.rs,config.rs,status.rs,notes.rs,input.rs,resume.rs,network.rs,network/net.rs,network/chain.rs,network/supervisor.rs,releases.rs,platform/*.rs}`
- `docs/references/herdr-core/crates/ghostty-vt/{build.rs,src/lib.rs}`
- `docs/references/herdr/{AGENTS.md,Cargo.toml,vendor/*.patches.md}`
- `docs/references/herdr/src/{server/headless.rs,client/mod.rs,protocol/wire.rs,protocol/endpoint.rs,detect/mod.rs,detect/manifests/claude.toml,integration/assets/claude/,server/handoff.rs,persist.rs,update.rs,terminal_notify.rs,pty/actor/unix.rs}`
- `docs/references/herdr/docs/next/website/src/content/docs/{concepts,session-state,plugins}.mdx`
- `docs/references/herdr-app/src/hc.rs`, `src/mirror_sync.rs`
- `docs/references/ghostty/src/terminal/osc/parsers/program_status.zig`
