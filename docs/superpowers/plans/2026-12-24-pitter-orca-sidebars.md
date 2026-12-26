# Plan to port the left and right panels of Orca desktop to Pitter

Written on 2026-12-24. This document is a proposal for review before implementation. It separates behavior confirmed in the source from changes proposed for Pitter. Pixel comparison and running checks on the real app are done in step 0.

**The first goal is to find a workspace on the left, check that work's files and changes on the right, and continue what was being done in the center.** At first this flow is completed with existing Pitter data only. Teams and tickets stay. Features that need history and connections to external services are each verified separately.

## 1. Fix the basis of comparison

- The basis is the ordinary project window of [Orca desktop 791edad3a27](https://github.com/stablyai/orca/tree/791edad3a279877609a19a0681a81b624ac031ad). Orca paths below start from `src/renderer/src` unless noted. Bot-only windows, detached tab windows and folder-only screens are treated as conditional features.
- The target is `apps/web/src` of [Pitter 2972df5](https://github.com/inho-team/pitter/tree/2972df5abd38717bad80822369b7d575772aceaf). The local main of the current checkout is `eb44b7d`, which is from before the panel width and file features. Implementation starts from the latest integration branch. First check whether the terminal and chat changes in progress in `feat/orca-ui` and the worktree lineage changes in a separate working tree have been merged.
- `docs/references/orca-ui` for comparison and `docs/references/orca` for building are kept separate. The pinned client version does not change because of UI work. If Orca code or assets are brought in directly, the original path, commit and MIT notice go in `apps/web/NOTICE.md`.
- The scope is the desktop app and the web screen that uses the same shell. Mobile-only navigation, the central terminal and chat renderer and native window decoration are left out of this change. The mobile behavior of shared components is checked for regressions.

## 2. Compare the screens side by side

The following diagram is the proposed Pitter screen with an ordinary Git repository selected. Numbers in parentheses are CSS pixels.

```text
Rail(48) │ Left(280)                │ Center(at least 560)  │ Right(360)
         │ Brand · Helper            │ existing session tabs │ Files  Git  Tickets  …  collapse
Spaces   │ Projects  find sort add   │                       │ current repository / branch
Agents   │ ▾ device / repository  ＋ │                       │ commands of each tool
Waiting  │   ▾ selected worktree  state │ terminal, chat, editor │ file tree or change list
         │     branch · last activity │                       │
Board    │     session / terminal    │                       │
Schedule │   ▸ other worktree        │                       │
Settings │ find current work         │ existing status bar   │ errors and results
```

### Common frame and sizes

| Item | Rule confirmed in Orca | Rule to apply in Pitter |
| --------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Starting state | The starting values of an ordinary window are both sides open, left 280, right 350, explorer file view and the top toolbar. Saved settings come first. | Keep the existing left 280, right 360 and saved widths. In the new UI, first entry into a worktree is proposed to show files. Before a selection, show tickets. |
| Left width | 220–500. | Keep the existing 220–480. |
| Right width | At least 220, leaving 320 for the center after subtracting the other columns. If the toolbar is at the side, 40 more is subtracted. | Keep the existing 280–720 and at least 560 for the center. Start with the top layout. |
| Adjusting | Resize at both borders and collapse the panels. | Keep the existing drag, arrow keys in steps of 16 and double-click to reset. Let fixed panels be collapsed and reopened independently. |
| Narrow windows | Orca's window size calculation assumes a desktop window. | In the current desktop shell, both sides are drawers below 900, only the right is a drawer at 900–1159, and both are fixed at 1160 or more. Only one drawer opens at a time. |

The basis is Orca's `app-shell/startup/startup-ui-hydration.ts`, `components/sidebar/chrome/use-workspace-sidebar-resize.ts` and `components/right-sidebar/layout/right-sidebar-width.ts`, and Pitter's `chrome/{AppRail,SidePanel,PanelGrip}.tsx` and `chrome/{panel-layout,panel-widths}.ts`. The initial value in Orca's right-side store is 280, but the default in the code that restores at startup is 350. When each applies in a real window is checked in step 0.

For Pitter to use the default widths of both panels, it needs 48 + 280 + 360 + 2 + 560 = 1250. At 1160 the right shrinks to 280 and the left to 270. At 1440 the center is 750. When the window is widened again, the widths set by the user return. Collapsed columns are left out of the calculation, with their width and border. The moment a panel turns into a drawer, the user's width and collapse settings are not overwritten.

## 3. The left focuses on finding a workspace

### Structure confirmed in Orca

| Area | Structure and behavior | Source to check |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top and sections | Switches between workspace and agent views. Projects appears when grouped by repository. Opening the activity list changes the title and actions. Collapsing and reordering sections are supported. | `components/sidebar/index.tsx`, `chrome/SidebarHeader.tsx`, `SidebarSectionHeader.tsx` |
| List | The starting settings are grouping by repository and sorting by name. No grouping, work status, PR status, recent order and manual order are defined too. A virtual list manages the row that anchors the current scroll. | `store/slices/ui/ui-slice-contract-preferences.ts`, `src/shared/sidebar-list/sidebar-row-plan.ts`, `components/sidebar/worktree-list/listing/WorktreeList.tsx` |
| Worktree | Separates title and state, extra information, agent rows, time and row menu. One lineage level is 18px, and the indentation of project group headers is 10px. Selection and hover backgrounds change immediately and only opacity changes over 200ms. | `WorktreeCard.tsx`, `worktree-card-frame-geometry.ts` and `worktree-card-title-status-row.tsx` in `components/sidebar/workspace-card/surface/`, and `worktree-list/rows/indentation.ts` |
| Bottom | Provides settings and help, finding the current work, and entry to the workspace board. | `components/sidebar/chrome/SidebarToolbar.tsx` |

### What to change in Pitter

1. **Reduce duplicate navigation.** Today both the 48px rail and the left tabs switch between workspaces and agents. The rail stays, and the 40px tab area is replaced with the title, count, search and more menu of the current view. The paths to brand and helper, waiting for a response, adding teams and team members, and connecting devices are kept. The workspace board and the Pitter ticket board mean different things, so they are not linked to the same button.
2. **Separate the list into data and display rows.** The device → repository → worktree → session and terminal structure of `chrome/SpacesTree.tsx` is flattened with a pure function. With one device, only the duplicate title is reduced, and the connection state and management actions stay. With several devices, repositories of the same name are not mixed. Lineage is drawn only when a parent relationship is actually provided. Parents are not guessed from names or branches.
3. **Give each row one click result.** The arrow only collapses and the title only selects the worktree. Session and terminal rows reuse existing tabs, and only the explicit add button makes a new terminal. Right-click and keyboard menus act on that row. A repository's add button creates a worktree, and a worktree's add button creates a terminal. Delete confirmation uses the existing dialog.
4. **Separate selected, running and attention states.** The selection background is on only one row. Disconnected, waiting for a response and running use both an icon and readable text. The title is kept first, and when narrow, activity time and extra information shrink first. Long names give the full path in the tooltip and accessible name. Worktrees are not all queried individually just to fill in Git statistics.
5. **Connect finding and restoring.** Search by name, branch and device name, and temporarily expand the ancestors of matching rows. When the search is cleared, the earlier collapse and scroll are restored. Finding the current work expands only the ancestors of the selected row and brings it into view. Recent order is offered only when there is a trustworthy activity time. Row IDs are used so that focus does not jump to another row during live updates.
6. **Keep where agents belong.** Teams, team members without a team, independent sessions by device, browser work and workflow entry in `chrome/AgentsPanel.tsx` stay. Agents tied to helper sessions and terminals are not counted twice. Sessions not yet linked to a worktree must be reachable too. Orca's whole activity record and Pitter's count of waiting responses are not shown as the same thing.

## 4. The right shows tools for the selected work

Orca's `components/right-sidebar/RightSidebar.tsx` manages tool order, hiding, which tools to actually show, and resizing. `right-sidebar-panel-content.tsx` renders the body to match the selection. `activity-bar/right-sidebar-activity-visibility.ts` reflects Git, folder, remote and bot conditions. `store/slices/right-sidebar/right-sidebar-state.ts` separates the requested tool from the one actually shown, and the last tool and explorer view for each worktree.

| Orca feature | Pitter counterpart and porting scope |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explorer | Keep `git/FilesPanel.tsx`. Put search, new item, reload and more at the top. Start by connecting the existing name and content search and jump to line. When changing later to search inside the panel, separate the tree position from search results. |
| Source Control | Rearrange the branch, change count, commits ahead, staged or not, commit, sync, review and conflict resolution of `git/GitPanel.tsx`. Choosing the comparison base and files per commit are added after checking data support. |
| Agents or Vault | A session history tool. Distinguished from team management on the left. Added after checking the list of past sessions and whether they can be resumed. The list of running sessions does not stand in for history. |
| Checks | Check where PR check results come from and when they are refreshed. Reuse what the existing review screen provides first. Separate the state with no result from the state that could not be loaded. |
| Ports | For remote hosts. The port list, forwarding and permission to end are checked one by one and handled in a separate step. |
| Attached worktrees, PR Checks, bot and plugin tools | Appear only in certain contexts such as folders or bots. Hidden in ordinary windows until Pitter has a matching context. |
| Pitter tickets | Kept as a global tool. The unfinished count, list by state, assignee, new ticket, calendar and board entry stay. Tickets are not filtered arbitrarily because the worktree changed. |

### Behavior of the toolbar and body

- Orca's `activity-bar/activity-bar-overflow.ts` computes space with 36px for ordinary buttons and 32px for more, and keeps the active tool. Pitter observes the real inner width of the panel. Close and the active tool get space first, and the rest go to more. Button names, shortcuts if any, and the meaning of badges are given in tooltips and accessible names. Drag sorting and vertical layout are later steps.
- Files refresh only the root and expanded folders of the selected workspace. Existing create, rename, move and delete and protection of files being edited stay. Opening a file from search results goes to that line in the central editor. Creating a new file expands the parent folder and reveals the row. The explorer keeps the rule that leaves out `.git`.
- Git puts the repository, branch and sync actions at the top. Notices of conflicts and operations in progress come before the commit input. Changed files and staged files are separate, and even for the same path they open different diffs. Conflicted files are not included in ordinary bulk staging. Commit drafts are kept per workspace. Results of an operation are shown only in the workspace where it ran.
- The detailed implementations to refer to are Orca's `file-explorer/panel/{FileExplorer,FileExplorerToolbar,FileExplorerVirtualRows}.tsx` and `source-control/panel/{panel-content,branch-context-row,operation-row,commit-surface}.tsx`. At first, Pitter's search, review and conflict dialogs are called as they are, to check for lost features.

## 5. Connect the state of the two panels and the center tabs

`leftTab`, `rightTab` and `drawer` in `App.tsx` are not moved to global state all at once. The target of work is decided only by the existing `selectedWorktree` in `api/store.ts`. Panel-only state and display rules are managed in the new `chrome/usePanelState.ts` and `chrome/panel-routing.ts`.

| Event | Expected result |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First connection with no device. | A device can be connected on the left. Global tickets can be used on the right. No file or Git requests are sent. |
| The center is terminal A, and B is selected on the left. | The center stays, and the left selection and right target change to B. The right title states B. Explicitly selecting tab A in the center again restores A. |
| Git was viewed in A and files in B, then back to A. | A's Git and commit draft return. B's search results and errors are not shown. |
| Tickets are open and another worktree is selected. | Global tickets opened explicitly stay. Switching to files or Git uses the current worktree. Tickets shown automatically before a selection change to files at the first selection. |
| Git cannot be used or the device disconnects. | In workspaces without support, files take its place. A temporary disconnection shows an error and retry, and blocks writing. In both cases the last preferred tool is not erased. |
| Switching to B during a delete confirmation in A, or a late response from A. | A and its path are fixed in the confirmation window. If the target changed just before running, it cancels and asks to select again. Responses of operations already started are reflected only in A. |
| Opening a file, diff or session from a drawer. | The drawer closes even when an already open tab is selected again. Expanding folders and switching inside the panel do not close it. Escape closes the topmost dialog first and returns focus to the button that opened it. |
| Deleting a worktree fails. | The existing deselect and restore logic is used. If the user picked other work meanwhile, it is not overwritten. The view state is cleared only after the deletion is certain. |

- Workspace keys are `[hostId, worktreeId]` pairs. Session keys include the device too. Paths and branch names are not used as keys. Responses are compared by both target key and request sequence. Even in the order A → B → A, the response of the first A cannot overwrite the last A.
- The existing `pitter.panelWidths` is read as is. Only collapse and tool layout are stored in a separate versioned local setting. The last tool per work, search text, expanded folders and scroll anchor row stay in window memory at first. File contents and session bodies are not stored in panel settings.
- If new data is needed, response parsing and fixed response tests are added in `packages/orca-client`, and it is provided to the web through `packages/protocol` and `packages/server`. The web does not use Orca's Electron IPC or internal stores directly. Unsupported, lacking permission, empty result and temporary error are distinguished.

## 6. Split the implementation into units that can be verified

| Order | Scope of change | Condition to go to the next step |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Record the reference screens. | Prepare two test devices, repositories with the same name, worktrees A and B, a long branch, a session waiting for a response, changed files and conflicts. Capture the left and right of Orca and Pitter at the same scale. | Separate the first run of an ordinary window from the state with restored settings. Measure header height, font size, row spacing, color, icons and hover area and record them in a comparison table. Original captures are not committed. |
| 1. Separate the common frame. | Add independent collapse and restore to `App.tsx`, `chrome/SidePanel.tsx`, `PanelGrip.tsx` and `panel-widths.ts`. Keep the existing bodies. | Each side can be collapsed and reopened. The center tab ID, terminal connection and input draft are kept during width restore and drawer switching. |
| 2. Port the left list. | Split `SpacesTree.tsx` into list calculation, sections and work rows. Connect `AppRail.tsx` and the top commands, and add search, sorting and finding the current location. | Device, repository and worktree results match the existing list. No sessions are duplicated or missing. An item can be found and its existing tab opened with the keyboard. |
| 3. Port the right switching rules. | Connect the new `RightToolBar.tsx` and the panel state module to the three existing bodies. Implement hiding tools, more, and the global ticket exception. | The state transition tests of section 5 pass. The active tool can be found even when the width changes. It can be used without separate server changes. |
| 4. Align the file and Git bodies. | Files and Git are separate changes. Check search and file operations first, then go on to branch, change list, commit, review and conflicts. | Opening files, jumping to lines, editing, saving, diffs before and after staging, and conflict resolution are checked to the end in a test repository. Existing ticket behavior passes too. |
| 5. Switch to the default screen. | Compare the same scenes as step 0 in both themes, Korean and English, web and Electron. Users with saved settings are checked too. | Apart from intended Pitter differences, nothing is cut off or missing. If there is a problem, only the layout switch is undone to go back to the existing panels. |
| 6. Review extra features separately. | Agent history, Checks, Ports, vertical toolbar, manual sorting and the workspace board are each evaluated independently. | Each feature is exposed after its data source, permissions, failure handling and tests are secured. The first release does not depend on these features. |

Steps 2 and 3 can go ahead independently once the common interface of step 1 is settled. `api/store.ts`, translation files, theme tokens and mock data, which overlap with existing terminal and chat work, are compared again just before integration. During the transition only one panel implementation is mounted at a time, so that requests and keyboard events are not duplicated.

## 7. Check whether it is complete

- Check **sizes and accessibility**. At 899, 900, 1159, 1160, 1250 and 1440px of the desktop shell and at the user's minimum and maximum widths, check tab movement, arrow keys, Enter, Escape and focus return. Focus must not remain in a collapsed panel. Drawers and the native browser must not overlap.
- Add **regression tests**. Keep the `panel-layout`, `panel-widths`, `agents-panel`, `files-panel`, `git-panel`, `tickets-ui` and `mobile-panels` tests in `apps/web/test`, and pin the list row calculation and the state transitions of section 5 with unit tests. Check the whole flow in `apps/web/e2e/sidebars-mock.spec.ts`.
- Check **performance and connections**. With 50 and 1,000 synthetic rows, compare the delay and number of requests for switching lists, searching, scrolling and resizing. If Git requests grow with the number of rows, or if just switching panels sends terminal creation requests, the release is held. Virtualization is introduced based on the measurements, with focus and scroll restore verified again.
- **Before release**, run `pnpm check` and the new browser scenario. Do not change real user sessions or repositories. If even one of a write to a changed target, a lost draft or a duplicated session is reproduced, the new screen is not turned on by default.

Steps 0 and 1 are proposed as the first implementation scope. Settle the dimensions on real screens, and first verify collapsing and restoring both sides while the existing bodies keep working as they are.
