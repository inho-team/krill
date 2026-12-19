# krill B2 Git·Files 패널 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 오른쪽 패널의 Git·Files 탭과 모바일 Changes 화면을 시안(4.0.5·4.4·5.7절)대로 채워, 고른 워크트리의 변경·커밋·브랜치·파일을 krill에서 다룬다.

**Architecture:** orca의 `git.*`·`files.*` RPC를 `packages/orca-client`의 `git.ts`·`files.ts`가 감싸고(모양 검사, 모르는 응답은 메서드 이름을 담은 오류), 서버는 REST(`/api/v1/hosts/:id/git/*`, `/files/*`)로 내보낸다. 화면은 krill 형식(`packages/protocol/src/git.ts`)만 안다. 상태는 화면이 고른 워크트리 기준으로 읽고(보이는 동안 5초 폴링 + 동작 뒤 즉시), 파일·diff는 가운데 새 탭 종류 `file`로 연다.

**Tech Stack:** TypeScript strict, zod, Hono, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(158행 "Git·Files 패널"은 B1 범위 밖 → 이번 묶음), 시안 `docs/analysis/01-design-mockup.md` 4.0.5·4.4·5.0.1·5.7절.

## Global Constraints

- 웹 UI는 orca 형식을 모른다. orca 응답을 다루는 코드는 `packages/orca-client`에만 둔다.
- 모르는 orca 응답은 조용히 넘기지 않는다. 메서드 이름과 받은 값을 담은 오류로 올린다.
- 시험은 실사용 orca 세션을 건드리지 않는다. 적합성 시험은 시험용 저장소·워크트리·터미널만 만들고 끝나면 지운다.
- 작성자 이름·이메일(`git.history`의 author·authorEmail)은 krill 형식에 넣지 않는다(화면·로그·캡처 금지 규칙).
- 코드 주석·문서는 한국어. 커밋 `영역(범위): 한국어 요약`. `pnpm check` 통과 후 커밋.
- orca 쓰기(`files.write`)는 `expectedExecutionHostId` 없이 거절된다 → Files는 읽기 전용.

## 결정(Ruling)

- 순서: 사용자가 B1 실사용 뒤 고르기로 한 뒤 묶음 순서를 목표("끝까지 다 구현")에 따라 내가 정했다: Git·Files → 설정 전체 → 팀/Needs you → 티켓/칸반 → 워크플로우 → 브라우저 탭 → 웹 푸시 → Windows 데스크톱 → Cloudflare. 틀리면 묶음 순서만 바뀐다.
- orca RPC가 없는 시안 동작(Stash, Pop stash, Merge…, Tag, Reset…, Amend last commit)은 비활성 + 툴팁 `Not available in orca yet`. 생기면 붙인다.
- Create PR은 실제 원격에 PR을 만드는 바깥 작업이고 시험용 원격이 없다 → 비활성 + 툴팁. 뒤 묶음에서 `hostedReview.create`로 붙인다.
- Rebase…(칩)는 브랜치 고르기 UI가 필요해 비활성, 카드의 `Rebase here`는 `git.rebaseFromBase {baseRef: 커밋 id}`로 붙인다.
- 브랜치 메뉴 메타 `merged`는 orca가 주지 않아 `Local`/`Remote`와 현재 브랜치의 `↑n`만 쓴다.
- 상태 갱신은 서버 푸시 대신 화면 폴링(5초, 패널·배지가 보일 때만). 트리 폴링과 같은 방식이라 단순하다.

## Review Focus

