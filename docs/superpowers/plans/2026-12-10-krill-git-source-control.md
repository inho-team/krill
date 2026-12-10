# krill git 소스 컨트롤 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데몬 RPC와 `krill git` CLI로 git 현황 조회, stage·커밋, push, GitHub PR 조회·생성, checkout, cherry-pick·revert(계속·건너뛰기·중단)를 제공한다.

**Architecture:** git 실행과 출력 해석은 `krill_core::git` 하위 모듈에 두고, 기존 `command`·`capture` 경로(출력 상한, 시간 제한, 비대화형 환경)를 그대로 쓴다. 데몬의 `GitOps`가 저장소별 쓰기 잠금, `request_id` 재전송 캐시, 오래 걸리는 작업(commit·push·PR 생성)의 백그라운드 실행을 맡고, 끝나면 식별자만 담은 이벤트를 낸다. CLI는 RPC를 부르고 작업형 명령은 이벤트를 기다린 뒤 `git.job`으로 결과를 읽는다.

**Tech Stack:** Rust 1.96.1 workspace, 시스템 `git`·`gh`, serde, 기존 RPC 프레임·이벤트 구독.

**Spec:** `docs/superpowers/specs/2026-12-10-krill-git-source-control-design.md`

## Global Constraints

- 범위는 데몬, 프로토콜, `krill git` CLI다. `app/`은 건드리지 않는다.
- 즉시 응답 작업의 git 시간 제한은 기존 `TIMEOUT`(30초). commit 10분, push 3분, PR 생성 2분.
- 모든 git 실행에 `GIT_EDITOR=true`, `GIT_SEQUENCE_EDITOR=true`를 더한다(기존 `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C` 유지).
- 쓰기 잠금 단위는 저장소(`rev-parse --path-format=absolute --git-common-dir`)다. 잠겨 있으면 `git_busy`.
- `request_id` 캐시는 저장소마다 최근 32개, 작업 결과는 최근 16개, 메모리에만 둔다.
- log 기본 50개, 최대 200개.
- 만들지 않는 것: discard, reset, force push, pull, merge, rebase, hunk stage, GitLab, fork PR, GitHub Enterprise.
- 프로토콜 버전은 2 그대로. 새 메서드는 `api::METHODS`에 넣는다.
- 이벤트는 식별자만 싣는다(`DomainEvent` 규칙): `git_changed {root}`, `git_job {job, root}`.
- 새 오류 코드 문자열: `git_busy`, `nothing_to_commit`, `branch_not_pushed`, `operation_in_progress`, `gh_unavailable`, `gh_auth`, `unsupported_forge`. RPC 오류 번호는 기존 git 실패와 같은 `-32003`, 메시지에 코드 문자열.
- 배포 코드 규칙: `unwrap`·인덱스 접근 금지, 함수 80줄 이하, 주석 영어, 커밋 메시지 한국어.
- 각 작업 끝에 해당 크레이트 테스트와 `cargo clippy -p <crate> --all-targets -- -D warnings`를 통과시키고, 마지막 작업에서 `scripts/check-rust.sh` 전체를 통과시킨다.

## Review Focus

- **경로에 공백·한글이 있는 파일의 stage·unstage:** `-z` 출력과 `--` 뒤 인자로 그대로 처리돼야 한다. → Task 3 테스트 `stage_handles_spaces_and_hangul`.
- **`-`로 시작하는 브랜치·커밋 인자:** 옵션으로 해석되면 안 된다. → Task 3 `checkout_rejects_option_like_branch`, Task 4 `pick_rejects_option_like_commit`.
- **아직 커밋이 없는 저장소:** status·log·unstage·commit이 오류 없이 동작해야 한다(log는 빈 목록). → Task 2 `log_of_unborn_branch_is_empty`, Task 3 `unstage_in_unborn_repo`.
- **upstream 없는 브랜치의 push:** `origin`에 같은 이름으로 올리고 upstream이 걸려야 한다. → Task 4 `push_sets_upstream_when_missing`.
- **폰의 재전송:** 같은 `request_id`의 cherry-pick이 커밋을 두 번 만들지 않아야 한다. → Task 6 `retried_request_returns_cached_result`.

---

## 파일 구조

