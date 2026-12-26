# Design: use every Pitter feature from the command line

- Date: 2026-12-26
- Status: approved by the user on 2026-12-26 (approval boundary, how deletion works, and the menu scope of the first version). Screen capture was changed to a simpler method after a trial. Items marked "our choice" are open to change after use.
- Plan: [P0 and P1](../plans/2026-12-26-pitter-cli-parity-p0-p1.md)
- Based on: `origin/main` at `ac794b66` and `pitter --help` of the installed app
- Related: [use from other devices](2026-12-20-krill-cli-remote-design.md), [computer control](2026-12-20-krill-cli-computer-design.md), [UI check engine](2026-12-26-pitter-design-check-design.md)

## Intent

An agent can do with `pitter` what the user does on the Pitter screen. Today many features exist only on the screen, so agents fall back to Orca commands or start the app and drive it.

On 2026-12-26 an agent that was recording a manual started a copy of Pitter and kept bringing its window to the front, over the user's work. A command that takes pictures of Pitter would have made that unnecessary.

## Decided by the user

- Every Pitter feature must be usable from the command line.
- Approval is the exception. A command can only ask; the user approves in the app.
- Deletion is in the "confirm" grade. It does not need approval in the app each time.
- The first version has no pictures of menus drawn by macOS.
- Screen capture is part of the commands. The paused manual recording can continue only after the capture command is ready.

## Goals and non-goals

**Goals**

- Every feature on the screen has a command, or a written reason why it has none.
- `pnpm check` fails when a new feature has no command.
- Pitter screens can be photographed without covering the user's screen.
- Skills no longer say "Pitter cannot do this, use the Orca skill".

**Non-goals**

- Actions that only make sense on the screen, such as split sizes, scrolling and selection
- An agent driving the running Pitter with mouse and keyboard. It could press its own approval card, so this stays blocked
- Linux

**Must never happen**

- An agent approves its own request.
- A command brings the user's window to the front or takes over input.
- A capture shows a token, a pairing code or a real conversation.

## Approach

| Option | For | Against | Decision |
| --- | --- | --- | --- |
| A. Open the whole screen API to the command token (`pitter api GET /…`) | Fast | Opens approval and device registration too. Errors and output do not suit agents | No |
| **B. One command route per feature that calls the same service. A check finds what is missing** | Permission is set per route. Fits the current structure | Work for each command | **Yes** |
| C. Agents drive the app screen | No new commands | Slow, covers the screen, can press approval cards | No |

Command routes stay under `/cli/v1` with a token separate from the screen API. Feature code is not copied; routes call existing services such as `TeamsService`.

Some features were left out on purpose by earlier designs: deleting a ticket and changing its assignee, and typing into a terminal that the user opened. This design replaces those decisions.

## Permission

| Grade | Meaning | Examples |
| --- | --- | --- |
| Free | Runs at once | Reading, editing a ticket, creating a worktree, saving a workflow |
| Confirm | Shows the target first, and runs when called again with the confirm value | Deleting a ticket, team, bot, workflow or worktree; discarding changes |
| Ask | Shows a card in the app and runs when the user allows it | Typing into the user's terminal, opening a saved SSH server, capturing the running window, changing a security setting |
| User only | No command | Answering approval cards, approving tools, admin PIN and passkey, registering devices, the app-control switch, allowing a browser login |

- **Confirm (our choice):** the first call shows what will be deleted, what goes with it, and a confirm value. The second call passes `--confirm <value>`. It is refused if the target changed in between. For a worktree it shows the number of uncommitted changes. This prevents mistakes; it does not replace the user's permission. The skill says to use it only when the user asked for the deletion.
- **Ask:** works like the card of `pitter computer use`. Without an answer the command ends with exit code 3, and the same command keeps waiting.
- **Questions from other agents (our choice):** answer questions about work you handed out with `task send`, as today. You cannot answer a request to allow an execution.
- **Calling a user-only feature** names the screen in the app where it is done, instead of "unknown command".
- **From another device:** tickets work as today. New commands work only on that device's own worktrees, Git and files. Each batch decides whether to widen this.
- **Limit:** a process under the same user account can read the app's data files. The grades keep agents on the intended path; they do not isolate the account.

## The check for missing commands

`scripts/cli-parity.json` holds the table. A server test collects the HTTP routes and WebSocket requests of the screen API and compares them with the table. A CLI test checks that every command in the table exists. Both run in `pnpm check`.

| Value | Meaning |
| --- | --- |
| `command` | The matching command. The check confirms that it exists |
| `user` | Only the user does this. Needs a reason |
| `screen` | Only makes sense on the screen. Needs a reason |
| `todo` | Not made yet. Names the batch |

