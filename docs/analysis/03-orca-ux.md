# orca UI/UX analysis

Base commit: `stablyai/orca@2bff2a6317e7cfbd7edc011fe96d4649975b696e`

## Summary (5 lines)

1. The orca desktop is a shell. From the left come the **app rail, the workspace (worktree) sidebar, tab groups and split panes inside a rounded "shell card", the right sidebar, and the status bar at the bottom**. Every pane is unified as one hairline card.
2. Three things are at the center of the UX: **agent status glyphs** (10 kinds such as working, needs-you, done/unread), **a cover that lays the Chat UI over a live terminal**, and **the ⌘K "Search everything" palette**.
3. In the review flow, "notes for AI" are attached to diff lines and sent to a running agent. Browser element annotations and the "Fix" for CI failures use the same "send to agent" menu pattern.
4. The design system has **a quiet, mostly black and white tone** (shadcn new-york-v4, Tailwind v4, Radix, lucide, Geist, sonner). Color is used only for status, and tokens are defined as light/dark pairs. The Chat UI has a separate type scale enforced by lint.
5. Mobile (Expo RN) consists of home tabs, sessions per host, and a Chat/terminal switch. The terminal is an xterm WebView. The size follows "the phone operated most recently", and the desktop shows a **Take back / Restore** banner. The phone settings choose "keep phone size when leaving / restore after 1, 5 or 30 minutes".