| 파일 | 맡는 일 |
| --- | --- |
| `crates/krill-protocol/src/git.rs` (수정) | 메서드 상수, 파라미터·결과 타입 |
| `crates/krill-protocol/src/errors.rs` (수정) | 새 오류 코드 |
| `crates/krill-protocol/src/api.rs` (수정) | `METHODS`, `Event::GitChanged`·`Event::GitJob` |
| `crates/krill-core/src/git.rs` (수정) | 환경 변수, `GitError::coded`, `common_dir`, 하위 모듈 선언 |
| `crates/krill-core/src/git/status.rs` (수정) | `operation`·`conflicts` |
| `crates/krill-core/src/git/history.rs` (생성) | log, show, branches |
| `crates/krill-core/src/git/write.rs` (생성) | stage, unstage, commit, checkout |
| `crates/krill-core/src/git/pick.rs` (생성) | cherry-pick, revert, sequence |
| `crates/krill-core/src/git/push.rs` (생성) | push와 `--porcelain` 해석 |
| `crates/krill-core/src/git/forge.rs` (생성) | remote URL → GitHub `owner/repo`, `gh` 실행 |
| `crates/krill-daemon/src/git_ops.rs` (생성) | 잠금, `request_id` 캐시, 작업 실행·보관 |
| `crates/krill-daemon/src/server/methods/git.rs` (수정) | RPC 핸들러 |
| `crates/krill-daemon/src/runtime/subscriptions.rs`, `events.rs` (수정) | `DomainEvent::Git`·`GitJob`과 변환 |
| `crates/krill/src/commands/git.rs` (생성) | `krill git` 하위 명령 |
| 테스트 | `crates/krill-core/tests/git_status.rs`(수정), `git_history.rs`, `git_write.rs`, `git_pick.rs`, `git_forge.rs`, `crates/krill-daemon/tests/rpc/git.rs`(수정), `crates/krill/tests/cli/`(기존 패턴) |

core 테스트는 `git_status.rs`의 `Repo` 픽스처를 공용 모듈 `crates/krill-core/tests/support/repo.rs`로 옮겨 함께 쓴다. 여기에 `Repo::with_origin()`(로컬 bare 저장소를 `origin`으로)과 `Repo::commit_file(name, text, message) -> String`(해시 반환)을 더한다.

---

### Task 1: 프로토콜 타입, 오류 코드, 이벤트

**Files:**
- Modify: `crates/krill-protocol/src/git.rs`, `errors.rs`, `api.rs`
- Modify: `crates/krill-daemon/src/runtime/subscriptions.rs`, `crates/krill-daemon/src/events.rs`
- Test: `crates/krill-protocol/src/git.rs` 안 `#[cfg(test)]`

**Interfaces:**
- Produces (모두 `krill_protocol::git`, `Serialize`/`Deserialize`, 필드명 snake_case):
  - 상수: `GIT_LOG="git.log"`, `GIT_SHOW="git.show"`, `GIT_BRANCHES="git.branches"`, `GIT_STAGE="git.stage"`, `GIT_UNSTAGE="git.unstage"`, `GIT_COMMIT="git.commit"`, `GIT_PUSH="git.push"`, `GIT_CHECKOUT="git.checkout"`, `GIT_CHERRY_PICK="git.cherry_pick"`, `GIT_REVERT="git.revert"`, `GIT_SEQUENCE="git.sequence"`, `GIT_PR="git.pr"`, `GIT_PR_CREATE="git.pr_create"`, `GIT_JOB="git.job"`.
  - `GitStatus`에 `#[serde(default)] operation: Option<GitOperation>`, `#[serde(default)] conflicts: Vec<String>` 추가. `enum GitOperation { CherryPick, Revert, Merge, Rebase }`(snake_case).
  - `LogParams { path, rev: Option<String>, limit: Option<u32>, skip: Option<u32> }` → `LogResult { commits: Vec<GitCommit> }`. `GitCommit { hash, short, subject, author, time: i64 /* unix seconds */, parents: Vec<String> }`.
  - `ShowParams { path, commit }` → `GitShow { commit: GitCommit, body: String, patch: String, truncated: bool }`.
  - `GitBranches { current: Option<String>, local: Vec<LocalBranch>, remote: Vec<String> }`, `LocalBranch { name, upstream: Option<String>, ahead: u32, behind: u32, worktree: Option<String> }`. 파라미터는 기존 `GitStatusParams` 재사용.
  - `FilesParams { path, files: Vec<String>, request_id: Option<String> }` (stage·unstage).
  - `CommitParams { path, message, request_id }`, `PushParams { path, request_id }`, `PrCreateParams { path, title, body: String /* default "" */, base: Option<String>, draft: bool /* default false */, request_id }` → 모두 `JobStarted { job: u64 }`.
  - `CheckoutParams { path, branch, create: bool /* default false */, start: Option<String>, request_id }` → `CheckoutResult { branch, head }`.
  - `PickParams { path, commits: Vec<String>, request_id }` (cherry-pick·revert), `SequenceParams { path, action: SequenceAction, request_id }`, `enum SequenceAction { Continue, Skip, Abort }`.
  - `enum PickOutcome { Done { head: String }, Conflict { files: Vec<String>, current: Option<String> }, Aborted }`, `#[serde(tag = "kind", rename_all = "snake_case")]`.
  - `PullRequest { number: u64, url, state, title, draft: bool, base, head }`, `PrResult { pr: Option<PullRequest> }`.
  - `JobParams { path, job: u64 }` → `GitJob { job, root, kind: JobKind, running: bool, outcome: Option<JobOutcome> }`, `enum JobKind { Commit, Push, PrCreate }`, `enum JobOutcome { Commit { commit: GitCommit }, Push { remote, branch, old: Option<String>, new: String, created: bool }, PrCreate { pr: PullRequest }, Failed { code: String, message: String } }` (tag `kind`).
  - `krill_protocol::errors`: `GIT_BUSY`, `NOTHING_TO_COMMIT`, `BRANCH_NOT_PUSHED`, `OPERATION_IN_PROGRESS`, `GH_UNAVAILABLE`, `GH_AUTH`, `UNSUPPORTED_FORGE`.
  - `api::Event::GitChanged { root: String }` (`rename = "git_changed"`), `Event::GitJob { job: u64, root: String }` (`rename = "git_job"`).
  - `DomainEvent::Git { root: String }`, `DomainEvent::GitJob { job: u64, root: String }` 과 `events.rs` 변환.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn pick_outcome_wire_shape() {
    let conflict = PickOutcome::Conflict { files: vec!["a.txt".into()], current: Some("abc".into()) };
    assert_eq!(serde_json::to_value(&conflict).unwrap(),
        serde_json::json!({"kind":"conflict","files":["a.txt"],"current":"abc"}));
}

