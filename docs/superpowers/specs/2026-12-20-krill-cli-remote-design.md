# krill commands and skills, stage 4: use from other devices

- Date: 2026-12-20
- Status: connection method and scope of rights approved (user, 2026-12-20). "My call" below is open to review
- Previous stages: [tickets](2026-12-19-krill-cli-tickets-design.md), [lookup](2026-12-19-krill-cli-lookup-design.md), [sessions and messages](2026-12-19-krill-cli-messages-design.md), [terminals](2026-12-19-krill-cli-terminals-design.md)

## Intent

Agents running on the remote Mac and the Windows host use `krill` commands and skills just as on the local Mac. Today the commands work only inside the local Mac and assume the caller is always the local Mac.

## Approach

| Approach | Verdict |
| --- | --- |
| **A. Connect directly to krill on the local Mac over Tailscale** | Chosen (user). No resident program, and tickets and records are in one place. Cannot be used while the local Mac sleeps |
| B. A resident program on each device relays | Macs also get a program to install and update |
| C. Run the krill app on each device | Tickets and records are split per device |

## Confirmed facts (2026-12-20, test worktree)

| Check | Remote Mac | Windows host |
| --- | --- | --- |
| Running the Orca app as Node | Works (v24.23.0) | Works (v24.23.0). In PowerShell the output shows only when piped |
| Separately installed Node | 22.23.2 (nvm) | 24.19.0 |
| TLS connection to the local Mac's Tailscale https address | Works | Works |
| `~/.local/bin` in the orca terminal's PATH | Yes | Yes |
| Shell | zsh | Windows PowerShell 5.1 |

There is no new program to install. In the shell of a chat Claude on the remote Mac, `~/.local/bin`, the session ID and the https connection all work too.

On the Windows host, Korean output, piping JSON, exit codes, standard input and arguments with special characters were checked in PowerShell 5.1, cmd and Git Bash, and all work with the Orca app. The launcher for PowerShell takes care of two things.

- It temporarily switches `$global:OutputEncoding` to UTF-8 so that Korean standard input does not become `??`. Changing only the variable inside the script has no effect.
- It escapes double quotes and empty arguments in advance so that PowerShell 5.1 does not mangle them.

## Rights

A registered device is tied to itself at registration. The server decides which device it is from the token, so a command cannot fake its device.

| Command | Default | When released in settings |
| --- | --- | --- |
| `host`, `worktree`, `session list`, `show`, `terminal list` | Every device | Every device |
| All of `ticket` | Works | Works |
| `session send`, `wait`, `read` | Every device | Every device |
| `session start` | Own device | Every device |
| `terminal create`, `read`, `send`, `close` | Own device | Every device |
| `browser` | Does not work | Does not work |

- `terminal read` is limited because terminals on other devices may show secrets (my call).
- `session read` is allowed for every device because it is needed to read the answer to what was asked. So conversation content on other devices can be seen.
- An agent on the local Mac that receives a message may run commands as asked. The heading states the sending device and session, as now, so that the text does not look like it was written by the user.
- The stage 3 limits (no typing into the user's terminals or agents' terminals) apply on released devices as well.
- A refusal gives the reason and says "this can be released in krill settings". The skill has the agent tell the user instead of working around it.

## Connection

- A new local port, 47803, is opened, and `tailscale serve` exposes it only to the tailnet as `https://<local Mac>:47844`. It is turned on and off separately from phone access (47843). This port has only command paths and install files, with no screens or screen API.
- It is open only when there is a registered device or a live install code. Without either, it closes and removes only its own `serve` entry.
- Phone tokens, the local command token and other devices' tokens do not work in place of each other. Tokens differ per device, and only their SHA-256 is stored.
- One device has one registration. Reinstalling cuts off the previous token. Deleting a device in krill also deletes its registration.
- After removal, requests are refused from the next one on. A `session wait` already waiting ends there too.
- It is not opened on the Cloudflare address.

## Install

The device row in Settings → Daemon · Remote has **Install command**. Pressing it shows a one-line command for macOS and one for Windows to run on that device. Open a terminal on that device in krill and paste it. The code works once within 5 minutes and is discarded after five wrong attempts. This computer has no such button.

```text
# macOS
curl -fsS https://<local-mac>:47844/install.sh | sh -s -- <code>
# Windows PowerShell
& ([scriptblock]::Create((irm https://<local-mac>:47844/install.ps1))) <code>
```

- The script finds the Orca app, downloads the command bundle and calls `krill install`. TypeScript does the rest (registration, writing files).
- The bundle goes in `~/Library/Application Support/krill-cli` (macOS) or `%LOCALAPPDATA%\krill\cli` (Windows). The connection details go next to it in `connection.json` (0600 on macOS).
- The launcher goes in `~/.local/bin`. On Windows there are three, for PowerShell, cmd and Git Bash.
- The skill notices go in `~/.agents/skills` and are linked into `~/.claude/skills`. On Windows they are copied instead of linked.
- If a file with the same name exists and krill did not make it, nothing is changed and it stops. Registration happens after this check.
- When the app on the local Mac changes, the command says on standard error to run `krill update`. The command does not update itself (my call).

Settings shows the registration date, the last use, the **Allow running on every device** switch (off by default) and **Remove**. This can be changed only in the window on the local Mac.

## What changes to be relative to the calling device

- `worktree current` and the sender of a message are looked up on the calling device.
- `(this computer)` in `host list` and `(me)` in the session list are also relative to the calling device.
- The path with links resolved and "is it inside a hidden worktree" are found by the command, which can see the files, and sent along. The server on the local Mac cannot see files on other devices.
- Windows paths are compared without regard to case or `/` versus `\`.

## Errors

| Situation | What the command says |
| --- | --- |
| The local Mac is asleep or off, or the krill app is off | Cannot connect to krill on the local Mac. Check that the local Mac is awake, krill is running and the registration was not removed (removing the last device closes the door) |
| Registration removed | This device's registration was removed. Install again from krill settings |
| No right | From this device, this works only on the device itself. It can be released in krill settings |
| Browser command | The browser can be used only on the local Mac |
| Wrong or expired code | Get a new code. No files are changed |
| No Orca app | Install the Orca app and run it again |

If the connection drops after sending, it says, as in stage 3, that it is not known whether the request was handled, and points to `--retry`.

## Known limits at the start

- The command and skills run code given by krill on the local Mac. If the local Mac is compromised, registered devices are affected too. The local Mac can already control those devices through orca pairing, so the added risk is small.
- If a token leaks, the scope in the table above can be used until the registration is removed. It works only inside the tailnet.
- Windows daemon terminals still do not appear in the `terminal` command.

## Not in this round

Browser commands, Linux, automatic updates, an uninstall command, agents inside WSL, a queue while the local Mac sleeps, assigning work (stage 5).

## Checks

- Automated tests: every row of the rights table, refusing other tokens, removal, codes, path comparison, install and update.
- Real checks: install on the remote Mac and the Windows host, and check lookup, messages, terminals and refusals in a test worktree. On the remote Mac, also see whether a new Claude session picks the skill. On the Windows host the shell did not find `claude` and `codex`, so only the command can be checked.
