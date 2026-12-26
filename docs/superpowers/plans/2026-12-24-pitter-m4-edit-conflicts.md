# Pitter M4 (file editing and conflicts) implementation plan

**Goal:** Make small edits without opening another editor, and when a merge or rebase stops on a conflict, resolve it in Pitter and continue.

**Architecture:** `orca-client` converts conditional save, creating, renaming and deleting files, search and conflict resolution into Pitter formats. The server checks paths and exposes them over REST. Screens load CodeMirror 6 only when editing.

**Spec:** [finishing work design](../specs/2026-12-23-krill-finish-work-design.md) section 5

## Scope

The phone is moving to a native app (`apps/mobile`) and the mobile web is frozen (decided 2026-12-23). So M4 is split as follows.

- The server API is also on the external address so the phone app can use it as is. The app's file and Git screens will use this API when they are built.
- Editing, search and conflict resolution are built for the Mac window (including narrow windows) and wide screens.
- No features are added to the phone screens of the mobile web. For conflicts it says "Resolve this in Pitter on the computer".

## What was corrected from the design after reading the source

| Design | Correction | Reason |
| --- | --- | --- |
| Turn off editing when both save capability names are missing | Turn it off when `files.write.identical-noop.v1` is missing | An orca with only the earlier capability cannot honor `requireLosslessUtf8`. Files that are not UTF-8 could be corrupted |
| The screen computes and sends the signature | The server gives it as `version` when reading, and the screen returns it as is | The screen and the phone app do not need to know orca formats |
| Two kinds of conflict, changed and gone | `not-utf8` is handled too | orca answers with three |
| `expectedExecutionHostId` is optional | Always pass `local` | It is optional by format, but without it orca refuses every remote write. SSH worktrees are not handled, the same as for reading |
| rebase calls `git.continueRebase` | First get the stopping point with `inspect` and pass it as `expected` | Without `expected`, orca always refuses with `stale` |
| Deletes files | The confirmation window says it cannot be undone | orca deletes without using the trash |
| The screen checks whether conflict markers remain | The server checks and answers with `markers` | The phone app goes through the same check |
| Only for rebase does orca verify continuing | For all four operations the server first compares `head` and `run` | For merge, cherry-pick and revert, orca looks only at the kind of operation. If it changed to another operation meanwhile, that one would be committed |
| `conflictOperation` tells a revert | Declare `git.conflict-operation.revert.v1` and read it | Without declaring it, orca reports a stopped revert as `unknown` |
| Use the existing `Rebase here` as is | Enable it only on commits with a remote branch and pass that name | orca refuses commit ids. This button has always failed until now |

## Rules to keep

- Do not use `files.write` without a condition.
- Accept only relative paths. The server refuses `..`, absolute paths and `.git`.
- Tests run only in test repositories and test worktrees.
- Text goes in both `ko.ts` and `en.ts`. `pnpm check` passes before committing.

## Risks to look at first

1. An agent edits the same file during editing: it must not be overwritten. → Task 1
2. The save response is lost: saving again must give the same result. → Task 1
3. Opening and saving a CRLF file changes all line breaks → Task 1
4. Unsaved text disappears by closing the tab, changing the window width, reloading or quitting the app → Task 1
5. Saving from the tab of a renamed or deleted file brings the old file back → Task 2
6. Late search results cover newer ones → Task 3
7. The rebase moves to another step while the confirmation window is open: continuing and aborting must not apply to another operation. → Task 4

## Order and PRs

| PR | Task | Depends on |
| --- | --- | --- |
| M4-1 editing and saving | 1 | |
| M4-2 create, rename, delete, search | 2, 3 | M4-1 (changes the file tab) |
| M4-3 conflict resolution | 4 | M4-1 (opens in the editor) |
| Checks and records | 5 | All |

---

### Task 1: editing and saving

```ts
// GET  /files/read   → adds version (only when editable) or locked (reason) to FileContent
// POST /files/write  { worktree, path, content, version, recreate? }
type FileWriteResult = { state: 'saved'; version: string } | { state: 'conflict'; reason: 'changed' | 'missing' | 'not-utf8' }
```

- [x] Conformance: save, saving the same text again, changed meanwhile, gone, files that are not UTF-8, keeping CRLF and BOM
- [x] Server: path checks, `locked: 'update'` for an old orca, `outcome_unknown` when the answer is lost
- [x] Text being edited is kept in the screen's store. It stays when the window width changes
- [x] Show a dot on tabs with unsaved text, and ask on close, reload and app quit
- [x] If the file changed, show a comparison of the text on disk and mine and let the user choose
- [x] Load the editor bundle only when `Edit` is pressed

### Task 2: create, rename, delete

- [x] `POST /files/create|rename|delete`. An existing name is not overwritten
- [x] Called from the menu of a file row. Deleting a folder requires typing its name
- [x] Renaming changes the path of open tabs too. Deleting leaves only tabs with unsaved text

### Task 3: search

- [x] ⌘P file names, ⌘⇧F contents (case, word, regular expression)
- [x] New input cancels the earlier request and drops late answers
- [x] Say so when results are cut off. Pressing a result opens it at that line

### Task 4: conflict resolution

- [x] `GitStatus` carries the `run` of the stopped operation and the available resolutions for conflicted files
- [x] Conflict banner: open file, mark resolved, keep the file, delete, continue, abort, hand to an agent
- [x] If `<<<<<<<` remains, ask once more
- [x] Actually resolve and continue merge, rebase, cherry-pick and revert on three devices

### Task 5: checks and records

- [x] Confirm with a real server "does not overwrite a file edited by an agent" and "resolves a rebase conflict and continues"
- [x] Measure memory before and after opening the editor
- [x] Write the results in `docs/analysis/` and update the index and roadmap section 9
