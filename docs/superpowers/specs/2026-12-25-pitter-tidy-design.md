# Pitter work cleanup and disk cleanup design

- Date: 2026-12-25
- Status: direction approved (user, 2026-12-25). Stage 1 is implemented; stages 2 and 3 start after using the stage before

## Intent

Keep worktrees, local branches and servers of finished work from piling up. Check and clean up disk space on both Mac and Windows.

## Confirmed facts

- orca has a scheduled rule that deletes merged worktrees, but it is off by default. When on, it deletes without confirmation and applies to every repository without a project rule.
- `workspaceCleanup.preview` takes the rule as an argument. It does not change the stored rule and does not delete (confirmed in orca 1.4.321).
- Giving `worktree.rm` only `deleteBranch` without `force` keeps branches it cannot prove are merged (conformance test `worktree`).
- These two do not clean up branches that are not tied to a worktree.
- There were dev servers still running after their parent ended. Pitter could only stop ports one at a time.

## Decisions

| Question | Decision |
| --- | --- |
| Does it delete automatically? | No. Only what the user picked in the card is deleted |
| Who decides that something is merged? | orca. Pitter does not make the same judgment again |
| orca's scheduled rule | Pitter does not turn it on. `Workspace cleanup` in settings is the screen for the rule |

## Stage 1: finishing work

1. The button in the status bar asks connected devices for candidates every 30 minutes. When there are new candidates, it asks with a card. Pressing `Not now` means it does not ask again about the same candidates.
2. Pressing `Review` checks what would be lost for each worktree. Only those with nothing to lose are picked in advance.
3. When deleting, the server reads the state again. If it differs from when it was checked, it does not delete.
4. It writes down the branch name and commit, stops the servers of that folder, and deletes the worktree and branch.

| State | Handling |
| --- | --- |
| Uncommitted changes, unconfirmed state, detached HEAD | Cannot be picked. The server refuses it too |
| File tab with unsaved text | Cannot be picked |
| Files that exist only in this folder (`.env` and so on) | Their names are shown, and they are deleted only if the user picks them |
| Running agent or terminal | orca leaves it out of the candidates |
| A branch that cannot be proven merged | Only the worktree is deleted and the branch stays |

Deleted branches stay in `removed-branches.jsonl` in the server data folder. They are restored in that device's repository with `git branch <name> <commit>`. After git clears old commits, restoring may not be possible.

### Limits

- If an agent opened in another folder is editing this worktree, orca does not know. orca leaves out worktrees with activity within the last 1 hour.
- orca decides on merges from its stored PR information and local refs. Something just merged may show up late.
- It is not on the phone screen yet.

## Stage 2: abandoned resources

Clean up merged branches without worktrees in one go. Show and stop old servers without an owner session. Notify when worktrees or servers exceed a set number.

## Stage 3: disk cleanup

- Worktree sizes are measured with orca's `workspaceSpace`.
- Caches (pnpm, npm, Gradle, Playwright, Xcode, simulators, CocoaPods, Windows temporary folders) need code running on that device. The Pitter daemon gets a feature that measures and deletes only fixed items. No command is made that takes a path and deletes it.
- For agents' conversation records, only the size is shown.
- Windows items are decided after measuring on a real device.
