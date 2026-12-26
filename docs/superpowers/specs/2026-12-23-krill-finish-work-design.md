# krill design for finishing work (M1–M5)

- Date: 2026-12-23
- Status: draft (not yet approved by the user). The details of M3–M5 are checked again during planning, after using the earlier bundles
- Parent document: [long-term roadmap](2026-12-23-krill-roadmap.md)
- Sources: orca reference source `2bff2a6317e7`. Below, `O/` is `src/` in that repository. Response formats were read from the source and not confirmed with real calls

## 1. Common structure

```text
screen (apps/web) ──REST, WS (krill format)──► server (packages/server) ──► orca-client ──RPC──► orca
```

| Kind | Channel | Reason |
| --- | --- | --- |
| Conversation (answers, queue) | Existing WebSocket `agent.*` | `AgentRelay` holds the session fence |
| Git, files, PRs | Existing REST `/api/v1/hosts/:id/...` | Each request pairs with one response |
| Worktrees | New REST `/api/v1/hosts/:id/worktrees` | Same as above. List refresh uses the existing `tree.changed` |

Worktree ids contain `::`, `/` and spaces. They are sent in the query or body, not in the path (existing rule in `git-routes.ts`).

The external port (phone) uses the same paths. The server decides which requests need the extra lock.

### 1.1 Results of write requests

| Result | Screen |
| --- | --- |
| Success | Reads the new state again and shows it |
| orca refused | Shows the reason and keeps what was typed |
| Connection dropped after sending | Says "It is not known whether that went through" and reads the state again. It does not resend automatically |

## 2. M1: answering agents

### 2.1 Questions

Today `mapAgentItem` keeps only the question text and drops the choices (`case 'question'` in `packages/orca-client/src/agent-items.ts`).

orca's question item (`O/shared/agent-session/journal/agent-session-journal-types.ts`) has two shapes.

- With `questions`, it is a group of up to 4 questions.
- Without it, the item itself is one question. The question id is `freeTextQuestionId`, or `q1` if that is missing too.

`orca-client` turns both shapes into one.

```ts
export type AgentQuestion = {
  id: string
  header?: string
  text: string
  options: { id: string; label: string; description?: string; preview?: string }[]
  multi: boolean
  /** If present, a typed answer is accepted too. */
  free?: { multiline: boolean; allowEmpty: boolean; initial?: string; placeholder?: string }
  skippable: boolean
}
export type AgentAnswer = { questionId: string; optionIds: string[]; other?: string }

// fields added to AgentItem
ask?: {
  questions: AgentQuestion[]
  state: 'pending' | 'resolved' | 'cancelled'
  answers?: AgentAnswer[]
}
```

**Sending.** `itemId`, `expectedRevision` and `answers` are sent to `agentSession.respondToQuestion`. The method in the fingerprint is `agentSession.respondTo:question`. The rule is the same as for approvals.

**Older devices.** A device without `agent-session.question-answers.v1` refuses `answers`. In that case, only a single question with one chosen option is sent, as `optionId`. For the rest, it says "Update orca on this device to answer". The old group notation is not reproduced.

**Screen rules**

- For a single question with one choice and no typing field, pressing a choice sends it right away.
- Otherwise there is a `Send answer` button. It turns on when every question that is not `skippable` has an answer.
- The button is off while sending. When `resolved` arrives through the subscription, the chosen answer is shown. The response alone does not mark it as answered.
- If it was answered on another screen first, that answer is shown. If it is refused because `revision` differs, the screen redraws with the new state.
- In the typing field, Enter during Korean composition is ignored. An answer is at most 64KB in UTF-8.
- On the phone, choices are stacked vertically at 44px or taller.

### 2.2 Queue

krill now sends without `delivery`, so the device receives messages right away. On devices with `agent-session.queued-messages.v2`, sending with `delivery: 'queue-if-active'` delivers them after the current work ends.

```ts
export type QueuedMessage = {
  id: string
  text: string
  /** Attachment names. Only the server knows the references themselves. */
  files?: string[]
  /** Fingerprint of the content. Sent along when editing so that changes made in between are not overwritten. */
  version: string
  state: 'waiting' | 'returned'
  held: boolean
  editable: boolean
}
```

- While the agent is working, sending goes to the **queue** by default. `Send now` on the card calls `agentSession.queuedMessageSend`.
- Waiting cards appear above the input. Each card has `Edit`, `Send now` and `Remove`.
- Edit uses `agentSession.queuedMessageUpdate` and blocks changes made in between with `expectedBodyFingerprint`. The fingerprint is computed with the function from the orca bundle. Without `agent-session.queued-message-edit.v1` the button is hidden.
- `queuedMessages` arrives as the whole list. If the field is absent, nothing changed; `null` or an empty array clears it.
- Stopping can also pause the queue (`queuePause`). `Resume sending`, which calls `agentSession.queuedMessagesResume`, is shown.
- If a card could not be removed because it was already delivered, the screen says so. It is not shown as removed.