- It fails when a route is not in the table, or when the table keeps a route that is gone.
- The table also states the number of `todo` entries and fails when it differs. A change that raises the number is visible in review; the check itself cannot forbid it.
- Routes are read from the `routes` of the assembled Hono app, not from the source text. Many routes are built from variables.
- Electron menus and window actions do not go through the server. They are written by hand, and another test fails when the menu entries change.

## Screen capture

### What we found

- The web UI has a mock API with sample data (`?mock=1`), and the installed app contains it.
- An agent browser space opens, resizes and photographs a page without showing a window. `pitter scene shot` and `pitter design check` already do this.
- The agent browser cannot open Pitter's own port. It can open other ports.
- `pitter computer` always blocks Pitter and Orca.
- macOS draws the app menu, the tray menu and the browser's right-click menu. They do not appear in a page capture.

A trial on 2026-12-26 served only the installed web files on a temporary port and opened `?mock=1` in an agent space. 1280×800, 1440×900 and 390×844 all opened. The front app was the same in all 25 samples. No `/api` or `/cli` request reached the temporary server. `window.pitter` is missing, so desktop-only parts look different.

### Approach

| Option | Decision |
| --- | --- |
| A. Start a second, hidden Pitter | No. It needs its own ports, keychain and data folder, and process cleanup |
| **B. Open the sample screen in an agent browser space of the running Pitter** | **Yes.** Uses what exists and never touches real data |
| C. Photograph the running Pitter window | It shows real conversations. Kept apart as `live`, which the user must allow |

### Commands

```text
pitter capture screens [--json]
pitter capture shot <screen> [--size 1440x900] [--lang ko|en] [--skin name] [--theme dark|light]
                    [--steps file.json] [--out file.png|folder] [--json]
pitter capture menu <app|tray|page> [--lang ko|en] [--json]
pitter capture live [--reason why] [--out file.png]   the running window (ask grade, P5)
```

- The server opens a small server on a temporary port that gives only the web files: no screen API, no command API, no token. It listens on this computer only and closes after the capture.
- `shot` creates a space, opens the screen, takes the picture when it is ready, and deletes the space. One capture at a time.
- `--steps` lists actions to run after the screen is ready. Each `screenshot` in it is one picture. Opening an address, uploading a file and running code are refused.
- The web app owns the list of screens. Each entry has the actions that open it and the element that shows it is ready. A UI test opens the whole list.
- `menu` reads entries, shortcuts and enabled state without showing the menu. Device names and the page are sample values.
- There is no video. The skill explains how to join pictures with `ffmpeg`.
- `live` takes one picture per permission and never raises the window. Secret fields, pairing codes and QR codes are covered; if they cannot be covered, it refuses (our choice).

### Limits

- It is a sample screen. It does not prove that real orca, terminals or agents work. A manual must say that the data is a sample.
- If a picture of a menu drawn by macOS is really needed, design a command that runs only at a time the user allows.

## Batches

Each batch adds commands, skills, tests and table entries together, and is used in the installed app before the next one starts.

| Batch | Content | Done when |
| --- | --- | --- |
| P0 | Table and check | The whole screen API is in the table, and adding a test route fails the check |
| P1 | Screen capture (`screens`, `shot`, `menu`) | The front app does not change during a capture. One manual scene is made again with commands only |
| P2 | All of tickets, creating and deleting worktrees, the rest of sessions | No skill sends worktree work to Orca |
| P3 | Teams, bots, workflows, channels | With commands only: create a bot, save and run a workflow, read the result |
| P4 | Git, review, files, logs | With commands only: read changes, commit, open a PR, read its checks |
| P5 | Knowledge, connections and transfers, calendar, simulators and emulators, ports, usage, settings, the user's terminals, `capture live` | `todo` is 0 |

P1 comes first because the user is waiting for captures. The order from P2 on can change after use.

## Skills

- One skill per command area. New: `pitter-capture`, `pitter-workflows`, `pitter-git`, `pitter-knowledge`, `pitter-connections`, `pitter-devices`. The rest goes into existing skills.
- A skill says when to use it, the commands, their grade, how to check the result, and what to do for each error.
- "Not available" lists only user-only work and names the screen in the app.
- A test checks that every command in a skill exists.
- `pitter <area> --help` will show only that area, and the full help only the list of areas.

## Tests

- Per grade: nothing runs without the confirm value, after the target changed, or without an answer on the card. A user-only route refuses the command token.
- A token of another device is refused for a blocked command.
- Capture: a failure or a killed command leaves no space and no temporary server. The temporary server gives nothing but web files.
- Tests never use orca sessions in real use or the running Pitter.
