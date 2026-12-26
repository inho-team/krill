# krill design (restart edition, draft)

- Date: 2026-12-18
- Status: draft (not yet approved by the user)
- Sources: [docs/analysis/](../../analysis/README.md), especially 01 (mockup spec), 02 and 03 (orca), 06 (t3code), 09 (desktop stack measurements)

## 1. Intent

krill is an ADE (Agent Development Environment) for one person. The actual work (terminals, agents, worktrees) is done by the **orca app as a tool**, which you keep running on each device as usual. krill is the layer that **brings those orcas together on one screen and opens them up so you can reach them from anywhere (including a phone browser)**. Later it adds concepts orca does not have (teams and members, tickets, workflows) on top.

The previous krill built its own daemon, PTY and agent engine in Rust, and its desktop GUI (gpui) could not reproduce the user's mockup. This time the engine is left to orca, and the screens are built with the same web technology (React) as the mockup.

## 2. Goals, non-goals, anti-goals

**Goals**
- Reproduce the user's mockup ("krill ADE layout improvements", [01-design-mockup.md](../../analysis/01-design-mockup.md)) exactly on desktop and mobile.
- Work with orca on several devices from one screen ("this computer + remote" in the mockup's status bar).
- Connect from outside with a phone browser, through Tailscale or a Cloudflare domain.
- Control every feature of krill on the local Mac from a phone or tablet. Do not build reduced screens. The only difference is that the actual work runs on the local Mac and the connected devices (user decision 2026-12-20, [remote parity design](2026-12-20-krill-remote-parity-design.md)).
- Build in bundles. Install and use each bundle for real before deciding on the next one.

**Non-goals**
- krill building its own engine to run terminals, PTYs or agents. orca does that. Windows terminals are an exception (see the [daemon design](2026-12-19-krill-daemon-design.md)). SSH terminals to servers without the orca app are also an exception: the server holds the SSH session itself, and the other server opens the PTY ([connections design](2026-12-25-pitter-connections-design.md), user decision 2026-12-25).
- Running a separate orca daemon (`orca serve`) just for krill. It attaches to the orca app that is already running (user decision).
- A native mobile app. Phones and tablets use a web app (PWA) installed on the home screen (reconfirmed by the user 2026-12-20).
- A Linux desktop app (on hold, as decided before).

**Anti-goals (count as failure even if everything runs)**
- The screens differ from the mockup (layout, sizes, colors, copy, fonts).
- krill breaks silently when orca is updated. If it breaks, it must break immediately and show the cause.
- Someone can get into a terminal without authentication through an address open to the internet.

## 3. Constraints

- One user. The weight we want to cut is resident memory.
- The orca runtime RPC is an internal protocol with no public documentation, and it is updated often (v1.4.214 at the time of analysis). orca is MIT, so reading and reusing the source is fine (keep the notice).
- orca is kept up to date as usual (user decision). krill follows it.
- The krill server runs on the local Mac (user decision). When the local Mac sleeps, the phone cannot connect.
- iPhone web push works only in a web app added to the home screen.

## 4. Approach

### 4.1 Screen and server technology. Decision: the Electron app contains the TypeScript server

| Candidate | Pros | Cons |
|---|---|---|
| gpui (native Rust) + Rust server | Lowest memory (about 57 MB) | Every widget has to be built by hand, and it already failed to reproduce the mockup. The orca protocol has to be rewritten in Rust |
| Tauri + Rust server | 149 MB for 1 window, 4.3 MB bundle | The orca protocol has to be rewritten in Rust (which works against following orca). Writing it in TS means running a separate Node server, so 149 MB + an extra process |
| **Electron + built-in Node server** | Reuses orca's TS client code (pairing, E2EE, RPC) as is. One process is both app and server | 200 MB for 1 window (measured), 253 MB bundle |

The user chose Electron + TypeScript (2026-12-18). Tauri was the first choice. It changed because, with the server on the local Mac and orca code reused, Electron alone is simpler than Tauri + a separate Node and uses similar or less memory (estimate). Next.js is not used (this is a single-screen app built around WebSocket, so SSR and routing bring no benefit and only add resident memory).

### 4.2 How to connect to orca. Decision: direct runtime RPC

| Candidate | Pros | Cons |
|---|---|---|
| **Direct runtime RPC** | Gets the live terminal stream and native chat through the same channel as the orca mobile app | It is an internal protocol, so an orca update can break it |
| CLI calls (`orca terminal read/send`) | The command surface is more stable | Polling makes typing feel slow |

The user chose direct runtime RPC. Section 6.3 covers what to do when it breaks.

### 4.3 How orca runs. Decision: attach to the orca app that is already open

| Candidate | Result |
|---|---|
| **Pair with the orca app runtime** | Sessions opened in the app also show in krill. The device shows only while the app is running |
| Only `orca serve`, as a service | Always on, but the orca app cannot be used |
| Separate profiles for the app and serve | App sessions do not show in krill |

The user chose the first ("I use orca as a tool"). It is the same on every device (the local Mac, the remote Mac, the Windows host).

## 5. Structure

```
[phone browser] ── Tailscale(https) / Cloudflare Tunnel ──┐
                                                       ▼
local Mac: krill desktop (Electron)
  ├ main process: krill server (Node) ── local ──► orca app (local Mac)
  │    web UI files + krill API (WS)  ── E2EE WS ─► orca app (remote Mac)
  │                                    └ E2EE WS ─► orca app (Windows host)
  └ window: opens the same web UI from the local server
```

### 5.1 orca (each device)
- Keep the orca app running as usual. krill does not require a separate daemon.
- Remote devices (the remote Mac, the Windows host): register krill once as a client with the orca app's pairing feature (pairing code or QR, pinned host key). The advertised address is the tailnet address.
- Another device is connected with a code from `orca pair --address <tailnet address> --json` on that device. One offer works for one client only, so get a new one with `--rotate` for each client (confirmed in B1a, [11](../../analysis/11-b1a-desktop-terminal.md), user approval 2026-12-19).
- The local Mac (same device) also connects with the same pairing as remote devices (`orca pair --address 127.0.0.1`). The local runtime socket does not accept streaming methods (confirmed in B0, [10](../../analysis/10-b0-orca-connection.md)).
- When the orca app and krill view the same terminal together, its size follows the orca rule (whoever acted last decides). For phones, see section 6.4.

### 5.2 krill server (local Mac, Node inside the Electron main process)
1. **orca connector:** keeps a connection to each device and reconnects. It takes the TS client code from the orca repository (`src/shared/remote-runtime/` and others, MIT) at a pinned commit. Source and license notices are kept.
2. **Translation:** turns orca RPC into the krill API. The web UI does not know the orca protocol. When orca changes, the connector is the only place to fix.
3. **Web server:** serves the static web UI files and the krill API (WebSocket). It uses a light Node HTTP framework (Hono, for example).
4. **Authentication:** section 6.2.
5. **krill's own state:** one SQLite database. The first bundle stores only connection details and device tokens. Teams, tickets and workflows are added in later bundles.
- Closing the app window leaves the server in the menu bar (tray), still accepting phone connections (my call). Quit from the menu to stop it completely.

### 5.3 Web UI (TypeScript, React, Vite)
- Port the mockup's `Main` (desktop) and `Mobile` components to React + TypeScript. Tokens, sizes and copy follow [01-design-mockup.md](../../analysis/01-design-mockup.md).
- Fonts: bundle the mockup's fonts (Inter, Noto Sans KR, JetBrains Mono, OFL) in the app (user decision). The 700 weight, which the mockup synthesized, is also included as a real font file.
- Languages: support both Korean and English (user decision). The mockup copy (English) is the source for the English version, and the Korean version is written new. It can be changed in settings and follows the OS language by default (my call).
- The terminal renderer is xterm.js. The first frame of an orca terminal subscription (`serialized` in `type: 'scrollback'`) is in xterm's serialization format, so it replays as is (confirmed in B0).
- The desktop or mobile layout is chosen by width (same app).

### 5.4 Electron desktop (macOS first)
- The window opens the web UI served by the krill server (same process). The screen code is the same as on the phone.
- Native work: OS notifications, menus and shortcuts, remembering window state, tray.
- Work in tabs inside one window instead of opening several windows (each window uses a lot of memory, [09](../../analysis/09-desktop-stack-spike.md)).

## 6. Core rules

### 6.1 krill API (server ↔ screen)
- krill defines and versions it. orca formats are not passed through as they are.
- Every item says which device (orca) it belongs to.
- Terminals are streams (output, input, size). Agent sessions are split into message, tool call and approval events.
- The screen side holds only presentation state (selection, expansion, theme, language).

### 6.2 Authentication: external access only (user decision)
- The krill window on the local Mac is in the same process, so it needs no authentication.
- Authentication applies only when the server is opened to the outside (phone). A new device registers with a one-time code or QR shown in desktop krill, and the server issues a token per device (httpOnly cookie). Devices are removed in settings.
- The default external path is Tailscale (https through `tailscale serve`). When opening through Cloudflare, put Cloudflare Access in front of the Cloudflare Tunnel.
- External access is turned on and off in settings. While it is off, the server listens on localhost only.

### 6.3 Following orca versions: keep up (user decision)
- orca updates are not blocked.
- The repository records the commit of the orca client code krill took and the last orca version verified. As of B0: clone commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`, verified orca apps 1.4.310 (local Mac) and 1.4.295 (remote Mac), runtime protocol 3.
- The orca version and protocol version are checked on connection. For an unverified version, the screen shows a warning (use is not blocked). An unknown response is never skipped silently: an error shows which method returned what difference.
- Keep conformance tests that attach to a real orca: pairing; terminal create, input, output and resize; agent session list, messages and approvals. The tests attach to the running orca app but create only a test repository, worktree and terminals and delete them at the end, so sessions in real use are not touched (B0 method, user decision 2026-12-19).
- Live terminals are judged the same way as in orca: if there is a `verdict`, anything other than `exited`; if not (1.4.295), anything where `connected` is not `false` (confirmed in B1a, user approval 2026-12-19).
- The conformance tests check the same items with PowerShell on Windows devices (user approval 2026-12-19).
- When krill notices that the version of a connected orca changed, it shows a warning. Running the conformance tests automatically on a version change comes in a bundle after B1 (user decision 2026-12-19).

### 6.4 Phone-size terminals
- Follow the behavior already decided: when a phone views a terminal, shrink it to phone size; on leaving, offer "Keep phone size" or "Restore after N minutes"; show Restore on the desktop.
- orca's `terminal.resizeForClient` (`mobile-fit`/`restore`) shrinks the PTY to phone size and restores it (confirmed in B0). The krill server receives the output for the phone screen through the desktop subscription (JSON) and relays it. Binary output on the phone subscription did not arrive in some conditions (a new terminal with no desktop subscription).
- orca handles phone-size state and input rights per paired device, so all of krill looks like one device. Input can be refused during phone size, so B1 decides the input path. If a phone leaves without restoring, orca did not restore by itself within 75 seconds, so the krill server calls `restore` itself for "Restore after N minutes" (observed in B0).

## 7. Bundles

### B0: connection check (throwaway test)
Take the orca client code and connect from Node to (1) the orca app on the local Mac (local) and (2) the orca app on the remote Mac (paired). Subscribe to a terminal, send input, change the size, subscribe as a phone viewer, and send one native chat message. Use only test worktrees and terminals so that sessions in real use are not touched. The results settle the assumptions in sections 5.1, 5.3 and 6.4.

### B1: terminals and agent sessions (first bundle for real use)
- Server: connect to several orcas, authenticate external access, serve the web UI, stay in the tray.
- Desktop screen: build the header, left panel, tab row and status bar as in the mockup.
  - Left Spaces: device → repository → worktree tree.
  - Left Bots: shows the teams the user created and the bots in them (matching orca's groups and bots). Agent work sessions do not go here. They appear under their worktree in Spaces on the left.
  - Center tabs: terminal tabs (live input and output, split view), agent tabs, and new terminal and new agent in the `+` menu.
  - Agent tab: works with Claude Code and Codex through orca's structured sessions (native chat). Messages, tool calls, approvals (`Allow`/`Deny`, on desktop too). The composer handles send, stop, approvals, model and reasoning effort, permissions, attachments and voice input. A permission shows as changed only after the device accepts it, and full access asks once more. The server holds attachments briefly and uploads them to orca on the device (50MB per file, 20 files, 64MB in total). Files that are not images are added to the text as references. orca on the device that has the session turns voice into text, and dictation is turned on or a model downloaded only when the user chooses to. Each session can switch to its raw terminal.
  - The right panel (Tickets, Files, Git) and the other settings items only have their places reserved, marked "next bundle".
  - Status bar: version, number of connected devices. Usage (C/X/G) and caffeinate are shown if orca provides them, otherwise in the next bundle.
- Mobile screens: session terminal, session agent, session list. Of the bottom tabs, Teams and Tickets come in the next bundle.
- Screens not in the mockup (device registration code and QR, server connection error and retry, orca version warning, empty state with 0 devices, adding and resizing tab splits, narrow windows) are built with the mockup's tokens and shown during the B1 review.
- Switching between Korean and English, mockup fonts.
- Target: macOS desktop. The orcas to connect to are on the local Mac and the remote Mac (macOS) and the Windows host (Windows). Install the krill app on the local Mac; the phone uses the Tailscale address.

### Later bundles (the user sets the order after using B1)
krill desktop for Windows, Git and Files panels, teams and members and Needs you, tickets and kanban, workflows, web push, Cloudflare access, full settings, browser tabs.

- PWA (home screen install, external Tailscale address): after B4 (user decision 2026-12-19, [B5 PWA design](2026-12-19-krill-b5-pwa-design.md), results [17](../../analysis/17-b5-pwa.md)).
- The `krill` command and skills for agents: replace the orca skills step by step. The first piece is tickets (user decision 2026-12-19, [design](2026-12-19-krill-cli-tickets-design.md), results [21](../../analysis/21-c1-cli-tickets.md)). The second is looking up devices, worktrees and sessions ([design](2026-12-19-krill-cli-lookup-design.md), results [23](../../analysis/23-c2-cli-lookup.md)). The third is starting chats and messaging ([design](2026-12-19-krill-cli-messages-design.md), results [28](../../analysis/28-c3-cli-messages.md)). The fourth is terminals ([design](2026-12-19-krill-cli-terminals-design.md), results [32](../../analysis/32-c4-cli-terminals.md)). The fifth is use from other devices ([design](2026-12-20-krill-cli-remote-design.md), results [36](../../analysis/36-c5-cli-remote.md)).
- Simulator and emulator pane: view and control the iOS simulators and Android emulators of orca devices in the center pane (Mac window and phone) (user approval 2026-12-19, [design](2026-12-19-krill-emulator-design.md), results [31](../../analysis/31-emulator.md)).

## 8. Repository layout (proposal)

```
packages/protocol      krill API types (shared by server and screens)
packages/orca-client   orca client (MIT code taken from orca + conformance tests, attribution notice)
packages/server        krill server (web server, authentication, translation, SQLite)
apps/desktop           Electron app (runs the server in main, tray)
apps/web               React web UI (Vite)
docs/                  analysis and design (Korean)
```

They are tied together as a pnpm workspace (my call). Code rules (lint, type check, comment language, check scripts) and the project `CLAUDE.md` are decided and approved separately after B0 and before B1 starts.

## 9. Verification

- Connector: conformance tests against a real orca (section 6.3).
- Screens: capture at the same sizes as the mockup (1440×900, 390×844) and compare side by side with captures of the mockup. For each bundle, use "Easy to get wrong" in section 7.1 of [01-design-mockup.md](../../analysis/01-design-mockup.md) as a checklist.
- Memory: for each bundle, measure the idle footprint of the whole Electron app (main, renderer, GPU).
- Real use: install and use each bundle for real and collect feedback.

## 10. For the user to decide

- The target for krill's resident memory (it can be set after measuring in B0 and B1).

## 11. Left to the builder

- The exact message formats of the krill API, and the details of reconnection and flow control.
- How React state is managed and how components are split.
- How the window size and position are remembered.
