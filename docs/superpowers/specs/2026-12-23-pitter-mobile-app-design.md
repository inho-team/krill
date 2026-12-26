# pitter mobile app design (iPhone, Android, tablets)

- Date: 2026-12-23
- Status: final (user approval, recorded 2026-12-24). The design system is `DESIGN.md` at the root (section 2)
- Parent design: [krill design](2026-12-18-krill-design.md)
- Changes: the PWA choice in the [remote parity design](2026-12-20-krill-remote-parity-design.md). Section 12 lists what has to change
- Name: users see the name pitter. krill, which remains in existing documents and code, refers to the same product

## 1. Intent

The user is a developer who runs AI agents on several computers of their own. Even away from the computer, they **control all of their computers** from a phone or tablet: answer agents that are stuck, open files of any format, edit and commit.

The phone is not where the work runs but where it is controlled from. This is the same as in the remote parity design. What changes is that it is a native app instead of a web app.

## 2. Decisions

All decided by the user on 2026-12-23.

| Item | Decision |
| --- | --- |
| Technology | Built new with Expo and React Native. The screens are written new too |
| Current mobile web (PWA) | Frozen. Deleted once sessions, terminals, files and Git can be used in the app |
| File scope | Every format inside a worktree. Browsing the whole computer is excluded |
| First screen | A list of teams and bots. The bottom tabs are Bots, Spaces, Computers and Tickets |
| Things only the computer could do | My browser tabs, keeping awake, setting the PIN and the first Google connection open up on the phone too |
| Accent color | Keep amber. Running changes to blue and finished to green |
| Name for members | Keep `Bot`. `Agent` means an engine such as Claude Code or Codex, and its session |
| First PIN | Requested on the phone and approved on the computer (section 7) |

**Not decided yet**
- App authentication was decided in the [A0 design](2026-12-24-pitter-mobile-a0-connect-design.md)
- How Face ID or fingerprint in the app releases the admin lock (section 6)
- The distribution path. Release targets and signing are checked again in the implementation plan

**State of the design system.** [`DESIGN.md`](../../../DESIGN.md) at the repository root is the reference. The text the user approved is kept as is. It could not go through omd's adoption process: the adoption tool accepts only English section titles, and it refused because three checks recorded as not passed differed from the tool's own calculation. So it is treated as an ordinary document, not one managed by omd.

## 3. Goals, non-goals, anti-goals

**Goals**
- For everything that works on the desktop, the app has a way to do the same.
- Things to answer are finished on the first screen, without moving between apps.
- The conversation, terminals, files, changes and screens of one worktree are reached from one place.
- Frequent actions are at the bottom of the screen, within reach of one hand.
- Supports iPhone, Android, tablets, dark and light, Korean and English, and 200% text size.

**Non-goals**
- Browsing files on the whole computer.
- Running agents or development tools on the phone.
- The computer app's tray and app menu.
- Access while the computer is off or asleep.

**Anti-goals**
- Allowing a command by mistake without reading it.
- Editing a file in a worktree other than the one in view.
- Overwriting or committing changes by another person or agent without knowing.
- Someone who picks up one registered phone can even set the PIN.
- Automatically resending a request whose result is unknown.

## 4. Screen structure

```text
Home       channels, direct messages (assistant and bots) and worktrees in one list. Find, new task
DMs        assistant, bots by team, sessions opened without a bot, writing a task
Activity   questions and approvals waiting for an answer, channels waiting for an answer
More       Spaces, Computers, Tickets, Settings

Channel    messages, threads, progress of assigned bots, choosing a workflow, input row   ← opens when a channel is pressed on Home

DM         row to the main conversation, messages, threads, choosing the worktree, input row   ← opens when a bot's DM is pressed

Work       chat | terminal | files | changes | screen   ← opens when the main conversation or a worktree is pressed
```

