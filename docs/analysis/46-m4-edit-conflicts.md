# M4 editing files and resolving conflicts results

Checked on 2026-12-24 with orca 1.4.318. The design is [section 5 of the finishing work design](../superpowers/specs/2026-12-23-krill-finish-work-design.md), and the plan is the [M4 plan](../superpowers/plans/2026-12-24-pitter-m4-edit-conflicts.md).

## What changed

| Before | Now |
| --- | --- |
| Files could only be read | You edit and save. A file that an agent changed in the meantime is not overwritten; both texts are shown side by side |
| Files could not be created, moved or deleted | You do it from the menu of a file row. Deleting a folder requires typing its name |
| Finding a file meant opening folders one by one | ⌘P finds by name and ⌘⇧F by content, and takes you to the line |
| On a conflict it only said "resolve it in orca" | In the Git panel you resolve the conflict, continue, abort, or give it to an agent |

It works in the Mac window (including narrow windows) and on wide screens. It was not added to the mobile web on registered phones. The phone screen is built in the native app, and the APIs it will use are also on the remote access address.

## Confirmed

| Check | Method | Result |
| --- | --- | --- |
| Saving, rejecting a changed file, creating, moving, deleting and searching | Conformance `files` | Passed on two macOS devices and Windows |
| Resolving, continuing and aborting merge, rebase, cherry-pick and revert | Conformance `conflict`. Makes real conflicts | Passed on two macOS devices and Windows |
| Not overwriting a file changed while editing | e2e `edit`, real server and orca | Passed on the local Mac and Windows |
| Resolving a rebase conflict on screen and continuing | e2e `conflict`, real server and orca | Passed on the local Mac and Windows |
| Rebasing onto a remote branch | Conformance `review`, real GitHub repository | Passed on the local Mac |
| Screen widths 600, 820, 1440 | e2e `files-mock`, `git-mock` | Passed |

How to run it again:

- Conformance: `PITTER_CONFORMANCE_HOST=<device> pnpm --filter @pitter/orca-client conformance conflict`
- Screen: in `apps/web`, `PITTER_E2E_PORT=47970 PITTER_E2E_HOST=<device> pnpm exec playwright test conflict.spec --project chromium`

## Memory

The desktop app before (`5b5999c`) and after M4 was started alternately three times each, and the working sets of all app processes were added up. The screen used fake data and the window was hidden. Shared memory may be counted more than once.

| State | Before (MB) | After (MB) |
| --- | --- | --- |
| File list | 556, 547, 548 | 549, 549, 552 |
| Reading a file | 568, 560, 560 | 562, 563, 566 |
| Opening the editor | None | 570, 571, 575 |

Without editing a file, the difference is smaller than the variation between measurements. Opening the editor for one small file uses 8–9MB more than reading. Large files and several tabs were not measured. The editor code is loaded only when editing, and the code loaded at first grew by 38KB.

## Defects found and fixed during the check

- `Rebase here` passed a commit id and had always failed. It is now enabled only on commits with a remote branch and passes that name.
- Staging a conflicted file marked it resolved even if `<<<<<<<` remained. Conflicted files can now be resolved only with `Mark resolved`.
- A stopped revert was not recognized.
- Text in the save confirmation window looked black on a dark screen.
- At a width of 820, the file menu touched the edge of the window.

## orca behavior to know

- `git.status` reports a stopped revert as `unknown` to clients that do not declare `git.conflict-operation.revert.v1`.
- When continuing, only rebase checks that you are at the point you were viewing. The others look only at the kind of operation. The Pitter server compares first for all four.
- `git.pull` and rebase answer with an error even when they stop on a conflict. The status has to be read again to know that it is a conflict.
- `git.rebaseFromBase` accepts only remote branch names.
- On a detached commit, `git.switchBranch` is refused.
- `files.writeBase64` creates only new files. For an existing name it reports only text, without an error code.
- For an invalid regular expression, `files.search` reports the error text from `rg`.

## Rules kept

- Unconditional overwriting is never used. On devices where that cannot be ensured, editing is turned off.
- If the result of a save, continue or abort is unknown, it is not sent again. It says that it is unknown and reads again.
- If the point the screen was viewing has changed, it neither continues nor aborts.
- A file with unsaved text is not accepted as resolved.

## Limits

- Conflicts are fixed as text in the editor. There is no screen for choosing sides line by line.
- There is a short gap between checking for conflict markers and staging.
- If a rebase stops at an empty commit, there is no RPC to skip it, so it shows a terminal command.
- On devices where the stopped operation cannot be determined, abort is turned off.
- On the remote Mac only the conformance tests were run; it was not checked on screen.
- This was checked on a test server started from the same code, not on the installed build.