#[test]
fn old_status_without_operation_still_parses() {
    let status: GitStatus = serde_json::from_value(serde_json::json!({
        "root":"/r","branch":"main","ahead":0,"behind":0,"entries":[],"truncated":false})).unwrap();
    assert_eq!((status.operation, status.conflicts.len()), (None, 0));
}

#[test]
fn git_job_event_name() {
    let event = crate::api::Event::GitJob { job: 7, root: "/r".into() };
    assert_eq!(serde_json::to_value(&event).unwrap()["type"], "git_job");
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol git::` → 컴파일 오류(타입 없음).
- [ ] **Step 3: 위 Interfaces대로 타입·상수·이벤트 추가.** 새 메서드 14개를 `METHODS`에 넣는다. 기존 `GitStatus` 생성 코드(`core/git/status.rs`)는 새 필드를 기본값으로 채운다. 데몬의 기존 이벤트 순서 테스트가 깨지면 기대값만 고친다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol && cargo build -p krill-daemon` 통과.
- [ ] **Step 5: 커밋** — `feat(protocol): git 소스 컨트롤 RPC 타입과 이벤트 추가`

---

### Task 2: core 공통 기반, status 확장, 조회(log·show·branches)

**Files:**
- Modify: `crates/krill-core/src/git.rs`, `crates/krill-core/src/git/status.rs`
- Create: `crates/krill-core/src/git/history.rs`, `crates/krill-core/tests/support/repo.rs`, `crates/krill-core/tests/git_history.rs`
- Modify: `crates/krill-core/tests/git_status.rs` (픽스처를 support로 이동)

**Interfaces:**
- Consumes: Task 1 타입.
- Produces (`krill_core::git`):
  - `impl GitError { pub(crate) fn coded(code: &'static str, message: impl Into<String>) -> Self }`
  - `pub fn common_dir(path: &Path) -> Result<PathBuf, GitError>` — 잠금 키.
  - `pub(crate) fn worktree_root(path) -> Result<PathBuf, GitError>` (status.rs의 것을 공유로).
  - `pub fn operation(root: &Path) -> Result<Option<GitOperation>, GitError>` — `rev-parse --git-dir` 아래 `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `MERGE_HEAD`, `rebase-merge`, `rebase-apply` 존재로 판별.
  - `pub fn log(path: &Path, rev: Option<&str>, limit: u32, skip: u32) -> Result<Vec<GitCommit>, GitError>` — limit는 1..=200으로 자른다. HEAD가 없으면 빈 목록.
  - `pub fn show(path: &Path, commit: &str) -> Result<GitShow, GitError>`
  - `pub fn branches(path: &Path) -> Result<GitBranches, GitError>` — `for-each-ref`의 `%(upstream:short)`, `%(upstream:track)`, `%(worktreepath)`.
  - `pub(crate) fn verify_commit(root: &Path, rev: &str) -> Result<String, GitError>` — `rev-parse --verify --quiet --end-of-options <rev>^{commit}`, 전체 해시 반환. 실패 시 `git_failed` "unknown revision".

- [ ] **Step 1: 실패하는 테스트 작성** (`git_status.rs`, `git_history.rs`)

```rust
#[test] fn status_reports_cherry_pick_conflict() {
    // main: a.txt "base"; side branch changes a.txt "side"; main changes a.txt "main";
    // git cherry-pick side (fixture runs it, expects failure)
    let s = status(&repo.0).unwrap();
    assert_eq!(s.operation, Some(GitOperation::CherryPick));
    assert_eq!(s.conflicts, vec!["a.txt"]);
}
#[test] fn log_returns_newest_first_with_paging() {
    // three commits "one","two","three"
    let page = log(&repo.0, None, 2, 0).unwrap();
    assert_eq!(page.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["three", "two"]);
    assert_eq!(log(&repo.0, None, 2, 2).unwrap()[0].subject, "one");
    assert_eq!(page[0].parents.len(), 1);
}
#[test] fn log_of_unborn_branch_is_empty() { assert!(log(&Repo::new().0, None, 50, 0).unwrap().is_empty()); }
#[test] fn log_limit_is_capped_at_200() { /* 1 commit; log(.., 5000, 0) succeeds with 1 entry */ }
#[test] fn show_returns_message_body_and_patch() {
    // commit "subject\n\nbody line" adding b.txt "hi"
    let shown = show(&repo.0, &hash).unwrap();
    assert_eq!((shown.commit.subject.as_str(), shown.body.trim()), ("subject", "body line"));
    assert!(shown.patch.contains("+hi"));
}
#[test] fn show_rejects_option_like_commit() { assert!(show(&repo.0, "--output=/tmp/x").is_err()); }
#[test] fn branches_report_upstream_and_other_worktree() {
    // with_origin; push main with upstream; local commit → ahead 1; `git worktree add ../wt -b feat`
    let b = branches(&repo.0).unwrap();
    let main = b.local.iter().find(|x| x.name == "main").unwrap();
    assert_eq!((main.upstream.as_deref(), main.ahead), (Some("origin/main"), 1));
    assert!(b.local.iter().find(|x| x.name == "feat").unwrap().worktree.is_some());
    assert!(b.remote.contains(&"origin/main".to_owned()));
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_history --test git_status` → 컴파일 오류.
- [ ] **Step 3: 구현.** `command()`에 `GIT_EDITOR=true`, `GIT_SEQUENCE_EDITOR=true` 추가. `status()`가 `operation`과 `conflicts`(porcelain v2의 `u` 레코드 경로)를 채운다. log는 `--format=%H%x00%h%x00%s%x00%an%x00%ct%x00%P%x1e`, `-z` 없이 레코드 구분 `0x1e`로 나눈다. show의 패치는 기존 diff와 같은 stdout 상한(`run_bounded`)을 쓰고 넘치면 `truncated`.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `cargo clippy -p krill-core --all-targets -- -D warnings` 통과.
- [ ] **Step 5: 커밋** — `feat(core): git 진행 상태와 log·show·branches 조회 추가`

---

### Task 3: stage, unstage, commit, checkout

**Files:**
- Create: `crates/krill-core/src/git/write.rs`, `crates/krill-core/tests/git_write.rs`

**Interfaces:**
- Consumes: Task 2 `worktree_root`, `operation`, `verify_commit`, `GitError::coded`.
- Produces:
  - `pub fn stage(path: &Path, files: &[String]) -> Result<(), GitError>` — 각 파일을 기존 `relative_file`로 검사, `git add --literal-pathspecs -A -- <files>`(삭제 파일 포함).
  - `pub fn unstage(path: &Path, files: &[String]) -> Result<(), GitError>` — HEAD 있으면 `restore --staged`, 없으면 `rm --cached -r --quiet`.
  - `pub fn commit(path: &Path, message: &str, timeout: Duration) -> Result<GitCommit, GitError>` — 진행 중 작업(cherry-pick·revert·merge·rebase)이면 `operation_in_progress`, 스테이지 비었으면(`diff --cached --quiet` 종료 0, 단 HEAD 없는 저장소는 `ls-files` 비어 있음) `nothing_to_commit`, 빈 메시지면 `git_failed`. `git commit -F -`가 아니라 `-m <message>`로 넘긴다(stdin은 null 유지). 끝나면 `log(.., 1, 0)`의 첫 항목.
  - `pub fn checkout(path: &Path, branch: &str, create: bool, start: Option<&str>) -> Result<CheckoutResult, GitError>` — 진행 중 작업이면 `operation_in_progress`. `check-ref-format --branch`로 이름 검증(`-`로 시작하면 거부). create면 `switch -c <branch> [<start 검증 해시>]`, 아니면 `switch <branch>`.
- 모든 쓰기 함수는 `pub(crate)`가 아닌 `pub`이고, 데몬이 잠금을 잡은 뒤 부른다.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test] fn stage_handles_spaces_and_hangul() {
    repo.put("새 파일 1.txt", "x");
    stage(&repo.0, &["새 파일 1.txt".into()]).unwrap();
    assert_eq!(status(&repo.0).unwrap().entries[0].index, 'A');
}
#[test] fn stage_rejects_path_outside_worktree() { assert!(stage(&repo.0, &["../x".into()]).is_err()); }
#[test] fn unstage_in_unborn_repo() { /* new repo, put+stage a.txt, unstage → entry is untracked '?' */ }
#[test] fn commit_creates_commit_and_rejects_empty_stage() {
    let c = commit(&repo.0, "첫 커밋", Duration::from_secs(30)).unwrap();
    assert_eq!(c.subject, "첫 커밋");
    assert_eq!(commit(&repo.0, "again", Duration::from_secs(30)).unwrap_err().code(), NOTHING_TO_COMMIT);
}
#[test] fn commit_during_cherry_pick_is_refused() { /* conflict fixture from Task 2 → code OPERATION_IN_PROGRESS */ }
#[test] fn commit_hook_failure_is_reported() {
    // .git/hooks/pre-commit: echo "lint failed" >&2; exit 1  (unix only, #[cfg(unix)])
    let error = commit(..).unwrap_err();
    assert!(error.to_string().contains("lint failed"));
}
#[test] fn checkout_switches_and_creates() {
    checkout(&repo.0, "feat", true, None).unwrap();
    assert_eq!(current_branch(&repo.0).unwrap().as_deref(), Some("feat"));
    assert_eq!(checkout(&repo.0, "main", false, None).unwrap().branch, "main");
}
#[test] fn checkout_tracks_remote_branch() { /* with_origin; push branch "remote-only" then delete local; checkout → upstream origin/remote-only */ }
#[test] fn checkout_rejects_option_like_branch() { assert!(checkout(&repo.0, "-f", false, None).is_err()); }
```

