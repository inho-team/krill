# krill commands and skills, stage 2: looking up devices, worktrees and sessions

- Date: 2026-12-19
- Status: approach (`agent.list`), commands and rules approved (user, 2026-12-19). "My calls" below are open to review
- Previous stage: [stage 1 ticket design](2026-12-19-krill-cli-tickets-design.md)

## Intent

Let an agent learn two things without `orca`: who is working in which worktree on which device, and where it is right now. Stage 3 (sending messages) uses this lookup to choose targets as well.

## Confirmed facts

- The krill server's session list (`agentSession.subscribeStatus`) holds only chat sessions. Agents started in a terminal show only as terminal titles.
- orca `agent.list` returns both chat and terminal agents with their status. It is in both orca 1.4.295 and 1.4.310.
- It could be read on three devices through a test pairing connection. Responses took about 50–490ms. Terminal agents for Codex, Claude and Antigravity came back, along with one terminal agent that had no session ID yet.
- orca shortens the last answer before sending it (the longest value received was 342 characters).
- For a chat agent, the environment variable `ORCA_AGENT_SESSION_ID` was the same as the session ID in the list.

## Approach

The overall structure is the same as in stage 1 (`krill` command → krill server → orca). Three ways to get the session list were compared.

| Method | Verdict |
| --- | --- |
| The list krill has now | Almost no extra work, but terminal agents are missing |
| **orca `agent.list`** | Chosen (user). Both kinds appear. Adds one query to the connector |
| orca `worktree.ps` | Everything arrives at once, but it also receives the prompts of other sessions, which are not needed |

## Commands

```text
krill host list [--json]
krill worktree list [--host device] [--repo repository] [--json]
krill worktree current [--json]
krill session list [--host device] [--worktree ID] [--status working|attention|idle] [--json]
krill session show <session ID> [--host device] [--json]
```

```text
$ krill session list
local Mac  krill  c1-cli-tickets  claude  working  lookup design  8c1f…  (me)
! remote Mac: disconnected, so it is missing from the list.
```

The real output does not shorten session IDs.

## Behavior rules

- **Scope:** every registered device by default. A device that could not be read is reported on a `! device: reason` line and put in `hosts[].error` in JSON. It is never made to look like "none".
- **Failure:** if the device given with `--host` cannot be read, or no device can be read, the exit code is 1. If only some fail, it is 0.
- **Choosing a device:** `--host` takes an ID or a name. If several devices share the name, krill does not pick one and asks for the ID.
- **Status:** orca's `working` is `working`, `blocked` and `waiting` are `attention` (a person is needed), and `done` is `idle` (finished its turn and still open). `idle` does not mean that the work succeeded.
- **Order:** `attention` → `working` → `idle`, and within the same status the most recently changed first.
- **My location:** `worktree current` finds the deepest worktree that contains the current folder in this computer's orca list. If two share the same folder, it shows the candidate IDs and fails. Inside a worktree that orca hides from its list (`.claude/worktrees` and so on), it fails instead of answering with the outer worktree.
- **"me" mark:** put on the session in `ORCA_AGENT_SESSION_ID`. A chat that ran `/clear` appears in the list under its first ID, so krill asks orca `agent.show` for the first ID and compares. Terminal agents do not have this variable, so they get no mark. When it is not known who I am, `me` in the JSON is `null`.
- **Conversation content:** the list shows no more than titles. The last answer appears only in `session show`, as shortened by orca.
- **No session ID:** a terminal agent that has no name yet shows `-` in place of the ID. `show` cannot find it.

## Connection and rights

- The local-only path (`/cli/v1`) and command token from stage 1 are used as they are. Nothing is opened on the external port.
- The added paths only read.
- Pairing addresses, codes and the raw reason for a lost connection are not printed, because an address could be mixed in.
- The limits set in stage 1 still apply. Any process of the same user account can use this lookup, so it can read the titles and last answers of other sessions.

## My calls

- Wait up to 7 seconds per device. The command's limit is 10 seconds, so the other results can still be shown when one device does not answer.
- With `--json`, only JSON is printed. Devices that could not be read are also reported inside the JSON.
- As on the screens, hidden repositories are left out of `worktree list`. They are not left out of `worktree current` and the session list, because work is really going on in them.
- There is one skill, `krill-workspaces`. Get the user's approval before installing it in the home folder.

## Not included

A list of plain terminals (in stage 3, together with reading and input), creating and deleting worktrees, searching conversations, reading whole conversations, `worktree` lookups for folder workspaces that are not Git, running `krill` on other devices (stage 4), screen changes.

## Done when

Claude on the local Mac answers correctly about its own worktree and other working sessions with `krill` alone. The session count, IDs and statuses match `orca agent list` on this computer at the same moment.
