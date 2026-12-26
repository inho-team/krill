# krill M3 (review and PR) implementation plan

**Goal:** Review changed code in the Mac window and on the phone, have it fixed again through notes, create a PR and follow it through CI.

**Architecture:** `orca-client` converts the compare, discard, PR and check responses into krill formats. Line notes are kept in the krill server's SQLite. Screens call over REST. The Mac's Git panel and the phone's changes screen use the same components.

**Spec:** [finishing work design](../specs/2026-12-23-krill-finish-work-design.md) sections 1, 4 and 7

## Conditions to start

- [x] M1 and M2 are merged into `main`.
- [x] The user allowed creating a private GitHub repository to test PRs and CI (2026-12-24). Its name is `pitter-conformance`.
- [ ] The user confirmed that PRs support only GitHub (roadmap section 8). Proceeding as recommended.

## What was corrected from the design after reading the source

| Design | Correction | Reason |
| --- | --- | --- |
| Pass both lists together to `git.bulkDiscard` | Call it twice: unstaged first, then staged | orca ignores `filePaths` when `stagedPaths` is present. If staged changes are discarded first, files that still have working changes are only unstaged |
| Pass only the paths of staged files | For renamed files, pass the old path too | orca sees a rename as a delete and an add |
| Fill the PR title and body from `title` and `body` in the response | Pitter fills them from the commits | The format has the fields, but orca does not fill them |
| Keep the `headOid` from when the note was made | Not kept | Whether the line changed is checked with `excerpt`. Nothing uses it |

## Rules to keep

- Tests run only in test repositories and test worktrees. On GitHub, only `pitter-conformance` is pushed to.
- Creating a PR and rerunning checks are not resent automatically.
- Text goes in both `ko.ts` and `en.ts`. `pnpm check` passes before committing.

## Risks to look at first

1. An agent edits a file while the confirmation window is open: if it differs from what was seen, it must not be discarded. → Task 3
2. Only staged changes were discarded, but working changes disappear too → Task 3
3. Unknown whether a note was sent: it must not be changed to sent. → Task 2
4. Unknown whether a PR was created: it must not be created twice. → Task 4
5. Text in CI output reaches the agent as an instruction → Task 4
6. The screen freezes on the diff of a file with thousands of lines → Task 1

## Order and PRs

| PR | Task | Depends on |
| --- | --- | --- |
| M3-1 branch compare | 1 | |
| M3-2 line notes | 2 | M3-1 (changes the same compare screen) |
| M3-3 discarding changes | 3 | M3-1 |
| M3-4 PR and CI | 4 | M3-2 (uses the send window) |
| Checks and records | 5 | All |

---

### Task 1: branch compare and the compare screen

**Files:** Modify `packages/protocol/src/git.ts`, `packages/orca-client/src/git.ts`, `packages/server/src/git-routes.ts`, `apps/web/src/api/{client,store,mock-git}.ts`, `apps/web/src/git/{FileView,GitPanel}.tsx`, `apps/web/src/mobile/ChangesScreen.tsx` · Create `apps/web/src/git/{diff.ts,DiffView.tsx,BranchCompare.tsx}`

```ts
export type GitCompare =
  | { state: 'ready'; base: string; mergeBase: string; head: string; files: GitCompareFile[] }
  | { state: 'blocked'; base: string | null; reason: GitCompareBlock; message?: string }
// GET /git/compare?worktree&base        without base, the repository's default base
// GET /git/compare/diff?worktree&path&oldPath&mergeBase&head
```

- [x] Compare tests: file list, reasons for a state that is not ready, unknown states are errors
- [x] Diff algorithm: line numbers on both sides, only the changed parts even in large files, a notice when only the newline at the end of the file differs
- [x] Show only three lines around a change and expand folded parts
- [x] If there are uncommitted changes, show their count too
- [x] Screen tests at widths 390, 820 and 1440, conformance `git`

### Task 2: line notes and sending to an agent

**Files:** Create `packages/protocol/src/review.ts`, `packages/server/src/{review-notes,review-routes}.ts`, `apps/web/src/git/{notes.ts,NoteEditor.tsx,SendToAgent.tsx}`

- [x] Server: create, edit, delete, change to sent. Deleting a worktree deletes them too
- [x] On changes, announce `notes.changed` so other screens read again
- [x] Press a line number to select, and press another to extend the range
- [x] Show the text to send in advance and let it be edited. Change to `sent` only after the device received it
- [x] If the code differs from `excerpt`, show "Lines changed"

### Task 3: discarding changes

- [x] The server compares the state and file contents at confirmation time again, and if they differ, discards nothing and gives a new list
- [x] The confirmation window lists every file name, with untracked files listed separately
- [x] Files in conflict cannot be selected
- [x] Conformance: four cases (working, staged, both, new file) and renames

### Task 4: PR and CI

- [x] Conformance `review`: blocking reasons, creating, already exists, check list and details, rerunning only failed ones
- [x] Show the next action for each blocking reason (table in section 4.4 of the design)
- [x] Show the target repository and base branch before creating
- [x] If the result is unknown, do not create again but look for the branch's PR
- [x] Read every 60 seconds only while visible, and stop when all are finished
- [x] Put CI output in the send window, marked as data

### Task 5: checks and records

- [x] In the test repository, open a PR with a change fixed through notes, and hand a failed CI to an agent
- [x] macOS and Windows conformance, Android emulator, iOS if a runtime is available
- [x] `docs/analysis/45-m3-review-pr.md`, index, roadmap section 9
