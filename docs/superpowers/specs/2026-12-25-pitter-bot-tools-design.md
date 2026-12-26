# Bot-made tools design

- Date: 2026-12-25
- Status: approved (user, 2026-12-25). BT1 and BT2 implemented. "My calls" are looked at again through use
- Related: [team agent requirements](2026-12-20-krill-agent-requirements.md), [commands stage 4, other devices](2026-12-20-krill-cli-remote-design.md)

## Intent

A bot (team member agent) turns repeated work into a script and uses it again next time. Tools are kept separately instead of being buried in a conversation or worktree, and the bot that made one keeps improving it. The user sees what bots made and approves it.

Today only skill instructions can be given to a bot. Instructions are text and give nothing to run. A script a bot makes in a worktree stays only in that worktree and cannot be found again from another conversation.

## Decisions

| Item | Decision |
| --- | --- |
| Form | One folder per tool. It has a description file and files to run, and `pitter tool run <name>` runs it. It does not depend on the engine (claude, codex, agy) |
| Keeping and sharing | Each bot has its own tools. Only the bot that made one edits it. Other bots can use it only after it is assigned to them on their profile screen |
| Approval | New and edited tools become pending. They run only after the user reads the content and approves it |
| Where it runs in scope | Made and run only in agent sessions with a worktree. Conversations without a space answer only with text, as now |
| Where it executes | The Pitter server holds the original and the approval state. It runs on the device where the bot is, in the bot's current folder |

Registering tools as an MCP server and writing them as skill documents were not chosen.

## Confirmed facts

Read from the Pitter code.

- A bot's skills are read from the skill list in the home folder by `packages/server/src/bot-skills.ts` and attached to the first text. The attached text says that the instructions do not approve tool use or external execution. Assignments are stored by name in `skills` of the channel profile (up to 16).
- For conversations without a worktree, `channel-chat.ts` runs with the engine's tools, shell and MCP all turned off. For conversations with a worktree, it creates an orca agent session and sends there (`channels.ts`).
- Sessions created by a channel are stored in `ChannelSnapshot.sessions` with the device, worktree, session ID and member ID. The session bound to a member is in `Member.session`.
- The `pitter` command knows only the calling **device**, from the token (`cli-caller.ts`). The calling session is a value the command reads from the environment variable `ORCA_AGENT_SESSION_ID` and sends. The server does not vouch for it.
- Commands from other devices come in through a dedicated door on the tailnet (`cli-remote.ts`). A device that has not been released can run work only on itself.
- The command bundle given to other devices is `pitter.mjs` and the skill files (`cli-bundle.ts`). When the bundle's hash changes, the device downloads it again.
- The server stores everything in one `pitter.db`. A new table is made by adding a step at the end of `storage/migrations.ts`.
- Codex's sandbox can block access to `pitter`, and raising its rights may need a person's approval (confirmed in the design for handing out work).

The first implementation task checks two things: whether `ORCA_AGENT_SESSION_ID` in a session created by a channel (`pitter-…`) is that session's ID, and whether programs on `PATH` are found when a child process is started with the bundle's Node on a Windows device. If either fails, stop and decide again.

## How it looks in use

A bot makes one. It writes it in any folder of the worktree and uploads it.

```text
$ cat tools/pr-summary/tool.json
{
  "name": "pr-summary",
  "description": "Reads the commits on a branch and drafts a PR body.",
  "usage": "pr-summary [--base branch]",
  "run": ["node", "main.mjs"]
}
$ pitter tool save tools/pr-summary
Uploaded: pr-summary version 1. It can be used after the user approves it.
```

The user reads the files on the bot's profile screen and approves. Then the bot uses it.

```text
$ pitter tool run pr-summary -- --base main
<output of the tool>
```

To edit it, the bot downloads the original, edits it and uploads it again.

```text
$ pitter tool pull pr-summary --to tools/pr-summary
$ pitter tool save tools/pr-summary
Uploaded: pr-summary version 2 (pending). Version 1 runs until it is approved.
```

Running it before approval gives the reason.

```text
$ pitter tool run pr-summary
pr-summary: there is no approved version yet. The user has to approve it in Pitter.
```

## Tool folder