On 2026-12-25, the tabs of the first screen changed from Bots, Spaces, Computers and Tickets to Home, DMs, Activity and More. It has the same structure as the desktop channel screen and uses the same purple ([DESIGN.md](../../../DESIGN.md)). Spaces, Computers and Tickets open from More. Channels are polled from the server's `/api/v1/channels` every 2 seconds. If pitter on the computer does not know channels, Home shows only a notice and the rest works as before. Creating and configuring channels and per-bot settings are still done only on the computer.

On 2026-12-26, bot DMs changed to the same thread style as on the web. Every message gets a thread, and every thread opens a session. The phone and computer see the same room. You can also just chat without choosing a worktree, and a thread's worktree does not change from the one first set. The assistant opens the assistant conversation, as before.

### 4.1 Principles

- The work screen always shows the computer and worktree in its header. The editing and comparison screens do the same. All five panes use the same worktree.
- Only the rows of bots that need an answer expand, so you answer in place. Pressing `N need you` goes through them one by one.
- Presses right after the answer sheet opens or moves to the next question are ignored. This keeps a double press on the previous answer from allowing the next command. The same applies right after the send button turns into stop.
- Each screen remembers where you were and what you were writing. If there are unsaved edits, the files screen says so.
- Every gesture has a button that does the same. Approving and denying are never gestures.
- Saving does not stage anything for commit by itself. What is already staged in Git is shown as is.
- Before committing, it shows the staged files, the remote branch to push to and lines by others that got mixed in. After committing, it keeps the hash, the files and whether it was pushed.

### 4.2 Width

| Width | Layout |
| --- | --- |
| 640 or less | Bottom tabs and one screen |
| 641–899 | Left rail and one screen. Pressing the rail closes the open screen and shows the list |
| 900–1159 | Left rail, list, work screen |
| 1160 or more | The layout above plus change comparison side by side. Not built yet, so it shows three panes |

The rail has a purple background with the same line icons and names as the bottom tabs and stays whatever screen is open. In three panes, choosing a row in the list changes only the work screen, and the chosen row keeps its color. Folding and unfolding keeps the chosen tab and the open screen.

### 4.3 Screen groups

There are 57 in all. The mockup draws the main screens, and the rest follow the same frame.

| Group | What the screens do |
| --- | --- |
| Connecting and locking | Connect by QR or code, confirm the connection, allow notifications, disconnect notice, registration removed, release the lock, set the PIN |
| Stuck work | Answer one at a time, answer from a notification, assistant conversation, new task, quick navigation |
| Work | Chat, terminal and key row, file list, text and code, images, PDFs and video, editing and conflicts, changes and commit, comparison, commit history and branches, session management |
| Computers | List and details, screen control, browser spaces, my browser, sending elements, simulator, feature settings, adding a computer |
| Teams | Creating bots and teams, workflow editing and run history |
| Tickets | List, board, details, monthly schedule, schedule editing |
| Settings | View, connected AI and usage, notifications, access and devices, Google Calendar |

### 4.4 Editing and conflicts

1. Remember the state when the file was opened and, when saving, check that the file on the computer is unchanged.
2. If it changed, stop without writing. The text written stays on the phone.
3. `View merged result` shows who added which lines before saving. If it cannot be merged automatically, both contents are shown side by side and you return to editing.
4. Overwriting asks once more and lists what will be lost.

It uses the same server features as M4 of the [design for finishing work](2026-12-23-krill-finish-work-design.md). On computers where the disk state cannot be checked when saving, editing is off.

## 5. Server work

These have to be built or extended for the app. Items 1–5, 7, 12, 14 and 15 are in the server. The rest do not work now.

