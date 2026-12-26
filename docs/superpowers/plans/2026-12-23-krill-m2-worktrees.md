# krill M2 (creating and deleting worktrees) implementation plan

**Goal:** Create and delete worktrees from the Mac window and the phone. Changes that were not confirmed are never lost.

**Architecture:** Deletion and base branch lookup are added to `orca-client`. The server's `WorktreeService` collects the state before deletion and checks it again when deleting. The screen calls it over REST, and lists are refreshed by the existing `tree.changed`.

**Tech Stack:** TypeScript, zod, Hono, React 19, vitest, Testing Library, Playwright

**Spec:** [finish-work design](../specs/2026-12-23-krill-finish-work-design.md) sections 1, 3, 7

## Start conditions

- [x] `feat/engine-icons` of roadmap M0 has been merged into `main`. That branch changes `SpacesTree.tsx`.
- [ ] The user confirmed that forced deletion from the phone requires the additional lock (roadmap section 8).
- [x] A new branch and a separate worktree were made from `origin/main`.

## Rules to keep

- Deletion tests are done only in test worktrees of the `krill-conformance` repository. Only targets that pass `isScratchWorktree` are deleted, and names are printed before deleting.
- The server does not send `allowUnverifiedPtyStop` or `allowFailedArchiveHook`.
- Texts go in both `ko.ts` and `en.ts`. `pnpm check` passes before committing.

## Risks to look at first

1. An agent edits a file after the confirmation window opens: the server must show the new state and not delete. → Task 2
2. Part of the state cannot be read: it must not be taken as safe. → Task 2
3. The connection drops while creating: two worktrees with the same name must not appear. → Tasks 1, 3
4. The main worktree: it must not be deletable by any path. → Task 2
5. Tabs of a deleted worktree are open: they must close without repeating errors. → Task 4

## Order and PRs

| PR | Task | Depends on |
| --- | --- | --- |
| M2-1 Creating | 1 (creating part), 3 | M0 |
| M2-2 Deleting | 1 (deleting part), 2, 4 | M2-1 |
| Check and record | 5 | M2-1, M2-2 |

---

> What changed while implementing and what could not be checked are in the [result document](../../analysis/44-m2-worktrees.md).

### Task 1: Connector

**Files:** Create `packages/orca-client/src/worktree-remove.ts`, `packages/orca-client/src/repo-refs.ts`, `packages/orca-client/test/{worktree-remove,repo-refs}.test.ts`, `packages/orca-client/conformance/worktree.conformance.test.ts` · Modify `packages/orca-client/src/index.ts`

**Interfaces (Produces):**

```ts
export async function removeWorktree(
  conn: OrcaConnection,
  a: { worktreeId: string; deleteBranch: boolean; force: boolean },
): Promise<{ state: 'removed' | 'removing'; branch: 'deleted' | 'kept' | 'unknown'; warning?: string }>

/** git-ignored files that exist only in that folder. */
export async function atRiskFiles(
  conn: OrcaConnection, worktreeId: string,
): Promise<{ count: number; samples: string[]; complete: boolean }>

export async function defaultBaseRef(conn: OrcaConnection, repoId: string): Promise<string | null>
export async function searchBaseRefs(conn: OrcaConnection, repoId: string, query: string): Promise<string[]>
```

- [x] **Step 1: Check the real format.** Write the conformance test first and look at the following in a test worktree. Write the results in this plan
  - Whether deleting a worktree without changes, without `force`, gives `removed: true`
  - With which code and text it is refused when there are uncommitted files and no `force`
  - How it answers when a terminal is open
  - Whether `git.atRiskLocalFiles` exists in 1.4.318 and the other connected versions
  - The response shape of `repo.searchRefs` and how remote branches are written
- [x] **Step 2: Failing tests**
  - `only removed: true becomes removed, and removing: true is removing`
  - `if neither, it is an error holding the name worktree.rm`
  - `carries over branchDeleteOutcome`: `deleted` is `deleted`, `unknown` without the field, and `kept` for the rest
  - `sends waitForBackgroundRemoval and does not send allowUnverifiedPtyStop`
  - `SendOutcomeUnknown if the connection drops after sending`
  - `gives null if defaultBaseRef is null`
- [x] **Step 3: Implement.** Uses `callOrcaRaw`, `transportError` and `expectShape` like `worktree-create.ts`
- [x] **Step 4:** `pnpm --filter @krill/orca-client test worktree-remove repo-refs` and the conformance test pass. Check that no test worktrees remain
- [x] **Step 5:** `pnpm check`, commit `feat(orca-client): delete worktrees and look up the base branch`

### Task 2: Check before deletion and server routes

**Files:** Create `packages/protocol/src/worktree.ts`, `packages/server/src/{worktree-service,worktree-routes}.ts`, `packages/server/test/worktree-routes.test.ts` · Modify `packages/protocol/src/index.ts`, `packages/server/src/{http,external,orca-deps,hosts-service}.ts`, `packages/server/test/fake-orca.ts`

**Interfaces (Produces):** Requests and responses have exactly the shapes of design sections 3.1 and 3.2.

```ts
export class WorktreeService {
  refs(hostId: string, repoId: string, query?: string): Promise<{ defaultRef: string | null; refs: string[] }>
  create(hostId: string, a: CreateWorktree): Promise<CreatedWorktree>
  checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck>
  remove(hostId: string, a: RemoveWorktree): Promise<RemovedWorktree>
}
/** True if there is something to lose or something could not be checked. Shared by the screen and the server (kept in protocol). */
export function needsForce(c: RemovalCheck): boolean
```