`commit_hook_failure_is_reported`가 요구하는 동작: 훅 실패 시 `GitError` 메시지는 훅의 stderr 마지막 줄을 담는다(`from_output`이 `error:`/`fatal:` 줄이 없으면 마지막 줄을 쓰는 기존 규칙으로 충족).

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_write` → 컴파일 오류.
- [ ] **Step 3: 구현** (Interfaces 그대로).
- [ ] **Step 4: 통과 확인** — PASS, clippy 통과.
- [ ] **Step 5: 커밋** — `feat(core): git stage·commit·checkout 추가`

---

### Task 4: cherry-pick·revert·sequence와 push

**Files:**
- Create: `crates/krill-core/src/git/pick.rs`, `crates/krill-core/src/git/push.rs`, `crates/krill-core/tests/git_pick.rs`

**Interfaces:**
- Consumes: Task 2·3.
- Produces:
  - `pub enum PickKind { CherryPick, Revert }`
  - `pub fn pick(path: &Path, kind: PickKind, commits: &[String]) -> Result<PickOutcome, GitError>` — 진행 중 작업이면 `operation_in_progress`, 빈 목록이면 `git_failed`. 각 커밋을 `verify_commit`으로 해시로 바꾼 뒤 `cherry-pick <hashes>` 또는 `revert --no-edit <hashes>`. git이 실패하고 `operation()`이 진행 중을 보이면 `Conflict { files: status().conflicts, current }`(`current`는 `CHERRY_PICK_HEAD`/`REVERT_HEAD` 내용). 진행 중이 아니면 그 실패를 오류로.
  - `pub fn sequence(path: &Path, action: SequenceAction) -> Result<PickOutcome, GitError>` — 진행 중인 것이 cherry-pick·revert가 아니면 `operation_in_progress`가 아니라 `git_failed` "no cherry-pick or revert in progress"(merge·rebase 포함). `--continue`/`--skip`/`--abort`. abort 성공은 `Aborted`, 나머지는 pick과 같은 판정.
  - `pub fn push(path: &Path, timeout: Duration) -> Result<PushOutcome, GitError>` (`PushOutcome { remote, branch, old: Option<String>, new: String, created: bool }`, Task 1 `JobOutcome::Push` 필드와 같음) — detached면 `git_failed` "HEAD is detached". 진행 중 작업이면 `operation_in_progress`. upstream(`rev-parse --abbrev-ref @{upstream}`)이 있으면 `push --porcelain <remote> HEAD:<merge ref>`, 없으면 `push --porcelain --set-upstream origin <branch>`. porcelain의 `!` 줄은 `git_failed` "rejected: <사유>". `*` 줄은 `created`.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test] fn cherry_pick_clean_and_conflict_then_abort() {
    // side branch: commit c1 adds b.txt (clean), c2 edits a.txt (conflicts with main's edit)
    assert!(matches!(pick(&repo.0, PickKind::CherryPick, &[c1]).unwrap(), PickOutcome::Done { .. }));
    let PickOutcome::Conflict { files, current } = pick(&repo.0, PickKind::CherryPick, &[c2.clone()]).unwrap()
        else { panic!("expected conflict") };
    assert_eq!((files, current), (vec!["a.txt".to_owned()], Some(c2)));
    assert_eq!(pick(&repo.0, PickKind::CherryPick, &[c1]).unwrap_err().code(), OPERATION_IN_PROGRESS);
    assert_eq!(sequence(&repo.0, SequenceAction::Abort).unwrap(), PickOutcome::Aborted);
    assert_eq!(status(&repo.0).unwrap().operation, None);
}
#[test] fn conflict_resolved_then_continue() {
    // after conflict: put a.txt resolved, stage, sequence(Continue) → Done, log subject == c2 subject
}
#[test] fn revert_creates_revert_commit() { /* subject starts with "Revert \"" */ }
#[test] fn pick_rejects_option_like_commit() { assert!(pick(&repo.0, PickKind::Revert, &["--abort".into()]).is_err()); }
#[test] fn sequence_refuses_merge() { /* conflicting `git merge side` fixture → sequence(Continue) is Err, operation stays Merge */ }
#[test] fn push_sets_upstream_when_missing() {
    // with_origin; checkout -b feat; commit; push
    let out = push(&repo.0, Duration::from_secs(60)).unwrap();
    assert_eq!((out.remote.as_str(), out.branch.as_str(), out.created), ("origin", "feat", true));
    assert_eq!(branches(&repo.0).unwrap().local.iter().find(|b| b.name == "feat").unwrap().upstream.as_deref(), Some("origin/feat"));
}
#[test] fn push_reports_rejection() {
    // clone origin elsewhere, push a new commit to main from the clone; local main commits differently; push → Err containing "rejected"
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_pick` → 컴파일 오류.
- [ ] **Step 3: 구현** (Interfaces 그대로).
- [ ] **Step 4: 통과 확인** — PASS, clippy 통과.
- [ ] **Step 5: 커밋** — `feat(core): git cherry-pick·revert·push 추가`