Devices without this feature send right away, as now.

## 3. M2: worktrees

### 3.1 Creating

`createWorktree` already exists (`packages/orca-client/src/worktree-create.ts`). The screen and REST are attached.

```ts
// POST /api/v1/hosts/:id/worktrees
{ requestId: string; repoId: string; name: string; baseBranch: string; replay?: boolean }
// 201
{ worktreeId: string; branch: string; setupSkipped: boolean; baseChanged: boolean }
```

- Opened with `+` on a repository row. The fields are name and base branch.
- The default base is `defaultBaseRef` from `repo.baseRefDefault`. If it is `null`, creating is off until the user picks one. The list is searched with `repo.searchRefs`.
- The screen makes the `requestId`. If the response is lost, the same id with `replay: true` only checks. orca keeps this record for 20 minutes.
- After creation, that worktree is selected and a new agent tab opens. The user sends the first message.
- It says so if the setup script was skipped or the base changed.

### 3.2 Deleting

Deleting has two steps. The server first reads and shows the state, and deletes only if the state still matches what was confirmed.

```ts
// GET /api/v1/hosts/:id/worktrees/removal?worktree=...
export type RemovalCheck = {
  name: string
  branch: string
  changes: number          // uncommitted files
  unpushed: number | null  // null without an upstream
  localOnly: { count: number; samples: string[]; complete: boolean } | null // .env and so on. null if it could not be checked
  sessions: number         // open agent sessions
  terminals: number        // open terminals
  token: string            // value tying the state above to HEAD
}
// POST /api/v1/hosts/:id/worktrees/remove
{ worktree: string; token: string; deleteBranch: boolean; force: boolean }
```

The rules are as follows.

- **The main worktree cannot be deleted.** The screen hides the menu, and the server also checks `isMain` and refuses.
- If there is even one change, unpushed commit, file that exists only in this folder, or item that could not be checked, `force` is needed. The screen lists what will be lost and asks for the worktree name to be typed.
- When deleting, the server reads the state again. If `token` differs, it returns 409 and the new state is shown.
- Using `force` from the phone requires releasing the extra lock.
- Deleting the branch is off by default.
- If orca refuses because a terminal could not be stopped, that is shown as is. `allowUnverifiedPtyStop` and `allowFailedArchiveHook` are not sent.
- `waitForBackgroundRemoval: true` waits for the result. It is reported as deleted only when `removed` in the response is `true`. With `removing: true`, it stays "Deleting".
- If `branchDeleteOutcome` is `preserved`, it says that the branch remains.

## 4. M3: review and PRs

### 4.1 Comparing branches

- `git.branchCompare` returns the files that differ from the base branch, and `git.branchDiff` is called when a file is opened. `mergeBase` and `headOid` are passed on exactly as in the compare response.
- The default base branch is the target of the open PR, then `repo.baseRefDefault`.
- If `summary.status` is not `ready`, the reason is shown, not an empty list.
- The comparison includes only committed content. If there are uncommitted changes, their count is shown with it.
- The current `diffLines` has no line numbers and shows a large file as fully removed and added. It changes to carry line numbers for both sides and show only the area around changes.

### 4.2 Line notes

Notes are kept in the krill server's SQLite, because a note added on the Mac must be sendable from the phone.

```ts
export type ReviewNote = {
  id: string
  hostId: string
  worktreeId: string
  path: string
  side: 'old' | 'new'
  startLine: number
  endLine: number
  /** The code when the note was added. Used to check whether lines have moved. */
  excerpt: string
  headOid: string | null
  text: string
  state: 'draft' | 'sent'
  createdAt: number
}
```

- Press or drag line numbers to choose a range and write a note. On the phone, long-press a line.
- `Send to agent` lets you choose among that worktree's open sessions and a new agent. The text contains the path, lines, code excerpt and note and is previewed on screen.
- It changes to `sent` only after the send is accepted. If the result is unknown, it stays `draft` and says so.
- If the current code differs from `excerpt`, it is marked "The lines have changed". Line numbers are not moved by guessing.
- Deleting a worktree deletes its notes too.

### 4.3 Discarding changes

- Discards file by file, or all selected files at once. Staged files are also passed to `git.bulkDiscard` as `stagedPaths`.
- The confirmation lists the file names. For untracked files, it states separately that they disappear from disk.
- Files in conflict are left out of discarding.

### 4.4 PR

The next action depends on `blockedReason` from `hostedReview.getCreationEligibility`.

| `blockedReason` | Button |
| --- | --- |
| `null` and `canCreate` | `Create PR` |
| `dirty` | `Commit first` |
| `no_upstream`, `needs_push` | `Push and create PR` |
| `needs_sync` | `Pull first` |
| `existing_review` | `Open PR #n` |
| `auth_required` | Off. "Run `gh auth login` on that computer" |
| Any other value | Off. Shows the reason |

