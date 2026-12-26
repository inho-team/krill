# M3 review and PR results

Checked on 2026-12-24 with orca 1.4.318. The design is [section 4 of the finishing work design](../superpowers/specs/2026-12-23-krill-finish-work-design.md), and the plan is the [M3 plan](../superpowers/plans/2026-12-24-krill-m3-review-pr.md).

## What changed

| Before | Now |
| --- | --- |
| Only uncommitted changes could be seen | You see all changes since diverging from the base branch, in a comparison with line numbers on both sides and folded parts |
| You had to describe what to fix in the chat | You attach notes to lines and send them all at once to an open chat or a new agent |
| Discarding changes needed a terminal | You choose files and discard them. If a file changes while you confirm, it is not discarded |
| The `Create PR` button was disabled | It creates a PR after checking the repository and base branch. If it cannot, it shows why and what to do next |
| Seeing CI meant going to GitHub | You see the list of checks and the output of failures, run them again or give them to an agent |

All of it works in the Mac window and on the phone.

## Confirmed

| Check | Method | Result |
| --- | --- | --- |
| Note → Claude fixes → commit → draft PR → check fails → given to Claude → fixed and pushed → check passes | e2e `review`, real GitHub repository | Passed on the local Mac |
| Comparison, four kinds of discard, renamed files | Conformance `git` | Passed on two macOS devices and one Windows device |
| Reason for being blocked, creating a PR, an existing PR, check output, running again | Conformance `review` | Passed on two macOS devices |
| Device not signed in to `gh` | Conformance `review` | Passed on Windows. It says to sign in |
| Screen widths 390, 820, 1440 | e2e `git-mock` | Passed |
| From creating a PR to the window for handing over a failed check | Safari in the iOS 27.2 simulator, Chrome on an API 36 emulator (320×640), fake API | Passed |

How to run it again:

- Conformance: `KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance review`
- Screen: `KRILL_E2E_PORT=47990 KRILL_E2E_HOST=<device> KRILL_E2E_REPO=pitter-conformance pnpm --filter @krill/web e2e review.spec --project chromium`

Both create a PR in the private repository `pitter-conformance`, and close it and delete the branch at the end. `gh` on this computer must have access to that repository.

Four defects were found and fixed during the check.

- At a width of 820, long lines pushed the whole screen sideways.
- On iOS, tapping the commit message field zoomed the screen and cut off the right side.
- On the phone, long content squashed the commit message field flat.
- The PR row was below the commit graph, so on the phone it took a lot of scrolling to see.

## orca behavior to know

- `hostedReview.getCreationEligibility` reports an existing PR before any other reason. If it cannot confirm whether there is a PR, `canCreate` is `false` even when `blockedReason` is `null`.
- The PR response does not include the base branch. It is read from `defaultBaseRef` in the eligibility response, with `origin/` removed.
- `git.push` pushes a branch even if it does not exist on the remote.
- `git.bulkDiscard` ignores `filePaths` if `stagedPaths` is present.

## Rules kept

- If it is unknown whether the PR was created, it is not created again. It looks for a PR of the branch, and if still unknown, it disables the create button.
- If the branch or repository shown in the confirmation window has changed, it does not push either.
- CI output is put in a code block and labeled as reference material. It goes to the agent only when the user presses send.
- It reads every 60 seconds only while checks are running and the screen is visible.

## Limits

- PRs work only on GitHub. `gh` on that device must be signed in.
- A PR could not actually be created on Windows. `gh` on the test device is not signed in.
- For discards, there is a short gap between the recheck and the deletion by orca. Changes made in that gap may not be blocked.
- Notes on a worktree deleted in the orca app stay on the server. They do not appear on screen.
- In `All Git actions` on the phone, the new branch name field still has small text, so iOS zooms the screen.
- This was checked on a test server started from the same code, not on the installed build.