- [x] **Step 1: Failing tests**
  - `without changes, unpushed commits or files that exist only in that folder, force is not needed`
  - `force is needed if there is no upstream, localOnly is null or complete is false`
  - `if a file changes after the check, gives 409 with the new state and does not call worktree.rm`
  - `409 even if a different file changed with the same count`
  - `409 even if the content of an already changed file changes again`
  - `400 and no call if force is needed but missing`
  - `refuses the main worktree and worktrees not in the list`
  - `on the external port, force requires the lock to be released. Without force the lock is not required`
  - `gives 504 if the result is unknown and does not call again`
  - `passes on replay of a create request as is`
  - `sends tree.changed after creating or deleting`
- [x] **Step 2:** Run `pnpm --filter @krill/server test worktree-routes`. See that only the new tests fail
- [x] **Step 3: Implement.** `token` is a SHA-256 over HEAD, the branch, the sorted change list, the content of changed files, the list of ignored files, and session and terminal ids. It is not a secret, so it is not signed. Files too large to read fully are left as "could not check" and require `force`. The additional lock uses the existing check in `admin-lock.ts`
- [x] **Step 4:** The same tests and the `admin-lock` tests pass
- [x] **Step 5:** `pnpm check`, commit `feat(server): check the state again and delete worktrees`

A short gap remains between the second check and orca's deletion. Task 1 looks at whether Git checks changes again when there is no `force`. The gap that remains with `force` is written as a limit in the result document.

### Task 3: Create screen

**Files:** Create `apps/web/src/worktree/NewWorktreeDialog.tsx`, `apps/web/test/new-worktree.test.tsx` · Modify `apps/web/src/chrome/SpacesTree.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`, `apps/web/src/api/{client,store,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`

M2-1 first makes the `refs` and `create` routes of Task 2 in this PR.

- [x] **Step 1: Failing tests**
  - `fills the base branch with the default`, `without a default, creating stays disabled until one is chosen`
  - `does not send empty names, spaces or names starting with -`
  - `sends only once while creating`
  - `if the result is unknown, shows a button that checks with the same requestId and replay`
  - `after creating, selects that worktree and opens a new agent tab`
  - `tells if the setup script was skipped or the base changed`
  - `the button is disabled for repositories of a disconnected device`
- [x] **Step 2:** Run `pnpm --filter @krill/web test new-worktree`. See that it fails because the module is missing
- [x] **Step 3: Implement.** It opens with `+` in the repository row on the Mac and a 44px button in the repository row on the phone. The frame uses `team/DialogFrame.tsx`. After 3 seconds it shows the elapsed time
- [x] **Step 4:** Add screen tests at widths 390, 820 and 1440 and pass
- [x] **Step 5:** `pnpm check`, commit `feat(web): create worktrees on screen`

### Task 4: Delete screen

**Files:** Create `apps/web/src/worktree/RemoveWorktreeDialog.tsx`, `apps/web/test/remove-worktree.test.tsx` · Modify `apps/web/src/chrome/SpacesTree.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`, `apps/web/src/api/{client,store,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`

| Situation | Korean | English |
| --- | --- | --- |
| Has changes | 커밋하지 않은 파일 {n}개가 사라져요 | {n} uncommitted files will be lost |
| Not pushed | 푸시하지 않은 커밋이 {n}개 있어요 | {n} commits haven't been pushed |
| No upstream | 원격에 올린 적이 없는 브랜치예요 | This branch has never been pushed |
| Files only in the folder | 이 폴더에만 있는 파일 {n}개가 사라져요 | {n} files that exist only here will be lost |
| Could not check | 사라질 파일을 모두 확인하지 못했어요 | We couldn't check every file that may be lost |
| State changed | 그 사이 내용이 바뀌었어요. 다시 확인해 주세요 | Something changed. Please review it again |
| Deleting | orca가 지우는 중이에요 | orca is still deleting it |

- [x] **Step 1: Failing tests**
  - `the main worktree has no delete`
  - `with nothing to lose, deletes after one confirmation`
  - `with something to lose, the name must be typed exactly to delete`
  - `on 409, shows the new state and clears the typed name`
  - `delete the branch too starts off`
  - `does not say deleted while removing`
  - `after deleting, closes that worktree's tabs and clears the selection`
  - `if deletion is refused, the tabs stay as they are`
- [x] **Step 2:** Run `pnpm --filter @krill/web test remove-worktree`. See that it fails because the module is missing
- [x] **Step 3: Implement.** It opens from the right-click menu of a worktree row on the Mac and by long press (`theme/long-press.ts`) on the phone. On the phone, `force` opens `UnlockSheet` first. Focus starts at `Cancel`
- [x] **Step 4:** Add screen tests at widths 390, 820 and 1440 and pass
- [x] **Step 5:** `pnpm check`, commit `feat(web): check what will be lost and delete worktrees`

### Task 5: Check on the installed app and record

**Files:** Create `docs/analysis/44-m2-worktrees.md` · Modify `docs/analysis/README.md`, roadmap section 9

- [x] Run the conformance tests on macOS and Windows devices. On Windows, look separately at the case where the folder is locked by an open terminal
- [ ] In the installed app, create a worktree in the `krill-conformance` repository, have an agent create one file and then delete it
- [x] With the confirmation window open, change a file in another terminal. Check that it does not delete and shows the new state
- [ ] Check in the iOS simulator that forced deletion requires the additional lock
- [ ] Check that after deleting it is also gone from the orca app's list and from disk
- [ ] Record the results and limits and ask the user to try it
