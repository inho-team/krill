# Work floor design

- Date: 2026-12-26
- Status: approved (user, 2026-12-26). Stage 1 is implemented in `feat/work-floor`. It has not been checked with real agents yet
- Related: [handing out work design](2026-12-20-krill-cli-tasks-design.md), [a bot's main conversation and assigned work](2026-12-25-pitter-bot-main-session-design.md), [video engine design](2026-12-25-pitter-video-engine-design.md), [browser design](2026-12-19-krill-browser-design.md)

## Intent

Show several agents doing development, video and research at the same time on one screen. A first-time viewer learns what can be done with Pitter, and a user finds blocked work and handles it right away.

## Goals and non-goals

**Goals**

- Gather the agents working now as cards, and show content that fits what each is doing.
- Agents waiting for an answer stand out, and one press goes to where to answer.
- Every movement on the screen comes from something that really happened.

**Non-goals**

- Decorative cursors, fake progress, estimated completion times
- Approving or answering inside a card. That is done in the chat, which has the context
- Showing subagents started inside an agent separately. No value that tells them apart was found in the information received now

## Confirmed facts

Confirmed by reading the code at `0aa9c80f` on `origin/main` before implementing.

- `AgentSummary` gives the state, title, last words and time of change. It has no tools or edited files.
- Tools and edited files (`AgentItem.tool`, `activity.edits`) arrive only when subscribing to that chat. Subscribing first brings all conversation items.
- `AskWatcher` subscribes on the server to sessions that need an answer only while a screen is watching, and sends only what is needed. The same method can be used.
- `AgentRelay` lets several screens share one subscription to a session.
- Agents running in a terminal cannot be subscribed to as a chat. Only a summary can be shown.
- `VideoJob` has render progress but not who asked for it.
- `BrowserSpaceView` has the session that made it (`session`) and the last action (`last`). `last.point` is the place last clicked.
- `pitter browser` tells the calling session by `ORCA_AGENT_SESSION_ID`. It is not proof of identity.
- The code that merges files edited in one turn is in the web's `agent/turn-activity.ts`.

## Approach

| Method | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| A. The screen subscribes to every chat | No server changes | Whole conversations come to the screen for every session. Especially heavy on the phone | Not used |
| **B. The server subscribes and sends only summaries** | The screen is light and the phone uses the same data | A summary format and a watcher have to be made | **Recommended** |
| C. Show only state and last words | Smallest | It does not show what work is being done | Falls short of the intent |

## Screen

It opens with the `Work floor` button in the left icon rail. It is a screen on the same level as channels, so the title bar has the name and filter buttons and there is no tab bar. The structure follows the Slack screen, and colors use only skin values.

The place to answer approvals and questions is only in the chat. So `Answer` opens that chat directly, and `← name` in the title bar goes to the channel or the Bot's direct messages where the work was requested.

```text
┌ Work floor ──────── [All 5] [Working 3] [Needs you 1] ┐
│ Minji · intro page     4:12 │ Junho · intro video 6:31 │
│ src/Header.tsx    +24 −6   │ Review render            │
│ src/Hero.tsx      +61 −0   │ 62%  558 / 900 frames    │
│ Editing Header.tsx  [Chat] │ Making a video   [Video] │
├────────────────────────────┼──────────────────────────┤
│ Sora · product study   2:08 │ Doyun · deploy  Needs you │
│ example.com                │ Asking to run a command  │
│ Clicked          [Browser] │                [Answer]  │
└────────────────────────────┴──────────────────────────┘
```

### What appears on a card

- Sessions that are working or need you are shown. Finished sessions stay for 10 minutes.
- The name is the Bot's name. Sessions requested in a channel also appear with the name of the Bot that took the work. If it is not a Bot, the chat title is used. If the work was handed out through Pitter, its title is shown too.
- Cards do not move when their state changes. Cards that need you are distinguished by border and text, and can be gathered with the filter button at the top.

The card body shows the first one that matches in the order below.

| Order | Condition | Body | Button |
| --- | --- | --- | --- |
| 1 | Waiting for an answer in the chat or browser | The question, what to approve, the browser space name | Answer |
| 2 | There is a video rendering | Progress and frame count | Open video |
| 3 | Controlling a browser (up to 30 seconds after the last action) | The site and the last action | Open browser |
| 4 | Edited files in this turn | The 4 files edited most recently and their line counts | Open chat |
| 5 | Otherwise | The tool in use now or the last words | Open chat |

Video jobs not linked to a session, such as renders the user started directly, are shown as one separate card.

### When it is empty or something is wrong

| Situation | Text shown |
| --- | --- |
| No agents working | No agents are working now. When you give an agent work, it appears here. |
| Device connection dropped | The card says `Disconnected` and keeps the last content dimmed for 10 minutes |
| Terminal agent | Only the state and last words are shown. `[Open terminal]` |
| Details could not be read | The details could not be read. The state is still shown |

On devices set to reduce motion, transition effects are off. States are not distinguished by color alone.

## Structure

```text
AgentStatusWatcher ─ state ──┐
AgentRelay ─ tools, edited files ─┼─► WorkFloor (server) ─ work.changed ─► work floor
TaskStore ─ title of handed-out work ─┘
VideoService · browser spaces ─ existing news ─────────────────────► (the screen groups them by session)
```

The card format is `WorkCard` in `packages/protocol/src/work.ts`, the watcher is `packages/server/src/agents/work-floor.ts`, and the screen is in `apps/web/src/work/`.

- It subscribes only while a screen is watching the work floor. When the last screen closes, everything is disconnected.
- It subscribes only to chats that are working or need you, up to 12. Free places are filled with those that need you first, then the most recent. A chat being read is not switched when the order changes. Sessions beyond that show only their state.
- Changes are gathered and sent at most once every 0.5 seconds.
- For waiting questions and approvals, only one line is taken from the subscribed items and put on the card. The screen does not need to turn on `asks.watch` separately.
- To know when something finished, state is followed even when no screen is watching. Chats are not subscribed to then.
- `turn-activity.ts`, which merges files, was moved to `packages/protocol` and is shared by the server and the web.
- The calling session is written on video jobs. `pitter video` sends `ORCA_AGENT_SESSION_ID` along, and it is stored as an optional value in `VideoJob.me`. The session shown in the list is found with the same `BrowserSessions` as browser spaces and attached when sending. Old jobs without the value are read as they are.
- Tool targets and file names are not left in logs or the DB.

## Order

| Stage | Content | Considered done when |
| --- | --- | --- |
| 1. Seeing together | The cards above, server summaries, linking videos to sessions | Give 3 real agents development, video and research; each card shows its own content, and pressing it opens the right place |
| 2. Livelier | Preview while rendering, browser screen with a cursor at the place really clicked, native phone screen | Decided after using stage 1 |
| 3. Watching again | Play back work records at higher speed and export them as video. The speed is written on screen | Designed separately. How to hide secrets in names, paths and commands is decided first |

## Tests

- With no screen watching, there are 0 subscriptions. Even with two screens watching, each session has one subscription.
- The 13th session gets only its state. When an earlier session finishes, it changes to a subscription.
- Editing the same file several times merges into one line, and it is cleared in a new turn.
- When needs you, video and browser overlap, only one is shown in the order of the table.
- Old `VideoJob`s without a session value are read.
- Cards of a device whose connection dropped are not shown as working.

## To check in the installed app

- Memory and transfer of orca and Pitter when subscribing to 12 chats
- Whether subscribing alone changes read marks or the needs-you state in orca

## Decided

Decided by the user on 2026-12-26.

1. The name is `Work floor` (`작업 현장` in Korean).
2. Finished cards stay for 10 minutes.
3. Stage 1 goes in the desktop and web, and the phone is made native in stage 2.
4. The screen is fixed to the Slack structure and the old default view is removed. The work floor is also on the same level as channels.