---

### Task 5: GitHub PR 조회·생성

**Files:**
- Create: `crates/krill-core/src/git/forge.rs`, `crates/krill-core/tests/git_forge.rs`

**Interfaces:**
- Consumes: Task 2 `branches`/`current_branch`, `capture::run`.
- Produces:
  - `pub fn github_repo(url: &str) -> Option<String>` — `https://github.com/o/r(.git)`, `git@github.com:o/r(.git)`, `ssh://git@github.com/o/r(.git)`만 `Some("o/r")`.
  - `pub fn find_gh(path_env: Option<&OsStr>) -> Option<PathBuf>` — 주어진 PATH, 없으면 `PATH` 환경 변수, 그다음 `agent_cli::login_path()`에서 `gh`(Windows `gh.exe`)를 찾는다.
  - `pub fn pr_view(path: &Path, gh: &Path) -> Result<Option<PullRequest>, GitError>`
  - `pub fn pr_create(path: &Path, gh: &Path, title: &str, body: &str, base: Option<&str>, draft: bool, timeout: Duration) -> Result<PullRequest, GitError>`
  - 공통 판정(두 함수): 현재 브랜치 없음 → `git_failed`; upstream 없음 → `branch_not_pushed`(view는 `Ok(None)`); upstream remote URL이 GitHub 아님 → `unsupported_forge`; 생성만: 로컬이 upstream보다 앞섬 → `branch_not_pushed`, 진행 중 작업 → `operation_in_progress`. `gh` 실행은 `--repo <o/r>`를 붙이고, `GH_PROMPT_DISABLED=1`, `NO_COLOR=1`. `gh auth status` 실패 → `gh_auth`. view는 `gh pr view <head branch> --json number,url,state,title,isDraft,baseRefName,headRefName`, "no pull requests found"는 `Ok(None)`. create는 `gh pr create --head <branch> --title --body [--base] [--draft]` 뒤 같은 view로 결과를 읽는다.

