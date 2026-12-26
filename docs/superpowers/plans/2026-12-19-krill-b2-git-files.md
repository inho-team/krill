# krill B2 Git and Files panels implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fill the Git and Files tabs of the right panel and the mobile Changes screen as in the mockup (sections 4.0.5, 4.4 and 5.7), so that krill handles the changes, commits, branches and files of the selected worktree.

**Architecture:** `git.ts` and `files.ts` in `packages/orca-client` wrap orca's `git.*` and `files.*` RPC (shape checks; unknown responses are errors with the method name), and the server publishes them over REST (`/api/v1/hosts/:id/git/*`, `/files/*`). The screen knows only the krill format (`packages/protocol/src/git.ts`). State is read for the worktree selected on screen (polling every 5 seconds while visible + immediately after an action), and files and diffs open in the center as a new tab kind `file`.

**Tech Stack:** TypeScript strict, zod, Hono, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (line 158, "Git and Files panels" outside the scope of B1 → this bundle), mockup `docs/analysis/01-design-mockup.md` sections 4.0.5, 4.4, 5.0.1 and 5.7.

## Global Constraints

- The web UI does not know orca formats. Code that handles orca responses lives only in `packages/orca-client`.
- Unknown orca responses are not passed over silently. They are raised as an error with the method name and the value received.
- Tests do not touch orca sessions in real use. Conformance tests create only test repositories, worktrees and terminals and delete them at the end.
- Author names and emails (author and authorEmail of `git.history`) are not put in the krill format (rule against them on screens, logs and screenshots).
- Code comments and documents in Korean. Commits `area(scope): Korean summary`. Commit after `pnpm check` passes.
- orca writes (`files.write`) are refused without `expectedExecutionHostId` → Files is read only.

## Rulings

- Order: the user was going to choose the order of the later bundles after real use of B1; following the goal ("implement everything to the end") I decided it: Git and Files → all settings → teams/Needs you → tickets/kanban → workflows → browser tab → web push → Windows desktop → Cloudflare. If wrong, only the bundle order changes.
- Mockup actions with no orca RPC (Stash, Pop stash, Merge…, Tag, Reset…, Amend last commit) are disabled + tooltip `Not available in orca yet`. They are connected when they appear.
- Create PR is external work that creates a PR on a real remote, and there is no test remote → disabled + tooltip. A later bundle connects it with `hostedReview.create`.
- Rebase… (chip) needs a UI to choose a branch, so it is disabled, and `Rebase here` on the card is connected as `git.rebaseFromBase {baseRef: commit id}`.
- orca does not give the branch menu meta `merged`, so only `Local`/`Remote` and `↑n` of the current branch are used.
- State is refreshed by screen polling instead of server push (5 seconds, only while the panel or badge is visible). Simple because it works the same way as tree polling.

## Review Focus

