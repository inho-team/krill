# Separating a bot's main conversation from assigned work (M6)

Status: implemented in `feat/bot-main-session`. This also keeps "Ending a work session keeps the agent's main session" from the [requirements](2026-12-20-krill-agent-requirements.md) for bots other than the assistant. The assistant was [decided separately](2026-12-25-pitter-assistant-as-bot-design.md).

## Problem

A bot had only one session field (`Member.session`). The conversation the user was carrying on and the session opened by a workflow used the same field.

- If the conversation was open, workflow instructions cut into it. If the conversation went idle while the user was talking to it, an assigned step could look finished.
- If the conversation was closed, the session opened by a workflow took the field, and pressing the bot opened that session.
- If the conversation had been opened somewhere other than the team space, steps assigned to the team failed.

## Decided approach

| Field | Meaning | When it changes |
| --- | --- | --- |
| `session` | Main conversation | When a person or the CLI opens a new conversation with this bot and no main conversation is open |
| `works` | Sessions of assigned work, latest 20 | When a workflow opens a session, when a new conversation with this bot is opened while the main one is open, and when the main conversation changes (the previous one) |

1. **Workflows do not send to the main conversation.** Each run opens a new session. Within the same run, the next step assigned to the same bot continues in that session. It stays in the run record (`run.sessions`), so the phone's run screen can go to that conversation.
2. **Steps assigned to a team run in the team space.** If there is a session opened elsewhere, a new one is opened. It does not end in failure.
3. **A bot's status is the more urgent of its main conversation and assigned work.** If a session is waiting for an answer, pressing the bot opens that session. Otherwise the main conversation opens.
4. **Sessions of assigned work also appear as the bot's.** Name, notifications and tool rights are the same. On the web they are under `Sessions` in the bot settings window, and on the phone under `Task chats` on the bot screen.
5. **The DB version stays the same.** The session bound now becomes the main conversation. Older phone apps do not know `works`, so they show those sessions as conversations without a bot.

## What changes

- Each workflow run adds one session to the worktree. It does not remember the conversation of the previous run.
- Calling with `@` and `pitter session start --member` stay the same. If a main conversation is open, they say to send it there. Whether requests from other agents are also separated from the main conversation is decided after use.
- On the web, a bot's direct messages (DM) keep the current way of opening a session per thread. The phone's DMs were also changed to match the web by a user decision on 2026-12-26. On the phone, the main conversation opens from the top row of the DM screen and from the bot screen. If pitter on the computer does not know channels, the phone's DM opens the main conversation as before.

## Tests

- Even with the main conversation open and idle, an assigned step finishes only when its own session finishes. The next step goes to that session, and the next run to a new session.
- Recording assigned work leaves the main conversation unchanged. When the main conversation changes, the previous one stays in `works`.
- Assigned work waiting for an answer shows in the bot's status and in the conversation opened by pressing it.

Checked on an iOS simulator with a test server. Giving a bot with an open main conversation a task in a new conversation leaves the DM row on the main conversation, and the new one appears under `Task chats` on the bot screen.

A real orca, the phone screen of a session opened by a workflow, the `Sessions` list on the web, and Android were not checked.
