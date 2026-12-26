# D2 krill daemon remote link check results

- Date: 2026-12-19
- Design: [Windows terminal daemon design](../superpowers/specs/2026-12-19-krill-daemon-design.md), plan: [D2 plan](../superpowers/plans/2026-12-19-krill-daemon-d2.md), previous stage: [D1 results](25-d1-daemon.md)
- Environment: the Windows 11 host (Smart App Control on, non-administrator account), signed host from orca 1.4.314, a test krill server on the local Mac. Both devices are on the same tailnet.

## What was built

Terminals run by the krill daemon on the Windows host are shared by the krill window on the local Mac and a phone.

- **Daemon:** accepts connections on `127.0.0.1:47810` and publishes only to the tailnet with `tailscale serve`. The commands are `serve`, `pair` (a one-time code valid for 10 minutes), `clients` and `revoke`. Only hashes of tokens and codes are stored.
- **krill server:** attaches at most one daemon to an orca device already registered. Terminal ids starting with `krill:` go to the daemon and the rest to orca as before. Devices without a daemon behave exactly as before.
- **Screen:** connect with a registration code in Settings → Daemons · remote. krill terminals appear under the worktree together with orca terminals. Ended terminals stay, dimmed, and a notice above the terminal tells you when output is missing or the daemon is disconnected.

## Confirmed on the Windows host

Only a test worktree and test terminals were used.

| Check | Result |
| --- | --- |
| From typing a character to seeing it (medians of two rounds of 20) | krill 14ms, 14ms / orca 86ms, 52ms |
| Creating a new terminal, attaching | About 1.2 seconds (including worktree lookup and shell start), 32ms |
| Shared use and Korean | Passed. Typing on either side appears on both screens |
| Phone size | Passed. While the phone is using it, the phone size is kept even if the desktop resizes, and it returns to the desktop size when the phone leaves |
| Flood of output | Passed. Both screens received 2,019KB each in 4 seconds, and it stopped 52ms after Ctrl+C |
| Killing and restarting the daemon | Passed. It reattached to the same shell by itself. All 200 lines remained, including output from in between |
| Tailnet path cut (47810 entry turned off and on) | Passed. It reports the disconnect within 45 seconds and reattaches by itself when turned on |
| `claude` and `codex` screens | Passed. Not garbled on the desktop or the phone, and no stray characters in the shell after exit. `claude` was viewed up to the screen that asks to trust the folder |
| A registration code already used | Rejected |

`packages/server/test/daemon-e2e.test.ts` repeatedly checks registration, two screens, forced stop and continued use with a real daemon and host on the Mac.

## Found and fixed

- **Desktop characters overlapped while the phone was using the terminal.** The terminal was 48×16 but the desktop drew at its own size. Now, when the size changes, every viewing screen gets a new snapshot and draws at the real size.
- **`claude` was not found.** Its install folder (`.local\bin`) is not in the user PATH, and orca was adding it to terminals itself. krill adds it too.
- **Heavy output was slow.** The host delivers output in pieces of about 60 bytes. Pieces that arrive in one turn are now handled together.
- **If one screen threw while attaching, the whole attach failed (deferred from D1).** This was why main CI failed now and then.

Found in the final review and fixed:

- **On a slow network, heavy output cut even live connections.** The answer to a ping queued behind the backlog took more than 15 seconds. It now disconnects only after 30 consecutive seconds without an answer, and the allowed backlog dropped from 4 MiB to 2 MiB. On a path limited to 200KB/s on the Mac, a flood lasting 55 seconds no longer disconnected (before, it did after about 28 seconds).
- **With a corrupted registration list file, a single connection killed the daemon.** Only that connection is rejected and it is logged.
- **A reattached screen received old output before the snapshot.** If it contained a cursor query, the screen's answer could be typed into the shell. Anything before the first snapshot is discarded.
- **When a resize and an attach overlapped, a screen viewing alone stayed at the old size.** If the size changes within 2 seconds of a snapshot, a new one is fetched.
- **A phone attached one line high made the terminal impossible to open on the desktop too.** The height is now at least 2 lines, and a size that failed is not remembered.
- **A revoked connection could keep sending input if it did not answer the close.** It is cut within 2 seconds.
- **The krill terminal group appeared in the phone's Git list and as a team default space.** Only real worktrees appear.
- **If a lagging screen failed while catching up, the daemon could die.** Only that screen is told that it ended.

## Known and left as is

- If the orca app is off, existing krill terminals can be used but new ones cannot be opened, because orca provides the worktree folder.
- After a reboot the daemon has to be started by hand (D3).
- A PATH changed after the daemon started applies to new terminals only after the daemon restarts.
- If the response to a request to start a shell takes more than 15 seconds, a shell that starts late is missing from the list until the daemon restarts.
- If the daemon connection is removed and connected again with a new code, tabs opened before that accept input but show no output. Closing and reopening the tab fixes it.
- A new terminal opened while a connected daemon is being replaced with another (up to 10 seconds) may open in orca.
- If the daemon loses the terminal host during its first start, a daemon process that never opened its port may remain.

## Not confirmed

- A real iPhone and the iOS simulator. The inside of the simulator cannot be tapped on this Mac, so iPhone 15 in Playwright WebKit was used instead.
- The local Mac actually sleeping and waking. Tests confirmed that a connection that goes quiet is cut and reattached.
- Long sessions while a real agent is working