The analysis is based on `stablyai/orca` commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`. The paths below are relative to the repository root, and `R/` is short for `src/renderer/src/`. Some items (native chat; review, browser and settings; mobile) carry over the results of sub-investigations, and only a few key places in them were compared directly with the original.

---

## 1. List of desktop screens

### 1.1 Window layout

**Shell frame** (`R/app-shell/AppWorkspaceShell.tsx:180-335`)
- The shell consists of the titlebar, `AppShellLeftColumn` (rail + sidebar), the content column (`TerminalWorkbenchContainer` + `ActivePage`), `RightSidebar` and the floating terminal toggle.
- Each area is wrapped separately in `RecoverableRenderErrorBoundary`. Examples of the error text: "The workspace shell hit an error… Retry the shell" (`:170-178`), "Terminal, browser, or editor rendering failed in this workspace. Retry to remount it." (`:269-276`). The screen does not die as a whole; each area recovers by itself.

**The shell card concept** ("Groups, pill tabs, and pane cards" in `docs/STYLEGUIDE.md`)
- The rail, header, sidebar and status bar share the same `--shell-frame` color. The workspace floats on it as a rounded hairline card (`R/assets/main.css:309-314`).
- Main dimensions:

| Item | Value |
| --- | --- |
| Header height | 36px |
| Tab row | 32px |
| Pill height | 26px |
| Pane header | 24px |
| Gap between cards | 6px |
| Grab area of dividers | 7px |
| Hover delay of dividers | 200ms |

  (`main.css:295-308`)

**Switching pages**
- `activeView` is one of settings, skills, artifacts, tasks, automations, activity, space, mobile and plugins (`AppWorkspaceShell.tsx:107-123`).
- The rail destinations are `tasks, automations, artifacts, skills, plugins, mobile` (`R/components/app-rail/app-rail-layout.ts:42-49`). Opening a rail page collapses the workspace list (`:54-59`).
- Settings, Activity and Space hide the sidebar (`:61-62`).
- With no workspace it shows `Landing` (`AppWorkspaceShell.tsx:123`), and while creating one, `PendingCreationSurface` (`:100`).

### 1.2 Left: the workspace sidebar

**List**
- It groups by `'none' | 'workspace-status' | 'repo' | 'pr-status'` (`src/shared/sidebar-list/row-types.ts:13`).
- There are Sort by, Project order, Group by, Filters and Card style menus (`R/components/sidebar/worktree-list/controls/workspace-options-menu-items.tsx:76-214`). The card styles are `classic | v1 | v2` (`R/store/appearance/worktree-card-style.ts:6`).
- The default workspace statuses are Todo / In progress / In review / Done (`src/shared/workspace/status/workspace-status-defaults.ts:10-20`). They are used to open a kanban board (`R/components/sidebar/workspace-board/surface/WorkspaceKanbanSheet.tsx` and others).

**Workspace card** (`R/components/sidebar/workspace-card/`)
- The title row has a status glyph, an unread mark and a stack of agent logos (`activity/worktree-card-line-agents.tsx:24`).
- Subagents and child workspaces collapse. The most urgent status of collapsed children is shown on the parent (`surface/worktree-card-title-status.tsx:106-108`).
- An unread card has a bold title (`:103`).
- Hovering a card shows details of PRs, issues (Jira and so on), ports and notes (`details/WorktreeCardHoverContent.tsx`, `review/`, `metadata/WorktreeMetaDialog.tsx`).
- There is a countdown that prompts you to continue before the Claude prompt cache expires (`activity/CacheTimer.tsx:53`).

### 1.3 Center: tabs and panes

**Tab bar** (`R/components/tab-bar/`)
- Tabs are pills without an underline. A group without focus fades its active pill and lowers the strip action buttons to 60% opacity (`main.css:302`, STYLEGUIDE).
- Features: tab hover cards (`strip/TabHoverCard.tsx`), renaming (`strip/TabRenameInput.tsx`), overflow scroll marks, a virtualized strip (`strip/WindowedTabStrip.tsx`).
- The `+` create menu is one row of icons, moved through with ←/→. The gear sets order, hiding and shortcuts (`tab-bar/create-menu/TabBarCreateRow.tsx:43-47`).

**Splits and drag-drop**
- `TabGroupSplitLayout` and `TabGroupSplitNodeTree` split as a tree.
- Dragging a tab onto a pane splits at the 10% edges and merges in the center. Horizontal splits come first (`R/components/tab-group/drag/tab-drop-zone.ts:8-35`). A tab can also be dragged out of the window and dropped in another (`tab-window-drop.ts`).

**Landing of an empty split pane**
- A newly split empty pane shows Terminal / Browser / Markdown / Mobile emulator / agent choice / file search (`R/components/tab-group/landing/SplitPaneLanding.tsx:135-289`).

**Kinds of panes**: terminal (xterm WebGL), native chat, browser, editor (Monaco), diff, emulator, bot room. All use the same `PaneCard` (STYLEGUIDE "Pane cards").

**Floating terminal panel**: toggled with ⌘⌥A, and can be maximized and minimized (`src/shared/keybindings/definitions-core-1.ts:280-286`, `R/components/floating-terminal/`).

### 1.4 Right sidebar

**Tabs** (`R/components/right-sidebar/activity-bar/right-sidebar-default-activity-items.ts:40-145`)
- Explorer (⌘⇧E), Agents (session history), Source Control (⌘⇧G), Checks, Ports (only when remote), and tabs only for folder workspaces.
- Search is not a separate tab but a search pane inside Explorer (⌘⇧F).

**Behavior**
- The activity bar can be at the top or the side (`RightSidebar.tsx:93,347,381`).
- Tabs are reordered with dnd-kit and go into a More menu when they overflow.
- The Checks icon reflects the CI state (`activity-bar-item-names.ts:20-50`).
- It loads when first opened and stays mounted when closed (`AppWorkspaceShell.tsx:160-166`).

### 1.5 Status bar at the bottom (`R/components/status-bar/StatusBarSurface.tsx:107-173`)

- **Left**: plugin items, the usage area (agent limits and accounts).
- **Right**: caffeinate, git blame, the pet, resource usage, ports, remote hosts, the floating terminal toggle (an amber dot on new activity), the attention pill, and the menu of items to show.
- Right-clicking chooses the items to show. When room runs out it shrinks and then turns to horizontal scrolling (`:109-113`).

### 1.6 Main views (results of sub-investigations; only key points compared)

**Native Chat UI** (`R/components/native-chat/`)
- The transcript is one column in the center. Only user messages are bubbles (at most 80% wide), and agent answers are full-width prose without a bubble (`messages/rows/NativeChatUserBubble.tsx:13-15`).
- Consecutive tool calls collapse into one sentence. The tense changes from "Reading 3 files" while running to "Edited 2 files" when done (`tools/runs/native-chat-tool-run-label.ts:38-87`, checked directly).
- There are diff cards and an "N changed files" group at the end of a turn.
- Approval cards stack in the dock above the composer. The oldest comes first, and they do not take focus (`worker-approvals/NativeChatWorkerApprovals.tsx:66-67`).
- The status line uses texts such as Thinking / Working… / "Rate limited · retrying in 12s (2/5)" (`messages/reasoning/NativeChatTurnActivityLine.tsx:30-97`).

**Composer**
- Left group: Attach, Permissions, Plan, Goal. Right group: model choice, context usage ring. When room runs out they move into a `…` menu (`composer/controls/NativeChatComposerToolbar.tsx:189-214`).
- One primary button becomes Send / Stop / Steer depending on the state. Holding ⌘ previews which of Queue / Steer / "Interrupt & send" it will be (`NativeChatComposerActions.tsx:48-61`).
- `/` is for commands and skills, `@` for mentioning files and chats.
- The queue supports pausing, editing and retrying (`queue/`).

**Switching Chat ↔ terminal**
- The chat is a cover over a live terminal. The cover handles focus and paste, and WebGL atlas resources are reduced while the terminal is covered (`R/components/terminal-pane/chat/NativeChatPaneCover.tsx:9-20`, checked directly).
- The shortcut ⌘⇧J switches. The menu texts are "Continue in terminal" / "Continue in chat".
- Text being typed on the terminal input line moves over as a chat draft (`terminal-pane/chat/terminal-composer-draft-read.ts:26`).

**Source control and review**: Staged / Changes / Conflicts, list and tree switch, Monaco DiffEditor, inline and side-by-side, a combined diff that groups several files, commit and PR composers. For the detailed flow see §2.5.

**Browser pane**: address bar (history autocomplete, "switch to tab"), DevTools dock, "Annotate, grab or draw" tool (`R/components/browser-pane/assemble-chrome/toolbar/browser-annotate-tool-button.tsx:106-204`).

**Settings** (`R/components/settings/navigation/settings-pages.ts:18-190`)
- Groups: General and Plugins / Agents (8) / Connections / Workspace / App / Usage (pinned).
- The sidebar search tolerates typos (`search/settings-search.ts:22-28`).
- The shortcut editor records keys, and supports Modified / Unassigned / Conflicts filters and direct editing of `~/.orca/keybindings.json` (`shortcuts/ShortcutsPane.tsx:192-205`).

**Command palette**: §2.1.

**Notifications**
- sonner toasts appear at the bottom right, above the status bar (`R/App.tsx:213-216`, `ui/sonner.tsx:65-122`).
- There is a separate stack of notification cards (360px). It publishes its height so toasts stack above it (`R/components/notifications/NotificationCardStack.tsx:8-75`).

**Onboarding**
- Order: agent_surface → agent → theme → integrations → windows_terminal → notifications. Every step except the last has "Set up later" (`R/components/onboarding/use-onboarding-flow-types.ts:13-24`, `OnboardingFlow.tsx:52`).
- There are also a Getting started checklist, a spotlight tour and feature tip modals.

---

## 2. Interaction patterns and conveniences

### 2.1 Keyboard and palette

**How it is designed**
- Every shortcut is in a list of definitions with `id`, `title`, `group`, `scope`, `searchKeywords`, `defaultBindings` (per platform) and `conflictGroup` (`src/shared/keybindings/definitions-core-1..4.ts`).
- Defaults that are unsafe on a platform are left empty on purpose, with the reason in a comment. For example, Ctrl+Alt on Windows overlaps with AltGr, and Ctrl+Alt+T on Linux is not used because it is the desktop shortcut for the terminal (`definitions-core-2.ts:91-96`).
- There is also a shortcut for switching between Korean and English input sources (`definitions-core-4.ts:163`).

**Main defaults**

| Category | Shortcuts |
| --- | --- |
| Global | ⌘K Search everything (formerly ⌘J, `definitions.ts:57-61`), ⌘P Go to File, ⌘N new workspace, ⌘1..9 select workspace, ⌘⇧↑/↓ previous and next worktree, ⌘B and ⌘L left and right sidebar, ⌘E dictation (`definitions-core-1.ts`) |
| Tabs | ⌘T terminal, ⌘⌥T agent (mac), ⌘⇧B browser, ⌘W close, ⌘⇧T reopen closed tab, Ctrl+Tab recent tab overlay (`definitions-core-2.ts:83-254`, `tab-bar/recent-switcher/RecentTabSwitcherOverlay.tsx`) |
| Panes | ⌘D split right, ⌘⇧D split down, ⌘[ / ⌘] move between panes, ⌘⇧Enter zoom pane (`definitions-core-4.ts:13-150`) |
| Review | ⌘⇧A add review note, F7 / ⇧F7 next and previous change (`definitions-core-3.ts:120-139`) |

**Palette** (`R/components/worktree-jump/`, `R/components/cmd-j/`)
- What it finds: worktrees, open tabs, tabs of other windows, recent tabs, Tasks, settings entries, and quick actions (opening a PR, git graph, new browser tab, deleting a workspace, adding a quick command and so on, `cmd-j/quick-actions.ts:91-255`).
- There are filter chips (`PaletteFilterChips.tsx`) and a "create worktree" row (`PaletteCreateWorktreeRow.tsx`).
- The hints at the bottom are Enter Open / Esc Close / Move (`worktree-jump-palette-surface.tsx:315-327`).
- Empty state texts: "No other worktrees to switch to", "No results match the active filter" (`results/worktree-jump-palette-empty-state.ts:27-48`).
- The shared `ui/command.tsx` (cmdk) supports vim keys (`ui/command-vim-keys.ts`).

### 2.2 Creating a worktree

- The form goes Project → Name + base ref → Agent (optional) → Advanced → Footer (`R/components/new-workspace/composer/NewWorkspaceComposerCard.tsx:284-344`).
- One name field takes a name, `#1234`, a branch, or a GitHub, GitLab, Linear or Jira URL (`name-field/smart-workspace-name-field-copy.ts:25-40`).
- If a hidden option has a value other than its default, Advanced expands automatically. This keeps values the user has not seen from being submitted (`NewWorkspaceComposerAdvancedSection.tsx:136`).
- For the setup script it asks "Run setup now?" / "Skip for now" (`setup/workspace-setup-composer-copy.ts:14-16`, checked directly). For `orca.yaml` hooks a trust confirmation dialog appears.
- **It does not wait for creation.** The chat pane opens right away while the worktree is being made and takes the first message. Messages after that go into the queue (`R/components/worktree-creation/PendingNativeChatCreation.tsx:68,131`).
- Progress is shown as a checklist. The order is Prepare → Fetch base → Create worktree → Set up → Start agent, with progress and elapsed time for each step. On failure, Retry / Dismiss appear (`WorktreeSetupSteps.tsx:12-124`).