- [ ] **Step 1: 실패하는 테스트 작성** (가짜 gh는 `#[cfg(unix)]` 셸 스크립트, 받은 인자를 파일에 남김)

```rust
#[test] fn github_repo_parses_common_urls() {
    for url in ["https://github.com/o/r.git", "git@github.com:o/r", "ssh://git@github.com/o/r.git"] {
        assert_eq!(github_repo(url).as_deref(), Some("o/r"));
    }
    assert_eq!(github_repo("https://gitlab.com/o/r.git"), None);
}
#[test] fn pr_view_none_without_upstream() { assert_eq!(pr_view(&repo.0, &fake_gh).unwrap(), None); }
#[test] fn pr_create_requires_pushed_branch() { /* upstream exists but local ahead → BRANCH_NOT_PUSHED */ }
#[test] fn pr_create_refuses_non_github_remote() { /* origin url set to https://gitlab.com/o/r.git → UNSUPPORTED_FORGE */ }
#[test] fn pr_create_passes_repo_and_head() {
    // origin bare repo, but remote url rewritten via `remote set-url --push`? Use `url.<bare>.insteadOf=https://github.com/o/r.git` config so push works and URL reads as GitHub.
    let pr = pr_create(&repo.0, &fake_gh, "제목", "본문", Some("main"), true, Duration::from_secs(10)).unwrap();
    assert_eq!(pr.number, 12);
    let args = fs::read_to_string(args_file).unwrap();
    assert!(args.contains("--repo o/r") && args.contains("--head feat") && args.contains("--draft"));
}
#[test] fn gh_auth_failure_maps_to_code() { /* fake gh: `auth status` exits 1 → GH_AUTH */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_forge` → 컴파일 오류.
- [ ] **Step 3: 구현.** 테스트의 `insteadOf` 설정으로 remote URL은 `https://github.com/o/r.git`로 읽히고 실제 push는 bare 저장소로 간다. URL은 `git remote get-url <remote>`(insteadOf 적용 전 값이 필요하므로 `config --get remote.<name>.url`)로 읽는다.
- [ ] **Step 4: 통과 확인** — PASS, clippy 통과.
- [ ] **Step 5: 커밋** — `feat(core): gh로 GitHub PR 조회·생성 추가`

