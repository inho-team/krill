# Roadmap for porting Orca's terminal and chat to Pitter

On 2026-12-24, Pitter `2972df5` was compared with [Orca 791edad3a27](https://github.com/stablyai/orca/tree/791edad3a279877609a19a0681a81b624ac031ad). Since the previous Orca baseline, 3,094 commits had been added, and 682 files had changed in just the two renderer directories `terminal-pane` and `native-chat`. The default settings in the source were compared, and the dimensions of the same sentences were compared between Orca's component examples and Pitter's mock conversations. The port branch was integrated up to Pitter `43208ea6`, which includes the mobile terminal, image viewing and screen control. The whole chat pane was compared. The outer frame of the app and the actual screens per provider remain to be compared.

**The biggest difference is how a running process is treated when the view is switched.** In supported sessions Orca overlays the chat on one split pane. In Pitter today, pressing "Open in terminal" makes the server build a resume command from the provider's session ID and open a new terminal. If this command were wired to the view switch button as is, every switch could create a new process.

## Separate the source used for comparison from the source used for builds

- The latest UI is checked in `docs/references/orca-ui`, a separate working tree that holds Orca's `main`. In other working trees, use the commit in the link above.
- In Pitter, `packages/orca-client/scripts/bundle.mjs` checks the commit of `docs/references/orca`. That path stays pinned to the existing `2bff2a6317e7cfbd7edc011fe96d4649975b696e`. A UI comparison alone is no reason to update the client dependency in bulk.
- The web uses only the Pitter protocol. New response formats are interpreted in `packages/orca-client`, and support and errors are stated explicitly in the server and the protocol. The source of the copied palettes and the MIT notice are in `apps/web/NOTICE.md`.

## Verify the colors and widths of the Slack structure

On 2026-12-26 the basic view was removed and the Slack structure became fixed. The color variables of `.ch-mode` apply to the chat, split pane titles and the terminal search box. The terminal's ANSI colors follow the existing setting. Agent conversations align the sender and the body on the left and raise the maximum width to 1,100px. Terminal chat, which has no sender, does not leave an empty avatar column.

`6042c6f9` and the channel screen `aa482e1a` were merged in a temporary copy, and three places were checked.

- In `App.tsx`, keep switching between channels and threads and choosing a channel when attaching a session, and wire the tab's split and zoom menus together.
- In `AgentItems.tsx`, place a `Byline` before both the user body and the response body. Keep message IDs, quote and copy actions, progress state and the spacing of a response before tools.
- In `docs/analysis/README.md`, keep the links to both document 47 and document 49.

In the temporary copy, 20 channel tests passed in Chromium and WebKit. In a 1,536px window the user name and the body started at 1,448.5px and 1,130.5px respectively, and after the fix both started at 449.5px. `visual-channel-mode.spec.ts` checks both themes at 1,240px and 1,536px in a build that includes the channel screen. It also checks terminal search results. `ad7e6928`, which includes the channel screen, was merged into the port branch, and a total of 242 chat, terminal and channel tests passed in Chromium and WebKit.

## Items matched in stage 1

| Item | Basis in Orca | Change in Pitter and how it was checked |
| --- | --- | --- |
| Terminal density | `src/shared/settings/default-global-settings.ts`, `src/shared/terminal/appearance/terminal-padding.ts` | In `TerminalPane.tsx` the desktop line height went from 1.7 to 1, and the padding from 16px top and bottom and 20px left and right to 4px on every side. The default font size changed from 13px to 14px. Saved sizes are kept, and so are the phone's 12px, line height 1.7 and 14px padding. |
| Color and controls | `src/shared/terminal-themes/defaults.ts`, `src/renderer/src/lib/pane-manager/pane-terminal-options.ts` | The dark screen uses Ghostty Default Style Dark, and the light screen Builtin Tango Light. Both include the selection and the 16 ANSI colors. The default wheel multiplier is 1.15 and the fast scroll multiplier 5. A block cursor leaves only an outline when focus is lost. Scrollback is 5,000 lines as before. |
| Split panes | `src/shared/terminal/appearance/terminal-pane-opacity.ts` and the global settings | In `SplitView.tsx` the divider went from 1px to 3px. An inactive terminal gets 90% opacity with a 140ms transition. While a tab lives, it remembers the pane that last took input, and opening a new split selects the new pane. |
| Conversation width | `native-chat/appearance/native-chat-appearance-style.ts` | The default column is 46rem and the body is inset 5px on both sides. Subtracting the 16px input padding on each side from Pitter's outer width of 768px gives 736px, and the body is 726px. These dimensions were kept, along with 40px above, 32px below and 16px between rows. |
| Reading position | `native-chat/viewport/scroll/native-chat-autoscroll.ts`, `NativeChatJumpToLatest.tsx` | `use-stick.ts` separates the 4px distance at which auto-follow resumes from the 48px distance at which the button appears. Scrolling up 5px is enough not to be pulled to a new answer. With 49px or more left, a 32px button appears at the bottom center. It sits 12px from the bottom, and clicking it keeps the text being typed and the focus. |

## Port status and remaining verification

| Stage | Ported behavior | Remaining verification and limits |
| --- | --- | --- |
| 2. Switch in the same pane. | The chat opens and closes while the terminal is kept. For the same session, the draft and the reading position are restored. | Synthetic conversations were attached to real shells on two macOS machines and one Windows machine, and 20 switches per browser confirmed the shell, the draft and the reading position. Sending to real agents on the two hosts remains to be tested. |
| 3. Operate the terminal. | Implemented: fonts per platform, search, nested left/right and top/bottom splits, dragging to adjust the ratio, double-clicking to reset, and zooming and restoring the selected pane. On the desktop, right-clicking a tab offers the split and zoom commands. | Verified in a test shell: Korean composition events, multi-line paste, modifier keys and web links, and returning from the alternate screen. Switching size control between phone and desktop was confirmed in a browser. Relative paths and jumping to a line were confirmed on macOS and Windows PowerShell. 2-set Korean (Dubeolsik) input was confirmed in macOS WKWebView. The bytes per keyboard mode on Windows and Linux shells remain to be verified. |
| 4. Navigate the conversation. | Implemented: question ticks with previews, search, keyboard movement, copying the original text, and jumping to the latest message. | In a mock history of 1,000 turns, the line being read moved by no more than 1px even when a row before it grew by 315px. Regular chat and terminal chat both read earlier history. On hosts where the provider session cannot be confirmed, terminal chat shows only the latest 100 items. |
| 5. Compare the screens. | The same conversation was opened in Chromium at widths of 390px, 608px and 920px and compared in the light and dark themes. | The basic dimensions of the bubbles and the desktop composer were measured. The approval card in both themes and the attachment sizes were compared. The position of an answer after a tool group matches. In the composer with the same options, pixel differences remain at icon edges. |

### Empty conversations and terminals on real devices

On 2026-12-25 the port branch was moved onto Pitter `873da3d5`, and a separate worktree per device was made in a test repository. In Chromium, each of the two Macs passed 12 terminal tests and 4 phone size control tests. On Windows, 13 passed at first; after commands for PowerShell were added, multi-line paste, returning from the alternate screen, and opening the second line of a file by relative path passed too. The test that reads key input bytes with the POSIX tty module was left out on Windows. For the Windows shell, too, the browser was opened on a Mac.

`apps/web/e2e/agent-empty.spec.ts`, given `PITTER_E2E_HOST` and a separate `PITTER_E2E_PORT`, runs only in test worktrees made with that port. It opens a Claude conversation without a first message through the real Orca's `createEmptyAgentSession`, and checks that the `agent.snapshot` and `agent.commandsResult` of the same session arrive. Before the fix, the notice that it was connecting stayed on screen even after the first snapshot arrived. Now, when `AgentPane.tsx` receives a snapshot whose device and session match, it shows the input hint even if the history is empty.

It was verified six times in total, once each in Chromium and WebKit on the three devices. The slash menu was opened, a Korean draft was written, and the width was reduced to 820px. The draft also remained after the browser's WebSocket was cut and a snapshot of the same session arrived over a new connection. It was also confirmed that the web issued no `agent.send` or `agent.create`. Answer generation by a real model and sending to an agent running in a terminal were not verified. After finishing, the worktree lists of the three devices were queried again to confirm that the test prefix was gone.

### Test results

- After adding viewing of several images and zooming at the pointer, `pnpm check` had 3,145 passed and 3 skipped. In Chromium and WebKit, 146 mock tests of regular chat and terminal chat passed.

- After adding the pane split button and shortcuts, `pnpm check` had 3,145 passed and 3 skipped. In Chromium and WebKit, 165 mock tests of chat, terminal, tabs, tablet and phone passed. The 3 tests that touch through Chromium's developer tools were left out in WebKit. Horizontal overflow on an 820px screen was fixed, and the input target was confirmed four times in each browser when opening a chat in an inactive pane and when moving to another pane right after closing a chat.

- After adding view restoration for split panes, `pnpm check` had 3,143 passed and 3 skipped. In Chromium and WebKit, 134 mock chat and terminal tests passed. In both browsers the switch button measured 18×24px at a width of 1,440px and 44×44px at 390px.

- After fixing the connection notice in empty conversations, `pnpm check` had 3,140 passed and 3 skipped. In Chromium and WebKit, 130 mock chat and terminal switching tests passed. Tests on real devices are recorded separately above.

- After moving the question card above the composer, 130 chat and terminal switching tests passed in Chromium and WebKit. The font and border were matched, and the 10 question tests passed again. `pnpm check` had 3,132 passed and 3 skipped.

- After fitting the maximum composer height to the chat pane, 126 chat and terminal switching tests passed in Chromium and WebKit. `pnpm check` had 3,132 passed and 3 skipped.

- The approval card and the composer were changed on top of Pitter `aa998c75`. In Chromium and WebKit, 124 chat and terminal switching tests passed. After a fix that shows the whole command when `ResizeObserver` is missing, the 10 approval and composer tests passed again. `pnpm check` had 3,132 passed and 3 skipped.

- Live updates were applied on top of #132, and 104 regular chat and terminal switching tests passed in Chromium and WebKit. They confirm that the draft remains when the content of the same answer changes, and that when the subscription drops the latest history is read without repeating input.

- After adding loading of earlier conversation in terminal chat, 100 regular chat and terminal switching tests passed in Chromium and WebKit.

- On 2026-12-25, after moving onto #130, 40 tests of terminal search and switching, settings, tabs and quick open passed in Chromium and WebKit. `pnpm check` had 3,019 passed and 3 skipped.

- On 2026-12-25, after matching the model and permission buttons and message times, 96 related tests passed in Chromium and WebKit. After moving onto #129, `pnpm check` had 3,015 passed and 3 skipped.

- On 2026-12-25, after applying replies and tool groups, 96 chat, composer and terminal switching tests passed in Chromium and WebKit. Before merging #128, `pnpm check` had 2,998 passed and 3 skipped. The conversation position is checked in `apps/web/e2e/agent-mock.spec.ts`, and keeping a reply while switching to the terminal in `apps/web/e2e/terminal-chat-mock.spec.ts`.

- After adding image notes, 80 chat and composer tests passed in Chromium and WebKit. `pnpm check`, run package by package in sequence, had 2,984 passed and 3 skipped. It was then moved onto the status bar change #127, where the full typecheck, 59 related web tests and 31 server tests passed.

- On 2026-12-25, after adding file links, `pnpm check`, run package by package in sequence, had 2,971 passed and 3 skipped. It was then moved onto the file tree change #126, where the web typecheck, 60 related unit tests, and 24 file, approval and chat switching tests in Chromium and WebKit passed.

- The 11 tests of `apps/web/e2e/terminal.spec.ts` and the 4 phone size control tests passed on the local Mac and on the remote Mac. Real shells were opened with Chromium in test-only worktrees on both devices. The tests covered running commands, changing the PTY size, restoring output after a reload, responding after 300,000 lines of output, single Korean input, nested splits and restoring the selection, multi-line paste and the alternate screen, Korean composition, web links and file links. Search results in real output were stepped through back and forth, then closed with Esc, and the next command was run. Composition used Chromium's input method events. For web links only the request for a new window was checked, and no external site was opened. The worktrees were deleted after the tests.
- Four Chromium tests of `mobile.spec.ts` also passed on the same server. In a 390×844 window a test code was registered and a shell opened, and the column count of `stty size` was confirmed to be below 70. Pressing the restore button in a 1440×900 window or leaving the phone window took it above 70 columns. Only in the test, 1 minute was shortened to 2 seconds. No real phone or outside network was used.
- In Chromium and WebKit, 125 mock tests of chat, terminal, settings, composer, app frame, tablet and tabs passed. After the queue was changed, 12 related tests passed again. The 3 Chromium-only touch tests were left out in WebKit. They also check position correction in a 1,000-turn conversation, the boundary between 511px and 512px, and queue editing at 390px.
- The test that switches between terminal and chat 20 times checks that the xterm element, the draft and the focus are the same. It does not prove that a real agent received a message. For terminal sending, a mock RPC checked that Enter is blocked while an approval is pending, after the session is replaced, after a disconnect, and when a write confirmation is missing.

### Comparing the terminal body and the search box

In Chromium on macOS, an example combining Orca's default terminal options with `TerminalSearch` was compared with Pitter's `?mock=1&lang=en&chat=terminal-compare`. Both used SF Mono 14px, weights 500 and 700, line height 1 and 4px outer padding. Both apps printed the same Korean text, digits, the 8 regular and bold ANSI colors, and two lines of Ready. The versions of the web xterm and its addons were matched to Orca, but Orca's own patches and Pitter's xterm for the daemon were not changed.

- On macOS, the body of an 800×440px pane including the title row is 784×400px, with 93 columns and 25 rows. Raising the pane height to 464px makes the body 784×432px, with 93 columns and 27 rows. The scrollbar is 7px wide. The minimum contrast is set to 4.5 on a light background and 3 on a dark one.
- Searching for Ready shows 1/2 in a 372×34px box 8px from the top right. Shrinking the pane to 300px turns it into two lines of 284×62px. Drawing is clipped to the area including the padding, so that the highlight line in the first column is not cut off.
- The body without cursor focus, the screen while searching, and the narrow search screen were compared in both themes. None of the six pairs had a pixel with a different RGB value. This result holds only for comparing the examples above in the same browser.
- The search term and the case and regex options are kept per pane. A search term over 2,048 bytes in UTF-8 is not searched. While searching, ⌘⇧G goes to the previous result instead of opening the Git panel.

### Opening the right-click menu in the terminal body

Orca's `terminal-pane/context-menu/TerminalContextMenu.tsx`, `controller/TerminalPaneSurface.tsx`, `ui/menu-item.ts` and `ui/menu-surface.ts` were compared. On the desktop, right-clicking the body or pressing Shift+F10 opens that pane's menu. The arrow keys, Home and End move through it, and Esc returns to xterm. Opening it on a pane that is not selected still splits or zooms that pane. While zoomed, the item for equalizing sizes is hidden. The phone keeps its existing touch behavior.

- In Chromium, two panes were opened in a 1440×900px window and the Korean menu was measured. After adding handing off work, forking a session and copying context, it is 240×560px in both the light and dark themes, with a row height of 26px, 15px icons, 6px outer padding and a corner radius of 12px. The background colors are `#ffffff` and `#171717` respectively. The full menu height changes with the number of commands shown.
- Adding selected output to the chat quotes it after the existing draft with a title and a code block. It does not send. `terminal-pane-menu-copy-actions.ts` and `native-chat-quote-selection.ts` were the reference. After removing hidden characters, it uses a fence longer than the longest run of backticks in the body. A sentence after a Unicode paragraph separator is included in the quote too.
- Copying keeps the original text. Pasting follows xterm's paste mode, and if the pane or the view changes while waiting for clipboard permission, the input is dropped. The test replaces the browser clipboard with mock data and prints the characters that reached the terminal, to confirm there is no duplicate input and no input into another pane.
- Clearing the screen and resetting the terminal are also applied to the connected Orca. For a terminal opened on a Pitter daemon they apply only to the current pane.

After adding the menu, `pnpm check` had 3,154 passed and 3 skipped. In Chromium and WebKit, 154 mock chat and terminal checks passed.

#### Clearing the screen and resetting input modes are separate

- "Clear Screen" clears the xterm scrollback in the current pane and moves to the bottom. It also clears the history stored on the host through Orca's `terminal.clearBuffer`. "Reset Terminal" follows `buildProcessBoundaryGround` in `terminal-mode-reset-profiles.ts`: it leaves the alternate screen and resets the keyboard, mouse, paste and cursor modes. On Windows ConPTY it keeps focus reporting. On the host it calls `terminal.resetInputModes`. Neither action sends characters to the shell.
- The server checks that the requesting window is attached to that terminal. When the host confirms the action, `TerminalRelay` drops the existing snapshot and accumulated output and renews the subscription. While it waits for a new snapshot, it ignores late output from the old subscription. If the host refuses, the existing subscription is kept and the user is told. If the new subscription fails, every window is asked to reconnect.
- On 2026-12-25 a test Orca terminal on a Mac was opened in two windows. A line cleared in one window did not come back when the other was reloaded. Resetting the terminal on the alternate screen restored the normal screen's history in the second window, and the same shell variable was readable after reconnecting. It passed twice each in Chromium and WebKit. ConPTY focus reporting was confirmed in an xterm unit test, and resetting on a real Windows device remains to be verified.

#### Copying terminal context and forking a session

Orca's `terminal-context-text.ts`, `agent-session-fork-context.ts` and `TerminalAgentSessionForkDialog.tsx` were compared. Opening the right-click menu in a desktop terminal shows "Fork Agent Session" and "Copy Context" below the quick commands. The Korean fork dialog was checked in Chromium in the light and dark themes. In both, the dialog is 520×250px with 24px inner padding and a corner radius of 10px.

- `session-context.ts` reads the rows visible on the normal screen and the latest 800 rows above it. If the alternate screen is in use, that screen is appended too. When joining automatic line wraps, it removes only the blank cells created when a Korean character moved to the next line, and keeps spaces that were typed. After removing control strings, it limits the text to 36,000 UTF-16 units, including the mark that tells how many characters were left out.
- "Copy Context" in the menu copies only the terminal body. "Copy context" in the fork dialog also includes the source and the instructions for the new session. If the body contains backticks, a longer code fence is used. The source is shown as the Pitter terminal ID.
- "Create fork" makes an independent worktree on the same device, based on the branch of the original worktree. If the original agent is available, it opens a new tab and puts in an editable draft. No session is created until the user sends. For a plain shell the context is copied to the clipboard. If copying fails, only the copy can be retried, without making the fork again. Copying context also works in folders that cannot be forked.
- On 2026-12-25, in Chromium and WebKit, the browser was kept from receiving the response right after a test Orca on a real Mac created the worktree. Pressing the button that checks the result sends the same request ID with `replay: true` and confirms only the creation result. Exactly one fork was made each time, and commands kept running in the original shell. The clipboard was replaced for the test. The original worktree and the forks were deleted after the test.
- With a mock agent, it was checked that the draft opens in an independent tab, that edited text survives moving between tabs, and that it is not written to browser storage. Sending to a real provider was not tested. When the shell case has one clipboard write refused, retrying only the copy did not increase the number of forks.

#### Handing work to another agent in the same worktree

Orca's `AgentSessionContinuationMenuItem.tsx` shows "Hand off to agent" when an agent can be identified in the terminal. `AgentSessionContinuationDialog.tsx` chooses the target agent in the same worktree and the context to pass. The default is the recent state, and the full history can be chosen only when there is a readable conversation record of its own. The full history comes with a notice about cost and time.

- In Pitter's terminal menu, handing off work sits between the quick commands and forking a session. It is visible only when an agent is attached. On the Korean screen at 1440×900px in Chromium, the default dialog is 480×300px in both the light and dark themes.
- Among the agents available on the host, the original agent is preselected. Pressing "Start session" opens a new chat tab in the same worktree and sends the first message. Nothing is typed into the original terminal. To open a new terminal in the same worktree, press the terminal icon in the picker menu.
- Handing off to a terminal follows `launch-agent-session-continuation.ts` and the host's `agent.launch` contract. The host has to support an explicit execution environment and sending the first message separately. Claude Code can be chosen for a terminal only when drafts are supported, and the user sends with Enter. For Codex and Gemini, sending after they are ready is requested. The model and effort are given as launch options. The conversation is never put in a shell command.
- A response saying that it was delivered to the terminal does not mean the agent has started answering. If delivery is uncertain, it is not run again; copying the context and opening the created terminal are offered. If there is no response at all, only copying the context is available. Drafts, sending and uncertain responses were verified with a mock host in Chromium and WebKit. Input readiness and delivery results of the real CLIs have not been verified yet.
- Following Orca's `AgentLaunchPicker.tsx` and `AgentLaunchPickerTriggerLabel.tsx`, the agent logo and name, the model and effort, and the chat icon are placed on one line. The menu is 34rem wide and leaves 8px on each side when the window is narrow. Only the model list of the chosen worktree is requested, and changing the agent ignores the earlier response. A model can be searched for and chosen with the arrow keys and Enter. Closing the menu with Esc keeps the confirmed choice. Choosing the default model sets neither a model ID nor an effort.
- Orca has the new agent read the history file directly. To avoid exposing the path, Pitter passes only the conversation text, tool input and output, and attachment names obtained from the existing chat query. The recent state uses up to 36,000 units from the last page. For the full history, it confirms the source, reads the earlier pages to the end and compares the latest page again. If the history was cut off or the first message exceeds 256KiB, it does not send. Passing a large history as a file remains to be done.
- In Chromium and WebKit, four pages of a mock conversation were passed in order and the view returned to the original terminal. Without a source the full history cannot be chosen, and cancelling returns the focus to the terminal. Nothing was sent to a real agent.

#### Choosing a quick command in the terminal

Orca's `TerminalQuickCommandsSubmenu.tsx`, `TerminalQuickCommandDialog.tsx`, `terminal-quick-command-dispatch.ts` and `shared/terminal/quick-commands` were compared. On the desktop, opening the quick commands after Paste shows a submenu 240px wide. Commands that belong to the current repository come first, and global commands after them. Commands of other repositories are not shown. The arrow keys move, and the left arrow or Esc returns to the parent menu.

- The dialog for adding a command is at most 896px wide and no taller than 90% of the screen. Drafts of a terminal command and of an agent request are kept separately. The scope is the current repository by default, and is changed to all under the advanced items. Saving alone does not run the command.
- A shell command has at most 4,000 characters. Blank lines are dropped, the lines are joined with a semicolon and a space, and the result is typed into the original pane. With "Append Enter" off, the menu shows "Insert". An agent request is limited to 256KiB of UTF-8 for the text block converted to JSON. Choosing a request sends it as the first message in a new agent tab of that worktree.
- Opening the submenu or the quick command list in settings requests `settings.getTerminalQuickCommands` from that device. Adding sends only one item with a new ID through `settings.updateTerminalQuickCommands`. Both the ID and the saved value are checked in the response. The menu is disabled in terminals that belong to a Pitter daemon.
- On 2026-12-25 the list was read from Orca on a real Mac. No real setting was changed and no request was sent to an agent. Mock saving, input into a split pane, switching drafts and running in a new tab were confirmed in Chromium and WebKit. In the two browsers, 166 chat and terminal tests passed. Saving to a real device's settings file remains to be tested.

Like Orca's `use-terminal-quick-command-hosts.ts`, a remote terminal queries only the commands of the connected local device and the current remote device. They are grouped by device with the local device first, and adding a command includes choosing the device that stores it. Shell input and a new agent tab follow the device and worktree of the current terminal. A global command can be used even when the storing device and the running device differ.

Pitter's repository list lacks Orca's information about project links between devices. Commands per repository therefore use the comparison by repository ID that Orca falls back to when it finds no link information. Repositories with the same name are not linked arbitrarily. In Chromium and WebKit, three mock devices were connected to confirm that the menu shows only two, that the up and down arrows move between devices, and that Enter puts a local command into a remote pane. In settings, too, it was confirmed that each command is saved only on the chosen device.

#### Managing quick commands in settings

Following Orca's `QuickCommandsToolbar.tsx` and `QuickCommandsList.tsx`, quick commands were added to the desktop settings. You choose the storing device, search names and bodies, and select several scopes among global and per repository. Each row shows the scope and how it runs. Hovering or moving with the keyboard reveals the edit, copy and delete buttons. On touch they are always shown. In Chromium and WebKit, a long Korean name and a 3,800-character body were checked at widths of 1,440px and 820px. In both browsers the row height was 56px and each button 32px wide, without horizontal overflow. On the narrow screen the toolbar took two lines.

- A command made in settings applies to everything by default, and one added in the terminal prefers the current repository. Before deletion, the device and the command name are confirmed. Editing and deletion tell commands apart by ID even when the names are the same. Saving or copying does not type into a terminal.
- The original is queried again before editing and deletion. If another device has already changed or deleted it, the request stops. Checking and writing are separate RPCs, so a change that happens between the two calls cannot be prevented. Only one item is changed, and the response is checked for the new value or for the deletion.
- In Chromium and WebKit, switching devices, searching bodies, editing commands with the same name, choosing scopes, copying, cancelling a deletion and the menu after a deletion were confirmed. WebKit can lose focus when a checkbox is pressed, so input outside the menu is detected separately. A memory store was attached to Orca's desktop and mobile RPC handlers to verify that a change to an agent request of 80,000 Korean characters works and that a request to delete with an old value is refused. No command was saved on a real device.

#### Choosing the conversation that receives a quote from the terminal

Following Orca's `AddToChatSubmenu` and `ReviewNotesSendMenuContent`, "Add to chat" shows the list of conversations and "New agent" separately. Pitter builds the list from the device and worktree the terminal belongs to. Regular conversations include sessions without a tab in this window. Terminal conversations show only the panes that Pitter can switch to chat. Split panes with the same title are told apart by a number. A new agent is chosen from the Claude Code, Codex and Gemini CLI that the device supports.

- `quote-targets.ts` checks the session and the target pane again at the moment of choice. If the target tab was closed, the worktree changed or the run was replaced, the quote is not inserted. In regular chat, once the composer takes the quote it is erased from the memory used to hand it over. The quote is added after the existing draft with a blank line, and files and the reply target are kept. A new chat creates no session until the first send.
- In Chromium in English, with one open conversation and three kinds of new agent, the submenu was 254×213px in both the light and dark themes. A conversation item, shown on two lines, was 240×52px. Pressing the right arrow focuses the first item of the submenu, and the left arrow or Esc returns to the parent item.
- In Chromium and WebKit, quotes were inserted into a new chat, an existing draft and the second pane of a split. In a separate 980×650px mock shell, the menu was opened at the bottom right of the window. The submenu appeared on the left at 254×161px, and Korean text and a file path were put into a new draft by keyboard. Nothing was sent to a real agent.
- Passing to another worktree and the relative times of the Orca dashboard were not implemented. It also does not automatically open the agent of a closed terminal.

After adding the submenu, `pnpm check` had 3,157 passed and 3 skipped. In Chromium and WebKit, 158 mock chat and terminal checks passed.

### Pressing links in the terminal and the chat

Orca's `default-link-opening-settings.ts`, `terminal-link-action-request.ts`, `terminal-link-pointer-gesture.ts` and `native-chat-link-click-behavior.ts` were compared. Opening the General tab in Pitter's settings and changing the setting for links in the terminal and chat takes effect on the next click while open shells are kept.

- The default is "Show actions". A web address can be copied or opened in the browser. For a file, the relative path can be copied or the file opened at the given line and column. "Open directly" and "Ignore plain clicks" can be chosen too. Holding Command on a Mac, or Ctrl elsewhere, while clicking opens it directly. Web links in the terminal also open with the middle button. Web addresses are limited to HTTP and HTTPS without a user name and password.
- If text is already selected in the terminal, the pointer moved more than 4px after pressing, or a program is taking mouse input, a plain click does not open the menu. The phone view of the terminal does not use plain clicks. Opening in the operating system's default app and revealing in Finder, which the chat offers in Orca, are not supported.
- xterm decides on the link when the mouse button is released. The menu opens on the click event so that Chromium does not close it with the click that follows. When the pointer left the window and came back to the same cell, the link disappeared because of xterm's internal record of the last cell. Like `terminal-linkifier-hover-reset.ts`, this record is cleared when the pointer leaves or the window loses focus. When updating xterm, repeat the OSC 8 link test at the same position before and after changing the setting.
- In Chromium and WebKit, the menu and modifier keys for a web address printed by a test-only Mac shell, going to line 2 from the file menu, and going to line 2, column 3 of a file with a space in its name in a folder changed through OSC 7 were confirmed. For external addresses only the call to open the browser was recorded.

### Opening files from the terminal

`terminal-files.ts` accounts for the cell widths of Korean and combining characters in the xterm buffer, and reads up to 16 automatically wrapped rows as one. Clicking with Command on macOS, or Ctrl elsewhere, checks the file list of the host and worktree. A file tab opens only if the file really exists and the tab and worktree stayed the same in the meantime. `src/main.ts:12:5` and `src/main.ts#L12` go to line 12. With a column number, the reading screen shows a vertical line, and opening the editor puts the cursor at the same position.

- Orca's `terminal-file-link-target.ts`, `terminal-file-link-line-suffix.ts` and `terminal-links.ts` were compared. The root path was added to the worktree list, and the current folder from the terminal snapshot and folders received later through OSC 7 are managed per pane. If the current folder is unknown, paths are resolved from the worktree root. If the current folder is outside the worktree, relative paths are not opened.
- Absolute paths inside the worktree, file URIs, file names with spaces inside quotes, and parent folder references are handled. In Git diff headers, `a/` and `b/` are removed and the file is looked up from the root. Only relative paths are sent to the file API. Files outside the worktree, symbolic link files, and file names separated by spaces without quotes are not supported. If the shell does not announce a new folder, the last path received stays in use.
- On 2026-12-25, in a real test worktree on a Mac, a subfolder was entered and announced through OSC 7. In Chromium and WebKit, pressing `File "link test.txt", line 2, column 3` showed the mark at line 2, column 3 of that file. The existing `pitter-link-probe.txt:2:1` test passed in both browsers too. On the mock screen, absolute paths, snapshot paths and folder changes were each confirmed, and after switching to the editor, text was typed at the given column. Windows drive paths were confirmed in unit tests.

### Opening files from the chat

Following Orca's `use-native-chat-file-link-click.ts`, `use-native-chat-file-link-existence.tsx` and `LinkActionPopover.tsx`, regular chat and terminal chat use the same menu. Clicking a file link or pressing Enter opens the menu 6px away from the link. Copying the path puts only the worktree-relative path on the clipboard. Esc returns the focus to the link. Clicking with Command on a Mac, or Ctrl elsewhere, opens the file without the menu.

- A path given explicitly in Markdown is checked when the file is opened. Paths found in body text and inline code are shown as links only for files that really exist, with requests for the same folder combined once they come on screen. Automatic lookups are limited to 64 folders in the chat that is active at a time. Code blocks are not converted.
- The list is checked again right before opening a file. If the tab or worktree changed or the link disappeared, the result is dropped. On the web it goes to a Pitter file tab. Orca's opening in the operating system's default app and revealing in Finder are not offered.
- With a mock host in Chromium and WebKit, copying paths on both chat screens, Esc and Enter, the notice for a missing file and going to line 1, column 4 were confirmed.

### How to measure dimensions with the same sentence

In Orca, use `config/vite.fixtures.config.ts` to open `fixtures.html?id=native-chat/viewport/virtualization/NativeChatTranscriptRhythm:listMany`. Set `theme=dark` and `theme=light` in turn. In Pitter, open the first member's conversation with `?mock=1&lang=en&chat=rail` and set the chat pane to 608px. Put "Check step 18 of the parser change." from the Orca example into the first bubble and wait for the fonts to load.

In both apps the bubble was 249.25×42px and the right margin 41px. The text was 13px, the line height 20px, the border 1px and the corner radius 14px. The chat background was `#151515` in the dark theme and `#ffffff` in the light one, and the body and bubble use the same color mix ratio. A 28px action area below the user message brought the full row height to 70px. When the host sends a valid `observedAt` with a message, it is shown in the device's time zone and the chosen language. Without time information it is left out.

### Comparing the size of tables and inline code

The table of results by region in Pitter's `?mock=1&lang=ko&chat=markdown` was used. The first paragraph had `pnpm check` and `apps/web/src/agent/markdown.css` as inline code. As the control, the same paragraph and table were copied into a separate Shadow DOM, with Orca's `native-chat-markdown.css` and the padding and border rules of its document table renderer applied. This comparison checks the layout of Markdown and the background color of inline code. It does not compare the pixels of the whole apps or the behavior of the Markdown parsers.

Before the fix, in Chromium at 1440×900, the table was 110px high and the control 100px. The inline code `pnpm check` was 83.95px and 78.45px wide respectively. The table font size was changed to 13/14 of the body, and the cell padding to 6px top and bottom and 8px left and right. Inline code uses a font size of 0.9em and a line height of 1. On mobile, the body was set to 13px with a 20px line height so that the 14px of the parent screen is not inherited by the conversation.

1440×900, 820×900 and 390×844 were compared in the light and dark themes in Chromium and WebKit. In all 12 conditions the difference in width and height of the paragraph, the first inline code, the table, the first header cell and the first body cell was under 0.01px. `agent-layout-cases.ts` checks the spacing of a table and inline code made from real Markdown at 390px and 1440px.

### Comparing a two-turn conversation with tools in between

Orca's `NativeChatMessageList` and its real composer were shown together on a test screen, and in the same order as Pitter's `?mock=1&lang=en&chat=compare` they showed an English question, an interim answer, Read and Grep, an answer with a list, and a Korean question and answer. In Chromium the height was fixed at 800px and the width of the desktop conversation pane was changed. The 390px case, too, is a narrow desktop pane, not a phone screen.

| Measured position | Result in Orca and Pitter |
| --- | --- |
| Upper baselines at widths 920px and 608px | The question started at 40px, the interim answer at 126px, the tool summary at 154px, the next answer at 195.125px, the Korean question at 314.125px and the last answer at 400.125px. |
| Last answer at width 390px | In both apps it started at 440.125px and took two lines. |
| Composer at the three widths | Its top was at 688px and its height was 96px. |

The action area of the interim answer was removed, and the gap before the tools was reduced to 8px. At 920px the start of the answer after the tools moved from 232px before the fix to 195.125px. A regular answer has a 30px action area below it, and the virtual list accounts for this height too. The problem of the reading position shifting by 2px when loading earlier history was solved by correcting the estimated height as well.

These results were measured before the composer and text colors were adjusted. Comparing the 920×800px pane directly by RGB value, 12,218 pixels differ in the dark theme and 9,888 in the light one. The Orca test screen had no model and permission lists, and Pitter kept these buttons. Text and icons differ too. These numbers do not express how far the whole apps or real user sessions match.

When replying, the first line of the original appears in the composer. You can go to the original or cancel only the quote. On sending, earlier quotes and code fences are left out and up to 500 characters are put in the quote format that Orca reads. Regular chat and chat over a terminal use the same format. Closing a conversation in the terminal and coming back in the same run keeps the draft and the quote. The terminal's input limit of 64,000 characters includes the quote.

### Results of comparing again with the same options

On 2026-12-25, the same test conversation in Orca `791edad3a27` and Pitter was compared again in Chromium. With the mouse outside the chat pane and the fonts loaded, a pixel counted as different if any RGB channel differed. The Orca example for the body test had no provider options, so the bottom toolbars of the two apps were checked separately.

| Area shown | Different pixels in the dark theme | Different pixels in the light theme |
| --- | ---: | ---: |
| Upper 920×740px of the conversation pane | 16 | 0 |
| Upper 608×740px of the conversation pane | 16 | 0 |
| Upper 390×740px of the narrow desktop pane | 22 | 18 |
| Whole composer with the same options, 656×96px | 50 | 39 |

On 2026-12-25, after merging Pitter `43208ea6` into the port branch, it was compared again with the same Orca examples. The differences on the six body screens were the same as in the table. With the same model and permission options in `NativeChatComposerDetails:off720` and the width set to 656px, the empty composer differed by 90 pixels in the dark theme and 84 in the light one. The differences were in the bottom toolbar. Comparing Pitter's own screens before and after the merge, the RGB values matched in every case: six body screens, and nine composer widths in both themes.

- Regular body text, tool summaries, bold text, Korean answers and message times were matched. The problem of glyph edges being one step darker in the dark theme was solved by drawing the scroll pane as a separate layer. The remaining differences in the two wide panes came from the question ticks on the right.
- Orca shows the action buttons of the last response through `latestResponse` in `native-chat-transcript-slots.ts`. In Pitter, using the CSS last-child condition matched every answer in the virtual list. Now the last text answer is found in the history and marked. In Chromium and WebKit, 40 and 1,000 turns were opened to check that the buttons of earlier answers appear on hover or keyboard focus.
- For today only the time is shown, and for yesterday "Yesterday" with the time. The year is added for other years. The full date and time zone are in the tooltip and the accessible name. When the device's date changes, it updates within 30 seconds.
- For the composer, Orca's `NativeChatComposerDetails:off720` was given the options of `NativeChatComposerPermissions:ask` and the effort `medium`. Pitter set the conversation pane to 688px in the same English setting. Both had an empty draft without attachments and a disabled send button. The permission button is 41px from the left with 28px sides. The model button is 24px high and 89px from the right end. The model area matched pixel for pixel in both themes. The remaining differences came from the edges of the attach, permission, voice and send icons.
- Permissions are shown as an icon, with the current mode in the tooltip and the accessible name. Allowing everything is confirmed once more. The effort is shortened only on screen, and the user's setting and the requested value stay the same. The phone keeps a minimum size of 36px for action buttons.

### Comparing the conversation with the composer, and code blocks, again

`NativeChatMessageList` and `RealComposer` were placed together in `NativeChatTranscriptRhythm` of Orca `791edad3a27`, with approval requests, Opus 5.5 and Medium selected. Desktop chat panes of 920×800, 608×800 and 390×800 were compared in the light and dark themes in Chromium and WebKit. The 390px case is also a narrow desktop pane. It is not the result of showing the on-screen keyboard on a real phone.

In a conversation with English, Korean and tool calls, the body area (the upper 688px) differed by at most 1 per RGB channel in all 12 conditions. When there are a team and agents, Pitter's hint about mention targets is longer. When only files can be mentioned in both apps, the upper 52px of the composer matched in every condition. The remaining 60px matched in WebKit, and in Chromium 38–295 pixels around the icons differed.

The second conversation had a heading, Korean and inline code, a table and two lines of TypeScript code. It used Orca's Markdown parser and the real message lists of both apps. In the 920px pane in Chromium, the top of the last paragraph was at 396.046875px before the fix and 390.5625px after it. The heading line height was set to 1.25 and the code line height to 16px. In 12 conditions the position and size of the heading, paragraphs, inline code, the table and its first column, and the code block body matched. Pixel differences remained in glyph edges and syntax colors, among others.

Line wrapping can be changed per code block. When the conversation list removes a row and makes it again, the choice is restored from the message ID, the order of the body fragment and the starting line of the code. Copying code does not include visual line wraps. Syntax highlighting uses the language parsers of the existing editor. Code over 32,000 characters, or whose parser cannot be loaded, keeps its original text. The parsers differ from Orca's, so syntax colors are not the same in every language. HTML code is not executed either.

### Choosing the send key and how follow-up messages are handled

Orca's `native-chat-send-shortcut.ts`, `native-chat-follow-up-behavior.ts` and `use-native-chat-steer-chord-preview.ts` were the reference. On the desktop and mobile web the default send key is Enter. Settings can change it to ⌘+Enter or Shift+Enter. Outside the Mac, Ctrl is used in place of ⌘. It applies to the chat composer, the queue editor and the terminal chat composer, and the key handling of the terminal itself stays the same.

- While work is running, follow-up messages go into the queue by default. On a host that does not support the queue, they are sent right away.
- ⌘+Enter swaps between queueing and sending right away for this message only. If the default send key is ⌘+Enter, ⌘+Option+Enter is used. Holding the modifier for 150ms previews the action on the button.
- ⌘+Shift+Enter leaves the text being written and sends the first message in the queue. When queueing is on by default and the composer is empty, the swap key above also sends the first message.

In 96 cases (two operating systems, three send keys and 16 modifier combinations), the key decisions matched the Orca original. Korean composition, line breaks, swapping the send mode and the button preview were confirmed in mock sessions in Chromium and WebKit. When a real AI provider handles a message during work has to be checked separately.

### Editing code blocks and lists in the composer

Orca's `native-chat-markdown-lines.ts`, `native-chat-markdown-line-edits.ts`, `native-chat-markdown-list-items.ts` and `use-native-chat-composer-keydown.ts` were the reference. Terminal chat and agent chat use the same key handling. It does not apply to the terminal itself or the queue editor.

- Even when the default send key is Enter, inside an open code block it breaks the line and keeps the indentation. After two blank lines at the end, the next line break closes the code block. Pressing the down arrow on the closing fence, or the right arrow at the end of that line, moves to the next line.
- Shift+Enter in a list makes the next item. On an empty item it moves out one level. Checkboxes are cleared, and for the items that follow, the numbers and the indentation of child items are adjusted. Tab and Shift+Tab change the indentation of the current item or the selected code lines.
- Korean composition, choosing a command, accepting a suggestion and browsing earlier messages are handled first. A send key the user has set also sends inside a code block. References to attached images are preserved when numbers change.
- `markdown-line-edits.test.ts` compares the body and the selection before and after editing with the original. `markdown-key-cases.ts` tells sending from editing in both chats and checks undo and the send key setting. The case where an on-screen keyboard inserts a line break without a key event is checked with the original's examples from before and after the cursor moves.

### One button for sending and stopping

Following Orca's `NativeChatComposerActions.tsx` and `NativeChatComposerPrimaryButton.tsx`, there is one button at the right end of the composer. Writing text or attaching a file while work is running turns the stop button into a send button. While a send is pending, it shows progress and prevents a second send. Double-clicking the same spot does not make the second click stop the new work. In Chromium and WebKit, text was typed into a 195px wide composer and sent, and the position and size of the button and the focus of the input were confirmed.

In the agent composer, Esc first closes the command list, and if there is a quote, cancels only the quote. The next Esc stops the work and leaves the draft. Esc does not stop work when the key is held down, during Korean composition, or while waiting for an approval or an answer. The composer over a terminal uses the separate input path below.

### Stopping only the current work in terminal chat

`NativeChatResolvedView.tsx`, `use-native-chat-interactive-send.ts` and `native-chat-agent-support.ts` of Orca `791edad3a27` were compared. Pressing Esc in the composer of the active pane, or the stop button when there is no draft, makes Pitter send a `stop` request of `terminal.chat`. The limit on control characters in regular messages stays.

- The server checks again the session ID, the run ID and the agent type of the working pane. If the connection dropped, the run changed, or it is waiting for an approval or an answer, no input is sent. While the body is being written and Enter sent, a stop request for the same pane is refused.
- Claude and Codex get one Esc. For OpenCode, the same target is checked again after 1 second, and the second Esc is sent only if it is still working. The server's state check and the actual input are separate calls. It cannot tell the case where new work starts in the same session between the two calls.
- Delivering the input is not shown as the work having ended. The state is read again, and if the delivery result is lost or the end is not confirmed within 5 seconds, the user is asked to check in the terminal. The text being written and attachments are kept.
- The same request was fed to the original Orca's `terminal.send` handler and checked up to right before the PTY write. In the mock runtime exactly one Esc byte was delivered, and nothing was written in four cases: a permission request right before the input, an unconfirmed approval, a replaced PTY, and input held by mobile. The button, Esc, a lost response and a pending approval were confirmed in mock screen tests in Chromium and WebKit. No work of a real provider was stopped.

### Folding composer buttons in a narrow desktop pane

The priorities of `NativeChatComposerToolbar.tsx` and `NativeChatComposerActions.tsx` were applied. In regular and terminal chat, the real width of the model name is measured, and if it does not fit on one line, only the 14px engine logo is shown in a 26px button. If that is not enough, usage, voice input, permissions and attachments move into More, in that order. An open permission menu and a recording microphone stay. The phone keeps its existing 36px touch buttons.

In Chromium, only the width of the empty composer was changed, with the same model and permissions as above. In both themes the horizontal position and width of each button and the card height matched. The positions below are measured from the left of the composer, in px. The switching points vary with the model name and the running state.

| Composer width | Model left | More left | Send left | Height |
| --- | --- | --- | --- | --- |
| 656 | 458.03 | None | 617 | 96 |
| 290 | 92.03 | None | 251 | 96 |
| 270 | 155 | None | 231 | 96 |
| 220 | 105 | None | 181 | 96 |
| 195 | 80 | None | 156 | 96 |
| 180 | 103 | 71 | 141 | 96 |
| 165 | 88 | 41 | 126 | 96 |
| 145 | 68 | 7 | 106 | 96 |
| 110 | 77 | 45 | 71 | 128 |

- At 180px, Pitter's send button used to stick out 9px on the right. Now 7px is left on the right. At 110px the send button moves to the next line.
- Like Orca, the input wraps lines while preserving spaces. Even if the empty hint takes three or more lines, only two are shown, and typing a draft grows the height to fit the content.
- This time only the composers were cut out at their original positions in both apps and compared. Across 18 screens the largest difference per RGB channel was 15 of 255 steps. Differences remained at the edges of borders, icons and some hint texts. In the light theme at 145px, the number of different pixels fell from 842 before the wrapping change to 36.

### Comparing the height taken by split screens and the on-screen keyboard

On 1440×900 and 820×900 screens in Chromium and WebKit, a right split was opened from the tab menu and the selected panes were compared. For 820px the split came first and then the window was narrowed. The gap between the two panes was 3px and their widths differed by at most 1px. At 390×844, the screen height was reduced to 508px and restored with the focus in the terminal. This is not a test with the on-screen keyboard of a real device.

ANSI colors, bold text, Korean, full-width punctuation, combining characters and emoji were printed in terminals of the same size with Orca's xterm options, Unicode width calculation, theme and CSS. For the mobile comparison, both sides used 12px and a line height of 1.7. The result was 42 columns by 49 rows at 1440px, 43 by 49 at 820px, and 48 by 13 at 390px. In 12 conditions (two themes, two browsers, three widths), the strings in the scroll buffer and the RGB values of the body with the cursor hidden matched. Restoring the screen height brought the rows back.

### Comparing the composer and the queue

Orca's `native-chat/composer/controls/NativeChatComposerDetails:off720` and Pitter's empty desktop composer are 96px high. The card has a 1px border, 6px inner padding and a corner radius of 14px. A 13px font, a 20px line height and 4px of padding above and below the input make two lines 48px high. The attach and send buttons are 57px from the top with 32px sides. Pitter's model and permission pickers and voice input were kept. Four lines are 88px, and after sending it returns to 48px.

The desktop rows of `NativeChatQueuedMessageCard.tsx` leave 10px left and right and 6px above and below. Pitter uses the same padding and 24px buttons, and limits the list height to 160px by default and 288px while editing. The phone keeps its 44px menu and multi-line preview. On the desktop the list can be collapsed and cut-off text expanded. Hovering, or entering a row with the keyboard, reveals the edit and delete buttons. A one-line row is 36px, and a row with two lines including a file name is 48px. Orca changes the name of the send button depending on whether work can be steered. In Pitter, when Claude or Codex is working and the next message names another agent, it shows "Interrupt & send". Whether the same agent supports steering during work is not reported by the device, so it shows "Send".

The conditions for sending from the queue were compared with Orca's `structured-agent-session-queued-cards.ts`. The shortcut does not send later messages either when the first one is held individually or failed to send, or is a command or names another agent. Pausing everything is distinct from holding one message. The button on a row can directly send a regular message that is held or was returned. While work is running, no send button is shown for commands and automated runs. If an older server does not send whether it is a command or who the target is, the content is not used to guess.

Working or not, paused as a whole, held individually, returned, the target and the kind of message were combined for Claude, Codex and other agents. For the cases where both sides show both rows, 414 decisions on whether the first message can be sent and 828 on whether each row shows a send button matched. Rows of automated runs, which Orca hides, were left out of the comparison. Actually interrupting work and handing over to another agent are outside the scope of the mock tests.

Orca's `NativeChatQueuedMessageList:queuedOnComposer` was wrapped in the same `NativeChatComposerTrayStack` as the real queue, and both apps got the same three lines without a sender mark. It was checked in Chromium and WebKit, in the light and dark themes, at desktop pane widths of 390px, 560px and 800px. In 36 conditions, combining expanded, hovering the first row and collapsed, the width and height of the queue, its position relative to the composer and the bounds of the first visible row matched. The queue is inset 8px on both sides of the composer. It is 155px high with three lines and 41px when collapsed. This does not mean that every pixel, down to text and buttons, matches.

The edit and delete buttons appear over the end of the body when a row is hovered or gets keyboard focus. Normally the buttons do not cut the text short. When a message is expanded, the right of the body leaves room for the buttons. When an approval or question card sits between the queue and the composer, the bottom corners of the queue are drawn separately.

In Chromium, the same example was given two lines of English and Korean with the send button enabled. After Pitter's input text color was set to `--chat-strong`, the upper 656×54px of the 656×96px card had no RGB difference in either theme. In the bottom right 87×42px, the microphone and send button differed by 31 pixels in the dark theme and 24 in the light one. The rest of the bottom area was left out of this comparison because the example has no model and permission pickers. The phone's simplified composer grows to 40% of the window height.

Regular chat and terminal chat on the desktop make the chat pane a CSS size container, as in Orca's `NativeChatSurface.tsx`. With the height limit of `NativeChatComposerField.tsx`, a long draft scrolls within the height of each pane when the pane is split top and bottom. In Chromium, the same size container as in the real chat was put around Orca's composer example, with 80 lines of Korean. Below are the measurements before and after attaching one image. The input and card heights were the same in both apps. The unit is px.

| Pane height | Input | Whole card | Input after attaching an image | Whole card after attaching an image |
| --- | --- | --- | --- | --- |
| 280 | 68 | 116 | 48 | 166 |
| 320 | 92 | 140 | 48 | 166 |
| 400 | 140 | 188 | 70 | 188 |
| 440 | 164 | 212 | 94 | 212 |
| 550 | 175 | 223 | 160 | 278 |
| 800 | 300 | 348 | 300 | 418 |
| 1,100 | 408 | 456 | 408 | 526 |

In Pitter, when the file list takes several lines, it scrolls within 62–204px, based on 30% of the chat pane height. In Chromium and WebKit, the terminal was split downward and 16 files were added; deleting the last file was confirmed to keep the draft and the conversation area. Orca's step-by-step behavior, which also shrinks the queue and question cards, was not part of this measurement.

### Placing pending questions together with the queue

In regular chat, `AgentPane.tsx` collects only the unanswered questions and approval requests of the current session above the composer. Once the response is settled, they return to their place in the conversation. Questions from earlier history or read from a terminal cannot be answered this way. A group of questions is shown one at a time. Moving with the previous and next buttons or collapsing with Esc preserves the answers. When the card has focus, the number keys select. In a question with a preview, they only move the focus to that option. In a free text field, a digit is typed as text.

`use-dock-fit.ts` is based on Orca's `pane/dock/native-chat-dock-fit.ts`. If 72px cannot be left for the conversation, the queue is collapsed first. A queue that the user expanded, or that is being edited, dragged or operated by keyboard, is not collapsed automatically. If there is still not enough room, the composer height is limited to 68px (three lines plus the padding above and below) and the list of requests scrolls. If the window gets smaller still, the whole bottom part can scroll. In `?mock=1&lang=en&chat=question-queue`, the window height is changed between 570px and 1,240px to check automatic collapsing and restoring, the user-expanded state, the answer being typed and the chat draft. Mobile has no button for collapsing the queue, so it is not hidden automatically.

In Chromium, the cards of `native-chat/prompts/NativeChatQuestionCard:standard` and `?mock=1&lang=en&chat=question-fit` were placed at the same integer coordinates. In both themes the card is 464×279.1875px, the title row 40px, and each option with a description 434×57.59375px. The 434×122px option area starting at (15, 51) from the top left differed by at most 1 per RGB channel. When the whole card was captured at 464×280px, the pixels with any channel differing by more than 1 were 1,438 in the dark theme and 1,417 in the light one. Cancel and skip in the Orca example were not applied to Pitter's required questions. It shows collapse and send answer, and blocks sending until every required answer is given. Sending immediately on a single choice keeps Pitter's existing rule, but goes through a confirmation step when there is a preview.

### Checking attachments and approval requests

- Based on `NativeChatApprovalContext.tsx` and `NativeChatApprovalActions.tsx`, the description, the command, the reason for approval and the accessed path are shown together. A details button appears only when a pending command exceeds three lines. The expanded state is kept per request, and the option being answered shows progress. In `?mock=1&lang=en&chat=approval-stack`, a long command is expanded and another card collapsed, and then it is checked that the second request and the draft remain after the first request is denied.

- Following Orca's `attachments/chips/NativeChatImageAttachmentPreview.tsx` and `composer/editor/NativeChatComposerField.tsx`, images at 56×56px, regular files at 160×56px and 8px gaps were applied above the composer. The delete button is 16px on the desktop, with a larger touch area on the phone. PNG, JPEG, GIF and WebP can be enlarged on the device, and if one cannot be read, its name is shown. File order and uploads keep the existing sending path. Annotation numbers are drawn on a copy. In terminal chat, attaching an image does not put a number in the body.

#### Referring to images by number in regular chat

Orca's `NativeChatComposerPane.tsx` turns on image references only in structured agent sessions. Following `native-chat-composer-image-references.ts` and `NativeChatImageReferencePill.tsx`, they were applied to file selection, drag and drop, and paste in regular chat. An image icon and a number appear at the cursor or in place of the selected text, and the same number is shown at the bottom left of the thumbnail.

- Pitter draws the image numbers over the existing input that handles Korean composition. It records the attachment order together with the range in the text. When images with the same name are attached twice, removing the first changes only the number of the later one. Deleting only the reference in the body keeps the attachment. Documents, and images left out for exceeding the limit, are not numbered.
- On sending, references are converted to `[Image #N]` in the order of the extensions actually sent as images. The same plain text goes to the clipboard. Pasting copied text again does not automatically link it to the original attachment. In sent messages, the pinned Orca's `stripSentImagePromptMarkers` hides only as many numbers as there are images. Numbers in code and out of range are kept.
- In Chromium, text typed right after attaching an image went to the very end of the sentence. After restoring the cursor before the first paint, the test passed three times each at 1,440px and 390px in Chromium and WebKit. Separately, a document was placed between two images with the same name, the first image was removed, and the text and file order sent to the server were checked.
- The upper 740px of the existing Orca example with an empty composer and a conversation was compared again with the new Pitter screen. At 920px, 608px and 390px, in that order, 16, 16 and 22 pixels differed in the dark theme, and 0, 0 and 18 in the light one. This comparison did not include images being attached or the toolbar at the bottom of the composer.

#### Comparing approval requests

- Pending approvals of the session are shown above the composer. Earlier history cannot be chosen again. After a choice, other choices are blocked until a response arrives. The server sends a success response only when `agent.approve` has a `reqId`. The success response alone does not change the history; it waits for the settled state from the host. If it fails or is not confirmed within 30 seconds, the user is told and it is not resent automatically. The cancel command in the Orca example is not supported in Pitter, so the button collapses and expands the request. Collapsing is not treated as denying.
- In Chromium, the first card of `native-chat/prompts/NativeChatApprovalCard:inChatWide` and the card of `?mock=1&lang=en&chat=approval` were given the same width and body. In both themes the card is 656×108px, and the title, body and option rows are 24px, 32px and 24px high. The allow and deny buttons were 51.265625px and 48.6875px wide on both sides. Of 70,848 pixels, 96 differed in RGB in the dark theme and 133 in the light one. Where the Orca example has a cancel button, Pitter shows a collapse button. The cancel action was not wired. Fonts and licenses are recorded in `apps/web/NOTICE.md`.
- In Chromium and WebKit at 1600px, 820px and 390px, the alignment of the card and the composer, collapsing, enlarging an attachment and returning focus with Esc, removal, and the change of history after a mock denial are checked. The phone's option buttons stay at 44px.

### Annotating images

- Open an image in the composer or in an earlier message. In annotation mode, a click places a pin and a drag marks an area. Positions are stored as relative coordinates, so they hold when zooming or changing the screen size. C and Enter place a pin at the center of the screen. Shift+C hides the list of notes, and Ctrl or Command with Z undoes. Adding Shift redoes.
- One note has at most 2,000 characters. Finishing adds a PNG with the marks drawn on it as a new attachment and appends numbered descriptions to the existing draft. The original is not overwritten and nothing is sent automatically. If the attachment limit is exceeded, the descriptions are not added either and the editor stays open. When notes are copied, the position and size are given as percentages from the top left of the original.
- Following Orca's `media/notes/native-chat-media-notes.ts` and `native-chat-media-notes-draw.ts`, originals over 33 million pixels can only be viewed. The copy is at most 2,000px on its long side, and if it exceeds 3.75MiB, each side is reduced to 75% up to four more times. Adding notes to video frames remains to be done.
- In Chromium, the 1200×760 example of `native-chat/media/notes/NativeChatMediaViewer:annotating` and `annotatingNarrow` was compared with the same image and the same three notes. At 1280×800 the image was 904px wide and the note panel 320×198px in both apps. At 390×800 the image was 220px high and the bottom panel took 390×183px starting at y=617px. The bounds of the whole image differed by less than 0.02px. This is not a measurement of whether every pixel matches.
- In Chromium and WebKit at 1440px and 390px, the size of the PNG and the position of the blue rectangle, keeping the existing draft, and the file name and numbers after reopening were confirmed. Keyboard editing, the unsaved warning, deletion, undo and redo, and returning focus with Esc were confirmed too.

### Stepping through several images and zooming under the pointer

Like Orca's `native-chat-image-gallery-capture.ts`, opening an image in the conversation collects the images loaded near the screen in message order. Opening from the composer collects only the images in that draft. The order is based on the button pressed, even if file names or contents are the same. Images that cannot be read and regular files are left out. The list as of opening is used, and newly arrived images appear when it is opened again.

- Matching `NativeChatMediaViewerChrome.tsx`, the previous and next buttons and the position are shown only when there are two or more images. Moving is blocked while there are notes or one is being written. Notes on the current image are added to the draft under its file name.
- Following `native-chat-media-viewport-keys.ts` and `NativeChatMediaMarks.tsx`, the left and right arrows step through images. After zooming, the arrows move by 60px, or 300px with Shift. With a mark selected, the arrows move the mark by 1% of the image size, or 10% with Shift.
- Following `use-pan-zoom-viewport.ts` and `image-viewer-zoom.ts`, clicking an image zooms to its original size, or to twice the size if it is already at its original size. Clicking again or pressing 0 fits it to the screen. Turning the wheel with Ctrl or Command held zooms around the point under the pointer. While the mouse is over the controls, their height is fixed.
- In Chromium and WebKit at 1440px and 390px, moving between messages, preserving notes and returning focus were confirmed. At 390px, the horizontal error of the point under the pointer after zooming by click and by wheel was under 1.5px and 2px respectively. In terminal chat it was checked with attachments being written.

#### Opening images from earlier history and live messages in terminal chat

Orca's `native-chat-rpc-image-block.ts` leaves inline data out of `image-ref` and passes only the path, description and so on. Pitter attaches up to 32 images per message sent by the user to its first body. A message with only images also remains as one row. If the original path is not received or the file was deleted, the attachment name is shown. The original cannot be opened from an older `agent.read` response.

`terminal-images.ts` keeps up to 1,024 rows with images per WebSocket. The browser queries only with a temporary key and the attachment number, and the server finds the original path and calls `files.readChatImage`. The connection, the run and the history source are checked before and after reading. If the path changes under the same name, the key is replaced, and when the terminal is detached or the connection drops, the keys are discarded. The image body is received as a separate HTTP response that is not cached.

In a mock history, an earlier image and one added live were opened in sequence, and the note and PNG of the second image were confirmed to go into the draft together. On a test server, an image was queried with a key received over the WebSocket, and the same request was confirmed to be refused after detaching the terminal. After the change, `pnpm check` had 3,152 passed and 3 skipped. In a full rerun, 148 mock chat tests passed in Chromium and WebKit. Sending images to a real provider was not tested.

### Choosing commands and skills

Typing `/` in the composer of an open regular chat requests that session's commands and skills with `agentSession.commands`. If the host or session differs, the response is dropped. A completed list is reused for 60 seconds, and a list still being prepared is refreshed every 10 seconds while the menu is open. The provider's file paths are not sent to the web. Before a session is created, and in terminal chat, the worktree ID, the agent name and `compact: true` are sent to `skills.discover`. Codex and Claude are supported. Older responses that are not filtered are not used. Plugins join their name and the skill folder name with a colon. Only the name and description go to the web, and path fields are removed.

Terminal chat also reads Orca's `getAgentSlashCommands` when it checks whether switching is possible. The Codex and Claude command lists are the same at the pinned commit and the compared commit. Commands can be chosen while skills are being looked up. For example, choosing `/status` puts it in the draft, and sending it directly without arguments returns to the original terminal on success. Commands with arguments and failed sends stay in the chat. Commands that have to be answered directly in the composer are left out.

In a test worktree on the local Mac, the real server and Chromium were connected and `/` was typed in a new chat. Codex showed 249 skills and Claude 195. These numbers depend on what was installed at the time. Up to completing with Tab, each made one skill request, and there was no session creation, message sending or terminal input. In Chromium and WebKit, mock terminal chat is used to check choosing a command and switching after sending, choosing skills and files, Enter during Korean composition, and restoring the draft.

Typing `@` in a chat with a worktree shows the root list, and typing a search term shows up to 20 file paths of that worktree and their matching parent folders. Choosing one after Korean text puts a space before it, and paths with a space or `@` are wrapped in quotes. Only the relative path goes into the draft; the file is neither read nor attached. Choosing a folder and choosing a file after Korean text were confirmed in Chromium and WebKit.

`command-completion.ts` normalizes names and descriptions to Unicode NFC for searching. In the middle of a sentence only skills are suggested. For Codex, a skill is completed as `$name`, and shell variables such as `$HOME` are left out. The arrow keys choose, Tab or Enter inserts, and Esc closes. Choosing alone does not send. During Korean composition the confirming key is not intercepted.

In a 1440×900 Chromium window, Orca's `native-chat/composer/pickers/NativeChatAutocompleteMenus:standard` and Pitter's `?mock=1&lang=en&chat=work` were opened. The list width was set to 496px on both sides, and the argument and description of the first command were given the same text. The first row is 486×47px, and `/compact` was SF Mono 12px, weight 500, line height 16px. Of 22,842 pixels, 19 had a different RGB value in the dark theme and 50 in the light one. The largest difference in one channel was 1 and 2 respectively. This result compares only the selected first row.

### Recalling sent messages with the arrow keys

Orca's `drafts/native-chat-sent-prompt-history.ts` and `editor/use-native-chat-composer-keydown.ts` were compared. In regular and terminal chat, pressing the up arrow in an empty composer finds the most recently sent message in the conversation loaded now. Going past the latest message with the down arrow empties the composer. Attachments are not restored. Where the conversation can tell senders apart, messages sent by other agents, automations and external integrations are left out. The same message sent several times in a row is recalled only once.

- When the conversation changes, the current position is found by message ID, or by the same body if a temporary message was replaced. Editing a recalled message ends the browsing. The arrow keys are not intercepted while choosing a command, composing Korean, with a selection, or with a reply or attachments in progress.
- Where lines wrap on screen is measured in a temporary element with the same width and font as the composer. The up arrow moves through history only on the first line, and the down arrow only on the last.
- Slash commands sent from the terminal composer may not stay in the conversation, so the latest 8 confirmed sends are kept in that pane's memory. They are browsed together with the conversation only when the session, run ID and agent match. If the last row before sending cannot be found, the position is found by message time. If the history is replaced on an older host that has no times either, the commands are shown before the new history.

### Matching the mark for run terminal commands and clearing the conversation

Following Orca's `native-chat-command-marker.ts` and `native-chat-slash-commands.ts`, the first word found in the current agent's command list and commands sent from the model and permission menus are recognized. When the send is confirmed, the command run is shown in small text in the chat. If the same command comes back right after as a user message, only the mark is kept. Sends with attachments and paths not in the list are not shown as commands.

Sending `/clear` leaves earlier messages out of both the screen and arrow key browsing. Existing command marks remain. The original history is not deleted directly. Loading earlier history stops at the point where it was cleared. For the latest 100 rows without times, rows are told apart by their content and the order in which the same content appears. If the same text appears at the same position before and after the history is replaced, it cannot be told apart from the earlier row. In Chromium and WebKit, a mock terminal is switched to check that the run mark and new messages stay and that the cleared conversation does not reappear.

### Showing the message and the working state right after sending from the terminal

Orca's `native-chat-pending-sends.ts`, `use-native-chat-pending-delivery.ts` and `NativeChatTurnActivityLine.tsx` were compared. Sending a regular message in terminal chat shows a temporary bubble before the history arrives. Attached images are previewed from the file the browser holds. During this time a reply to the temporary ID is not possible. Only the latest 8 sends with a matching session, run ID and agent are remembered in that pane.

- The body is matched after the last row that was visible at the time of sending. When the same sentence is sent several times, each returned row is used only once. When consecutive input comes back joined into one row without a space, those bubbles are hidden too. If the history is briefly empty before an answer arrives, the bubble is shown again. When an answer, a tool call or reasoning follows, the temporary data is cleaned up.
- Regular chat and terminal chat distinguish sending, waiting for the first response, and working. The status line is at least 24px high, with a 16px icon, 14px text and a 6px gap. The spinner moves in 12 steps per second. With reduced motion on, it becomes an hourglass.
- With a mock host in Chromium and WebKit, the history was delayed by 1.4 seconds. After sending the same text as an existing question twice and switching views, there were three questions in total. If the send response is turned into an error, the temporary bubble is withdrawn, the text and images in the composer are kept and resending is blocked. A regular send error immediately asks the user to check the terminal. When only the confirmation of the last Enter was lost in Claude, the procedure below is followed.
- Messages with only attachments are compared by count, because the paths are not disclosed. An exact match cannot be guaranteed when the same number of attachments was sent from elsewhere at the same time, or when both the ID and time of the row before sending are gone. The sending delay and history conversion of real providers have to be checked further.

### Checking the history for 20 seconds when the submit confirmation from a Claude terminal is lost

Orca's `native-chat-observed-send.ts` and `use-native-chat-pending-delivery.ts` were compared. Pitter writes the body and Enter separately. If, after the response that the body was written, the Enter request has a transport error, or the host reports that it passed the input on but could not confirm the result, the server returns `terminal_submit_unknown`. Refused input and errors before the request was sent are told apart. If it cannot be confirmed that the body was written, Enter is not sent.

- The web keeps the temporary bubble and the draft and blocks sending. While checking, the regular sending indicator is hidden. The original deadline is kept in the pane, so switching to the terminal and back does not extend the wait. The body and Enter are not written again.
- The send is confirmed only when a new user row appears after the row before sending, in a conversation of the same session and run, and its body and attachment count match. The bubble deduplication that ignores whitespace or splits joined sentences is not enough by itself to clear the draft. If the composer is edited while checking, the changed text stays. A message with only attachments is not confirmed by the file count.
- If no matching row is found within 20 seconds, the temporary bubble is withdrawn, and the original draft and the notice to check the terminal remain. A delayed history, preventing a resend of the same sentence, and preserving an edited draft were confirmed with a mock host in Chromium and WebKit. The browser's virtual clock was used to check before and after the deadline. With the real clock too, the view was switched to the terminal 5 seconds after checking began and then back. From the checking notice to the warning took 20,003ms in Chromium and 20,000ms in WebKit.

### Managing suggestions and the read position

- When Orca offers `agent-session.prompt-suggestions.v1` and the setting is on, `capabilities.promptSuggestions = 1` is sent with the subscription. The server reads the setting when opening a subscription. A change in the setting applies to the composer immediately and to host requests from the next subscription. Suggestions are not stored in the conversation history. They are hidden when there is a draft, an attachment or a queue, or while work is running. Tab, or the Tab button on screen, only puts it in the draft.
- `ChatProgress.tsx` checks `requestedAt`, `startedAt` and `observedAt` of the running work in order and shows the elapsed time. Without a time it does not guess. While work is running it updates every second below the last user message.
- On leaving a tab or window, the ID, version and sequence number of the last item, and the ID and length of the answer being written, are kept for the latest 200 sessions per device. On return, a divider is shown before the part of the answer that grew or the first new row, and it is removed when writing. The body and suggestions are not stored. Suggestions and the new message divider can each be turned off in the General tab of settings.

### Loading a long chat and keeping the reading position

- `VirtualRows.tsx` virtualizes a conversation with more than 120 rows to show or with an earlier page. It draws 6 more rows on each side of the screen, and keeps the focused row, expanded tools, and questions and approvals to handle even off screen. `MessageRail.tsx` finds questions that are not on screen by ID too.
- In `AgentPane.tsx`, coming within 600px of the top of the list requests up to 200 earlier items at a time with `agentSession.history`. If they do not fill the screen, up to four more pages are read automatically while the body height grows. `agent-session.ts` checks the session and the generation, direction and range of the history. Live changes and deletions take precedence over history received late. Clearing the conversation invalidates requests in progress and earlier image references. Image paths are kept only on the server.
- Tool output shows up to 4,000 characters at first. On devices that support further lookup, `agentSession.item` is called only on request, and the item ID and version are checked. Interruption and failure are shown separately. In old history, answering approvals and questions is disabled. Looking up earlier history and detailed output with a real provider needs separate verification.

### Scope of chat attached to a terminal

`terminal.chat` specifies the host and the terminal together. The switch button is shown only when the worktree, tab and split pane in `terminal.show` match exactly one terminal session in `agent.list`, and that session's history can actually be read with `agent.read` or `nativeChat.readSession`. Shell and daemon terminals and truncated lists are not used as targets. In an active tab, the closed state is checked every 15 seconds. Opening the chat reads the latest page and, if the host has confirmed the provider session, starts a live subscription. "Open in terminal" in regular chat keeps its existing resume behavior.

Following Orca's `native-chat/pane/routing/native-chat-pane-resolution.ts` and `native-chat/session/terminal/read/native-chat-session-transport.ts`, the provider session and Orca's conversation ID are kept apart. Before and after reading, `session.tabs.list` is used to check that the worktree, tab, split pane, PTY, run ID, agent type and conversation ID all match. The provider session ID and the history path stay on the server. If this lookup is not supported at first, up to 100 items are read with `agent.read`. If an error occurs while reading an earlier page, it can be retried in place.

- 200 messages are requested at a time. Scrolling within 600px of the top of the list or pressing the earlier history button loads the page before `beforeOffset`. Rows are replaced with the latest content starting from the one that overlaps the first message, and if the run or the source changes or the two windows no longer meet, it shows again from the latest window. Text is shown up to 64,000 characters per block, and tool input and output up to 4,000 characters each. A notice is shown when unsupported blocks such as image references are left out.
- Orca's real `session.tabs.list` and `nativeChat.readSession` handlers were each called with desktop and mobile requests. A temporary JSONL of 525 rows in Claude's format was read, converted and merged in Pitter. Merging 200, 200 and 125 rows in turn matched the original order, and applying the latest page again gave the same result. Tab information was supplied as mock values. In Chromium and WebKit, when 200 earlier rows of the 1,000 turns in `?mock=1&lang=en&chat=paged` were added, the question being read moved by at most 1px. The connection with a real provider has to be checked separately.

### Restoring the terminal or chat view per split pane

After checking Orca's `titles/split-pane-header-mode.ts` and `assets/terminal.css`, regular desktop panes got a separate title row 24px high. The 18×24px button compared at first is used only when the title row is hidden. Regular panes have a 24×24px button with a 12px icon. The phone keeps its 44×44px touch area. The tab menu and the button at the top right of the pane do the same thing. For shells that do not support chat, both are hidden.

The title row shows, per split pane, the agent or shell icon, the state and the title. Editing starts by pressing the title or from the terminal menu. Enter is ignored during Korean composition, and editing ends by saving with Enter or Tab or cancelling with Esc. Clearing it shows the automatic title again. The pane title is separate from the tab name and is not stored in the browser's layout information. It is saved with Orca's `terminal.setPaneTitle` and read again from the host's list on reconnecting. Editing is disabled in Pitter daemon terminals.

On 2026-12-25, a Korean title was saved on an Orca terminal in a test worktree on macOS, in Chromium and WebKit, and the page was reloaded. The title stayed on the same terminal, and after clearing it and reloading again the automatic title appeared. In both browsers the first row of the terminal was 4px from the left of the pane and 28px from the top.

A pane with an open chat adds only the session ID, the run ID and the agent type to the existing tab layout. When the page is opened again, the chat is shown only after the same terminal of the same host appears in the list and the server has checked all three values. If the run changed, the terminal is shown. The draft, the reply target and attachments stay only in memory per pane, so they are kept when moving between panes on the phone and are gone when the tab is closed or reloaded.

`terminal-chat-memory.test.ts` sets up two mock hosts with the same names and IDs and switches the view of one of them 20 times. If the pane is reopened during a send, it waits for the result. A draft that was sent is cleared, and if it is uncertain whether it was sent, the draft stays and resending is blocked. `terminal-chat-mock.spec.ts` checks switching from the menu, a mismatch of the stored run ID, and keeping attachments in a split pane on the phone.

### Moving a split pane within the same tab

Orca's `pane-drag-pointer.ts`, `pane-drag-reorder.ts` and `pane-tree-ops.ts` were compared. On the desktop with two or more panes, dragging the icon in the title row or the center handle by 5px or more moves the pane. The nearest edge is found from the width and height of the target pane, and that half is marked. Dropping in the original place keeps the existing ratio. Pressing Escape, the window losing focus or the pointer input being cancelled means no move.

`movePane` in `pane-layout.ts` collapses the gap in the original split and then divides the target pane in two. `SplitView.tsx` keeps the existing terminal IDs and DOM order and updates only the position and area. In Chromium and WebKit, changing the direction of two panes, nested moves of three panes, cancelling, and keeping the draft and focus were confirmed.

### Detaching a split pane into a new tab or merging it into an existing terminal tab

Orca's `terminal-tab-strip-drop-target.ts` and `terminal-pane-drop-placement.ts` were compared. Dropping within the smaller of 14px and 20% of the tab width at either end of a tab makes a new tab at that position. Dropping on the add tab button moves it to the very end. Dropping in the middle splits the largest pane of a terminal tab of the same device and worktree along its long axis. If areas are equal, the selected pane is preferred. Zoomed tabs, and panes that would have a side under 50px after splitting, are left out as targets.

When a tab moves, the screen attaches again to the existing terminal ID. `pane-transfer.ts` updates the source and target layouts at once and preserves the draft and the send history. The draft and input focus after detaching and merging were confirmed in Chromium and WebKit. In a mock store it was also checked that no new shell is created and no input is requested. Like Orca's `terminal-pane-tab-preview.ts`, staying over a tab for 350ms previews the target screen. The icon and title of the pane being dragged are shown next to the pointer. One of the four edges of the target pane can be chosen while the focus stays on the original tab, and cancelling with Escape returns to the original screen and draft.

`apps/web/e2e/terminal.spec.ts` checked real shells on two macOS machines and one Windows PowerShell in both Chromium and WebKit. After the first split, the shell's process ID and a variable were recorded. The pane was detached into a new tab, the original tab was previewed, and the pane was dropped at the top and the page reloaded. The value, printed at each step only when the process ID was the same as at the start, ran from 41 to 44, and the terminal ID and the top placement were kept. After the first two panes were made, there was no request to create a new terminal. All six runs passed.

### Marking an agent waiting for input in a split pane

Following Orca's `PaneHeaderTitle.tsx` and `assets/terminal.css`, when the state of an unselected pane is `attention`, a "Needs input" mark is shown to the right of the title. It is 16px high, with 10px text and a 5px dot. Selecting the pane removes both the mark and the dot. The server state does not change. When the inside of the title row is 120px wide or less, the state and action buttons are hidden, and at 64px or less only the icon is left. Pitter's states have no separate value for failure, so waiting for input and failure cannot be shown differently.

### Returning to the message being read when moving between terminal and chat

Orca's `viewport/scroll/use-native-chat-reader-return.ts` tells scrolling caused by a change in screen size or content from scrolling by the user. Pitter follows new messages only within 4px of the end of the conversation. If the chat is closed while reading an earlier part, the ID of the first visible message and its distance from the top edge of the screen are kept in memory per pane. They are restored only for the same run and the same history source. If the message cannot be found, the earlier scroll value is used. Closing the tab or reloading loses the position.

- Previously, removing two rows from the front shifted the line being read by about 152px, and on the phone, looking at another split pane and coming back changed the scroll value from 620px to 5,659px. Now the row positions are calculated again, and they are rounded so that fractional errors do not accumulate in WebKit.
- In a 1,000-turn conversation, rows off screen are removed from the DOM. The virtual list calculates the position from the message ID to restore the line being read, and a reply preview goes to the original too. It was confirmed three times each in Chromium and WebKit, and the position of the question differed by at most 1px before and after switching.
- `terminal.spec.ts` opens a test shell and replaces only the chat response with a synthetic history. It switches 20 times while changing the front part, and then checks that the shell PID and the terminal element are the same and that the draft and the line being read are kept. Except for the two kinds of focus notification requested by PowerShell, there must be no extra terminal input or chat sending. No message is sent to a real agent.

### Receiving new answers in terminal chat

- The first history received with `nativeChat.subscribe` and the rows added later are merged by message ID. If the same ID has different sources, the order of preference is the history file, then hooks, then screen extraction, as in Orca's `native-chat-merge.ts`. An empty response still being prepared is ignored, and when a `replacement` arrives, earlier pages are cleared too. Rows that belong to one record are not split at the boundary of the latest 200 messages.
- Changes arriving within 60ms are collected, and then the tab, the run and the provider session are checked again. Within the same subscription, the web gets only the position and count of the unchanged front part, and the body from the point of change. When the connection changes, a new subscription ID is issued and rows from the earlier connection are not reused.
- Closing the chat or the tab, or hiding the screen, ends the subscription. Even while subscribed, the latest page is compared about every 15 seconds. When the subscription drops, the latest page is requested again right away, it is polled every 2.2 seconds, and the subscription is retried after 15 seconds. Input is not resent.
- Using a synthetic Claude history file of 205 rows and mock tabs, Orca's `session.tabs.list`, `nativeChat.readSession` and `nativeChat.subscribe` handlers were connected to Pitter's converter. For both desktop and mobile requests, 200 rows arrived at first, and after appending a new answer to the end of the file there were 201. Replacing the original with one line left only the one new line, and after unsubscribing no registered cleanup function remained. After confirming it with function calls, an Orca RPC server was opened in a separate temporary profile and the same conditions were checked again over a local WebSocket. Pitter's pinned client was paired with the desktop scope and with the mobile scope, and adding rows and replacing the history were verified. No message was sent to a real user session or an outside provider.

### Sending input from terminal chat

The session ID, the terminal run ID and the connection state are checked before sending and after pasting the body. Enter is sent separately only after the host confirms the write succeeded. The two inputs are not an atomic operation. If it is cut off in between, only the body may be left, so it is not resent automatically. The mock tests are in `apps/web/e2e/terminal-chat-mock.spec.ts`, and verification with a real empty shell in `packages/orca-client/conformance/terminal-chat.conformance.test.ts`.

### Sending attachments from terminal chat

It shares the composer with regular chat. Changing the view in the same terminal keeps the draft and attachments. In a terminal, one original is limited to 18MiB to fit Orca's Base64 limit of 24MiB. Up to 20 files and 64MiB in total are sent at once. The server finds the content kept under the file ID and sends it in parts through Orca's temporary file upload API.

Following Orca's `native-chat-runtime-image-send.ts`, image paths are pasted first. If there is a body, it is pasted after 300ms, including the `@` paths of regular files. If the connection or session changes during sending, later input stops. Temporary files already uploaded may remain on the host. A file with a Korean name and a PNG were uploaded to a local Orca, and their bytes were confirmed to equal the originals. The step of sending to a real agent was confirmed with a mock test.

### Choosing the model and permissions of a running terminal

Like Orca's `use-native-chat-session-options.ts`, `agentStatus.model` and `providerSession.effort` of the same terminal and provider session are read. They apply to both the history loaded at first and live updates. If the host does not report the model, the engine name is shown.

For Codex, `/model`, which chooses the model and effort, and `/permissions`, which chooses permissions, are supported. Orca's `typeAgentTuiCommand` clears the input before the cursor with Ctrl+U, so pressing the button shows a notice first. The command and Enter are sent one key at a time, and each time the run ID, the session, the approval state and whether the input was accepted are checked. After the command is confirmed to have run, the original terminal is shown. The chat draft and attachments are not sent. The user makes the actual choice of permissions in the terminal.

For Claude, the lists of models and efforts are read from `agentSession.modelCatalog` of the current worktree. If the host sends `listingInProgress`, it is queried once more with `waitForListing` in the same worktree. A real host returned 18 models, 17 of which offer an effort. Choosing sends `/model value` or `/effort value`. Only the value the host reports is marked as selected, and if there is no list, `/model` can be opened in the terminal.

While the model is being changed, only new output of the same terminal is examined. Like Orca's `claude-model-switch-confirmation.ts`, cursor movements and spaces are removed, and it checks whether the question about switching models and the cache warning are both there. For up to 5 seconds after sending, other chat input is not sent. In this case Orca sends Enter, but Pitter opens the original terminal so that the user answers. Without changing real account settings, the change of view with and without the warning, keeping the draft and updating the selected value are mock tested in Chromium and WebKit.

### Comparing the question ticks and wheel movement

Matching Orca's `native-chat-rail-wheel.ts` and `NativeChatRailWheel.tsx`, the ticks and click areas were placed on the same arc. The spacing narrows from the center toward both ends. When expanded, the ticks at both ends become short and faint. The number of earlier questions is shown above, and the number of later ones below.

At first up to 20 are picked from the whole conversation. Turning the wheel keeps the selected position and shows the neighboring questions in order. A trackpad moves one step on the first input and one step per 48px after that. After 140ms without input, the accumulated amount is reset. In Chromium and WebKit, 40 questions were opened, and by applying line steps, page steps and a change of direction in turn, moving from the 40th to the 39th, 19th and 20th was confirmed. Home and End, and the keyboard focus after closing the search, were confirmed too. The inertia of a real trackpad has to be checked separately.

In Chromium, Orca's `NativeChatMessageRail:longChatPreview` and Pitter's `chat=rail` were opened and the mouse was placed over the 11th tick. In the dark theme, the relative position, width and height of all 20 click areas matched. In the expanded tick area of 24×220px, the largest difference per RGB channel was 1 of 255 steps. This comparison does not include the preview content or the counts above and below. The preview shows up to 3 questions on each side of the selected one, and while searching up to 13 including the selected one.

### Comparing the question preview and the search panel

Following Orca's `NativeChatRailPreview.tsx`, `NativeChatRailSearch.tsx` and `native-chat-rail-filter.ts`, the ID of the question where the search began is remembered. As results narrow, the first matching question from that position onward is selected. If there is none after it, the last result is used. The previous and next buttons and the up and down arrows move. Esc clears the search term first, and pressed again when empty it closes the panel. Matches are highlighted by character in the original text. Below the current question, part of the answer and its number among all questions are shown.

On 2026-12-25 the conversation area of both apps was set to 760×640px in Chromium. The 180 questions and answers in Orca's `NativeChatMessageRail:longChatFiltering` were injected as mock data for Pitter's `chat=rail`, only in the browser. The search was opened at the 11th tick and the input was changed. The table captures only the panel and counts the pixels where any RGB channel differs. The preview is 223px high in CSS, and the capture including the fractional position is 224px.

| State | Capture size | Different pixels in the dark theme | Different pixels in the light theme |
| --- | --- | ---: | ---: |
| Preview of the 11th tick | 390×224 | 59 | 57 |
| `rail` found 45, with the 97th question selected. | 390×455 | 106 | 48 |
| `(97)` found only one. | 390×119 | 102 | 50 |
| No question matches `xyz`. | 390×156 | 115 | 50 |
| `transcript window` found 22, shown on two lines. | 390×474 | 106 | 48 |

In the dark theme, differences remained around the rounded corners and the search button icon. The movement itself and the conversation outside the panel were not part of this comparison. `apps/web/e2e/agent-mock.spec.ts` checks the position of the search box, the counts, moving through results and restoring focus. `apps/web/test/rail-label.test.ts` checks long sentences, highlighting of Korean, combining characters and emoji, and relative times.

## Completion conditions per stage

### Stage 2: connect the terminal and chat in the same pane

1. Using Orca's `terminal-pane/chat/use-terminal-pane-chat-projection.ts` and `native-chat/pane/routing/native-chat-leaf-routing.ts` as the reference, confirm the evidence that links a supported provider and session. In Pitter's `apps/web/src/api/store.ts`, distinguish the case where `attachAgent` leads to a terminal from the case where `openAgentTerminal` asks the server to resume. The server path is `agent.terminal` in `packages/server/src/ws.ts`.
2. Use the host and terminal ID together as the key, and keep the session ID and view mode per pane. Do not link another host or a split pane that only shares a title. First verify in a test repository whether the provider supports structured history and input for an existing session. Without evidence for the link, hide the view switch and offer only the existing resume menu.
3. As in `NativeChatPaneCover.tsx`, keep the terminal and hand the focus and paste to the chat. Tell switching from closing, and verify the ID again on reconnecting. When closing the chat, finish the input composition and then restore the selection and scroll of the existing terminal.

Open panes with the same name on two hosts and switch 20 times. There must be 0 new PTYs and 0 duplicate sends, no paste may go into the covered pane, and it must continue in the same session after reconnecting.

### Stage 3: match terminal input and screen restoration

- Add SF Mono, Cascadia Mono and DejaVu Sans Mono from `terminal-platform-defaults.ts` as default choices per platform. Preserve saved values of Pitter's JetBrains Mono and D2Coding. In windows of the same size, compare the number of columns and rows and the cursor position after Korean and emoji.
- Compare Orca's `terminal-pane/{input,clipboard,search,links}` with Pitter's `input.ts`, `jamo-input.ts` and `mute-replies.ts`. Check confirming Korean composition, the Option key, Shift+Enter, multi-line paste, opening links, and the next and previous search results in real shells and full-screen programs.
- `SplitView` can nest left/right and top/bottom splits. Compare the order and size of panes after splitting both ways, zooming, closing and restoring a tab. While a phone controls the screen size, the desktop must not overwrite it. Check for loss and duplication between the snapshot and live output.

#### Splitting by pane ratio and moving with the keyboard

Following Orca's `smart-pane-split.ts` and `TerminalPaneSplitButton.tsx`, on the desktop a pane at least as wide as it is high splits to the right, and any other splits downward. When the pane size changes, the icon and the shortcut hint are updated. Pressing the button of an inactive pane splits that pane. The phone uses the More menu.

"Equalize pane sizes" in the tab menu, like Orca's `pane-tree-equalization.ts`, gives panes joined in the same direction the same width or height. With three panes side by side and only the first split top and bottom, the three columns are ⅓ wide each and the two panes in the first column are half the height each.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Split right. | ⌘D | Ctrl+Shift+D |
| Split down. | ⌘⇧D | Alt+Shift+D |
| Move to the previous or next pane. | ⌘[ or ⌘] | Ctrl+[ or Ctrl+] |
| Zoom or restore the selected pane. | ⌘⇧Enter | Ctrl+Shift+Enter |
| Switch between the chat and terminal views. | ⌘⇧J | Ctrl+Shift+F11 or Ctrl+Shift+J |

Orca's default key settings and processing order in `definitions-core-3.ts`, `definitions-core-4.ts`, `terminal-keyboard-action-dispatch.ts` and others were compared. The keys work when the focus is in the terminal or in the attached chat composer. Moving between panes while zoomed returns to the original layout. They are not intercepted during Korean composition, and holding a key down does not keep making panes. Keys that the browser or the operating system handles first may never reach the web page. In that case, choose splitting, zooming and switching views from the tab menu.

#### Checking the bytes that reach a real shell in each keyboard mode

The web terminal's `terminal-keys.ts` was implemented following Orca's `terminal-shortcut-policy.ts`, `terminal-non-latin-control-chord.ts` and `terminal-modified-enter-encoding.ts`. The operating system running the browser decides the meaning of Command and Option, and the host's operating system and default shell decide on input for Windows. Without host information, the browser's operating system is used. It does not yet distinguish an individual terminal on the same host using a different shell, nested SSH, or exceptions per agent.

| Input | Plain POSIX shell | modifyOtherKeys on | Kitty on |
| --- | --- | --- | --- |
| Shift+Enter | `ESC CR` | `ESC [27;2;13~` | `ESC [13;2u` |
| Option+left arrow | `ESC b` | `ESC b` | xterm sends `ESC [1;3D`. |
| Ctrl+Enter | `ESC [13;5u` | `ESC [13;5u` | `ESC [13;5u` |

A terminal was opened in Chromium in a test worktree on the local Mac. `apps/web/e2e/terminal.spec.ts` reads input with Python 3's tty module and prints it in hexadecimal. In normal mode, moving and deleting by word, moving to the start and end of a line, and Shift+Enter were checked. With modifyOtherKeys, Shift+Enter and Option+Enter were checked, and with Kitty, Shift+Enter, Ctrl+Enter and Option+left arrow. It was also confirmed that turning both modes off returns to normal input. The branch for Windows input was only unit tested.

When the next key arrived right after Korean composition, before xterm had updated the composition position, the confirmed text was dropped. In a test that confirms '한글' ("Hangul") and presses Enter in the same run cycle, only `0d` arrived before the fix. After the fix `ed959ceab8800d` arrived, and with Shift+Enter `ed959ceab8801b0d`. It reads the internal composition position and Kitty flags of the pinned xterm, so run this test again when raising the version.

In WKWebView, the macOS 2-set Korean (Dubeolsik) input method inserted the first jamo without composition events and replaced the last syllable. Key codes were sent only to an isolated WKWebView process, and the strings sent were recorded on a mock connection. Before the fix, typing '한글' and pressing Enter sent `ㅎㄱ\r`. After the fix it sent `한글\r`. With a space it sent `한 글\r`, with the first syllable deleted `글\r`, and with Shift+Enter `한글\x1b\r`. In the chat composer, one Enter delivered '한글' once with `agent.send`. This test does not verify a real provider's response or Electron's input path.

### Stage 4: match long chats and the composer

- Orca's `viewport/rail` shows the positions of user messages from a list width of 512px. The average spacing of the ticks is 11px, and up to 20 are shown within 70% of the list height. Preserve the message ID from before folding in `AgentItems.tsx`, and tie previews, search, arrow key movement and loading of past history to this ID. Compare whether it is shown at 511px and 512px.
- Reproduce the behavior of `viewport/{history,virtualization,scroll}`. In a 1,000-turn conversation, the line being read must stay within 1px even when earlier history is loaded or an image grows late. Tell wheel, touch and keyboard movement from movement made by the program, and restore the position per tab.
- When an image arrived and the virtual list changed the height of a row and of the whole list in one frame, the size notification of the parent scroll pane was missed. It was reproduced three times with the same conversation in Chromium. After `VirtualRows.tsx` was changed to apply measurements in the next frame, no warning occurred in three runs each in Chromium and WebKit of stepping through images and saving notes. `terminal-panes-cases.ts`, loaded by `terminal-chat-mock.spec.ts`, checks for the same warning.
- Match `composer/{editor,pickers,submit,tray}` with `Composer.tsx` and `QueueList.tsx`. Check drafts, file attachments, mentions, choosing commands, changing the model and permissions, and editing and cancelling during a run, each on its own. Enter during Korean composition does not send, and Enter after confirming sends only once.
- In `ToolLines.tsx` and `QuestionCard.tsx`, replay running, succeeded and failed tools, pending approvals, edited questions and reconnection in the same order. The collapsed state and keyboard focus must be kept, and an old approval request must not be runnable again.

### Stage 5: compare under the same conditions and decide on release

Compare the two apps with the same OS, scale, font, language and mock history. At 1440×900 and 820×900, check a single pane and split panes, and at 390×844 with the keyboard open and closed. Check both the light and dark themes. The terminal includes ANSI tables and long Korean output, and the chat includes tables, code, attachments, approvals and the queue.

The criteria are a difference of at most 1px at the main boundaries, and identical color tokens, line wraps and number of input events. Cursor blinking and time displays are checked separately. Real user sessions are not used in tests, and original captures are not committed. If a difference remains, record the component and how to reproduce it, and fix it in that stage.