### 2.3 Launching agents

- The agent picker is divided into an agent rail on the left and a model search on the right. It has effort levels (including Fast and Ultracode), where to open (Chat or Terminal), guidance for installing missing agents, a loading skeleton and Retry (`R/components/agent/AgentPickerAgentRail.tsx:146`, `AgentLaunchEffortColumn.tsx:40`, `AgentLaunchOpenIn.tsx:19`).
- When launched from the `+` menu, the chat composer itself becomes the launch prompt (`AgentLaunchPromptComposer.tsx:43`).

### 2.4 Showing status and drawing attention

**The 10 status glyphs** (`src/shared/agent-status/presentation/agent-list-status.ts:2-14`, `R/components/agent/status/AgentStateDot.tsx:123-210`)
- The statuses are working, monitoring, blocked, waiting, interrupted, failed, done, idle, unverifiable and unconfirmed.
- How they look: working is a rotating arc, % progress a filling ring, done+unread an emerald check, done+read a faint check, no evidence a dashed amber ring, needs-you a single question mark, and failed a red dot.
- The function that decides the glyph is in one shared file, so the sidebar, dashboard and note marks do not drift apart (`src/shared/agent-row-dot-state.ts:10-40`).
- Unread is a **blue** corner dot, because yellow and orange are already used for working, checks pending and needs-you (`R/components/sidebar/workspace-card/surface/WorktreeCardStatusSlot.tsx:71-74`).