---

### Task 6: 데몬 GitOps와 RPC

**Files:**
- Create: `crates/krill-daemon/src/git_ops.rs`
- Modify: `crates/krill-daemon/src/server.rs`(필드 `git_ops`), `crates/krill-daemon/src/server/methods.rs`(디스패치), `crates/krill-daemon/src/server/methods/git.rs`(핸들러), `crates/krill-daemon/src/lib.rs` 또는 `main.rs`(모듈 선언)
- Test: `crates/krill-daemon/tests/rpc/git.rs`

**Interfaces:**
- Consumes: Task 1 타입, Task 2~5 core 함수, `Runtime::publish_domain`.
- Produces (`crate::git_ops`):
  - `pub(crate) struct GitOps` — `new(runtime: &Arc<Runtime>) -> Self`.
  - `pub(crate) fn write<T: Serialize + DeserializeOwned>(&self, path: &Path, request_id: Option<&str>, op: impl FnOnce(&Path) -> Result<T, GitError>) -> Result<T, GitError>` — `common_dir`로 키를 구하고, 같은 키의 캐시에 `request_id`가 있으면 저장한 결과(성공·실패 모두)를 돌려준다. 잠금이 잡혀 있으면 `git_busy`. 성공하면 `DomainEvent::Git { root }`.
  - `pub(crate) fn start_job(&self, path: &Path, request_id: Option<&str>, kind: JobKind, op: impl FnOnce(&Path) -> Result<JobOutcome, GitError> + Send + 'static) -> Result<u64, GitError>` — 잠금을 잡고 스레드에서 실행, 끝나면 잠금 해제 후 `DomainEvent::GitJob { job, root }`와 `DomainEvent::Git { root }`. 같은 `request_id`면 기존 job 번호를 돌려준다. 실패는 `JobOutcome::Failed { code, message }`.
  - `pub(crate) fn job(&self, job: u64) -> Option<GitJob>` — 최근 16개.
- RPC 매핑: 조회(log·show·branches·pr)는 잠금 없이 core 직접 호출. stage·unstage·checkout·cherry_pick·revert·sequence는 `write`. commit·push·pr_create는 `start_job`, 응답 `JobStarted`. commit의 `nothing_to_commit`·`operation_in_progress`는 job을 만들기 전에 동기 검사해 바로 오류로 돌려준다. `git.job`은 없는 번호면 `not_found`. gh 탐색은 `find_gh(None)`, 없으면 `gh_unavailable`. 오류는 기존 `git_error`를 확장해 코드 문자열을 메시지로.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/rpc/git.rs`, 기존 `Daemon`·`Client` 헬퍼)

```rust
#[test] fn stage_commit_job_and_events() {
    // repo with a.txt untracked
    client.call("git.stage", json!({"path": repo, "files": ["a.txt"]}));
    assert_eq!(client.event(events)["type"], "git_changed");
    let job = client.call("git.commit", json!({"path": repo, "message": "msg"}))["job"].as_u64().unwrap();
    wait_for(&mut client, events, json!({"type":"git_job","job":job,"root":root}));
    let result = client.call("git.job", json!({"path": repo, "job": job}));
    assert_eq!((result["running"].as_bool(), result["outcome"]["kind"].as_str()), (Some(false), Some("commit")));
}
#[test] fn retried_request_returns_cached_result() {
    let params = json!({"path": repo, "commits": [c1], "request_id": "r1"});
    let first = client.call("git.cherry_pick", params.clone());
    let second = client.call("git.cherry_pick", params);
    assert_eq!(first, second);
    assert_eq!(client.call("git.log", json!({"path": repo}))["commits"].as_array().unwrap().len(), commits_before + 1);
}
#[test] fn second_write_while_job_runs_is_busy() {
    // .git/hooks/pre-commit sleeps 3s (unix); start commit job, then git.stage → error message "git_busy"
}
#[test] fn commit_with_empty_stage_fails_immediately() { /* error message "nothing_to_commit", no job */ }
#[test] fn pr_without_gh_is_unavailable() { /* daemon started with PATH lacking gh, KRILL test knob none needed → git.pr_create error "gh_unavailable" */ }
```

`pr_without_gh_is_unavailable`가 로그인 셸 경로에서 실제 gh를 찾지 않도록, `find_gh`는 환경 변수 `KRILL_GH`(테스트·사용자 지정 경로, 빈 문자열이면 "없음")를 먼저 본다. 테스트는 `KRILL_GH=`로 데몬을 띄운다.

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc git::` → method_not_found 등으로 실패.
- [ ] **Step 3: 구현** (Interfaces 그대로). `methods.rs`의 `call`이 80줄을 넘지 않도록 git 메서드는 `methods/git.rs`의 `call(server, method, params)` 하나로 넘긴다.
- [ ] **Step 4: 통과 확인** — PASS, `cargo clippy -p krill-daemon --all-targets -- -D warnings` 통과.
- [ ] **Step 5: 커밋** — `feat(daemon): git 쓰기 잠금·재전송·작업 실행 RPC 추가`

