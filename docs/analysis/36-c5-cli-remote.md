# C5 krill command and skill (other devices) check results

- Date: 2026-12-20
- Design: [2026-12-20-krill-cli-remote-design.md](../superpowers/specs/2026-12-20-krill-cli-remote-design.md)
- Plan: [2026-12-20-krill-cli-remote.md](../superpowers/plans/2026-12-20-krill-cli-remote.md)
- Branch: `c5-cli-remote`
- Status: installed and checked on the remote Mac and the Windows host

## What was built

- **Install**: pressing **Install krill command** in a device row in settings gives one line for macOS and one for Windows. Running it in a terminal on that device installs the command and four skills.
- **Access**: 47803 is opened only when there is a registration or a live code, and published to the tailnet on 47844 with `tailscale serve`.
- **Permissions**: lookups, tickets and messages work on every device; starting agents and terminals only on its own device. A switch in settings lifts this. Browser commands do not work.
- **Update**: if the version on the local Mac differs, it says so on standard error, and `krill update` switches to it.

## Found and fixed while building

- Every app start deleted all registrations. While the connection list was still empty, they were taken for "devices deleted from krill". It now goes by the stored devices.
- If krill started before Tailscale, registered devices could not connect. It now tries again every 30 seconds.
- Removing the last device closed the port, so that device thought the local Mac was off. The message now mentions that it may have been removed.

## Fixed in review

- With the local Mac asleep, lookup and ticket commands said only that there was no answer within 10 seconds, because they gave up before the connection limit in Node.
- With the default execution policy on Windows, `krill.ps1` does not run even after installation. It is now checked before installing, with instructions for allowing it. It does not change the policy for you.
- `krill update` rewrote even an executable that was open and could fail in Git Bash. If the contents are the same, it is left alone.

## Fixed on real devices

- In a PowerShell window the error text was not shown and only the exit code remained. The executable now takes the standard error of Orca, which is a windowed program, and prints it again. The install script does the same. cmd and Git Bash showed it from the start.

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` items | Passed. After merging main: protocol 42, cli 211, orca-client 169, server 471, web 365, desktop 97, browser 50, daemon 129. The 2 Windows-only cli tests are skipped on the Mac |
| App build and signature check | Passed |
| Running from the install script on, with a temporary server and temporary home (path with Korean and spaces) | Passed. Lookups, `update`, refusal to run on the local Mac and permission after turning on the switch were confirmed, and the real home did not change. The certificate and Tailscale were fakes |
| Connecting to an address that does not answer | Passed. After 10.7 seconds it says to check the local Mac |
| Settings screen (install command, registration time, switch, removal, reinstall) | Passed. Checked by pressing them in the installed app |
| Remote Mac | Passed. Install, lookups, its own terminals, exchanging messages with a session on the local Mac, refusal to start agents or terminals on the local Mac, permission after turning on the switch, refusal after turning it off, refusal after removal, reinstall |
| Windows host | Passed. Korean output and exit codes in PowerShell, cmd and Git Bash; Korean messages in PowerShell and Git Bash (standard input, a `/tmp` file) and refusal of terminals on the local Mac |
| `krill update` | Passed. After the app was replaced, both devices showed the notice and changed to the new version |
| Check with real Claude | Passed. A new session on the remote Mac picked `krill-workspaces` and `krill-terminals`. It did not open a terminal because the request came from another agent |
| Windows with a restrictive execution policy | Not confirmed on a real device (the Windows host is already `RemoteSigned`). It is simulated in Windows CI |
| Check with real Codex | Not yet (usage limit, after December 22 08:13) |

## Fixed later

- Tailscale is asked again every time an install command is made. If it is off, the reason is given; if the device name changed, it opens again with the new address.
- If another program uses 47803, settings show that reason.
- 47803 was added to the krill ports that the krill browser blocks.
- `krill.cmd` runs and exits on one line, so the exit code is kept even if an update replaces the file.
- If the receiver of a command's output closes first (`| head`), it finishes its work without a flood of errors.
- The Windows install tests run with Electron, a windowed program like Orca.

## Remaining

- A device installed before its device name changed uses the old address, so it has to be installed again.