1. 변경이 없는 깨끗한 워크트리·커밋이 하나뿐인 저장소·HEAD가 분리된 상태(브랜치 없음)에서 패널이 깨지지 않아야 한다 → Task 1·5 시험.
2. 브랜치 전환·pull이 orca 오류(변경 있음, upstream 없음)를 내면 알림으로 보이고 패널은 이전 상태를 유지해야 한다 → Task 3·5 시험.
3. 경로에 공백·한글·`#`이 있는 파일, Windows 워크트리(`\` 경로) → Task 3(쿼리 인코딩)·Task 8(파일서버 적합성).
4. 워크트리를 바꾸는 중에 늦게 온 이전 워크트리 응답이 새 패널을 덮지 않아야 한다 → Task 4 시험.
5. 큰 파일(`truncated: true`)·바이너리 diff는 내용 대신 안내 문구 → Task 1·6 시험.

---

### Task 1: 프로토콜 형식과 orca-client 감싸기

**Files:**
- Create: `packages/protocol/src/git.ts`, `packages/orca-client/src/git.ts`, `packages/orca-client/src/files.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/orca-client/src/index.ts`
- Test: `packages/orca-client/test/git.test.ts`(파싱, fixture 기반)

**Interfaces — Produces:**
- protocol: `GitChange {path, status:'M'|'A'|'D'|'R'|'C'|'U', area:'staged'|'unstaged'|'untracked', oldPath?, added?, removed?}`, `GitStatus {branch: string|null, head: string|null, hasUpstream, ahead, behind, changes: GitChange[], operation: string}`, `GitRef {name, kind:'head'|'local'|'remote'|'tag'}`, `GitCommit {id, shortId, parents: string[], subject, message, time, refs: GitRef[]}`, `GitHistory {commits, hasMore}`, `GitBranch {name, kind:'local'|'remote', current: boolean}`, `GitDiff = {kind:'text', original, modified} | {kind:'binary', tooLarge: boolean}`, `FileEntry {name, dir, link}`, `FileContent {path, content, truncated, size}`, `GitAction`(zod discriminated union on `op`: `stage{paths}`, `unstage{paths}`, `commit{message, push?}`, `push`, `pull`, `fetch`, `switch{name, kind:'local'|'remote'|'new'}`, `createBranch{name, startPoint}`, `checkout{commitId}`, `cherryPick{commitId}`, `revert{commitId}`, `rebaseOnto{commitId}`), `GitActionResult {ok: true, note?: string}`.
- orca-client: `orcaGit = { status, history, branches, diff, act }`, `orcaFiles = { list, read }` with `(conn, worktreeId, ...)` signatures; `parseGitStatus/parseGitHistory/parseGitBranches/parseGitDiff/parseDir/parseFile` exported for tests.

- [ ] Step 1: fixture 파싱 시험(`git.test.ts`): 탐사 응답 모양 그대로 status(`untracked`→`U`, `refs/heads/x`→`x`, head null 허용), history(author 필드가 결과에 없음, `HEAD`는 currentRef와 같은 이름의 branches ref → `head`, `remote branches`→`remote`, `tags`→`tag`), branches(localBranches+refs의 remote), diff(text/binary/tooLarge), readDir, read; 모르는 status 값 `'weird'`는 `UnexpectedOrcaResponse`이고 method가 `git.status`.
- [ ] Step 2: 시험 실패 확인 `pnpm --filter @krill/orca-client test -- git` → 모듈 없음으로 FAIL.
- [ ] Step 3: 구현. `act`는 op마다 orca 메서드로: stage→`git.bulkStage{filePaths}`, unstage→`git.bulkUnstage`, commit→`git.commit`(`success:false`면 `OrcaRpcError('git.commit','commit_failed',error)`), push 뒤 push면 `git.push`, pull→`git.pull`(autostashConflict면 note), fetch→`git.fetch`, switch→`git.switchBranch{target}`, createBranch→`git.createBranch`, checkout→`git.checkout{branch:id, detached:true}`, cherryPick→`git.cherryPick`, revert→`git.revert`, rebaseOnto→`git.rebaseFromBase{baseRef}`. 각 응답 모양 검사(`{ok:true}`·`{outcome}`·`{success}`).
- [ ] Step 4: 시험 통과 확인.
- [ ] Step 5: 커밋 `feat(orca-client): git·files 감싸기와 krill 형식`.

### Task 2: 적합성 시험(실제 orca)

**Files:** Create `packages/orca-client/test/git-conformance.test.ts`(기존 `phone.test.ts`의 시험용 워크트리 준비·정리 방식 재사용).

- [ ] Step 1: 시험용 워크트리에서 터미널 명령으로 파일 만들고 → `orcaGit.status`에 `U` → `act stage` → `staged` → `act commit` → `history` 첫 커밋 subject 일치·refs에 head → `branches`에 현재 브랜치 current → `act createBranch` → `act switch` → `diff`·`orcaFiles.list/read`. 끝나면 정리.
- [ ] Step 2: `HOST=macbook`·`macmini`·`fileserver`로 실행해 통과(파일서버는 PowerShell 명령으로 파일 생성).
- [ ] Step 3: 커밋 `test(orca-client): git·files 적합성 시험`.

### Task 3: 서버 REST

**Files:** Create `packages/server/src/git-routes.ts`; Modify `orca-deps.ts`(`git: typeof orcaGit`, `files: typeof orcaFiles`), `http.ts`(등록, `toApiError` 재사용), `test/fake-orca.ts`; Test `packages/server/test/git-routes.test.ts`.

**Interfaces — Produces (HTTP):** `GET /api/v1/hosts/:id/git/status?worktree=` → `GitStatus`; `GET …/git/history?worktree=&limit=&all=1` → `GitHistory`; `GET …/git/branches?worktree=` → `GitBranch[]`; `GET …/git/diff?worktree=&path=&staged=1` → `GitDiff`; `POST …/git/action` body `{worktree, action: GitAction}` → `GitActionResult`; `GET …/files/list?worktree=&path=` → `FileEntry[]`; `GET …/files/read?worktree=&path=` → `FileContent`.

- [ ] Step 1: 시험: status 위임(worktree 그대로 전달), 잘못된 action 400 `bad_request`, worktree 없음 400, orca 오류는 502 `orca_error`+`orcaMethod`, 한글·공백·`#` 경로가 디코드돼 전달, 기기(외부) 세션도 action 허용.
- [ ] Step 2: FAIL 확인 → Step 3 구현 → Step 4 PASS → Step 5 커밋 `feat(server): git·files REST`.

### Task 4: 웹 클라이언트·상태 훅

**Files:** Modify `apps/web/src/api/client.ts`(`git`·`files` 묶음), `mock.ts`(가짜 저장소: 변경 2, 커밋 10, 브랜치 5), `test/fake-client.ts`; Create `apps/web/src/git/useGit.ts`(`useGitStatus(client, ref, visible)`, `useGitHistory`), `apps/web/src/git/graph.ts`(`layoutGraph(commits): {lane:number, edges: {from:number,to:number,toLane:number}[]}[]`, 레인 최대 4, 넘치면 마지막 레인에 접는다); Test `apps/web/test/git-graph.test.ts`, `apps/web/test/use-git.test.tsx`.

- [ ] Step 1: 그래프 시험(일직선 → 모두 lane 0; 갈래와 병합 → 둘째 부모가 lane 1, 병합 행에서 합쳐짐; 부모가 목록 밖이면 아래로 열린 선) + 늦게 온 이전 워크트리 응답 무시 시험.
- [ ] Step 2: FAIL → 구현 → PASS → 커밋 `feat(web): git 클라이언트·그래프 배치`.

### Task 5: 데스크톱 Git 패널

**Files:** Create `apps/web/src/git/GitPanel.tsx`(①–⑥), `apps/web/src/git/CommitGraph.tsx`, `apps/web/src/git/BranchMenu.tsx`; Modify `App.tsx`(오른쪽 탭 배지 `n · ↑k` `var(--redtext)`, Git 탭 오른쪽 브랜치 mono 11 green 최대 150px, 본문 교체), i18n en/ko(`git.*`); Test `apps/web/test/git-panel.test.tsx`.

- [ ] Step 1: 시험: 변경 2개·staged 2개 요약 `2 changes · 2 staged`, 체크 해제 → unstage action, Commit은 메시지 비면 비활성·누르면 commit action 후 입력 비움, Commit & push는 `push:true`, 브랜치 메뉴 ✓ 현재·Remote 메타·`+ New branch`, Fetch 칩 → `✓ Fetched` 결과 줄, 커밋 선택 카드 칩(Revert → revert action), 비활성 칩에 툴팁, 깨끗한 워크트리 `No changes`, 워크트리 미선택 안내, 오류는 store.notify.
- [ ] Step 2: FAIL → 구현(시안 수치 그대로) → PASS → 커밋 `feat(web): Git 패널`.

### Task 6: Files 패널과 파일·diff 탭

**Files:** Create `apps/web/src/git/FilesPanel.tsx`(폴더 펼침·지연 읽기, 상태 글자 M/A), `apps/web/src/git/FileView.tsx`(읽기 전용 mono, truncated 안내; diff 모드는 줄 단위 LCS로 +/- 줄); Modify `store.ts`(`FileTab {id, kind:'file', hostId, worktreeId, path, diff?: {staged:boolean}}`, `openFile(ref, path, diff?)` 같은 파일이면 기존 탭 활성), `TabRow.tsx`(파일 아이콘), `main.tsx` renderTab, Git 패널 파일 행 클릭 → diff 탭; Test `apps/web/test/files-panel.test.tsx`.

- [ ] Step 1: 시험: 루트 목록(폴더 먼저, 이름순), 폴더 클릭 시 하위 읽기, 변경 파일에 M, 파일 클릭 → file 탭, 같은 파일 두 번 → 탭 하나, diff 줄 계산, 바이너리·큰 파일 안내.
- [ ] Step 2: FAIL → 구현 → PASS → 커밋 `feat(web): Files 패널과 파일 탭`.

### Task 7: 모바일 Changes 화면

**Files:** Create `apps/web/src/mobile/ChangesScreen.tsx`; Modify `SpacesScreen.tsx`(머리 Git 버튼 44×44 + 배지, `aria-label="Git · n changes"`), `MobileApp.tsx`(screen `'changes'`); Test `apps/web/test/mobile.test.tsx`에 추가.

- [ ] Step 1: 시험: Git 버튼 배지 수, 누르면 Changes(제목, Pull·Push, 그래프 행 h36, 파일 카드 `+n`, 커밋 → commit action), 체크박스·브랜치 전환 없음.
- [ ] Step 2: FAIL → 구현 → PASS → 커밋 `feat(web): 모바일 Changes 화면`.

### Task 8: e2e·시안 대조·결과 문서

**Files:** Create `apps/web/e2e/git.spec.ts`(실제 서버·시험용 워크트리: 파일 만들기 → 패널에 U → 스테이지·커밋 → 그래프 첫 행 → Files 트리 → 파일 탭 내용), `apps/web/e2e/git-mock.spec.ts`(mock 화면 수치), `docs/analysis/14-b2-git-files.md`, `docs/analysis/README.md` 목차.

- [ ] Step 1: e2e를 맥북·맥미니·파일서버에서 실행해 통과.
- [ ] Step 2: Playwright MCP로 mock 화면을 시안 4.4와 나란히 보고 다른 점을 고친다(캡처는 `.playwright-mcp/`, 커밋 안 함).
- [ ] Step 3: 결과 문서 커밋 `docs(b2): Git·Files 결과`.
