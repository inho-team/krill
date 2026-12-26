# Analysis documents

See also the [survey of Orca settings and the current porting status](orca-settings/README.md).

These documents analyze the user's design mockup and the reference repositories, written before redesigning krill from scratch (2026-12-18).

## Evidence rules

- Reference repositories are cloned into `docs/references/` and not committed (`.gitignore`). Documents cite `path:line` at the pinned commits below.
- Anything not confirmed in a repository is marked `(assumption)`.
- Documents do not contain absolute `/Users/` paths. The home folder is written as `~`.

## Documents

| Document | Contents |
| --- | --- |
| [01-design-mockup.md](01-design-mockup.md) | Specification of the 29 screens in the user's mockup "krill ADE layout improvements" (tokens, px, text and states per screen, open questions) |
| [02-orca-architecture.md](02-orca-architecture.md) | orca architecture and 10 features to bring over (git, browser, bot, cli, orchestration, browser use, computer use, agent usage, cli update, caffeinate) |
| [03-orca-ux.md](03-orca-ux.md) | orca UI and UX (shell structure, status glyphs, chat cover, palette, review flow, mobile) |
| [04-herdr-core.md](04-herdr-core.md) | herdr and herdr-core (holder separation, frame protocol, leader size model, OSC 7501) |
| [05-herdr-app-design.md](05-herdr-app-design.md) | herdr-app visual design (token formulas, layout numbers) |
| [06-t3code.md](06-t3code.md) | t3code (structured agent protocol, TurnItem, Chat UI) |
| [07-ghostty.md](07-ghostty.md) | ghostty and libghostty-vt (candidate engine for the daemon's screen state) |
| [08-ego-lite.md](08-ego-lite.md) | ego-lite (browser use design for agents) |
| [09-desktop-stack-spike.md](09-desktop-stack-spike.md) | Tauri 2 versus Electron, measured (same mockup screen) |
| [10-b0-orca-connection.md](10-b0-orca-connection.md) | B0 orca connection results (measured on the local Mac and the remote Mac; settles design 5.1, 5.3 and 6.4) |
| [11-b1a-desktop-terminal.md](11-b1a-desktop-terminal.md) | B1a desktop terminal real-use check (conformance on three devices, mockup comparison, memory) |
| [12-b1b-agent-tab.md](12-b1b-agent-tab.md) | B1b agent tab real-use check (conformance and e2e, mockup comparison, approval path not confirmed) |
| [13-b1c-mobile-remote.md](13-b1c-mobile-remote.md) | B1c check of mobile, remote access and phone-size terminals (e2e on three devices, real Tailscale, how to connect a phone) |
| [14-b2-git-files.md](14-b2-git-files.md) | B2 check of the Git and Files panels (conformance and e2e on three devices, actions orca lacks, mockup comparison) |
| [15-b3-settings.md](15-b3-settings.md) | B3 check of all settings (usage conformance, e2e on three devices, mockup elements left out) |
| [16-b4-teams.md](16-b4-teams.md) | B4 check of teams and Needs you (real e2e with member sessions, what measurements led us to fix) |
| [17-b5-pwa.md](17-b5-pwa.md) | B5 PWA check (service worker cache scope, offline screen, confirmed with emulation over real Tailscale) |
| [17-b6-tickets.md](17-b6-tickets.md) | B6 check of tickets and the kanban board (real e2e of assigning work to a member, mockup elements left out) |
| [18-b7-workflows.md](18-b7-workflows.md) | B7 workflow check (editor and runner, real e2e of an agent step, final review changes) |
| [19-b8-web-push.md](19-b8-web-push.md) | B8 web push check (own VAPID and aes128gcm implementation, real delivery to an Android emulator, notifier) |
| [20-b9-windows-desktop.md](20-b9-windows-desktop.md) | B9 Windows desktop check (remote window to krill on the local Mac, Windows tests and installer in CI) |
| [21-c1-cli-tickets.md](21-c1-cli-tickets.md) | C1 check of the krill command and skill (tickets) (confirmed with real Claude; Codex not confirmed because of its usage limit) |
| [22-b10-cloudflare.md](22-b10-cloudflare.md) | B10 check of publishing through Cloudflare (dedicated port guarded by Access JWT, cloudflared, settings section) |
| [23-c2-cli-lookup.md](23-c2-cli-lookup.md) | C2 check of the krill command and skill (looking up devices, worktrees and sessions) |
| [24-d0-windows-daemon.md](24-d0-windows-daemon.md) | D0 Windows terminal daemon trial (gate results, signing and startup conditions, survey of other ADEs) |
| [25-d1-daemon.md](25-d1-daemon.md) | D1 check of the daemon session engine (reattach and history, confirmed on the Windows host, cursor query replies) |
| [26-browser-probe.md](26-browser-probe.md) | krill browser stage 0 trial (hidden pages, reading pages, part of sign-in, cookie encryption) |
| [27-browser-tabs.md](27-browser-tabs.md) | krill browser stage 1 (my tabs, isolated spaces, lifetime, memory) |
| [28-c3-cli-messages.md](28-c3-cli-messages.md) | C3 check of the krill command and skill (starting chats, messages) |
| [29-browser-agent.md](29-browser-agent.md) | krill browser stage 2 (reading and control by agents) results: `krill browser`, two Claude sessions at once, limits |
| [30-d2-daemon-link.md](30-d2-daemon-link.md) | D2 check of the remote link to the krill daemon (confirmed on the Windows host, input latency, shared use, reattach) |
| [31-emulator.md](31-emulator.md) | Check of the simulator and emulator pane (real e2e, local and remote measurements, phone keyboard, what measurements led us to fix) |
| [32-c4-cli-terminals.md](32-c4-cli-terminals.md) | C4 check of the krill command and skill (terminals) |
| [33-browser-control.md](33-browser-control.md) | krill browser stage 3 (control and sign-in) results: taking over and handing back, approval, sharing and saving sign-ins, limits |
| [34-d3-daemon-install.md](34-d3-daemon-install.md) | D3 check of krill daemon install, autostart and update (updating with terminals open, rollback, forced stop, removal) |
| [35-browser-phone.md](35-browser-phone.md) | krill browser stage 4 (phone and Needs you) results: screen streaming, phone control, notifications, Korean input on iOS, limits |
| [36-c5-cli-remote.md](36-c5-cli-remote.md) | C5 check of the krill command and skill (other devices) |
| [37-agent-status.md](37-agent-status.md) | Check of agent status signals in daemon terminals (passes through ConPTY, real Claude Code and Codex) |
| [37-browser-teams.md](37-browser-teams.md) | krill browser stage 5 (members and tickets) results: opening a space from a ticket, news of a hand-back, sending page elements, limits |
| [38-c7-cli-tasks.md](38-c7-cli-tasks.md) | C7 krill command and skill (handing over tasks) results |
| [39-c8-chat-visuals.md](39-c8-chat-visuals.md) | C8 chat visuals and Markdown results |
| [40-c10-cli-computer.md](40-c10-cli-computer.md) | C10 computer control (`krill computer`) results |
| [38-s1-screen.md](38-s1-screen.md) | S1 check of the macOS screen module (remote desktop): speed, input, slow networks, monitor off, permissions, limits |
| [39-remote-parity-r1.md](39-remote-parity-r1.md) | Remote parity R1 check: tablet drawer layout, files, all of Git and splits on the phone, Korean input in the iOS terminal, limits |
| [40-s2-screen.md](40-s2-screen.md) | S2 screen tab (remote desktop) check: speed, shortcuts, Korean/English switching, drops and recovery, viewing together with a phone, limits |
| [41-cloudflare-real.md](41-cloudflare-real.md) | B10 results with a real Cloudflare account, plus how to redo it without MCP and the order for undoing it |
| [41-remote-parity-r2.md](41-remote-parity-r2.md) | Remote parity R2: managing devices and access on phones and tablets, PIN and Face ID or fingerprint lock, simulator check, limits |
| [42-d4-daemon-hardening.md](42-d4-daemon-hardening.md) | D4 more reliable krill daemon install and update (version ordering, reinstall that also replaces the launcher, rollback): results on the Windows host and limits |
| [43-m1-agent-answers.md](43-m1-agent-answers.md) | M1 answering agent questions and the message queue: conformance, two screens, Android results and limits |
| [44-m2-worktrees.md](44-m2-worktrees.md) | M2 creating and deleting worktrees: conformance and real flow on three devices, checking what would be lost, orca behavior to know and limits |
| [45-m3-review-pr.md](45-m3-review-pr.md) | M3 review and PR: from notes to passing CI on real GitHub, phone check, orca behavior to know and limits |
| [46-m4-edit-conflicts.md](46-m4-edit-conflicts.md) | M4 editing files and resolving conflicts: real conflicts on three devices, memory, orca behavior to know and limits |
| [47-orca-settings.md](47-orca-settings.md) | Compares the 23 settings pages in Orca and lists what was added to Pitter and where it applies. |
| [47-orca-terminal-chat.md](47-orca-terminal-chat.md) | Compares terminals and chat in Orca and sets the porting order and verification criteria for Pitter. |
| [49-video-engine.md](49-video-engine.md) | Video engine: what was brought over, `pitter video`, the screens and workflow nodes, what was confirmed in the real app and the installed build, things to know |
| [49-t0-trading-probe.md](49-t0-trading-probe.md) | T0 throwaway trial for the trading engine (measured chart libraries, engine link, document survey of 2 brokers and 6 exchanges, proposal for the first connector) |
| [50-omt-pstack-work-methods.md](50-omt-pstack-work-methods.md) | How oh my teams 4.0.0 and pstack 0.15.51 handle work: worktree stages, 5 work types and required evidence, what was adopted and what was not |
| [51-o1-task-stop.md](51-o1-task-stop.md) | O1 stopping, closing, reassigning and setting the effort of handed-over tasks: how orca behaves on stop, real checks on two devices, checks not done |
| [52-orca-browser-device-terminal.md](52-orca-browser-device-terminal.md) | Results of porting the browser, emulator and terminal tabs from Orca: what moved, what differs, what was not confirmed |
| [53-connections-ssh.md](53-connections-ssh.md) | Connections C1: saved servers and SSH terminals. What works on the computer and the phone, simulator and emulator checks, things to know, checks not done |
| [54-connections-sftp.md](54-connections-sftp.md) | Connections C2: files on saved servers (SFTP). What works on the computer and the phone, simulator and emulator checks, memory, checks not done |
| [55-design-check.md](55-design-check.md) | UI check U1: `pitter design check` and its skill. Table comparing errors on real screens, what the comparison led us to fix, known limits |
| [56-cli-parity-capture.md](56-cli-parity-capture.md) | CLI parity table (P0) and screen capture (P1): how many features have a command, the screens and menus that `pitter capture` reads, what the manual can use, and the limits |

## Pinned commits

| Repository | Commit |
| --- | --- |
| stablyai/orca | `2bff2a6317e7cfbd7edc011fe96d4649975b696e` |
| herdrdev/herdr | `fc0f99a5c54e40e60270c4f91c20ebaef03bb924` |
| herdrdev/herdr-core | `87897769d249586853732804463d7932d8b5fcde` |
| herdrdev/herdr-app | `11ca88ff7f968cf7bb6503b9707893ebb7b53bef` |
| pingdotgg/t3code | `c567c1a07ceb251df0e25771e37c368a9544e69a` |
| ghostty-org/ghostty | `2b913a8b7ff2c81b557519511e8b2549bc4b0092` |
| citrolabs/ego-lite | `aa6659cf86bb3e0e16625baa1d5785bbad0e38f5` |
