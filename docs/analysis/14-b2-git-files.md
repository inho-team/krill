# B2 Git and Files panel check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b2-git-files.md](../superpowers/plans/2026-12-19-krill-b2-git-files.md)
- Branch: `b2-git-files`

## What was built

- **Git panel** (mockup section 4.4): branch button and menu (✓ on the current one, `Local · ↑n`, `Remote`, `+ New branch`), `↓ Pull n` and `↑ Push n`, a Fetch chip and a `✓ result` line, the commit graph (4 lanes, merge rings, head, local, remote, tag and Not pushed chips), a card for the selected commit (Check out, Cherry-pick, Rebase here, Revert, Create branch), the change list (checkboxes stage and unstage, `Unstage all`), commit message and description, Commit and Commit & push.
- **Right tab badge**: the Git tab shows `changes · ↑ahead` (`var(--redtext)`), and the current branch appears at the right of the tabs (mono 11 green, 150px at most).
- **Files panel** (section 4.0.5): folders first and sorted by name, `.git` hidden, folders read when expanded, status letters on changed files (M, A).
- **File and diff tabs**: a new center tab kind, `file`. A file shows read-only content (with a notice when only the start of a large file is shown); a changed file shows a line diff (with notices for binary and very large files). The same file uses one tab.
- **Mobile Changes** (section 5.7): Git button (badge) in the Spaces header → Changes screen (graph rows h36, file cards `+n`, commit message, Commit). If no worktree is selected, one is chosen from the worktree list.
- **Server REST**: `GET /api/v1/hosts/:id/git/{status,history,branches,diff}`, `POST …/git/action`, `GET …/files/{list,read}`. Worktree ids mix `::`, `/` and spaces, so they are passed in the query. Phones (device cookie) can use git actions too (only adding and deleting devices is blocked).
- **orca wrappers**: `orcaGit` and `orcaFiles` (`packages/orca-client`). Unknown status values or response shapes raise an error that names the method. The author name and email from `git.history` are not put in the krill format.

## Disabled because orca lacks it

| Mockup element | Reason |
| --- | --- |
| Stash, Pop stash, Merge…, Rebase… (chip), Tag, Reset…, Amend last commit | orca has no RPC for them (according to the `git.*` list). Tooltip `Not available in orca yet` |
| Create PR | An outward-facing action that creates a PR on a real remote. Next bundle, with `hostedReview.create` |
| New file button in Files | `files.createFile` and `files.write` without `expectedExecutionHostId` are rejected with "Remote file changes require a newer Orca client" |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` (types, lint, format, unit) | Passed (orca-client 58, server 73, web 92 and others) |
| Conformance `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance git` | Passed on the local Mac, the remote Mac and the Windows host. Paths with Korean, spaces and `#`; stage, unstage, commit, history, branches, createBranch, rejected switch, revert |
| e2e `KRILL_E2E_HOST=<device> [KRILL_E2E_WINDOWS=1] pnpm --filter @krill/web e2e git` | Passed on three devices (create a file → stage with the checkbox → commit → first graph row → open from Files) |
| e2e mock `pnpm --filter @krill/web e2e` | 8 passed (git-mock: branch h28, commit row h32 and h36 on mobile, ref chip text, mono font) |

## Mockup comparison

The mock screens (1440×900, 390×844) were captured with Playwright and compared with sections 4.4 and 5.7 (captures are not committed). Fixed:

- `.kr button { font: inherit }` won over `.mono`, so mono buttons (file rows and so on) appeared in a proportional font → raised to `.kr .mono`.
- Mobile commit rows were disabled buttons and looked dimmed → rows that cannot be selected are now `div`.
- `1 hours` → `1 hour`.

Remaining difference: graph lane colors follow lane order (the top commit is lane 0, blue), while the mockup puts main in lane 0 and the current branch in lane 1. The head chip is green as in the mockup.

## Decisions

- Status comes from polling by the screen (every 5 seconds, for the selected worktree, while visible) and from reading again right after an action. Server push is not used.
- Mobile Commit has no checkboxes, so it stages all visible changes before committing.
- The Create branch chip does not ask for a name and creates `branch-<short hash>`.
- `All branches ▾` is display only (always all branches).

## Final review changes

The findings of the Opus review (Critical 0, Important 6) were fixed. For each, a failing test was written first.

- Switching worktrees resets the commit message and result line in the Git panel and mobile Changes (before, you could commit to another worktree with the earlier message).
- Within the same worktree, a late polling answer does not overwrite the state after an action. Polling is skipped if the previous poll has not finished or the window is hidden.
- A polling error is reported only once while the same error continues.
- Polling reads only `git.status`; the commit list and branches are read again only when the branch, HEAD, ahead, behind or an operation in progress changed, or after an action.
- The Files tree is created anew for each worktree, and when the change list changes, the root and expanded folders are read again.
- With unresolved conflicts (`conflictStatus: unresolved`), Commit is blocked with a notice. Conflict and empty commit results are shown with `!` in the warning color.
- Opening a binary file shows a notice instead of the orca `binary_file` rejection.
- Because of the double effect in React StrictMode, a screen that had a worktree from the start (mobile Changes) could not read the status; this was fixed.

Minor items deferred: the rule for the Not pushed chip (the top `ahead` commits), a memo for recomputing diffs, `landed-with-warning` text, showing when only the push of Commit & push failed, validation of the history `limit`, double counting of partly staged files.