**Attention policy** (`R/attention/agent-attention-policy.ts:64-121`, `on-screen-attention-scan.ts:71`)
- A muted workspace sends no notifications.
- A screen already being viewed gets no unread mark.
- The unread record is written first, then the notification is sent.
- While the window has focus, items seen on screen are marked read automatically.

### 2.5 Review and diff flow

1. **Adding notes**: hovering the gutter makes a `+` follow the pointer, and dragging picks a range. The note card has a "Lines N-M" mark and the placeholder "Add note for the AI" (`R/components/diff-comments/DiffCommentDraftCard.tsx:88-273`).
2. **Collected notes**: they gather on the Notes shelf. The empty state text is "Hover over a line in the diff view and click the + to add a note."
3. **Sending**: the send button text shrinks with the width: "Send N notes to an agent" → "Send N" → icon (`editor/review-note-delivery/SendNotesButton.tsx:31-58`). The menu is divided into a list of running agents and "New agent", and targets that are gone are disabled with the reason (`ReviewNotesSendMenuContent.tsx:255-303`).
4. **Commit and push**: the primary button changes with the situation (Commit, Push, Sync, Publish Branch, Create PR…). When disabled, it states the reason (`source-control-primary-action.ts:95-133`, `source-control-dropdown-items.ts:64-95`). It supports generating commit messages and PR titles with AI, stacked PRs and draft PRs.
5. **CI**: the triage strip shows "N failing checks · Fix" and, on conflicts, "Resolve" (`checks-panel/presentation/triage-strip.tsx:115-301`). "Fix Broken Checks With AI" goes through a dialog that confirms the prompt.
6. **Browser annotations follow the same pattern.** You pick an element, choose the intent between Change and Question, write "Describe what the agent should change here...", and send it with the same send menu.