1. The panel must not break for a clean worktree with no changes, a repository with only one commit, or a detached HEAD (no branch) → tests in Tasks 1 and 5.
2. If switching branches or pulling gives an orca error (there are changes, no upstream), it must show as a notice and the panel must keep its previous state → tests in Tasks 3 and 5.
3. Files with spaces, Hangul or `#` in the path, Windows worktrees (`\` paths) → Task 3 (query encoding) and Task 8 (conformance on the Windows host).
4. A late response from the previous worktree while switching worktrees must not cover the new panel → test in Task 4.
5. Large files (`truncated: true`) and binary diffs show a notice instead of content → tests in Tasks 1 and 6.

---

### Task 1: protocol format and orca-client wrappers

**Files:**
- Create: `packages/protocol/src/git.ts`, `packages/orca-client/src/git.ts`, `packages/orca-client/src/files.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/orca-client/src/index.ts`
- Test: `packages/orca-client/test/git.test.ts` (parsing, fixture based)

**Interfaces — Produces:**
- protocol: `GitChange {path, status:'M'|'A'|'D'|'R'|'C'|'U', area:'staged'|'unstaged'|'untracked', oldPath?, added?, removed?}`, `GitStatus {branch: string|null, head: string|null, hasUpstream, ahead, behind, changes: GitChange[], operation: string}`, `GitRef {name, kind:'head'|'local'|'remote'|'tag'}`, `GitCommit {id, shortId, parents: string[], subject, message, time, refs: GitRef[]}`, `GitHistory {commits, hasMore}`, `GitBranch {name, kind:'local'|'remote', current: boolean}`, `GitDiff = {kind:'text', original, modified} | {kind:'binary', tooLarge: boolean}`, `FileEntry {name, dir, link}`, `FileContent {path, content, truncated, size}`, `GitAction`(zod discriminated union on `op`: `stage{paths}`, `unstage{paths}`, `commit{message, push?}`, `push`, `pull`, `fetch`, `switch{name, kind:'local'|'remote'|'new'}`, `createBranch{name, startPoint}`, `checkout{commitId}`, `cherryPick{commitId}`, `revert{commitId}`, `rebaseOnto{commitId}`), `GitActionResult {ok: true, note?: string}`.
- orca-client: `orcaGit = { status, history, branches, diff, act }`, `orcaFiles = { list, read }` with `(conn, worktreeId, ...)` signatures; `parseGitStatus/parseGitHistory/parseGitBranches/parseGitDiff/parseDir/parseFile` exported for tests.

- [ ] Step 1: fixture parsing tests (`git.test.ts`): with the response shapes of the probe as they are, status (`untracked`→`U`, `refs/heads/x`→`x`, head null allowed), history (no author field in the result, `HEAD` is the branches ref with the same name as currentRef → `head`, `remote branches`→`remote`, `tags`→`tag`), branches (localBranches + remote of refs), diff (text/binary/tooLarge), readDir, read; an unknown status value `'weird'` is `UnexpectedOrcaResponse` with method `git.status`.
- [ ] Step 2: confirm the tests fail `pnpm --filter @krill/orca-client test -- git` → FAIL because the module is missing.
- [ ] Step 3: implement. `act` maps each op to an orca method: stage→`git.bulkStage{filePaths}`, unstage→`git.bulkUnstage`, commit→`git.commit` (if `success:false`, `OrcaRpcError('git.commit','commit_failed',error)`), then `git.push` if push is set, pull→`git.pull` (a note if autostashConflict), fetch→`git.fetch`, switch→`git.switchBranch{target}`, createBranch→`git.createBranch`, checkout→`git.checkout{branch:id, detached:true}`, cherryPick→`git.cherryPick`, revert→`git.revert`, rebaseOnto→`git.rebaseFromBase{baseRef}`. The shape of each response is checked (`{ok:true}`, `{outcome}`, `{success}`).
- [ ] Step 4: confirm the tests pass.
- [ ] Step 5: commit `feat(orca-client): git and files wrappers and the krill format`.

### Task 2: conformance tests (real orca)

**Files:** Create `packages/orca-client/test/git-conformance.test.ts` (reusing the way the existing `phone.test.ts` prepares and cleans up test worktrees).

- [ ] Step 1: in a test worktree, create a file with a terminal command → `U` in `orcaGit.status` → `act stage` → `staged` → `act commit` → the subject of the first commit in `history` matches and refs has head → the current branch is current in `branches` → `act createBranch` → `act switch` → `diff` and `orcaFiles.list/read`. Clean up at the end.
- [ ] Step 2: run with `HOST=macbook`, `remote-mac` and `windows-host` until it passes (on the Windows host the file is created with a PowerShell command).
- [ ] Step 3: commit `test(orca-client): git and files conformance tests`.

### Task 3: server REST

**Files:** Create `packages/server/src/git-routes.ts`; Modify `orca-deps.ts` (`git: typeof orcaGit`, `files: typeof orcaFiles`), `http.ts` (registration, reusing `toApiError`), `test/fake-orca.ts`; Test `packages/server/test/git-routes.test.ts`.

**Interfaces — Produces (HTTP):** `GET /api/v1/hosts/:id/git/status?worktree=` → `GitStatus`; `GET …/git/history?worktree=&limit=&all=1` → `GitHistory`; `GET …/git/branches?worktree=` → `GitBranch[]`; `GET …/git/diff?worktree=&path=&staged=1` → `GitDiff`; `POST …/git/action` body `{worktree, action: GitAction}` → `GitActionResult`; `GET …/files/list?worktree=&path=` → `FileEntry[]`; `GET …/files/read?worktree=&path=` → `FileContent`.

- [ ] Step 1: tests: status is delegated (worktree passed as is), a wrong action gives 400 `bad_request`, no worktree gives 400, orca errors give 502 `orca_error`+`orcaMethod`, paths with Hangul, spaces and `#` are passed decoded, device (external) sessions are also allowed action.
- [ ] Step 2: confirm FAIL → Step 3 implement → Step 4 PASS → Step 5 commit `feat(server): git and files REST`.

### Task 4: web client and state hooks

**Files:** Modify `apps/web/src/api/client.ts` (`git` and `files` groups), `mock.ts` (fake repository: 2 changes, 10 commits, 5 branches), `test/fake-client.ts`; Create `apps/web/src/git/useGit.ts` (`useGitStatus(client, ref, visible)`, `useGitHistory`), `apps/web/src/git/graph.ts` (`layoutGraph(commits): {lane:number, edges: {from:number,to:number,toLane:number}[]}[]`, at most 4 lanes, overflow folded into the last lane); Test `apps/web/test/git-graph.test.ts`, `apps/web/test/use-git.test.tsx`.

- [ ] Step 1: graph tests (a straight line → all lane 0; a fork and merge → the second parent is lane 1 and joins at the merge row; a parent outside the list → a line open at the bottom) + a test that ignores late responses of the previous worktree.
- [ ] Step 2: FAIL → implement → PASS → commit `feat(web): git client and graph layout`.

### Task 5: desktop Git panel

**Files:** Create `apps/web/src/git/GitPanel.tsx` (①–⑥), `apps/web/src/git/CommitGraph.tsx`, `apps/web/src/git/BranchMenu.tsx`; Modify `App.tsx` (badge on the right tab `n · ↑k` `var(--redtext)`, branch to the right of the Git tab in mono 11 green up to 150px, body replaced), i18n en/ko (`git.*`); Test `apps/web/test/git-panel.test.tsx`.

- [ ] Step 1: tests: the summary for 2 changes and 2 staged is `2 changes · 2 staged`; unchecking → unstage action; Commit is disabled with an empty message, and pressing it runs the commit action and then clears the input; Commit & push has `push:true`; branch menu ✓ current, Remote meta and `+ New branch`; Fetch chip → result line `✓ Fetched`; chips on the selected commit card (Revert → revert action); tooltips on disabled chips; `No changes` for a clean worktree; guidance when no worktree is selected; errors go to store.notify.
- [ ] Step 2: FAIL → implement (mockup dimensions exactly) → PASS → commit `feat(web): Git panel`.

### Task 6: Files panel and file and diff tabs

**Files:** Create `apps/web/src/git/FilesPanel.tsx` (folder expansion, lazy reading, state letters M/A), `apps/web/src/git/FileView.tsx` (read-only mono, truncated notice; diff mode shows +/- lines by line-level LCS); Modify `store.ts` (`FileTab {id, kind:'file', hostId, worktreeId, path, diff?: {staged:boolean}}`, `openFile(ref, path, diff?)` activates the existing tab for the same file), `TabRow.tsx` (file icon), `main.tsx` renderTab, clicking a file row in the Git panel → diff tab; Test `apps/web/test/files-panel.test.tsx`.

- [ ] Step 1: tests: root list (folders first, by name), clicking a folder reads its children, M on changed files, clicking a file → file tab, the same file twice → one tab, diff line calculation, notices for binary and large files.
- [ ] Step 2: FAIL → implement → PASS → commit `feat(web): Files panel and file tabs`.

### Task 7: mobile Changes screen

**Files:** Create `apps/web/src/mobile/ChangesScreen.tsx`; Modify `SpacesScreen.tsx` (Git button in the header 44×44 + badge, `aria-label="Git · n changes"`), `MobileApp.tsx` (screen `'changes'`); Test added to `apps/web/test/mobile.test.tsx`.

- [ ] Step 1: tests: badge count of the Git button; pressing it shows Changes (title, Pull and Push, graph rows h36, file card `+n`, commit → commit action); no checkboxes and no branch switching.
- [ ] Step 2: FAIL → implement → PASS → commit `feat(web): mobile Changes screen`.

### Task 8: e2e, mockup comparison, result document

**Files:** Create `apps/web/e2e/git.spec.ts` (real server and test worktree: create a file → U in the panel → stage and commit → first row of the graph → Files tree → file tab content), `apps/web/e2e/git-mock.spec.ts` (dimensions of the mock screen), `docs/analysis/14-b2-git-files.md`, table of contents in `docs/analysis/README.md`.

- [ ] Step 1: run the e2e on the local Mac, the remote Mac and the Windows host until it passes.
- [ ] Step 2: view the mock screen side by side with section 4.4 of the mockup using Playwright MCP and fix differences (captures in `.playwright-mcp/`, not committed).
- [ ] Step 3: commit the result document `docs(b2): Git and Files results`.