- The title and body are filled from `title` and `body` in the response and can be edited. Draft or not is a choice.
- If `provider` is not `github`, the button is off and the reason is shown.
- Creating a PR is a public action. The confirmation shows the target repository and base branch.
- If the result code is `unknown_completion` or `timeout`, it is not created again. `hostedReview.forBranch` checks whether it was created.

### 4.5 CI

- If there is a PR, its number, state and check summary appear above the Git panel. The check list is read with `github.prChecks`.
- It is read again every 60 seconds only while the panel is visible. It stops when all checks finish. It can be refreshed by hand.
- For failed checks, `github.prCheckDetails` shows the summary and annotations. `Hand to an agent` uses the send window from 4.2.
- Check output is text from outside. The sent text says it is material and sets it apart, and it is sent only after the user confirms.
- `Rerun` is sent to `github.rerunPRChecks` with `failedOnly: true`.
- Results with `notLatestCommitSha` are marked as results of an older commit.

## 5. M4: editing and conflicts

### 5.1 Editing

- Press `Edit` on the reading screen to start editing. Binary files and files read only in part (`truncated`) cannot be edited.
- Saving uses only `files.writeIfUnchanged`. `expectedSignature` is computed from the text first read, and the signature function is orca's `getDiskBaselineSignature`. `requireLosslessUtf8: true` is added.
- On devices that lack both `files.write.disk-precondition.v1` and `files.write.identical-noop.v1`, editing is off. An unconditional `files.write` is not used instead.
- If `diskConflict` comes back, nothing was saved. For `changed`, my text and the text on disk are shown side by side with a choice of `Reload` or `Save my text`. `Save my text` also does a conditional write with the new signature.
- With unsaved text, the tab shows a dot and asks on closing. There is no autosave.
- The editor is loaded dynamically only when editing a file. CodeMirror 6 is recommended.

A comment in `files.ts` says the write RPC requires an execution host id. In the reference source, `expectedExecutionHostId` is optional. The first task of M4 checks this for real and fixes the comment.

### 5.2 Creating, renaming and deleting files

- `files.createFile`, `files.rename` and `files.delete` are added to the file row menu.
- Deleting a folder asks for its name to be typed and sends `recursive: true`.
- Only paths relative to the worktree are accepted. The server refuses absolute paths and `..`.

### 5.3 Finding

- ⌘P sends `mode: 'quick-open'` to `files.searchPaths`. Up to 32 at a time.
- ⌘⇧F uses `files.search`, with choices for case, whole word and regex. If `truncated`, it says there are more results.
- Typing a new character discards the results of the previous request. Pressing a result goes to that line.

### 5.4 Conflicts

- A banner is shown from `operation` in `git.status` and the conflicted files. It replaces the current "Resolve this in orca".
- Fix the file in the editor from 5.1 and press `Mark resolved`, which sends `mark_resolved` to `git.resolveConflict`. For a file deleted on one side, choose `keep_file` or `keep_deletion`.
- If conflict markers (`<<<<<<<`) remain, pressing `Mark resolved` asks once more.
- When everything is resolved, the operation can continue: `git.completeMerge` for merge, `git.continueRebase` for rebase, `git.sequencerContinue` for cherry-pick and revert.
- `Abort` uses `git.abortMerge`, `git.abortRebase` and `git.sequencerAbort` and asks for confirmation. `expectedRunIdentity` is passed so that it aborts only if it is the operation the screen saw.
- `Hand to an agent` is offered alongside.

## 6. M5: quick navigation

- ⌘K finds worktrees, open tabs, agent sessions, tickets and actions on all connected devices in one list. It uses only data the screen already has and sends no new requests.
- Actions are defined in one list. Menus, ⌘K and shortcuts use the same definitions.

```ts
export type Command = {
  id: string
  title: MessageKey
  keywords: string[]
  keys?: { mac: string; other: string }
  enabled(s: KrillState): boolean
  run(store: KrillStore): void
}
```

- While a terminal has focus, Ctrl combinations go to the terminal. App shortcuts use ⌘ on the Mac and Ctrl+Shift combinations on Windows.
- Keys are compared by `code`, not by character, so that they work on a Korean keyboard too. Nothing is handled during composition.
- On the phone, the search button in the header opens the same list full screen.
- There is no screen for changing shortcuts. It is decided later if needed.

## 7. Verification

| Layer | What it checks |
| --- | --- |
| `orca-client` unit tests | Translating orca responses, raising unknown shapes as errors |
| Conformance tests | Parameters and responses of the real methods. Uses only a test repository |
| `server` tests | Rights, checking the state again, not resending when the result is unknown |
| `web` tests | Input during composition, double presses, buttons while disconnected |
| Playwright | The whole flow at widths 390, 820 and 1440 |
| Installed app | The scenario in section 1 of the roadmap |

The PR conformance test needs a test repository on GitHub. Real repositories are not used for tests. Creating the test repository is confirmed with the user before M3 starts.