### 2.6 Principles for errors and empty states (UX rules in `docs/STYLEGUIDE.md`, `docs/styleguide/ux-rules.md`)

- **Text does not overstate.** Without an actual result, result verbs such as "skipped" and "verified" are not used.
- **Feedback matches the time taken.**

| Time taken | Feedback |
| --- | --- |
| 0–100ms | None |
| 100ms–1s | Only disabled |
| 1–3s | disabled + spinner or changed text |
| 3s or more | Steps and progress |

  disabled applies immediately, and visible loading appears about 200ms late. Local users see nothing, and only SSH users get the feedback.
- **Buttons for backing out stay quiet.** Cancel and Dismiss are ghost buttons without color, shortcut chips or animation.
- **When there is no data, the action that gets it is shown right there.** Passing results go to a toast, and errors the user has to read and retry stay inline.
- A toast that lies behind a modal comes to the front when pressed. What was typed in the modal is kept.

---

## 3. Design system

**Identity**
- "monochrome and quiet": the chrome is neutral gray, and color is used only for status (selection ring, destructive, git marks). The reasoning is that orca is a frame that holds Monaco and xterm, so its own UI has to step back (`docs/STYLEGUIDE.md:5`).

**Stack**
- shadcn `new-york-v4`, baseColor neutral, CSS variables (`components.json`).
- Tailwind 4, `radix-ui`, `lucide-react`, `cmdk`, `sonner`, `@dnd-kit`, `zustand`, `monaco-editor`, `@xterm/*` 6.1 beta (webgl, ligatures, image), and `@pierre/diffs` for chat diffs (`package.json:259-398`).
- Primitive components are in `R/components/ui/` (button, command, dialog, security-surface, ShortcutKeyCombo, DelayedLoadingStatus and others).

**Color tokens** (`R/assets/main.css`)

| Token | light | dark |
| --- | --- | --- |
| background | `#fff` (`:340`) | `#0a0a0a` (`:545`) |
| foreground | `#0a0a0a` | `#f0f0f0` |
| primary | `#171717` | `#e5e5e5` |
| muted·accent | `#f5f5f5` | `#262626` / `#404040` |
| border | `#e5e5e5` | `rgb(255 255 255 / .07)` |
| sidebar | `#fafafa` | `#171717` |

