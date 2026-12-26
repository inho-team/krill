# Pitter remaining work ledger

- Date: 2026-12-24
- Decision: Pitter is not moved into orca and continues as an independent product (user decision)
- Purpose: one session takes over work scattered over several sessions. When something is finished, update this table
- Related: [long-term roadmap](../specs/2026-12-23-krill-roadmap.md), [mobile app design](../specs/2026-12-23-pitter-mobile-app-design.md), [internal rename](../specs/2026-12-24-pitter-internal-rename-design.md)

## 1. 25 screen requests

The user requested these in the assistant chat, and they were handed over with only research and design done. The numbers are in the order requested.

### First bundle: daily annoyances and the screen frame

| No. | To do | Decided method | Status |
| --- | --- | --- | --- |
| 6 | The whole app screen shifts upward (defect) | Keep the hidden text of finished tool rows from leaving the chat area | Merged (#124) |
| 13 | Composer height | Start at two lines, grow with the text and stop at about 40% of the window height. Shrink after sending | Merged (#124) |
| 3 | Preview of sent images | Read with `files.readChatImage`. Allow only images attached to that chat, and show the file name on failure | Merged (#124) |
| 2 | New tab menu comes up empty | Let the worktree be picked in the menu. Show waiting chats too, most recent first. Retry when the agent list fails to load | Merged (#124) |
| 7 | Remove the selection area on the assistant screen | Delete the code that puts the area and target information before the message. Keep the code that hides it in old messages | Merged (#124) |
| 4 | Queue buttons as icons only | Provide tooltips and accessible names. `Resume sending`, `Save`, `Cancel` and the phone menu keep their text | Merged (#124) |
| 5 | Reordering queued messages | Use `agentSession.queuedMessageMove`. Support dragging and the ↑ and ↓ keys | Merged (#124) |
| 18 | Collapse the left and right panels | Buttons at both ends of the tab bar. Width and collapse are stored on the device. On the Mac ⌘B and ⌘L; while typing in a terminal, the terminal comes first | Merged (`588bd0b`). ⌘B and ⌘L are being added in the settings port |
| 19 | Tab shape | The active tab has a rounded background, overflow scrolls sideways, the close button shows only when active, hovered or focused, and the middle button closes | Merged (`28ef79b`) |
| 9 | Clean up the two icons in the tab bar | Splitting moves to the right-click menu of terminal tabs, and the three dots appear only when tabs overflow | Merged (`77b7354`) |
| 20 | Right panel tabs as icons | Ticket, file and branch icons with counts. Names go in tooltips and accessible names | Merged (`588bd0b`) |
| 21 | Remove the app rail | Remove it after moving the settings and "Needs you" entry points to the status bar | Not done. The left icon rail stays (user decision). On 12-26 only six were left (channels, Bots, connections, needs you, quick jump, settings), work screens moved to tabs, and phone access to the status bar |
| 22 | Version location | Remove `Pitter v…` from the status bar and put only the version next to the icon at the top left. Hidden in browsers | Merged (`20bc628`) |

### Second bundle: tidying screens and input help

| No. | To do | Decided method | Status |
| --- | --- | --- | --- |
| 25 | Parent and child tree of worktrees | Use only relationships recorded in orca. Children in another repository also appear only once, under the parent | Merged (#123) |
| 24 | File tree | 24px rows, guide lines, type icons, Git colors, distinguishing ignored items, filter, arrow keys | Merged (#126). Rows were set to 26px. Joining empty middle folders and moving by drag were not included |
| 23 | Status bar at the lower right | Keep awake → resources → ports → agent updates (only when present) → new Pitter version (only when present) → remote devices. "Needs you" and settings stay in the left icon rail | Merged (#127). Disconnecting devices and opening remote ports on this computer were not included |
| 1 | List of `/` skills and commands | Search and pick from the `agentSession.commands` list | Being implemented by the terminal and chat session in `feat/orca-ui` |
| 11 | Suggesting the next message | Show orca's suggestion faintly and only insert it with Tab. Provide a setting to turn it off | Being implemented by the terminal and chat session in `feat/orca-ui` |
| 15 | Working indicator and new message divider | Show elapsed time only when there is a start time. The read position is stored on the device | Being implemented by the terminal and chat session in `feat/orca-ui` |
| 8 | The assistant as a default Bot | Stage 1 only. Put it at the top of the list and open the existing conversation as is | Stage 1 merged (#125). For stage 2, settings and new conversation are #194, teams, tickets and workflows are in the [design draft](../specs/2026-12-25-pitter-assistant-as-bot-design.md), and separating assigned work and choosing are `feat/assistant-work` |
| 10 | Alignment of the usage card | Weekly on the left, 5-hour on the right. The place stays even without a limit | Merged (#129). A monthly limit uses the left place on plans without a weekly one |
| 12 | Simulator window | Show only devices of this computer. Without the SDK, show installation guidance in Korean | Merged (`77b7354`) |
| 16 | New team window | Mark the name as required and fold the rest into more settings. Label behavior is fixed in #118 | Merged (`77b7354`) |
| 17 | Font settings | Font and size for UI, chat, terminal and editor. Stored per device and can be reset to defaults | In progress in the settings port session |

### Third bundle: new features

| No. | To do | Decided method | Status |
| --- | --- | --- | --- |
| 14 | Log viewer | Pick Android, iOS, web and Pitter app logs in one tab. Not saved to files | Merged (#128). iOS was checked with a running simulator and web in Electron. Android could not be checked on a real device because this Mac has no SDK. The phone can view them too (user decision 2026-12-25, `Mobile app log viewer` below) |

## 2. Other work taken over

| Work | Status | Blocked by |
| --- | --- | --- |
| 19 screen spec defects (#118) | Merged | None |
| Receiving mobile updates and signing (#121) | Merged | Actual release needs the user's Expo sign-in |
| Replacing the installed app on this Mac | Replaced with `b26b250a` (#248) on 2026-12-26. The displayed version is still 0.5.0 | None |
| Notarizing and publishing 0.4.1 | The signed build is kept | The user has to enter an Apple app-specific password |
| Internal rename D (daemon and screen app) | Not started | Starts after using an installed app that includes C. The user grants screen recording permission on the remote Mac again |
| M5 quick jump (⌘K) | Merged (#130), phone merged (#149) | On the phone it opens from the magnifier on the first screen and finds conversations, Bots, worktrees, terminals, tickets and actions (only in lists already received). Changing the shortcut needs `Quick jump` added to the table of the settings port session |
| M6 team member main session ([design](../specs/2026-12-25-pitter-bot-main-session-design.md)) | Implemented (`feat/bot-main-session`) | Merging #194 and `feat/assistant-work`. Checked on an iOS simulator; real orca, web screens and Android could not be checked |
| Handing out work at the level of orca `orchestration` ([plan](2026-12-25-pitter-orchestration-parity.md)) | O1 merged (#153), checked on the local Mac and the remote Mac ([result](../../analysis/51-o1-task-stop.md)) | The installed app is replaced after user approval. The Windows host needs an agent sign-in. O2 is designed after using O1 |
| Mobile app A1 answering and conversation | Merged (#132) | Checked on an iOS simulator. Android could not be checked because this Mac has no SDK. Images in answers were added in A1e. Voice in the input field uses the system keyboard's dictation. Using orca dictation on the computer needs a recording module and a rebuilt app, so the user decides |
| Mobile app A1b conversation settings and queued messages | Merged (#139) | Choose model, effort and permissions per conversation (full access asks once more, and only values the computer accepted are shown as chosen). Edit and reorder queued messages (only when the computer's orca knows how). Choosing them for a new task was added in A1d |
| Mobile app A1c attachments | Merged (#140) | Pick photos and files from the library and send them with a message (50MB each, 20 files, 64MB in total; HEIC is received as JPEG). Sent images are shown small in the conversation and pressed to enlarge. Picked files are not kept on the phone and disappear on leaving the screen. There is no taking a photo directly with the camera |
| Mobile app A1d choosing for a new task | Merged (#145) | In New task, choose model, effort and permissions (full access asks once more), attach photos and files, and start. If nothing is chosen, the computer's defaults and the model set for the Bot are used. For the assistant, only files are attached. When continuing in an open conversation, files are not passed on, and it says to remove them |
| Mobile app A1e images in answers | Merged (#150) | See visuals drawn by an agent inside the conversation (height fitted to content, reload, expand, colors matched to screen brightness). Visuals run in an isolated WebView and cannot navigate elsewhere or open windows, and links show the address and ask before opening. In visuals that contain local images, scripts do not run. The server makes the document (`visual-page`) |
| Mobile app A2 terminal | Merged (#133) | Opening, creating and ending terminals, the key row, font size, paste and copying text were checked on an iOS simulator. For Android only the bundle was built. Tablets, real devices and connecting to a real orca remain to be checked |
| Mobile app A3 files | Merged (#134) | List, name and content search, text and code (select lines, copy, send to a conversation), images, PDF, video, passing to other apps. Change marks and sizes in the list go in with Git status in A4. On Android, PDFs are passed to another app and images cannot be zoomed |
| Mobile app A4a changes and commits | Merged (#135) | Change list, stage and unstage, diff view, check before committing (staged files, target branch, partly staged files), hash, files and push state after committing, Pull and Push. Commit and push are sent separately, so a failure of only the push can be told apart |
| Mobile app A4b editing | Merged (#136) | Edit and save text files (up to 200,000 characters). If the file changed on the computer meanwhile, it does not write; if the changes do not overlap, it shows the merged result with who added each line and then saves. If they overlap, it shows both versions side by side and lists the lines that will be lost before overwriting. Text being written stays on the phone. The app merges line by line (not on the server) |
| Mobile app A4c history and branches | Merged (#137) | Commit history (50 at a time), switching and creating branches, change marks in the file list |
| Mobile app A4d conflicts and discarding | Merged (#138) | Open and fix a conflicted file, then mark it resolved (blocked if conflict markers remain, asking whether to go on anyway). Continue or abort a stopped merge or rebase. Discard one file's changes in the diff view (not discarded if it changed during confirmation). There is no discarding several files at once |
| Mobile app A8a tickets | Merged (#142) | Open a ticket, change its state and assigned Bot, edit, delete and create. Open a new task for the assigned Bot with the ticket content filled in. There is no reordering |
| Mobile app A8b worktrees | Merged (#143) | Create a new worktree in a repository from the Spaces tab (name, finding a base branch). If no answer arrives, the same request is used to check whether it was created. Worktrees are deleted on their screen, but if something would be lost, such as uncommitted changes, the phone does not delete and says to do it on the computer |
| Mobile app A8c Bots and teams | Merged (#148) | Create, edit and delete Bots in the phone's settings (name, role, color, agent, model, tone, reporting, when blocked, traits, instructions, teams). Create, edit and delete teams (name, color, responsibility, members, lead). Removing the lead from a team leaves no lead. There is no editing of ways of working or Bot memory |
| Slack structure and channels in the mobile app | Implemented | Tabs changed to Home, DMs, Activity and More, and channels open. Spaces, computers and tickets are under More. Screens were checked on an iOS simulator with a test server, and receiving and creating channels and posting with the real server code. Android could not be checked. Creating channels and their settings are only on the computer |
| Mobile app A5a notifications | Merged (#174), waiting for keys | The server sends directly to FCM and APNs without the Expo relay (user decision 2026-12-25). Turn it on in the phone's settings and send a test notification; pressing a notification opens that conversation, run or browser space. Only the kind and the Bot name are sent, not conversation titles, questions or commands. The user has to [issue keys and put them on the computer](../../phone-notifications.md) for it to reach a real phone. Real APNs and FCM and Android could not be checked |
| Mobile app A5b answering from a notification | On hold (user decision 2026-12-25) | Notifications do not carry questions or commands, so the user would allow something without seeing it. If done, it is designed separately so that the phone gets the question directly from the computer and shows it. The server has to accept answers over HTTP and refuse questions that are already over. Allowing requires unlocking the phone |
| Mobile app A7a admin screen | Merged (#147) | Release the admin lock with a PIN in the phone's settings (messages for wrong attempts, locked, no PIN) and see access state and registered devices. Unregister other devices, make a registration code for a new device, and lock again. The released lock is not kept on the phone. There is no turning access on and off and no Cloudflare setup |
| Mobile app A7b app lock | Merged (#158) | With app lock on in the phone's settings, it asks for the phone's Face ID, fingerprint or passcode when opening the app, when returning after being away for over 1 minute, and when entering the admin screen (user decision 2026-12-25). While on, content is also covered in the app switcher. It keeps out someone holding the phone and does not replace the server's PIN. Setting a PIN on the phone is not done. Checked with Face ID on an iOS simulator; locking again after 1 minute was checked only with a unit test |
| Mobile app log viewer | Merged (#158) | `View logs` in the phone's settings shows recent logs of Pitter and running simulators (pick level, search, pause, clear). The server opens `logs/read` to registered phones (user decision 2026-12-25). Logs of my browser tabs are not given to the phone. Simulator logs could not be checked because the test server has no device |
| Mobile app A6a keep awake | Merged (#146) | See and change the connected computer's sleep prevention in the phone's settings (always, while agents work, do not prevent, keep the screen on too). `/api/v1/awake` was added to the server and works only on a server started by the desktop app. Sleep of other computers (registered devices) is not covered |
| Mobile app A6b computer screen | Merged (#151) | See and control that computer's screen with `View screen` under More > Computers. One finger tap is a click, dragging is a drag, a long press is a right click, sliding two fingers side by side scrolls, and spreading zooms in. Open the keyboard to enter text (including composing Korean) and press ⌘⌃⌥⇧ once to combine. Without control permission it says that only viewing works. Checked on an iOS simulator with a test screen. Two-finger gestures were checked only with unit tests; a real computer screen and Android could not be checked |
| Mobile app A6c simulators | Merged (#159) | Under More > Computers, `Simulators` picks that computer's iOS simulators and Android emulators to view and control (touch, home, back, lock, rotate, keyboard and Korean). The server was not changed. Checked on an iOS simulator with a test device (JPEG screen). Android emulator screens (H.264) and devices of a real orca could not be checked. There is no turning a device off |
| Mobile app A6d browser spaces | Merged (#161) | Watch the browser an agent uses in real time from More > `Browser`, the Activity tab and the button below the conversation. Take over to control it by finger, keyboard, paste and address, and give it back (choosing whether to save the sign-in for that site). Answer take-over, sign-in and permission requests, and pick the page's confirm windows, lists and dates on the phone. File uploads and prompts that take text work only on the computer. The server was not changed. Checked on an iOS simulator with a real Chrome page attached to a test server. The desktop app's browser, permission requests and Android could not be checked |
| Mobile app A8d workflows | Merged (#166) | Under More > `Workflows`, turn team and Bot workflows on and off, run them manually, and see steps and past runs. Answer human checks and choices and cancel a running one. Runs waiting for an answer are counted in the Activity tab, badges and `Needs you` on Home, and work in channels also leads there with `Decide`. The server was not changed. Approving, choosing, running, canceling and turning on were checked on an iOS simulator with the real runner. The button to a Bot step's answer and conversation, `Decide` in channels and Android could not be checked. |
| Mobile app A8e schedule | Merged (#170) | More > `Schedule` shows the calendar and that day's events, daily runs of enabled workflows, and overdue events. Create, edit, delete and mark events as done, and writing one line fills in the fields. Hand work to a Bot or workflow at the start time and go to that run. Search covers all days and shows dates (Google only the chosen month). Events in the default Google calendar connected on the computer can also be created, edited and deleted. Connecting and disconnecting are done on the computer. The server was not changed. Checked on an iOS simulator with the real runner and a test calendar. A real Google account, daily rows, past events, wide screens and Android could not be checked |
| Mobile app A8f editing workflows (R3) | Merged (#177) | On the phone, create a new workflow, add, edit, delete and link steps, and delete ones that were added. Instead of a canvas, steps are pressed for editing in a list in running order. A new step goes between the chosen step and the next. Before saving it exists only on that screen, and leaving asks. If another device changed the content during editing, the server refuses the save (`?base=`) and the phone asks which to use. The computer screen does not send `?base=` yet, so the later save wins. The rules for editing the graph are shared with the web in `packages/protocol`. Creating, adding, linking, deleting, saving, conflicts and leaving without saving were checked on an iOS simulator with a real server. Choosing a review step and the worktree to work in, wide screens and Android could not be checked |
| My browser tabs on the phone (A6, R3) | Implemented (#229) | Releasing the admin lock in the phone's `Browser` shows my tabs on the computer. While a tab is taken over, the computer's window shows only `Being controlled from the phone`, and it returns when given back or not viewed for 10 minutes. New tabs, reopening closed tabs, answering alert windows and site sign-ins, and opening blocked new windows work. Controlling and giving back a signed-in tab were checked in desktop app tests, and the phone screens on an iOS simulator and Android emulator with a test server and headless Chrome. Site sign-in (HTTP), passkey guidance and a real phone could not be checked |
| Uploading phone files to a page (A6, R3) | Implemented (#230) | When a page controlled from the phone (my tab, agent space) asks for a file, pick a photo or file on the phone to upload. The file is kept in the computer's data folder and deleted when the page closes. What the page received was checked in desktop app tests, and the picker on an iOS simulator and Android emulator. A real phone could not be checked |
| Sending a page element to a chat from the phone (A6, R3) | Implemented (#230) | Press one element of a page controlled from the phone and send it to a chat with a message and image. Move to the outer or inner element and preview what will be sent. Zoomed sites, scrolled pages and iframes from other origins were checked in desktop app tests, and everything from picking to sending on an iOS simulator and Android emulator with a test server. A real phone could not be checked. With this, the rest of A6 and A8 is finished |
| Mobile app wide screens | Merged (#160) | Above a width of 640, a purple rail stays on the left instead of the bottom tabs, and from 900 the rail, list and work screen are side by side. Choosing in the list changes only the work screen. Checked in landscape and portrait on iPad and iPhone simulators. There is no secondary compare pane at 1160 or more yet. Android tablets and foldables and an iPad with the on-screen keyboard could not be checked |
| Mobile app Android check | Implemented (`fix/mobile-android`) | Checked on an Android 16 emulator connected to a test server. This row replaces the "Android not checked" notes in the other rows of this table. Registration, Home, DMs and Activity, answering questions, Korean input and keyboard, terminal input, viewing files (PDFs passed to another app), posting to channels and threads, touch, drag and keyboard on the computer screen, iOS simulator screens (JPEG), and landscape and portrait at tablet width work. Change diffs, editing and saving files, workflow approval, taking over the browser (Korean, dates, lists, giving back) and app lock work too. For tickets, schedule and the rest of settings, it was seen only that the screens open. Seven things were fixed: the computer screen not appearing at all; staying at `Opening` on hardware decoders that output no picture (it switches to a software decoder after 3 seconds); input errors on reconnecting; `Loading` remaining after passing on a PDF; the keyboard not coming back after being lowered with the back button, and the browser's `Return` being hidden; windows such as text copy and enlarged images staying visible after locking (the same on iOS); and content showing in the app switcher. When the app switcher is opened right after viewing the app, the screen just viewed is visible; this is Android behavior and cannot be prevented. A native module that covers the app switcher (`modules/recents-cover`) was added, so the app has to be rebuilt. Notifications, Android emulator screens (H.264), foldables, a real phone and a real orca could not be checked |
| Matching Bot DMs on the phone to the web's threads | Merged (#244) | The server and protocol were not changed. Opening a DM, sending a message, choosing a worktree and threads were checked on an iOS simulator and Android emulator with a test server. Talking without a worktree, replying in a thread, and questions from a DM appearing in the list were seen only on iOS. In landscape on an iPad simulator, the chosen Bot stays marked on the left when a DM, thread or main conversation is open. A real server, a real orca and a real phone could not be checked |
| The app did not quit when ended while opening a device's page | Merged (#246) | While opening an https page of a device that does not answer, the browser proxy did not close and quitting stalled. Checked with a built app before and after the fix. It was found while looking into closing the app taking over 20 seconds after `browser-via.test.ts` ended in the CI of #244. Whether that failure was caused by this defect is unknown. It did not happen again in 12 repetitions with the code before the fix |
| Porting Orca's browser, emulator and tab groups | Merged (#227) | The session in charge was closed and this ledger took it over. Everything in `feat/orca-browser-device` and `feat/orca-tab-groups` is in this branch. After merging, check the keychain and Touch ID, importing Chrome and Safari data, real sign-ins and passkeys, and pasting a picked element in the installed app. Real phones and screens of remote devices also remain |
| Connections: SSH, SFTP, FTP, DB, Windows remote ([design](../specs/2026-12-25-pitter-connections-design.md)) | C1 (SSH) merged (#226, #228), SFTP of C2 merged (#234) | From the computer and the phone, connect to saved servers over SSH ([C1 results](../../analysis/53-connections-ssh.md)) and move and edit files ([C2 results](../../analysis/54-connections-sftp.md)). Uploading, downloading, editing and deleting over SFTP were checked by API on a real macOS server, and slow transfer of small files was fixed. Trying a real server on screen and checking memory in the installed app remain. FTP was to be done as task 7 of the [C2 plan](2026-12-25-pitter-connections-c2.md) after using SFTP, and on 2026-12-26 it was postponed until there is a need to use a server with only FTP (user decision) |

### Follow-ups from the #227 review

Eight of the things left out of #227 were fixed in #236. What was decided while fixing them is as follows.

- On localhost pages of other devices, passwords are neither saved nor filled in. Even if the address looks the same, it is a different server.
- Profiles created automatically for each place do not count toward the limit of 50. The limit applies only to profiles made by people.
- Site icons in the visit history are fetched without sending sign-ins, because it is unknown which profile was used for the visit.
- `pitter-import-*` copies in the temporary folder are deleted only when the process that made them has ended.

The keychain protection that was to be confirmed before release was fixed in "Keychain protection" below.

### Follow-ups from the #229 review

When two phones took the same tab at the same time, the earlier connection was overwritten without being cleaned up, or the tab was lent before giving back had finished. This was fixed. Now only the phone that took it later uses it (`take()` in the server's `browser-lent.ts`).

Turning on element picking or attaching numbers while my tab was loading sometimes froze an iframe in the page so that loading never finished (reloading cleared it). This was fixed. The cause was turning on `Target.setAutoAttach` while an iframe was opening. Now the top page is handled first, and iframes are attached after loading ends. Pages that never finish are attached after 10 seconds (`frames.ts` in `packages/browser`).

| Remaining work | What is known |
| --- | --- |
| In desktop tests, the app rarely starts without its window appearing (`browser-login` in CI) | In a stalled app the main thread is idle and does not answer debug queries either. It did not happen in 300 repetitions of only starting. The cause is unknown |
| Once, the desktop tests stopped midway and hit CI's 30 minute limit (2026-12-26, second run on main with #248 merged) | There was no log for 15 minutes after `design-cli.test.ts` ended. The next in line seems to be `updates.test.ts`. It did not happen in 15 repetitions on this Mac, and rerunning the same commit passed. The cause is unknown |
| The first test of the web's `new-worktree.test.tsx` failed once in CI (first run of the same commit) | It went over the 1 second wait for the branch list. It did not happen in 12 repetitions on this Mac. The cause is unknown |

### The defect where update windows stopped the server

On macOS, a message window opened without a parent window blocks the main thread until answered. The server is in the same process, so phone connections and the `pitter` command stopped too. All update windows are now attached to a Pitter window, and automatic checks notify with a macOS notification instead of a window. Pressing the notification asks in a window. The same version is notified only once while the app is running.

The question after a download finishes does not bring a window to the front. If a window is visible it is attached there, otherwise a notification is used. If the window disappears while asking, it counts as cancel.

So that a new version can be noticed even with Pitter notifications turned off in macOS, the version found is shown in the status bar as a `Pitter <version>` button. Pressing it opens the same window as `Check for Updates…` in the menu. If the installer was already downloaded, it is not downloaded again after the app is reopened; the hash is checked again and then it asks to install. This was tested in real Electron with a fake release. It was not checked with a real new release in the installed app.

What was not fixed, and why:

| Left | Reason |
| --- | --- |
| Confirmation on leaving a page in a browser tab (`showMessageBoxSync` in `browser-host.ts`) | Electron's `will-prevent-unload` needs an answer on the spot. It appears only when the user pressed close or navigate on this computer, but the server stops until it is answered. The confirmation for unsaved text in the Pitter window was changed to block first, ask separately and repeat the action (`leave.ts`). When a link in a page is pressed, Electron does not tell the destination address, so the same method cannot be used |
| The window saying old data could not be imported (`showErrorBox`) | It appears before the server starts, and the app ends right after |
| File and folder picker windows (`showOpenDialog`) | Confirmed in real Electron that they do not block the main thread even without a parent window |

### First run, channel participants, skins for the navigation area

Took over the `manual-live` branch, which another session made and did not open as a PR.

| Changed | Content |
| --- | --- |
| Channels | Choose teams and bots to create a channel. Also created on the phone. Calling everyone accepts only `@all`; `@팀` ("team"), `@전체` ("everyone") and `@team` return an error. Without a tag, only the assignee or the one receiving the thread answers |
| Bot permissions | If a stored permission is not supported by the engine, it is lowered to asking for approval |
| Skins | Applied only to the top bar and the left navigation area. There are six: orange (default), navy, purple, white, black and blue. The setting to pick the left sidebar color separately was removed |
| First run | Start with one of channel, ticket, connecting this Mac or registering a phone. The phone's connection screen guides to opening camera settings and entering directly |
| Other | Changing branches reads open files again. A render missing sentence audio does not start, and the default output does not overwrite earlier results |

In the orange skin, the green and yellow state dots in the worktree list have low contrast. The phone changes them to the text color, but this place on the web is unchanged.

### UI check

U1 (`pitter design check` and the `pitter-design` skill) was made in `feat/design-check` (before merging). What was confirmed and the limits are in the [result](../../analysis/55-design-check.md).

| Remaining work | What is known |
| --- | --- |
| Fix four contrast errors in Pitter's screens | The number badge in the left icon rail (4.24:1) and the name icons "서", "하" and "태" (3.61, 3.99 and 4.36:1). The colors change, so this is done separately |
| A way to measure states that open only at phone width | An agent cannot set the page size of a space |
| Designing U2 (result screen inside Pitter) | Start after merging, running the command once in the installed app, and the user trying it |

### Every feature as a command

The parity table (P0) and `pitter capture` (P1) were added in #280. See the [results](../../analysis/56-cli-parity-capture.md) for what was checked and the limits.

| Remaining | Known |
| --- | --- |
| Check that the front app stays in front while the installed app takes several captures | The built app made no call that raises a window |
| P2 tickets, worktrees, sessions | 20 calls without a command. Splitting the help text and the confirm value for deletes belong here |
| P3 teams, bots, workflows, channels; P4 Git, files, review, logs; P5 the rest | 22, 34 and 134 calls. Split P5 again before starting it |
| "Idle" and "Default" labels in the Bots panel | Nearly unreadable in the default skin. Found while reviewing captures, not fixed |

### Keychain protection

Another program of the same user could run code under Pitter's name and read Pitter's keychain items. This was blocked as follows.

- The app's executable does not run as Node. The `pitter` command moved to the official Node inside the app (`scripts/node.mjs` downloads it with a pinned version and hash), and reading data moved to Electron's `utilityProcess`. Node keeps its distributor's signature so that it does not appear as Pitter. The app grows from 347.5MB to 470.5MB and the DMG from 182.5MB to 223.8MB (measured by packing the same main before and after the fix in the release way).
- Node's symbols are not stripped. Stripping saves 24MB (3.4MB compressed), but it breaks the distributor's signature so it does not run, and signing again makes it a signature of the Pitter team.
- Running the `pitter` command with the Electron binary itself, without including Node, was not chosen. In a `sandbox-exec` (`deny default`) that allows only reading files, writing to `/private/tmp`, running processes and opendirectory lookups, it ended with SIGABRT. In a sandbox that blocked only access to the window server and writing to `/Users`, it ran. The official Node ran in both.
- Swapped bundles and libraries signed by other teams are not loaded. `disable-library-validation` was removed from the app itself and kept only on the video engine.
- The app installed on this Mac is also signed with the same entitlements and hardened runtime as the release. For both ways, `scripts/check-signed.sh` checks the settings and stops if they differ.
- An updated app opens items made by the previous version without a confirmation window (used for the move). With an app and items under a test name, all four combinations of local and release signatures for the previous and new versions were checked. An app signed adhoc could not open them.
- The `pitter` command on other devices uses the Orca app on that device, so it does not change.
- The key moved to a new item (`Pitter 2`) and the old items are deleted. The signing requirement checks `PitterKeyGeneration`, so older releases cannot open the new item without a prompt ([design](../specs/2026-12-26-pitter-keychain-item-design.md)). After a rollback to v0.5.0 or earlier, logins and passwords have to be entered again. Older releases can still overwrite the item.

Remaining:

| To do | Where to fix |
| --- | --- |
| Remove the path that opens old keys (`PITTER_OPEN_OLD`) once nobody updates straight from v0.5.0 or earlier | Desktop `old-key.ts`, `open-old.ts`, `move-keys.ts` |
| Decide whether the installed app refuses Chromium debug arguments given at startup | Desktop `entry.ts` |
| Screen files (`Resources/web`) are outside the bundle whose integrity is checked. Move them inside | `electron-builder.yml`, the server's serving of screen files |
| The Windows build does not turn on the bundle's integrity check. It is a remote window without keychain items, and an app started on real Windows could not be checked | `pack:win` in the desktop `package.json` |
| Check whether Apple notarization accepts the app with the official Node. It was not uploaded for notarization this time | `scripts/dist-mac.sh` |

### Virtual city scene

The work of `feat/cinematic-city`, which had stopped, was moved to the latest main. The video engine's `cinematic` scene draws a Gangnam-style boulevard with Cycles in Blender 5.3. Blender is not put in the app; the one installed on the rendering Mac is used.

What remains is as follows.

- `quality: "cinematic"` and rendering a whole video have not been checked yet. Only two 1080p frames at draft quality were checked with a real Blender.
- When a job is canceled, Blender ends after finishing the frame it was drawing.
- The frame cache has no size limit.

### Scope held by other sessions

The user assigned these directly. Work in this ledger checks the state of that session before changing the files below.

| Work | Branch | Mainly changes |
| --- | --- | --- |
| Orca-style left and right panels and top tabs | `feat/orca-sidebars` | Panel and tab components in `chrome/`, `git/` panels |
| Porting all Orca settings | `feat/pitter-settings` | `settings/`, shortcuts, fonts, editor settings |
| Orca's browser and emulator | `feat/orca-browser-device` | [Result](../../analysis/52-orca-browser-device-terminal.md). `browser/`, `device/`, `browser-*` and `extensions/` of the desktop |
| Orca's terminal tools and tabs | `feat/orca-tabs` | The same document. It contains `feat/orca-ui`, so it is merged after that |
| Orca-style terminal and chat screens | `feat/orca-ui` | The body and composer shape in `terminal/` and `agent/` |

### When running screen tests

When working in several worktrees, give each worktree a different `PITTER_E2E_PORT`. Without it, a server already running on port 5174 is used as is, and another worktree's code is tested. In #234 this made 9 tests fail wrongly. Screen tests do not run in CI, so a PR that changes screens runs them by hand before merging.

## 3. Order

1. Merge #118, #121 and the worktree tree (25), and replace the installed app on this Mac.
2. Merge the first bundle and check it in the installed app.
3. Go on with the second and third bundles the same way.
4. Move on to the mobile app, M5, rename D and M6.