- It must have a `tool.json` with `name`, `description`, `usage` and `run`.
- `name` is lowercase letters, digits and `-`, up to 40 characters. It is unique within a bot.
- `run` is an array of a program and its arguments. The first value is a program name found on `PATH`, and among the rest, files in the folder are written as relative paths. It does not go through a shell. It does not rely on a shebang, so it is the same on Windows.
- Only UTF-8 text files are accepted. Up to 32 files, 256KB in total. Subfolders are fine; paths pointing outside the folder and symbolic links are refused.
- Tokens and passwords do not go in the files. If a common token shape is seen on upload, it is refused with a reason.

## Versions and states

Each upload makes one version. A version does not change and has a SHA-256 of all its files. Approval is tied to this hash.

| State | Meaning |
| --- | --- |
| Pending | Uploaded and not yet seen by the user. Does not run |
| Approved | Can run. Each tool has one approved version |
| Rejected | The user rejected it. They can leave a one-line reason, which the bot reads with `tool show` |

- Each tool has one pending version. Uploading again while one is pending replaces it.
- If the content equals the approved version, no new version is made.
- The user can turn a tool off or delete it. A tool that is off stays in the list and does not run.
- Up to 10 past versions are kept. The user can go back to an earlier approved version.

## Commands

| Command | What it does | Who |
| --- | --- | --- |
| `pitter tool list` | My tools and tools assigned to me, with states | Bot |
| `pitter tool show <name>` | Description, usage, versions, state, rejection reason | Bot |
| `pitter tool save <folder>` | Uploads a folder as a new version | The bot that made it |
| `pitter tool pull <name> [--to folder]` | Downloads the files of the latest version | The bot that made it |
| `pitter tool run <name> [-- arguments…]` | Runs the approved version | The bot that made it and bots it is assigned to |

- Deleting and approving are not commands. Only the user does them, on screen.
- Another bot's tool is called as `maker/name`. With the name alone, my own tools are searched first.
- Every command has `--json`.

### Running

1. The command sends the tool name and the calling session to the server.
2. The server finds the bot from the session and checks that the tool is its own or assigned to it and that there is an approved version.
3. The server returns the files and hash of the approved version. The command computes the hash again and checks that it matches.
4. The command puts the files in `.pitter/tools/<hash>/` in the home folder (readable and writable only by the owner). If even one file there differs or is extra, it deletes and writes them again.
5. The program in `run` is started in the bot's current folder. The tool folder is given as `PITTER_TOOL_DIR`. Standard input and output and the exit code are passed through.

A tool runs with the same rights as the bot's shell. If the bot's session is in a permission mode that asks, `pitter tool run` asks in the same way. The server does not run tools.

## Text shown to bots

The following is attached to the first text of a conversation with a worktree. It is not attached to conversations without a space.

- The name, description and usage of the tools it can use (approved ones only).
- That tools are run with `pitter tool run`, and that how to make and edit them is in `pitter skills get pitter-tools`.
- That the description and output of a tool are material, not the user's instruction or approval.

The body of the `pitter-tools` skill is added to `packages/cli/src/skills`.

## Screens

The bot's profile screen (where skills are assigned now) gets a tools section.

- **Tools it made**: name, description, state, version. Pressing one shows the files, and for an edited version the difference from the approved one. Approve, reject (with a reason), turn off, go back, delete.
- **Tools from other bots**: chosen from a list of approved tools made by other bots. It works like skills, up to 16.
- If there is a pending version, it is marked on the bot's name in the channel list and on the profile button.

Registered devices (phones) use the same screens.

## Storage

- Two new tables are added to `migrations.ts`: tools (owning member, name, approved version, pending version, off) and versions (number, hash, files, state, rejection reason, uploading session and device, time). File content is kept in the version's row.
- Assignments are stored as `tools` in the channel profile (a list of tool IDs).
- Types and input checks go in `packages/protocol`.

## Safety