- git marks use colors of the VS Code family (`:719-765`).
- `--orca-security-*` for security dialogs is fixed separately so plugin themes cannot override it (`:321-338`).
- When a tint is needed, `color-mix(in srgb, var(--token) N%, var(--background))` is used; no new hex is made.

**Typography**
- sans is Geist (Inter and system sans are forbidden), and mono is SF Mono / Cascadia, with Malgun Gothic at the end (`main.css:315-319`).
- Sizes: body 14, dense rows 13, secondary 12, meta 11 (`text-2xs`), 10 (`text-3xs`) (`main.css:42-53`).
- Settings has rows of 44px or more and a body column of at most 720px.
- The Chat UI allows only five steps: 13/12/11/10 and code 12. When the font size setting changes, everything grows together. ast-grep lint enforces this (`docs/styleguide/native-chat.md:7-20`).

**radius·elevation**
- radius: derived from `--radius: 0.625rem`, with sm 0.6 times, md 0.8 times and xl 1.4 times (`main.css:250-256`). Buttons and inputs are md, cards xl, badges full.
- elevation has only three steps: hairline, shadow-xs, floating.

**Themes**
- System / Light / Dark can be chosen, and there are a "Match terminal" option and a theme browser.
- A plugin theme sets `base`, and only the two values `--background` and `--foreground` are required. The rest are derived (`docs/reference/plugin-themes.md:9-25`). Terminal themes and icon themes are contributed separately.
- It supports forced-colors and reduce-motion (`R/hooks/theme/`).
- Icons are only lucide, `size-4` by default, and loading is `Loader2 animate-spin`.
- i18n covers 10 languages, including ko (`R/i18n/locales/`).

---

## 4. Mobile app UI (results of sub-investigations; the desktop banner was checked directly)

**Stack**
- Expo Router, react-native-reanimated, gesture-handler.
- It uses its own components without a third-party UI kit (`mobile/src/ui/components/`). Icons are `lucide-react-native` and hugeicons.
- The tokens were carried over from the desktop `main.css` as they are (`mobile/src/theme/mobile-theme.ts:3-80`). The type scale is chatBody 17/24, rowTitle 16/21, code 15/21 (`:259-334`).

**Navigation**
- The root Stack has the pair and settings screens (`mobile/app/_layout.tsx:255-298`).
- The home tabs are `feed, bots, agents, usage, automations, activity`. feed is always first, and the user changes the order of the rest (`mobile/src/home/tabs/home-tabs.ts:6-9`).
- The routes per host are `/h/[hostId]/session/[worktreeId]`, files, review, pr, source-control, new-workspace and others.

**Agent Chat**
- Each session tab is either `'terminal' | 'chat'`, with terminal as the default. "Switch to chat/terminal" in the action sheet changes it (`mobile/src/session/use-mobile-session-view-mode.ts:92,215`).
- A tool row has a 16px glyph with a spinner / ✓ / ✕ badge, and pressing it opens a detail sheet (`MobileNativeChatEventRow.tsx:25-32`).
- Approval prompts appear in a strip above the composer.
- The composer supports attachments, dictation, skills, the queue and steer.

**Phone terminal**
- It runs xterm.js inside a WebView (`mobile/src/terminal/webview/TerminalWebView.tsx`).
- Key bar: Esc, Tab, ⇧Tab, arrow keys, latching Ctrl and Alt, and dock keys such as Ctrl+C/D/Z/R.
- The agent smart keys are Stop / Yes / Always / No / Rewind / Queue (`MobileSessionSmartKeys.tsx:25-55`).
- The makeup of the key row is changed in settings.

**Fitting to phone size and restoring**
- The desktop side sets the PTY size to the viewport of the phone operated most recently and records `wasResizedToPhone` (`src/main/runtime/terminal/layout/mobile-terminal-activity.ts:84-106`, checked directly).
- The display mode on the phone is `auto | phone | desktop`, and there is a "Desktop width" switch.
- The phone setting "When you leave the app" chooses Phone size (keep) / restore after 1 minute / 5 minutes / 30 minutes. It is saved per computer, and the default is keep (`null`) (`mobile/app/terminal-settings.tsx:33-53`, `src/shared/settings/default-global-settings.ts:285`).
- The timer starts when the last phone unsubscribes. There is a grace of 250ms to prevent the banner from flickering.

