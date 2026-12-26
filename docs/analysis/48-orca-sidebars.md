# Applying the left and right panels of Orca desktop to Pitter

The work followed the [porting plan](../superpowers/plans/2026-12-24-pitter-orca-sidebars.md) on 2026-12-24. It used the same source tree (`ac0fe45`) as the worktree lineage change in Pitter. A normal Orca desktop window was observed, and its values were kept separate from the defaults in the local reference source (`2bff2a6317e`).

## Comparing the layouts

| Item | Observed in Orca | Pitter in the Electron test window |
| --- | --- | --- |
| Left rail | About 40px | 48px |
| Left panel | The default width is 280px. | 281px including the border. |
| Selected worktree row | About 38px | 38px |
| Right panel | The default width is 350px; it was about 356px in the observed window. | 361px including the border. |
| Right toolbar | About 35px | 41px |
| File row | About 26px | 26px |

Pitter keeps its existing rail and the panel widths saved by the user. In a 1440×900px test window the center was 750px wide. With both sides collapsed it grows to 1392px. The center terminal stays when the panels turn into drawers.

## Separating selection from what is saved

- Selecting another worktree on the left keeps the center tab and changes the title and target on the right. Selecting a center file, terminal or agent tab again returns to the worktree linked to that tab.
- The tool, commit draft and file tree state are kept in window memory by device ID and worktree ID together. Tickets stay global. Collapsing is saved in `pitter.panels.v1`, and widths are read from the existing settings.
- For a plain folder, the server passes the Orca repository type as `folderOnly`, and Git and PR checks are hidden. If the connection drops or the selection changes, file dialogs for the previous target close.
- Sorting by recent activity uses the agent update times available now. Terminal input times are not guessed.

## Checking the screen and performance

In Chromium, 90 mock API and basic screen tests were run. In WebKit, 24 panel, remote screen, file and Git tests were run. All passed in both. They covered changes at window widths 899, 900, 1159, 1160, 1250 and 1440px, keyboard focus returning, restoring drafts and folders per task, saving files and handling conflicts. The Electron test window also used the mock API. Tests that run commits and rebases on a real remote host were left out because no host was designated.

On the Chromium development screen, synthetic worktrees were put in one repository and each action was measured once, up to the second animation frame after it. Response time of real devices is not included.

| Rows | Scroll | Resize | Search | Clear search |
| --- | --- | --- | --- | --- |
| 50 | 26ms | 33ms | 33ms | 31ms |
| 1,000 | 15ms | 82ms | 33ms | 153ms |

The delay was largest when showing 1,000 rows again. Whether to virtualize the list will be decided after repeated measurements on a release build. Git queries still cover only the one selected worktree.

## Separating later features

Check results can be viewed in a separate tab with the existing PR lookup. Viewing and resuming past sessions, and managing remote ports, need per-device support and permission checks. The vertical toolbar, manual sorting and the workspace board will be considered after deciding on separate layout settings and what to sync. The existing ticket board can be used as it is.