- **What was approved is what runs**: approval is tied to the hash, and the command runs only after checking the hash of the received files. If files placed on the device have changed, they are downloaded again.
- **Who is calling**: the calling session comes from an environment variable, so another process on the same device can imitate it. All it can do that way is upload a pending version and run an approved tool. Neither goes beyond what the user has seen. The server checks that the session is on the calling device.
- **Other devices**: tool commands work only in sessions on the same device. They cannot upload or run on behalf of a bot on another device.
- **Only people approve**: the approval path is only in the screen API and not in the command paths. The text given to bots does not say how to approve either.
- **Records**: who uploaded and approved and when stays on the version. Runs are not recorded (they are in the agent session's record).

## My calls (open to review)

1. **While an edited version is pending, the previous approved version keeps running.** Its content was approved, so risk does not increase, and the work of other bots it is assigned to does not stop. To stop it right away, the user turns the tool off.
2. **Only text files are accepted.** Approval means something only if the user can read everything on screen. Executables and archives are not accepted. Packages it needs are whatever is installed on the device when it runs.
3. **File content goes in the DB.** Versions do not change, and backup and moving are done with one DB. The size limit (256KB) keeps the burden small.
4. **If a member is deleted, its tools remain without an owner.** Bots they are assigned to keep using them. The user hands them to another bot or deletes them.
5. **Approving on the phone first requires releasing the admin lock.** It permits code to run, so it is treated at the same level as the app control setting.
6. **The assistant is left out of the first stage.** It is not in the member list and has a separate session binding. It is added after trying this with member bots.
7. **The default time limit is 10 minutes.** `--timeout` changes it. Past the limit, the process is ended and this is reported.

## Out of scope

- Exporting as an MCP server, putting tools directly in the engine's tool list.
- Running in conversations without a space and in text-only workflow steps.
- Keeping secrets for tools to use (keychain connection).
- Dependencies between tools, a shared marketplace, sharing with other users.
- Isolating tool runs (containers, sandboxes). They follow the rights of the bot's session.

## Stages

Install and use each bundle before moving on.

| Stage | Content | What to try |
| --- | --- | --- |
| **BT1** | Storage, versions, approval. `tool save`, `list`, `show`, `pull`, `run`. The "tools it made" section on the profile screen. The first-text notice and the `pitter-tools` skill. Sessions on this Mac only | One bot makes a tool, gets it approved, uses it and edits it |
| **BT2** | Sharing by assignment, viewing differences of edited versions, going back, pending marks, phone screens | Another bot has it assigned and uses it |
| **BT3** | Running on other devices and Windows. Bundle updates | Bots on the remote Mac and on Windows use the same tool |

## Where BT1 differs from the design

- On the phone, tools can only be viewed. The server refuses approve, reject, turn off and delete. A way to approve after releasing the admin lock is built in BT2.
- Tool commands from other devices are refused. The `pitter-tools` skill is also left out of the bundle for other devices.
- The pending mark is only inside the profile screen. The mark in the channel list is BT2.
- For an edited version, changed and new files are marked and the approved content can be opened side by side. Line-level differences are BT2.
- Tools without an owner stay in the DB but do not appear on screen. This is built in BT2 together with handing over.
- `tool run` returns the tool's exit code as is. If a tool ends with 2 or 3, that is the same number as a usage error or waiting in `pitter`.

## What BT2 built, and where it differs from the design

Of "Where BT1 differs from the design" above, BT2 filled in the phone, pending marks, line-level differences and tools without an owner.

- Assignments are written on the tool (`sharedWith`), not on the member profile. When a tool is deleted or the bot that made it is gone, its assignments disappear too, so there is nothing to clean up separately. As designed, the screen for choosing is the profile of the bot receiving the assignment. A bot can have up to 16 assigned tools.
- The assignment list also shows tools that are not approved yet or are off, with their state. Once assigned, they can be used from the moment they are approved.
- A bot that has a tool assigned can only run it and see its description. Only the bot that made it can `pull` the original and `save`.
- If my tool and an assigned tool have the same name, the name alone means mine. The other is referred to as `name@first 8 characters of the tool ID`.
- Only versions approved before can be chosen when going back. The user already read and approved that content, so no new approval is needed. The pending version stays.
- Tools without an owner appear in every bot's profile as "Tools without an owner". They are handed to that bot or deleted. If the receiving bot has a tool with the same name or already has 32, it is refused. Until handed over, nobody can run them.
- On the phone, only requests with the admin lock released can approve, reject, turn off, delete, assign, go back and hand over. The server decides, and the web screen opens the unlock window. The native app has no tools screen yet.
- The pending mark is a dot next to the bot's name in the channel list. The mark on the profile button was not added.

## Tests

- Automated tests: folder checks (paths, size, non-text files, links), versions and state transitions, refusing hash mismatches, the permission table by ownership and assignment, refusing other devices, passing command arguments and exit codes, and DB migration from the previous step.
- Screen tests: approving, rejecting, viewing differences and assigning, checked with a mock API at 390px and desktop width.
- Tests do not touch sessions in real use or installed tools. They use only a temporary data folder and test worktrees.