**Desktop banner** (`R/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx:93-146`, checked directly)

| Situation | Text | Button | Note |
| --- | --- | --- | --- |
| The phone is in control | "Your phone is in control" | Take back / Take back all | Can be collapsed into a chip |
| The phone left but the size is kept | "Still sized for your phone" | Restore / Restore all | Cannot be collapsed |
| Another window holds the size | "Sized for another window" | Fit here | `RemoteViewportHeldChip.tsx` |

- A code comment mentions `docs/mobile-presence-lock.md`, but that file is not in this commit.

**Pairing and errors**
- The desktop goes from the app install QR → pairing QR (2 steps) with a choice of LAN/relay.
- The phone scans with the camera or pastes → checks the fingerprint on the "Pair with {server}?" screen (`mobile/app/pair-confirm.tsx:194-245`).
- The connection banner shows "Waiting for host…" and Retry. There are a connection log and a troubleshooting screen.
- No push is sent for the workspace being viewed (`_layout.tsx:96-120`).

---

## 5. Conclusion: suggestions for krill

### Worth taking

1. **Implement Chat as a cover over the terminal.** One PTY is the source of truth, and the chat is a presentation layer on top. The input draft moves along when switching. It matches krill's decision to "switch to the raw terminal for each session" and does not spend memory twice. Reducing the GPU resources of a covered terminal fits the memory goal too.
2. **Decide agent status glyphs in one function and fix the meaning of colors.** Unread is blue and attention is amber. The rollup of child status to the parent and the "read when seen" policy are worth taking too.
3. **The Take back / Restore banner and the "when leaving" choices.** These are the same as krill's settled decision. The asymmetry of the two banner states (it can be collapsed while in control, but not while the size is kept) and the rule of "the most recent operator" are worth recording separately.
4. **One ⌘K palette finds workspaces, tabs, settings and actions.** Shortcuts are managed as a list of definitions with defaults per platform, conflict groups and search keywords. The consideration for the Korean IME and AltGr is worth studying too.
5. **Use the "send to agent" menu as a common pattern.** Diff notes, browser annotations and CI Fix share the same menu (running agents / new agent).
6. **A worktree flow that does not wait for creation.** It takes the first prompt right away while creating, and shows a checklist by step with Retry.
7. **Documented UX rules.** The feedback table by time, loading delayed by 200ms (especially valid for a remote daemon structure), a quiet Cancel, and text that does not overstate.
8. **Rules for running tokens.** Light/dark pairs, `color-mix` tints, three steps of elevation, and deriving themes from only two tokens. Even if the visual design follows herdr-app, these rules can be used as they are.

### To avoid

- **The range of features is too wide.** The rail and status bar are overcrowded with bots, a pet, kanban, 3 card styles, tours, feature tips, a star nag and so on. It does not fit krill's direction of one user and memory first.
- **The same information overlaps on several surfaces.** Checks in the right sidebar, the full PR page and the card hover show the PR state repeatedly.
- **There are too many settings options.** Over 20 settings pages, a movable activity bar and so on. Setting strong defaults and reducing options is better (assumption).
- **A design document that a comment points to is not in the repository** (`docs/mobile-presence-lock.md`). The same mistake has to be prevented.

### To ask the user

1. Whether to keep the top tab pills, shell card and app rail structure in krill as they are, or put the herdr-app layout first.
2. Whether workspace statuses (Todo / In progress / In review / Done) and the kanban board go into the MVP.
3. Scope of the Chat UI: which of the queue and steer, the approval dock, turn diff groups and the subagent sheet go into the MVP.
4. Whether the flow from review notes → agent and browser annotations go into the MVP.
5. The mobile home tabs (feed, agents, usage and so on) and the list of smart keys.
6. Whether to support several languages (orca has 10) or only Korean.
