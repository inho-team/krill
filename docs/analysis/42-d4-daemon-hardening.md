# D4 more reliable krill daemon install and update results

Checked on 2026-12-20 on the Windows host in real use. The plan is the [D4 plan](../superpowers/plans/2026-12-20-krill-daemon-d4.md), and the previous stage is [34-d3-daemon-install.md](34-d3-daemon-install.md).

## What changed

| Before | Now |
| --- | --- |
| An old krill app could change the daemon to an older version | The number in the first line of the daemon file (time of the last commit that changed the bundled sources) tells which is newer. The daemon rejects a file with a smaller number or none with 412, and the app says that the app is the older side |
| When an update failed, there was no way to know why | The server reports distinct reasons and the screen shows them as text |
| Even after reinstalling, the launcher ran old code until the next login | The launcher is replaced right away too. If that fails, it goes back to the previous launcher, daemon and scheduled task |
| Several processes could edit `current.json` at once, and if it was corrupted neither install nor uninstall worked | It is edited only under a lock. If corrupted, it continues with the values reported by the running launcher |
| The pipe name could be guessed from the folder path | A random value kept in this user's install folder (`launcher.id`) is mixed in (Windows) |
| If the scheduled task lookup failed, it was treated as missing | It is treated as missing only if it is not in the full list either. If this cannot be confirmed, it stops without changing anything |
| After the launcher disappeared, a daemon that would not close could remain | If it does not close within 9 seconds, it ends itself |
| `daemon.log` contained the path of the user folder | It is written as `~` |

## Confirmed on the Windows host

One daemon terminal printed a number every 50ms, and with it left running, the install command was run seven times against the real daemon. The same shell carried on to the end, and none of the 4,952 numbers was missing.

| Check | Result | Time output paused |
| --- | --- | --- |
| Installing a bundle that does not start while D3 is running | Ended with an error (11 seconds) and returned to the D3 daemon, runtime and scheduled task. No `launcher.id` was left either | 3.5 s |
| D3 → D4 | 8 seconds. The launcher PID changed, and one launcher and one daemon run from the new runtime | 3.1 s |
| Installing the same bundle again | 3 seconds. The launcher and daemon PIDs are unchanged | None |
| D4 → D4 with a bundle where only the launcher changed | 9 seconds. The launcher changed and one of each runs | 2.9 s |
| Sending a D3 file without a number remotely | 412. The daemon and `current.json` are unchanged | None |
| Installing a bundle that does not start while D4 is running | Ended with an error (9 seconds) and returned to the previous daemon, runtime and scheduled task | 3.3 s |
| A bundle that leaves an error stack and dies while starting | Returned to the previous version. `C:\…`, JSON and `file:///` paths in the log all became `~`, and there is no user name | Not measured |
| Finishing with the real D4 | 6 seconds | 1.4 s |

The review found, and we fixed, that if the install command was killed during a reinstall, the daemon stayed off even after a reboot. During the replacement, a `replacing` time is now also written to `current.json`, and a new launcher treats one older than 2 minutes as interrupted and starts the daemon again. Pressing Ctrl+C no longer stops the replacement before it is complete. It was checked again with the fixed bundle.

| Check | Result | Time output paused |
| --- | --- | --- |
| Killing the install command right after the daemon was stopped | Without any action, the scheduled task started the previous daemon again with the new launcher. Same shell, no number missing | 139 s |
| Then installing the fixed D4 | 6 seconds | 0.9 s |

The number of registrations, the `tailscale serve` configuration and the number of scheduled tasks are the same as before. The krill server also reattached by itself.

The host holds the terminals, so installing does not replace it. During the check the host from the previous runtime kept running, and its folder was only renamed to `.old`. It is deleted at the next install after the host ends.

## Confirmed only with automated tests

A real `uninstall` was not done on the Windows host. The following were also confirmed only with automated tests.

- Installing and uninstalling when the scheduled task cannot be queried
- Installing and uninstalling when `current.json` is corrupted
- A daemon that does not close after the launcher is killed

## Remaining

- When upgrading from D3, if it is killed in the short moment between recording the stop and pointing the scheduled task at the new launcher, the remaining D3 launcher does not know `replacing` and does not start the daemon again. Running the install command again fixes it.
- The pipe name can no longer be guessed from the folder alone, but this does not stop another user on the same PC from seeing the name in the pipe list and taking it first after a reboot.
- A daemon whose process is completely frozen, with timers not running, cannot end itself. The launcher does not end it instead, to avoid killing another process based only on a PID. It has to be ended in Task Manager.
- Installing a D3 bundle on a PC running D4 fails because it does not know the new pipe name. To go back to D3, uninstall with the D4 bundle first.
- The update button still replaces only the daemon files. For a version where Node, the host or the launcher changed, run the install command again.
