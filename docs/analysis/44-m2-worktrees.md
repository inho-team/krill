# M2 creating and deleting worktrees results

Checked on 2026-12-23 with orca 1.4.318. The design is [section 3 of the finishing work design](../superpowers/specs/2026-12-23-krill-finish-work-design.md), and the plan is the [M2 plan](../superpowers/plans/2026-12-23-krill-m2-worktrees.md).

## What changed

| Before | Now |
| --- | --- |
| Creating a worktree needed the orca app or the `krill` command | In the Mac window and on the phone, `+` in a repository row creates one with a name and base branch |
| It could not be deleted on screen | On the Mac, right-click the worktree row; on the phone, hold it |
| | Before deleting, it shows uncommitted files, files that exist only in that folder, unpushed commits, and the sessions and terminals that will close |
| | If the state changes while you confirm, it does not delete and shows the new state |

If something would be lost, you must type the name to delete. On the phone you must also unlock remote management (PIN or passkey).

## Confirmed

| Check | Method | Result |
| --- | --- | --- |
| Finding base branches, sending the same request again makes only one, deleting | Conformance `worktree` | Passed on two macOS devices and one Windows device |
| Creating, stopping when a file changes during confirmation, confirming again and deleting | e2e `worktree`, Mac window | Passed on the same three |
| Creating on a phone, unlocking and deleting | Same e2e, phone width | Passed on the same three |
| Deleting a worktree with a file made by an agent | Same e2e, `KRILL_E2E_AGENT=1` (Claude) | Passed on the local Mac |
| Deleting a Windows folder with an open terminal | Same e2e, `KRILL_E2E_WINDOWS=1` | Passed |
| Gone after deletion | orca list and disk | The list on all three; the disk only on the local Mac |
| Screen widths 390, 820, 1440 | e2e `worktree-mock` | Passed |
| Holding on Android | Chrome on an API 36 emulator (320×640), fake API | The window opens and stays when the finger is lifted |

How to run it again:

- Conformance: `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance worktree`
- Screen: `KRILL_E2E_PORT=47990 KRILL_E2E_HOST=<device> pnpm --filter @krill/web e2e worktree.spec`

Three defects were found and fixed during the check.

- Pressing create while base branches were being looked up created it from a different base than the one on screen.
- In a window opened by holding on the phone, the click from lifting the finger could close the window or press a button.
- During deletion the Git panel read the folder that had disappeared and showed an error.

## orca behavior to know

- With uncommitted changes, it does not delete without `force`.
- With only files ignored by git, it deletes even without `force`. Pitter has to tell you about files such as `.env`.
- If `git.status` has `didHitLimit` or `readError`, 0 changes does not mean clean. It is then treated as not confirmed and typing the name is required.

## Changes from the plan

- The repository's cleanup script is not run. Pitter has no screen that asks whether to trust a script. The screen says that it was skipped.
- Unpushed commits count as a forced deletion only when the branch is deleted too or HEAD is detached. If the branch stays, the commits stay.
- If files that exist only in that folder are the only reason, the user confirms but it is sent to orca without `force`. orca then blocks once more if changes appear in between.
- orca does not know the krill daemon's terminals, so the server closes them first.
- After creation it opens the new tab menu instead of an agent tab right away. The available agents differ by device.
- If the result is unknown, the status code is 502 `outcome_unknown`, the existing convention, not 504.

## Limits

- There is a short gap between the recheck and the deletion by orca. Changes made in that gap may not be blocked.
- For binary files and files that could not be read, only the name and status are compared. If only the content changes during confirmation, it is not noticed.
- If work remains in a submodule, it cannot warn beforehand. It shows the reason orca gave for refusing.
- A broken worktree whose git status cannot be read cannot be deleted on screen.
- Open tabs of a worktree deleted on another screen do not close by themselves.
- The iOS simulator could not be checked. Xcode on this Mac has no iOS runtime.
- This was checked on a test server started from the same code, not on the installed build.
