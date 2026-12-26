# D3 krill daemon install and update check results

- Date: 2026-12-20
- Design: [Windows terminal daemon design](../superpowers/specs/2026-12-19-krill-daemon-design.md), plan: [D3 plan](../superpowers/plans/2026-12-19-krill-daemon-d3.md), previous stage: [D2 results](30-d2-daemon-link.md)
- Environment: the Windows 11 host (Smart App Control on, non-administrator account), signed host from orca 1.4.314, Node 24.24.0, a test krill server on the local Mac

## What was built

- **Install:** unpack the bundle (`krill-daemon-win-x64.zip`, 35MB) and run `.\node.exe daemon.mjs install`. It registers a scheduled task that starts at login and starts it right away. Administrator rights are not needed. `status` shows the state and `uninstall` removes it.
- **launcher:** starts and watches the daemon. If the daemon dies it starts it again; if a new version does not come up within 30 seconds or dies within 30 seconds of coming up, it goes back to the previous version. If the launcher dies, the scheduled task starts it again within 1 minute.
- **Update:** the krill app contains the daemon files (0.7MB). If the connected daemon differs from them, an "Update daemon" button appears in Settings → Daemons · remote. It works only in the local window.

## Confirmed on the Windows host

Only a test worktree and test terminals were used.

| Check | Result |
| --- | --- |
| Install from the bundle | Passed. 8 seconds. Previously saved registrations are kept |
| **Update with terminals open (completion criterion)** | Passed. Done 3.5 seconds after pressing the button, including 2 seconds of watching that the new version does not die right away. Output paused for 1.1 seconds. None of the numbers printed every 10ms was lost, and `claude` kept running as the same process |
| Sending a version that exits as soon as it starts | Passed. Back on the previous version in 3.8 seconds, with the failure shown on screen |
| Sending a version that dies 1.2 seconds after connecting | Passed. Back on the previous version in 3.2–4.9 seconds, with the failure reported. No number was lost even though the connection dropped twice |
| Sending a version that starts and hangs | Passed. Back after 49.5 seconds. The screen is disconnected meanwhile but the shells keep running |
| Killing the daemon | Passed. It accepted connections again after 2 seconds |
| Killing the launcher | Passed. The scheduled task started it again after 34 seconds |
| Reinstalling while running | Passed. 4.3 seconds. Two terminals carried on |
| Removing with terminals open | Refused, reporting how many |
| Removing | Passed. No process or install folder remained. Only the `krill-daemon` scheduled task and only the 47810 entry of Tailscale serve were removed |
| Installing again after removal | Passed. The local Mac connects without registering again |
| Installing in a folder with Korean, spaces and `&` | Passed. Install in 8.4 seconds, Korean input and output in a terminal, update rollback, recovery after killing the launcher (54 seconds) and removal all worked |
| Visible windows | None |
| Memory without terminals | launcher 38MB, daemon 56MB, host 7MB, conhost 8MB |

If a new version dies more than 2 seconds after attaching, the screen has already reported success. Within 30 seconds the launcher still goes back to the previous version, and the update button appears on screen again.

## What to check when the user reboots

No reboot or logout was done. Check these after the next reboot and login.

1. Whether `.\node.exe daemon.mjs status` says "켜져 있다" ("running") within about a minute
2. Whether krill on the local Mac reattaches by itself
3. Whether terminals from before the reboot appear as ended records

## Remaining

- The update button replaces only the daemon files. For a version where Node, the host or the launcher changed, run the install command again on the Windows host.
- Reinstalling while running replaces the daemon and host files right away, but the running launcher keeps its old code until the next login. → Solved in D4 ([42-d4-daemon-hardening.md](42-d4-daemon-hardening.md)).
- Versions are only compared as "different", without telling which is newer. If the krill app is older than the daemon, the button changes the daemon to the older version. The text therefore says "the version in this app", not "a new version". → D4 tells which is newer ([42-d4-daemon-hardening.md](42-d4-daemon-hardening.md)).
- After switching to Node 24.24.0, the whole D1 check bundle was run again on the Windows host and passed.