---

### Task 7: `krill git` CLI

**Files:**
- Create: `crates/krill/src/commands/git.rs`
- Modify: `crates/krill/src/commands.rs`(하위 명령 등록)
- Test: `crates/krill/tests/cli/` 기존 패턴의 git 시나리오

**Interfaces:**
- Consumes: Task 1 타입, Task 6 RPC.
- Produces: 설계 문서 "CLI" 절의 하위 명령 그대로. `--path`(기본 현재 디렉터리, 절대 경로로 바꿔 보냄), 전역 `--json`.
  - 작업형(commit·push·pr create): `events.subscribe` 후 RPC 호출, `git_job` 이벤트의 job이 같으면 `git.job`으로 결과를 읽어 출력. 실패 outcome이면 종료 코드 1.
  - 쓰기 명령은 `request_id`를 보내지 않는다(로컬 CLI는 재전송이 없음).
  - 출력 문구(한국어): status는 `브랜치 <name> · ↑ahead ↓behind` 다음 `<index><worktree> <path>` 줄, 진행 중이면 `cherry-pick 진행 중 · 충돌 N개 (krill git continue|skip|abort)`. commit `커밋했습니다 <short> <subject>`, push `<remote>/<branch>에 올렸습니다 (<old short>..<new short>)`, 새 브랜치면 `(새 브랜치)`. pick 충돌 `충돌: <files> — 해결 뒤 stage하고 krill git continue`. pr 없음 `이 브랜치에는 PR이 없습니다`. log는 `<short>  <상대 시간>  <author>  <subject>`.

- [ ] **Step 1: 실패하는 테스트 작성** — 임시 저장소에서 `krill git stage a.txt`, `krill git commit -m 메시지`, `krill git log -n 1` 출력에 `메시지` 포함; `krill git commit -m x`(빈 stage) 종료 코드 1과 `nothing_to_commit` 대응 문구; `krill --json git status`가 `GitStatus` JSON으로 파싱됨.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli git` → 실패.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인** — PASS, clippy 통과.
- [ ] **Step 5: 커밋** — `feat(cli): krill git 하위 명령 추가`

---

### Task 8: 전체 검사, 실사용 확인, GUI 세션 인계

**Files:**
- Modify: 필요 시 `docs/superpowers/specs/2026-12-10-krill-git-source-control-design.md`(구현 중 바뀐 결정만)

- [ ] **Step 1:** `scripts/check-rust.sh` 전체 통과.
- [ ] **Step 2:** 설치 빌드(`scripts/install.sh`)로 바꾼 뒤 이 저장소의 임시 worktree에서 `krill git status`, `log`, `branches`, `pr`(현재 브랜치) 실행. 쓰기는 임시 저장소에서만 확인한다.
- [ ] **Step 3:** 푸시 뒤 CI(macOS·Windows) 통과 확인. Windows에서 `gh` 테스트는 `#[cfg(unix)]`로 빠지므로 `github_repo` 파싱과 `find_gh`의 `KRILL_GH` 경로만 돈다.
- [ ] **Step 4:** GUI 담당 세션에 메서드·이벤트 목록과 "진행 중 작업 허용 표"를 보낸다.
- [ ] **Step 5: 커밋**(문서가 바뀐 경우만) — `docs(specs): git 소스 컨트롤 설계를 구현 결과에 맞춤`