| No. | Work | Current state | Where confirmed |
| --- | --- | --- | --- |
| 1 | Reading images, PDFs and video | Exists (A3). `files/raw` returns bytes by range | `packages/server/src/file-routes.ts` |
| 2 | Reading large text files in parts | Exists (A3). `files/text` returns pages cut at line ends | Same as above |
| 3 | Saving, new files, renaming, deleting | Exists (M4). The app screens are built in A4 | Same as above |
| 4 | Finding names and content across a worktree | Exists (M4). The app uses it in A3 | Same as above |
| 5 | Registering and sending native push | Exists (A5a). Sends directly to FCM and APNs. The user puts the sending keys on the computer | `packages/server/src/native-push.ts` |
| 6 | Answering right from a notification | Notifications have no question or choices, and answers are accepted only over WebSocket | `packages/server/src/alerts.ts`, `packages/protocol/src/agent.ts` |
| 7 | Getting everything to answer at once | Exists. Sessions needing an answer are subscribed only while a screen has `asks.watch` on | `packages/server/src/asks.ts` |
| 8 | App authentication | Only the device cookie is checked. For the method, see section 3 of the A0 design | `packages/server/src/external.ts` |
| 9 | Releasing the admin lock with Face ID or fingerprint in the app | The server is not changed. The app locks itself with the phone's biometrics (A7b), and the admin lock is still released with the PIN | `packages/server/src/passkey.ts` |
| 10 | My browser tabs and sending elements | My tabs are lent to a phone that released the admin lock. On the page being controlled, press `Element` and then a spot to send it to a chat | `packages/server/src/browser/browser-mine-routes.ts` |
| 11 | File uploads and text prompts in browser spaces | Tells you to do it on the computer | `packages/protocol/src/browser-screen.ts` |
| 12 | Keeping awake | Exists (A6a). `/api/v1/awake` reads and changes sleep prevention on the computer running the server | `packages/server/src/awake-routes.ts` |
| 13 | Setting the PIN and connecting Google from the phone | The PIN is set only on the computer, and the Google connection refuses external access | `packages/server/src/admin-lock-routes.ts`, `packages/server/src/calendar.ts` |
| 14 | Creating and deleting worktrees | In the server (#107, #108). Only the app screens need building | `packages/server/src/worktree-routes.ts` |
| 15 | Making the document for visuals in answers | Exists (A1e). `hosts/:id/visual-page` turns a visual into an isolated document. The phone has no secure random numbers, so the server makes the mark that blocks scripts | `packages/server/src/visual-routes.ts` |

1 and 2 read with orca's `files.readChunk`. The response format was confirmed with a conformance test on orca 1.4.321. It returns up to 512KB at a time along with the file size. It also reads inside `.git`, so the server blocks those paths.

Item 3 overlaps with M4 in the [roadmap](2026-12-23-krill-roadmap.md). The server feature is built once and shared by desktop and app.

## 6. App authentication and native push

### 6.1 Authentication

Registered devices are now checked with an httpOnly cookie. The app sends its device token in the `Authorization` header instead of a cookie. Details are in section 3 of the [A0 design](2026-12-24-pitter-mobile-a0-connect-design.md). It must meet the following.

- Removing the registration on the computer also cuts off open connections right away.
- The credential is kept in the phone's secure storage and never left in logs or backups.
- WebSocket and file downloads are checked with the same credential.
- Cross-origin requests the web blocked are not opened up because of the app.
- While the PWA is frozen, the existing cookie method keeps working.

### 6.2 Push

Decided on 2026-12-25. The server on the computer sends directly to APNs and FCM. The two companies' servers and the lock screen see only the kind of notification and the bot name. Conversation titles, questions, commands, file names and sites are not sent. Where to put the keys is in [Send notifications to the phone app](../../phone-notifications.md).

When building answers from notifications (A5b), check the following.

- Does the server refuse an answer from a notification for a question already answered or ended?
- Is unlocking the phone required when allowing right from a notification?

### 6.3 Admin lock

There is a way to release it with the PIN. The server does not trust a phone merely saying that it checked a face or fingerprint.

Decided on 2026-12-25. Face ID and fingerprint are used only for the app lock. A phone with the app lock on asks for the phone's biometrics or passcode when the app opens, when returning after more than 1 minute away, and when entering an admin screen. The admin lock is still released with the PIN after that.

## 7. Flow for setting the first PIN

This is the way the user chose. The phone alone cannot finish it.

```text
Phone                       pitter on the computer
Request to set a PIN  ──►   shows a check number and the requesting device
Shows the same number       pauses remote screen input
                      ◄──   allow with Touch ID or the login password
Type the new PIN twice ──►  saves it and opens remote input again
                            tells the other registered devices
```

- **Remote input must be paused during approval.** A registered phone can control the computer's screen. If input is not blocked, someone holding the phone could press `Allow` on the computer from the phone and approve themselves. It must be impossible to press the approval window not only through screen input but also through terminals and agents' screen control.
- For the same reason, the `Allow` button alone is not enough; Touch ID or the login password is required. What to verify with on Windows is not decided.
- The request is cancelled after 2 minutes. The number works once.
- If it is denied on the computer, the phone says it was denied.
- Changing the PIN asks for the old PIN. The server does not ask now, so this has to be fixed.
- If the PIN is forgotten, a new one cannot be set from the phone. Delete it on the computer.
- The existing rules stay: five wrong attempts lock it, and once released it stays released for 10 minutes.
- A registered phone already uses terminals without a PIN. The PIN protects only the admin screens. If a phone is lost, removing its registration comes first.

## 8. Freezing and deleting the mobile web

| When | What to do |
| --- | --- |
| Now | Add no new features to the mobile web. Fix only security problems and breakage that makes it unusable |
| When sessions, terminals, files and Git can be used in the app | Delete the phone screens and PWA after the user has tried it for real and confirmed |

Check the following before deleting.

- The app does not rely on the server's old cookie method.
- Notifications that went only through web push arrive in the app.
- Screens and server paths shared with the desktop app have been told apart. Code the desktop uses is not deleted.
- What was done in a tablet's browser also works in the app.

## 9. Implementation bundles (proposal)

Install and use each bundle on the phone, take in the feedback, then start the next.

| Bundle | Content | Done when |
| --- | --- | --- |
| A0 connecting | Decide and build app authentication, connect by QR or code, disconnect notice, read-only lists in four tabs | A real phone connects to my computer and shows the status of bots and worktrees. Removing the registration cuts it off right away |
| A1 answering and chat | Answering on the first screen, answering one by one, chat, new task (server 7) | Away from home, I answer stuck work and hand over new work. Pressing twice does not allow the next command |
| A2 terminal | Terminal, key row, text size, session management | I run tests in a terminal on the phone and tablet |
| A3 files | List, find, code, large text, images, PDFs and video (server 1, 2, 4) | I open files in a worktree by format and send them to the chat. Formats that cannot be opened go to another app |
| A4 editing and Git | Editing, conflicts, comparison, commit, push, branches (server 3) | On the phone I edit just one file, commit and push it. Files changed at the same time are not overwritten |
| A5 notifications | Native push, answering from notifications (server 5, 6) | Things to answer arrive even with the app closed, and I answer from the notification |
| Deleting the web | Delete the mobile web after the checks in section 8 | Every desktop feature works as before |
| A6 computers | Screen control, simulator, browser spaces, my browser, keeping awake (server 10–12) | From the phone I control the computer's screen with dragging, scrolling, right click and the keyboard |
| A7 admin | PIN approval flow, Face ID and fingerprint, access and devices, Google connection (server 9, 13) | The PIN is requested on the phone and set by approving on the computer. Remote input cannot approve it |
| A8 teams and tickets | Editing bots and teams, workflows, tickets, schedule, creating worktrees (server 14) | The app has a way for every desktop feature |

A6 through A8 can be reordered by what the user wants to use first. If only the four features are ready and the web is deleted first, the computer's screen, tickets and settings cannot be used from the phone until A6–A8 are done. The user's condition for deletion is the four features, so point out this gap and ask again right before deleting the web.

## 10. Risks

| Risk | How to reduce it |
| --- | --- |
| orca's file methods differ from what is expected or are missing in older versions | Reading for A3 was confirmed in a test worktree. The first task of A4 confirms writing the same way. On computers without it, show the reason and turn the feature off |
| Terminals are slow or Korean composition breaks in React Native | Draw with xterm inside a WebView. On an iOS simulator, 60,000 lines (3.5MB) were drawn in about 1 second and Korean composition was correct. Real devices and Android are not checked yet |
| Large videos and PDFs use a lot of memory | The server streams in 512KB pieces, and video is read by range. Before passing more than 20MB to another app, ask first |
| A registered phone is lost | Remove it right away on the computer or another device. Whether the app has its own lock is asked together when authentication is decided |
| An agent and the user edit the same file | Check the save condition and point out mixed lines before committing |
| The app and server versions differ | The server reports the features it supports, and the app turns off missing ones with a reason |
| omd cannot check `DESIGN.md` | Tests check that the app's token values match `DESIGN.md` |

## 11. Verification

**Done with the mockup**
- An HTML mockup with fake data was pressed through automatically in Chromium and WebKit. Widths 320, 390, 430, 820 and 1180, 200% text, dark and light were examined.
- Contrast of 4.5 or more, touch targets of 48 or more, buttons without names, and overflow were checked. The calendar at width 320 cannot fit seven columns, so only its width is 45.
- Two synthetic personas tried answering with one hand and committing on the phone. This is not a test with real users. The problem of a double press allowing a command was found and fixed here.

**What the mockup could not confirm**
- The feel, haptics and system keyboard of a real iPhone, Android phone and tablet
- VoiceOver and TalkBack
- A real server, slow connections and large files

**To do while implementing**

| Target | Method |
| --- | --- |
| Server | vitest checks rights, device removal, save conflicts, answering ended questions and refusing external access |
| orca connection | Conformance tests run only in a test repository and worktree, which are deleted at the end |
| App | The main flows are checked automatically on an iOS simulator and an Android emulator |
| Accessibility | For each bundle, the main screens are checked with 200% text, reduced motion, VoiceOver and TalkBack |
| PIN | Test that input from the screen, terminals and agents cannot allow it while the approval window is up |
| Real use | For each bundle, the user installs it, does the work in the done condition and gives feedback |

## 12. What has to change in existing designs

This document is final, so it is time to fix them. They have not been fixed yet.

| Document | Place | Change |
| --- | --- | --- |
| Remote parity design | Section 2 non-goal `A native app and store distribution` | The native app became a goal. The distribution path is decided separately |
| Remote parity design | `caffeinate` in the section 2 non-goals | Keeping awake is turned on and off in the app |
| Remote parity design | The PWA choice in section 4 | Note that it changed to option C (native app) on 2026-12-23 |
| Remote parity design | `The PIN is set in the krill window on the local Mac` and `Setting, changing and removing the PIN … are possible only on the local Mac` in section 7 | Setting it for the first time and changing it also work on the phone. Removing it and releasing a locked PIN stay on the computer |
| krill design | The line that makes a native mobile app a non-goal | Move it to the goals |
| krill design | The lines saying the same web app is used at every width and describing the device cookie | Write the app's screens and authentication separately. Fix authentication after section 6 is decided |
| krill design | The description of the mobile web and PWA screens | Say that it is frozen, and remove it when the web is deleted |

## 13. Left to the builder

- Libraries for navigation, state management and lists. Code highlighting colors only keywords, strings, numbers, functions and comments, without a library (A3).
- Where the app lives in the repository and how it shares `packages/protocol`.
- How terminals are drawn. A2 decided on xterm inside a WebView. It uses the same input handling as the web, and when that code changes, the page is bundled again with `pnpm build:terminal` in `apps/mobile`.
- Platform implementations of sheets and haptics. System defaults are used first.
