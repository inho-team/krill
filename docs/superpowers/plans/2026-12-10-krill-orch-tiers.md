# krill orchestration 등급 슬롯·계약 울타리·넘겨받기·위임 사슬 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표:** 설계 문서의 네 기능을 데몬, 프로토콜, CLI, 스킬에 넣는다.
- 등급 슬롯
- 계약 울타리(데몬 검사)
- 반복 막힘 넘겨받기와 takeover
- 위임 사슬(decision)

**구조:**
- 와이어 타입과 작업 종류 표는 `krill-protocol`에 둔다. 프런트엔드도 써야 하기 때문이다.
- 울타리 판정, 실패·넘겨받기 판정, 결정 상태 전이, 마이그레이션은 `krill-core`의 `orch/` 아래 새 모듈에 둔다.
- 검사 실행(자식 프로세스, 시간 제한, 출력 상한, 동시 제한)은 `krill-daemon`의 새 `orch/verify` 모듈이 맡는다. 데몬은 `worker_done`을 받을 때만 검사 스레드를 띄운다.
- 슬롯 해석과 argv 조립은 CLI가 `worker-start` 때 `config.toml`을 읽어서 한다.

**기술 스택:** Rust 1.96.1, rusqlite(bundled SQLite), serde/serde_json, toml, `ignore` 0.4.35(override 매처, 이미 의존). 새 외부 의존성은 없다. 푸시 게이트웨이는 TypeScript(Cloudflare Worker)다.

**설계:** [docs/superpowers/specs/2026-12-10-krill-orch-tiers-design.md](../specs/2026-12-10-krill-orch-tiers-design.md). 실행자는 이 계획과 설계를 함께 읽는다.

## 전역 제약

- 계층: protocol ← core ← daemon / client ← frontend. 프런트엔드(`krill`)는 `krill-core`를 쓸 수 없다. `architecture.toml`은 바꾸지 않는다.
- lint: `unwrap`·`expect`·`panic!`·인덱스 접근·`println!`은 배포 코드에서 쓰지 않는다. `#[allow]` 대신 `#[expect(..., reason)]`를 쓴다. 함수는 80줄·인자 6개·인지 복잡도 15 이하로 둔다. `mod.rs`는 쓰지 않는다.
- 주석과 문서 주석은 영어로 쓰고, 사용자에게 보이는 CLI 오류 문자열은 한국어로 쓴다(기존 관례).
- 상주 루프는 두지 않는다. 검사 스레드는 대기열이 비면 끝난다. 설정은 `worker-start` 때(CLI)와 검사 시작 때(데몬, `max_parallel_checks` 한 키)만 읽고 캐시하지 않는다.
- 수치(설계 그대로):
  - `handover_after` 기본 2
  - `FAILURE_LIMIT` 3(절대 상한, 실패한 dispatch 수)
  - 명령당 600초, `verify_timeout` 기본 1800초·최대 3600초
  - SIGTERM 뒤 5초 지나 SIGKILL
  - 출력은 명령당 끝 65 536바이트, 메시지에는 끝 16 384바이트
  - `max_parallel_checks` 기본 2
  - 결정 항목 1–20개, 항목당 선택지 0–6개
- 작업 종류(고정): `boilerplate`=1, `test`=1, `ui`=2, `logic`=3, `bugfix`=3.
- 시험 파일 패턴: `tests/`, `__tests__/`, `*_test.*`, `*.test.*`, `*_spec.*`, `test_*.py`.
- 패키지 파일 패턴: `Cargo.toml`, `*.lock`, `*-lock.json`, `*-lock.yaml`, `*.lockb`, `package.json`, `pubspec.yaml`, `go.mod`, `go.sum`, `pyproject.toml`, `requirements*.txt`, `Gemfile*`, `Podfile*`, `build.gradle*`.
- 울타리 task에서는 `krill.toml` 자체가 항상 금지 경로다.
- 완료 기준 명령은 코디네이터가 준 것이나 `krill.toml [orch] done_cmds` 스냅샷만 쓴다. 워커 터미널에서 온 울타리 변경은 `fence_forbidden`으로 거부한다.
- 새 오류 코드:
  - `fence_requires_worktree`, `contract_dirty`, `handover_required`, `promote_unavailable`
  - `decision_open`, `decision_closed`, `decision_forbidden`, `fence_forbidden`
- 커밋 메시지 형식: `영역(범위): 한국어 요약`과 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 각 커밋 전에 해당 크레이트 시험을 돌린다. 마지막 작업에서 `scripts/check-rust.sh`와 `cargo build --release`를 돌린다.
- **설계에서 바꾼 점 하나:** 설계는 "CLI가 `krill.toml [orch]`를 읽어 스냅샷한다"고 적었다. 프런트엔드는 git·worktree 도우미(core)를 쓸 수 없으므로, 데몬이 task를 만드는 트랜잭션에서 코디네이터 터미널 cwd의 저장소 루트 `krill.toml`을 읽어 스냅샷한다. 보장은 같다(코디네이터 쪽 값, 생성 시점 고정). Task 13에서 설계 문서의 해당 줄을 고친다.
- **마이그레이션 번호:** 지금 마지막은 8(`WIKI_SCHEMA`)이고, 봇 메모리 브랜치(`feat/bot-memory`)도 9를 계획에 잡아 두었다. main에 먼저 들어가는 브랜치가 9를 쓰고, 나중 브랜치는 main에 넣기 직전에 `origin/main`을 병합해 다음 빈 번호로 바꾼다(메인 세션 규칙). 아래에서는 `N`으로 적는다. 시험은 번호를 하드코딩하지 않는다. `MIGRATIONS`의 마지막 버전을 기준으로 이 마이그레이션 직전 상태와 적용 뒤 상태를 확인한다.
- **실행 방식(메인 세션 결정):** 작업 묶음마다 Codex 워커가 구현하고, 설계 세션이 작업마다 리뷰한 뒤 마지막에 브랜치 전체를 리뷰한다. 사용자 최종 승인 전에는 시작하지 않는다.

## 검토 초점

1. **워커가 검사 중에 계속 파일을 고치는 경우:** 검사는 `verifying`으로 바뀐 순간의 상태가 아니라 실행 시점의 worktree를 본다. 검사 중 워커의 새 `worker_done`은 거부되고, 돌려보내기 note는 검사가 끝난 뒤에만 간다. 시험: Task 9 `second_worker_done_while_verifying_is_rejected`.
2. **`base_commit`이 워커 브랜치에서 사라진 경우**(워커가 rebase나 reset을 한 경우): `git diff <base>`가 실패한다. 검사는 이를 `check_key = "base"` 실패로 기록하고 그대로 실패 처리하며, 데몬 오류로 끝나지 않는다. 시험: Task 4 `missing_base_is_a_check_failure`.
3. **완료 기준 명령이 자식 프로세스를 남기고 끝나는 경우**(예: 백그라운드 서버): 시간 제한 때 프로세스 그룹 전체를 종료해야 한다. 시험: Task 8 `timeout_kills_the_process_group`.
4. **데몬 재시작 직후 같은 dispatch를 두 번 검사하는 경우:** 복원 때 `verify_started_at`을 비우고 한 번만 claim한다. 시험: Task 9 `restart_requeues_verifying_once`.
5. **사용자 답이 GUI와 CLI에서 동시에 오는 경우:** 먼저 온 답만 반영하고 나중 답은 `decision_closed`로 거부한다(receipt가 다른 경우). 시험: Task 11 `second_different_answer_is_closed`.

---

### Task 1: 와이어 타입·작업 종류·오류 코드

**Files:**
- Modify: `crates/krill-protocol/src/orch.rs` (새 상수, 구조체, enum)
- Modify: `crates/krill-protocol/src/errors.rs` (오류 코드 8개)
- Test: `crates/krill-protocol/src/orch.rs` `#[cfg(test)]`

**Interfaces:**
- Produces:
  - `pub enum TaskKind { Boilerplate, Test, Ui, Logic, Bugfix }`: `Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord`, serde snake_case, `pub const fn grade(self) -> u8`, `pub const fn as_str(self) -> &'static str`, `impl FromStr`
  - `pub struct Fence { pub allow: Vec<String>, pub deny: Vec<String>, pub done_cmds: Vec<String>, pub verify_timeout_secs: Option<u32> }`: `#[serde(default)]`, `pub fn is_active(&self) -> bool`(allow나 done_cmds가 비지 않음)
  - `pub struct FenceSnapshot { pub fence: Fence, pub protected: Vec<String>, pub test_patterns: Vec<String>, pub package_patterns: Vec<String> }`: task에 저장하는 형태(krill.toml 값 포함)
  - `pub enum EscalationReason { FenceViolation, RepeatedFailure, Blocked, QuestionUnanswerable }`: snake_case
  - `pub struct DecisionOption { pub key: String, pub label: String, pub tradeoff: Option<String> }`
  - `pub struct DecisionItem { pub question: String, pub context: Option<String>, pub options: Vec<DecisionOption>, pub recommended: Option<String>, pub tasks: Vec<i64>, pub question_seq: Option<i64> }`
  - `pub struct DecisionDraft { pub title: String, pub items: Vec<DecisionItem> }`
  - `pub enum DecisionPick { Choice { item: u32, key: String }, Text { item: u32, text: String } }`: serde tag `"type"`
  - `TaskCreate`에 `kind: Option<TaskKind>`, `fence: Option<Fence>` 추가(`#[serde(default)]`)
  - `WorkerPrepare`에 `kind: Option<TaskKind>`, `slot: Option<String>`, `slot_index: Option<u32>`, `promote: bool`, `fence: Option<Fence>` 추가(`#[serde(default, skip_serializing_if)]`. 기존 receipt 해시가 바뀌지 않게, 기본값이면 직렬화하지 않는다)
  - `PreparedWorker`에 `base_commit: Option<String>`, `skipped_uncommitted: Vec<PathBuf>`, `skipped_total: u32`, `fenced: bool` 추가
  - `Send`에 `reason: Option<EscalationReason>` 추가
  - `MessageType::Decision`(`"decision"`) 추가
  - 새 요청 타입:
    - `RunContract { key, run_id: Option<i64>, add: Vec<String>, remove: Vec<String> }`
    - `TaskTakeover { key, task_id: i64, workdir: Option<PathBuf>, env: Vec<(String, String)> }`
    - `Decide { key, draft: Option<DecisionDraft>, append_to: Option<i64>, cancel: Option<i64> }`
    - `DecisionAnswer { key: Option<RequestKey>, request_id: String, id: i64, recommended: bool, picks: Vec<DecisionPick> }`(GUI 호출은 caller가 없으므로 key가 Option)
    - `DecisionList { caller: Caller, run_id: Option<i64>, include_closed: bool }`
  - 상수: `RUN_CONTRACT = "orch.run_contract"`, `TASK_TAKEOVER = "orch.task_takeover"`, `DECIDE = "orch.decide"`, `DECISION_ANSWER = "orch.decision_answer"`, `DECISION_LIST = "orch.decision_list"`
  - `errors.rs`: 전역 제약의 8개 코드를 `pub const`로 둔다.

- [ ] **Step 1: 실패하는 시험 작성**

```rust
#[test]
fn task_kind_grades_are_fixed() {
    assert_eq!(TaskKind::Boilerplate.grade(), 1);
    assert_eq!(TaskKind::Test.grade(), 1);
    assert_eq!(TaskKind::Ui.grade(), 2);
    assert_eq!(TaskKind::Logic.grade(), 3);
    assert_eq!(TaskKind::Bugfix.grade(), 3);
    assert!("dto".parse::<TaskKind>().is_err());
}

#[test]
fn worker_prepare_without_tier_fields_serializes_as_before() {
    // 기존 receipt 해시 호환: 새 필드가 기본값이면 JSON에 없다.
    let v = serde_json::to_value(sample_prepare()).unwrap();
    for field in ["kind", "slot", "slot_index", "promote", "fence"] {
        assert!(v.get(field).is_none(), "{field}");
    }
}

#[test]
fn fence_is_active_only_with_allow_or_commands() {
    assert!(!Fence::default().is_active());
    assert!(!Fence { deny: vec!["a".into()], ..Fence::default() }.is_active());
    assert!(Fence { allow: vec!["src/**".into()], ..Fence::default() }.is_active());
    assert!(Fence { done_cmds: vec!["cargo test".into()], ..Fence::default() }.is_active());
}
```

- [ ] **Step 2: 실행해서 실패 확인**: `cargo test -p krill-protocol orch` → 컴파일 오류(타입 없음)
- [ ] **Step 3: Interfaces의 타입과 상수 구현.** 기존 `MessageType` 패턴을 따라 `as_str`을 둔다.
- [ ] **Step 4: 통과 확인**: `cargo test -p krill-protocol` PASS
- [ ] **Step 5: 커밋** `feat(protocol): orchestration 등급·울타리·결정 와이어 타입`

---

### Task 2: 마이그레이션 N, 저장 필드

**Files:**
- Modify: `crates/krill-core/src/store/migrations.rs` (`(N, ORCH_TIERS_SCHEMA)`)
- Test: 같은 파일 `#[cfg(test)]`(기존 버전 업그레이드 시험 패턴)

**Interfaces:**
- Produces(스키마):
  - `tasks`는 다시 만든다(CHECK에 `waiting_user` 추가). 위키 마이그레이션의 `inbox_new` 방식(새 테이블 → 복사 → 교체, AUTOINCREMENT 상한 이월)을 따른다. 기존 열 전부와 `kind TEXT`, `fence TEXT CHECK (fence IS NULL OR json_valid(fence))`, `resume_status TEXT`를 둔다. `PRAGMA foreign_keys`는 마이그레이션 동안 기존 방식대로 다룬다.
  - `runs`: `ALTER TABLE ADD contract TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(contract))`
  - `dispatches` ALTER ADD:
    - `kind TEXT`, `slot TEXT`, `slot_index INTEGER`
    - `mode TEXT NOT NULL DEFAULT 'worker' CHECK (mode IN ('worker','takeover'))`
    - `base_commit TEXT`, `workdir TEXT`, `env TEXT`(JSON 쌍 배열)
    - `bounce_count INTEGER NOT NULL DEFAULT 0`, `verify_started_at INTEGER`, `pending_report TEXT`(JSON subject·body)
    - `promoted INTEGER NOT NULL DEFAULT 0`
  - `dispatch_checks(id PK, dispatch_id REFERENCES dispatches(id), round INTEGER, check_key TEXT, ok INTEGER, warning INTEGER, exit_code INTEGER, duration_ms INTEGER, output_tail TEXT, created_at INTEGER)`, 인덱스 `(dispatch_id, id)`
  - `decisions(id PK, run_id REFERENCES runs(id), status TEXT CHECK (status IN ('open','answered','cancelled')), title TEXT, items TEXT json, answers TEXT json DEFAULT '{}', inbox_id INTEGER, message_seq INTEGER, created_at, updated_at)`, 부분 유일 인덱스 `ON decisions(run_id) WHERE status = 'open'`(run당 열린 묶음 하나를 DB가 보장)
  - `decision_tasks(decision_id, task_id, item_index, PRIMARY KEY(decision_id, task_id, item_index))`
  - `inbox`는 다시 만든다. kind CHECK에 `decision`을 넣고 `decision_id INTEGER` 열을 더한다.

- [ ] **Step 1: 실패하는 시험**: `migrates_to_orch_tiers_from_previous_version`. 이 마이그레이션 직전 버전 DB(`MIGRATIONS`에서 이 항목 앞까지만 적용)에 task·dispatch·inbox 행을 넣고 `apply`를 부른 뒤 다음을 확인한다.
  - 행이 그대로 남는다.
  - `user_version`이 `MIGRATIONS`의 마지막 버전과 같다(숫자를 하드코딩하지 않음).
  - `INSERT ... status='waiting_user'`가 성공한다.
  - 같은 run에 open decision을 두 번 넣으면 UNIQUE 위반이다.
  - inbox `kind='decision'` INSERT가 성공한다.
  - 기존 inbox id 상한이 이월된다(다음 id > 기존 최대).
- [ ] **Step 2: 실패 확인**: `cargo test -p krill-core migrations` FAIL
- [ ] **Step 3: `ORCH_TIERS_SCHEMA` 작성**
- [ ] **Step 4: 통과 확인**: `cargo test -p krill-core` PASS(기존 시험 포함)
- [ ] **Step 5: 커밋** `feat(core): orchestration 등급·울타리·결정 스키마 마이그레이션`

---

### Task 3: 울타리 판정 (패턴·diff 분류)

**Files:**
- Create: `crates/krill-core/src/orch/fence.rs`
- Modify: `crates/krill-core/src/orch.rs` (`pub mod fence;`)
- Test: `fence.rs` `#[cfg(test)]`

**Interfaces:**
- Consumes: `krill_protocol::orch::{Fence, FenceSnapshot}`
- Produces:
  - `pub const TEST_PATTERNS: &[&str]`, `pub const PACKAGE_PATTERNS: &[&str]`(전역 제약 값)
  - `pub enum ChangeKind { Added, Modified, Deleted }`
  - `pub struct Change { pub path: String, pub kind: ChangeKind }`(worktree 루트 기준 `/` 구분 경로)
  - `pub struct Rules`: 컴파일된 매처. `pub fn compile(snapshot: &FenceSnapshot, contract: &[String]) -> Result<Rules, StoreError>`. 잘못된 glob은 `invalid`(INVALID_PARAMS)다.
  - `pub enum Violation { Path { path: String }, TestDeleted { path: String }, Package { path: String } }`, `pub fn check_key(&self) -> String`: `path:<path>`, `tests`, `packages`
  - `pub fn classify(rules: &Rules, changes: &[Change], skip_paths: bool) -> Vec<Violation>`: `skip_paths=true`이면 takeover다. Path 위반은 내지 않는다.
- 판정 규칙: 금지 = contract ∪ protected ∪ deny ∪ `krill.toml`이고, 금지가 허용보다 우선한다. allow가 비면 경로 제한이 없다. 매처는 `ignore::overrides::OverrideBuilder`를 worktree 루트 기준으로 쓴다(gitignore 문법). 시험·패키지 패턴은 고정 목록에 snapshot의 추가 목록을 더한다.

- [ ] **Step 1: 실패하는 시험**

```rust
#[test]
fn lock_and_clock_sources_are_not_packages() {
    let r = rules(&[], &[]);
    let v = classify(&r, &[modified("crates/krill-daemon/src/lock.rs"),
                           modified("crates/krill-daemon/src/bots/clock.rs")], false);
    assert!(v.is_empty(), "{v:?}");
}

#[test]
fn package_manifests_and_locks_are_caught() {
    let r = rules(&[], &[]);
    for p in ["Cargo.lock", "app/pubspec.lock", "web/package-lock.json", "pnpm-lock.yaml",
              "bun.lockb", "crates/x/Cargo.toml", "requirements-dev.txt"] {
        assert_eq!(classify(&r, &[modified(p)], false).len(), 1, "{p}");
    }
}

#[test]
fn deny_beats_allow_and_krill_toml_is_always_denied() {
    let r = rules(&["src/**"], &["src/api.rs"]);
    assert_eq!(classify(&r, &[modified("src/api.rs")], false)[0].check_key(), "path:src/api.rs");
    assert_eq!(classify(&r, &[modified("krill.toml")], false)[0].check_key(), "path:krill.toml");
    assert!(classify(&r, &[modified("src/ui.rs")], false).is_empty());
}

#[test]
fn deleted_test_files_are_violations_but_edits_are_not() {
    let r = rules(&[], &[]);
    assert_eq!(classify(&r, &[deleted("tests/rpc.rs")], false)[0].check_key(), "tests");
    assert!(classify(&r, &[modified("tests/rpc.rs")], false).is_empty());
}

#[test]
fn takeover_skips_path_rules_only() {
    let r = rules(&["src/**"], &[]);
    let v = classify(&r, &[modified("docs/a.md"), deleted("src/a_test.rs")], true);
    assert_eq!(v.iter().map(Violation::check_key).collect::<Vec<_>>(), ["tests"]);
}
```

- [ ] **Step 2: 실패 확인**: `cargo test -p krill-core orch::fence` FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(core): 울타리 경로·시험·패키지 판정`

---

### Task 4: git 변경 목록과 HEAD

**Files:**
- Modify: `crates/krill-core/src/git.rs`
- Test: `crates/krill-core/src/git.rs` 시험 모듈(임시 저장소를 만드는 기존 도우미가 있으면 쓴다)

**Interfaces:**
- Produces:
  - `pub fn head(root: &Path) -> Result<String, GitError>`(`rev-parse HEAD`)
  - `pub fn changes_since(root: &Path, base: &str) -> Result<Vec<fence::Change>, GitError>`: 다음 셋의 합집합이다. 같은 경로면 마지막 상태를 쓴다.
    - `git diff --name-status --no-renames -z <base>`(커밋된 변경과 작업 트리 변경)
    - `git ls-files --others --exclude-standard -z`(추적 안 됨 → Added)
    - 이름 바꾸기는 `--no-renames`로 삭제와 추가가 된다.
  - `pub fn dirty_paths(root: &Path) -> Result<Vec<String>, GitError>`(`status --porcelain -z`의 경로)
- 시간 제한은 기존 `TIMEOUT`(30초)을 따른다.

- [ ] **Step 1: 실패하는 시험**
  - `changes_include_committed_unstaged_and_untracked`: base 커밋 뒤 커밋 1개(a 수정), 미커밋 수정(b), 새 파일(c), 삭제(d)를 만들면 네 가지가 모두 나온다.
  - `missing_base_is_a_check_failure`: 없는 base를 주면 `Err`가 나고 패닉하지 않는다.
- [ ] **Step 2: 실패 확인**: `cargo test -p krill-core git::` FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(core): base 대비 변경 목록과 HEAD 조회`

---

### Task 5: task·run 저장 확장과 krill.toml 스냅샷

**Files:**
- Modify: `crates/krill-core/src/orch/tasks.rs` (`TaskStatus::WaitingUser`, `kind`, `fence`, `resume_status`)
- Modify: `crates/krill-core/src/orch/runs.rs` (`contract` 읽기·쓰기)
- Create: `crates/krill-core/src/orch/repo_rules.rs` (`krill.toml [orch]` 읽기)
- Modify: `crates/krill-core/src/worktree/setup.rs` (같은 파일을 읽는 도우미를 공유하도록 정리할 때만)
- Test: 각 파일 `#[cfg(test)]`

**Interfaces:**
- Produces:
  - `Task`에 `kind: Option<TaskKind>`, `fence: Option<FenceSnapshot>`, `resume_status: Option<TaskStatus>` 필드 추가. `NewTask`에 `kind`, `fence: Option<&FenceSnapshot>` 추가.
  - `pub fn tasks::set_fence(tx, id, kind: Option<TaskKind>, fence: Option<&FenceSnapshot>, now) -> Result<Task, StoreError>`: ready·pending인 task만 바꿀 수 있다.
  - `pub fn runs::contract(tx, run_id) -> Result<Vec<String>, StoreError>`, `pub fn runs::edit_contract(tx, run_id, add: &[String], remove: &[String], now) -> Result<Vec<String>, StoreError>`(중복 제거, 순서 유지)
  - `pub struct RepoRules { pub protected: Vec<String>, pub done_cmds: Vec<String>, pub test_patterns: Vec<String>, pub package_patterns: Vec<String> }`, `pub fn repo_rules::read(repo_root: &Path) -> io::Result<RepoRules>`: 파일이나 `[orch]`가 없으면 기본값을 돌려준다. 잘못된 값은 키 이름을 담은 `InvalidData` 오류다.
  - `pub fn repo_rules::snapshot(fence: &Fence, rules: &RepoRules) -> FenceSnapshot`: fence에 `done_cmds`가 없고 `allow`가 있으면 `rules.done_cmds`를 채운다.
- `tasks::update`의 수동 전이는 그대로다. `waiting_user`로의 전이는 Task 7의 `decisions`만 한다(`set_status`를 쓴다).

- [ ] **Step 1: 실패하는 시험**
  - `fence_snapshot_survives_repo_file_changes`: 임시 저장소 `krill.toml`에 `done_cmds=["make check"]`, `protected=["schema/**"]`를 두고 스냅샷으로 task를 만든다. 그 뒤 파일을 `done_cmds=["true"]`로 고쳐도 `tasks::get`의 fence는 `make check`이고 protected는 `schema/**`다.
  - `repo_defaults_fill_commands_only_when_allow_is_set`
  - `contract_edit_dedupes_and_removes`
  - `waiting_user_round_trips`
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**: `cargo test -p krill-core orch::` PASS
- [ ] **Step 5: 커밋** `feat(core): task 종류·울타리 스냅샷과 run 계약 경로`

---

### Task 6: dispatch 수명주기 — 검사·돌려보내기·넘겨받기·승격·takeover

**Files:**
- Modify: `crates/krill-core/src/orch/dispatches.rs`
- Create: `crates/krill-core/src/orch/handover.rs` (횟수와 판정)
- Create: `crates/krill-core/src/orch/escalation.rs` (자동 escalation 본문·payload)
- Test: 각 파일 `#[cfg(test)]`

**Interfaces:**
- Consumes: Task 3 `Violation`, Task 5 `Task.fence`
- Produces:
  - `NewDispatch`에 `kind: Option<TaskKind>`, `slot: Option<&str>`, `slot_index: Option<u32>`, `promote: bool`, `mode: Mode` 추가. `pub enum Mode { Worker, Takeover }`
  - `Dispatch`에 같은 필드와 `base_commit`, `workdir: Option<PathBuf>`, `env: Vec<(String,String)>`, `bounce_count: u32`, `promoted: bool` 추가. 상태 문자열에 `verifying`·`handover`를 추가한다.
  - `pub fn bind_worker(tx, id, worker, worktree, &Placement, now)`: 기존 인자에 `pub struct Placement<'a> { pub workdir: &'a Path, pub base_commit: Option<&'a str>, pub env: &'a [(String,String)] }`를 더한다. env에서 `KRILL_TERMINAL_ID`를 뺀 뒤 저장한다.
  - `pub fn begin_verify(tx, id, report: &WorkerReport, now) -> Result<Dispatch, StoreError>`: `dispatched` → `verifying`. `pending_report`를 저장하고 메시지는 아직 보내지 않는다. 이미 `verifying`이면 `invalid("dispatch {id} is being verified")`다.
  - `pub fn claim_verify(tx, now) -> Result<Option<Dispatch>, StoreError>`: `verifying`이면서 `verify_started_at IS NULL`인 가장 오래된 행을 claim한다.
  - `pub fn clear_verify_claims(tx) -> Result<u64, StoreError>`: 데몬 복원 때 쓴다.
  - `pub fn record_check(tx, &NewCheck) -> Result<(), StoreError>`. `pub struct NewCheck<'a> { dispatch_id, round: u32, check_key: &'a str, ok: bool, warning: bool, exit_code: Option<i32>, duration_ms: u64, output_tail: &'a str }`
  - `pub enum Verdict<'a> { Passed, Failed { check_key: &'a str, summary: &'a str, output_tail: &'a str } }`
  - `pub enum Conclusion { Completed { report: i64 }, Bounced { note: i64 }, Failed { escalation: i64 }, Handover { escalation: i64 } }`
  - `pub fn conclude_verify(tx, id, verdict: &Verdict, worker_alive: bool, now) -> Result<Conclusion, StoreError>`. 판정 순서(설계 §2 "검사 결과 처리", §3):
    1. 통과면 completed, task completed, 의존 task 승격, `worker_done`과 검사 요약 메시지를 보낸다.
    2. 실패면 `handover::should_handover`를 본다.
    3. 넘겨받기 조건이면 `handover`, task failed, escalation `repeated_failure`.
    4. 아니고 `bounce_count == 0 && worker_alive && mode == Worker`이면 `dispatched`로 되돌리고 `bounce_count=1`, 워커에게 note(위반과 출력 끝 16 KiB)를 보낸다.
    5. 그 밖은 failed, task failed, escalation `fence_violation`.
    - takeover dispatch는 돌려보내지 않는다. 실패면 failed이고 escalation 없이 결과 메시지만 보낸다.
  - `settle`(기존): 울타리가 꺼진 task와 `Outcome::Failed`는 지금처럼 처리한다. 단 실패면 `handover::should_handover`를 보고, 막는 넘겨받기 대상(울타리 또는 슬롯)이면 `handover`, 아니면 권고 escalation만 추가한다.
  - `handover.rs`:
    - `pub fn failure_events(tx, dispatch_id) -> Result<u32, StoreError>`: 사슬 전체에서 실패 dispatch 수와 `dispatch_checks`의 `ok=0` 행 수를 센다. 같은 dispatch의 같은 라운드 실패는 한 번만 센다.
    - `pub fn last_two_keys(tx, dispatch_id) -> Result<Vec<String>, StoreError>`
    - `pub fn should_handover(events: u32, handover_after: u32, last_keys: &[String]) -> bool`
    - `pub fn blocking(task: &Task, dispatch: &Dispatch) -> bool`: 울타리 켜짐 또는 slot 있음
  - `create`의 재시도 규칙에 다음을 더한다.
    - 이전 dispatch가 `handover`이면 `promote && slot_index > 이전 slot_index && 사슬에 promoted 없음`일 때만 허용한다. 아니면 `handover_required`다.
    - 승격 dispatch는 `promoted=1`이다.
    - 절대 상한은 기존 `failure_count`(dispatch 수)이고 3이다.
  - `pub fn takeover(tx, task_id, coordinator: WorkerIdentity, agent: AgentKind, placement: &Placement, now) -> Result<Dispatch, StoreError>`: task가 `failed`나 `ready`일 때만 허용하고, `dispatched`·`verifying`이면 `invalid("먼저 worker-stop")`이다. `keep_open=1`, `mode='takeover'`이고 실패 횟수에 넣지 않는다.
  - `current(tx, terminal)`는 `mode='worker'`만 본다.
  - `handover_after`는 데몬이 config에서 읽어 인자로 넘긴다. core는 config를 읽지 않는다. 그래서 `conclude_verify`·`settle`에 `handover_after: u32` 인자를 더하고, 인자 수 상한(6)을 넘으면 `pub struct Policy { pub handover_after: u32 }`로 묶는다.
- 메시지 본문은 영어로 쓴다(preamble과 같음). payload는 `{"reason": "...", "check_key": ..., "last_failures": [...], "base_commit": ..., "workdir": ..., "recommended": ["krill orchestration task-takeover --task N", "krill orchestration worker-start --task N --retry-of D --promote"]}`다.

- [ ] **Step 1: 실패하는 시험** (`dispatches.rs` 시험, 메모리 DB)
  - `fence_pass_completes_and_promotes_dependents`
  - `first_violation_bounces_to_live_worker_once`: `Bounced`이고, 워커 수신 note가 있고, 상태는 `dispatched`, `bounce_count == 1`이다.
  - `same_check_twice_hands_over`: 같은 `path:src/a.rs`로 두 번 실패하면 `Handover`이고, task는 failed, escalation payload의 reason은 `repeated_failure`다.
  - `different_checks_reach_handover_after_two_events`
  - `dead_worker_violation_goes_straight_to_coordinator`: `worker_alive=false`면 `Failed`이고 escalation reason은 `fence_violation`이다.
  - `promote_retry_gets_its_own_bounce`: handover 뒤 승격 dispatch의 첫 실패가 `Bounced`다.
  - `same_slot_retry_after_handover_is_refused`(`handover_required`), `second_promote_is_refused`
  - `unfenced_tasks_keep_three_attempts_with_advisory_escalation`: 울타리·슬롯이 없는 task는 실패 2번 뒤에도 재시도가 허용되고 권고 escalation이 있다. 3번째 실패 뒤에는 `circuit_broken`이다.
  - `takeover_requires_failed_or_ready_and_is_not_counted`
  - `current_ignores_takeover_dispatch`
  - `bind_strips_krill_terminal_id_from_env`
- [ ] **Step 2: 실패 확인**: `cargo test -p krill-core orch::dispatches orch::handover` FAIL
- [ ] **Step 3: 구현.** 함수 크기 lint에 맞춰 `conclude_verify`의 분기를 `handover.rs`의 판정과 작은 도우미로 나눈다.
- [ ] **Step 4: 통과 확인**: `cargo test -p krill-core` PASS
- [ ] **Step 5: 커밋** `feat(core): 울타리 검사·돌려보내기·넘겨받기·takeover 수명주기`

---

### Task 7: 결정 묶음 (core)

**Files:**
- Create: `crates/krill-core/src/orch/decisions.rs`
- Modify: `crates/krill-core/src/orch.rs`, `crates/krill-core/src/bots/inbox.rs` (`InboxKind::Decision`, `decision_id` 열·필드, `NewInbox.decision_id`)
- Test: `decisions.rs` `#[cfg(test)]`

**Interfaces:**
- Consumes: Task 1 `DecisionDraft`, `DecisionPick`, Task 5 `TaskStatus::WaitingUser`
- Produces:
  - `pub struct Decision { pub id, pub run_id, pub status: DecisionStatus, pub title: String, pub items: Vec<DecisionItem>, pub answers: BTreeMap<u32, Answer>, pub inbox_id: Option<i64>, pub message_seq: Option<i64>, ... }`, `pub enum DecisionStatus { Open, Answered, Cancelled }`, `pub enum Answer { Choice(String), Text(String) }`
  - `pub fn validate(draft: &DecisionDraft) -> Result<(), StoreError>`: 항목 1–20개, 선택지 0–6개, `recommended`는 선택지 key 중 하나, 같은 항목 안에서 key 중복 없음.
  - `pub fn create(tx, run_id, draft, now) -> Result<Decision, StoreError>`:
    - 열린 묶음이 있으면 `decision_open`이고, 오류 메시지에 그 id를 담는다.
    - 묶인 task는 같은 run이어야 하고 `ready`·`pending`·`dispatched`여야 한다. 그렇지 않으면 invalid다.
    - 묶인 task는 `resume_status`에 이전 상태를 저장하고 `waiting_user`로 바꾼다.
    - Inbox 항목(`kind=decision`, title, body=항목 요약)을 만든다.
    - 코디네이터 메일함에 `decision` 메시지(wake=false)를 기록한다.
  - `pub fn append(tx, id, items: &[DecisionItem], now) -> Result<Decision, StoreError>`: 열린 묶음에만 쓸 수 있다. Inbox 본문을 갱신하고 새 항목을 만들지 않는다.
  - `pub fn answer(tx, id, recommended: bool, picks: &[DecisionPick], now) -> Result<AnswerOutcome, StoreError>`. `pub enum AnswerOutcome { Partial(Decision), Completed { decision: Decision, coordinator_message: i64 } }`
    - 닫힌 묶음이면 `decision_closed`다.
    - `recommended`면 추천이 있는 항목을 채운다. 추천이 없는 항목이 남아 있고 picks로도 채워지지 않으면 invalid이고, 오류 메시지에 항목 번호를 담는다.
    - 모든 항목이 채워지면 `answered`로 바꾸고, task를 `resume_status`로 되돌리고, Inbox를 완료 처리하고, 코디네이터에게 `answer` 메시지(thread = `message_seq`, payload = answers, wake=true)를 보낸다.
  - `pub fn cancel(tx, id, now) -> Result<Decision, StoreError>`: task를 되돌리고 Inbox를 완료 처리한다.
  - `pub fn list(tx, run_id, include_closed: bool) -> Result<Vec<Decision>, StoreError>`
- 메시지 종류 문자열은 Task 1의 `MessageType::Decision.as_str()`를 쓴다.

- [ ] **Step 1: 실패하는 시험**
  - `create_pauses_only_bound_tasks`: 묶인 task 12는 `waiting_user`, 묶이지 않은 13은 `ready` 그대로다.
  - `second_open_decision_is_refused_with_id`
  - `append_updates_inbox_without_new_item`(Inbox 수는 1)
  - `recommended_fills_all_or_names_missing_items`
  - `partial_answer_keeps_tasks_paused`
  - `full_answer_restores_tasks_and_wakes_coordinator`: `dispatched`였던 task는 `dispatched`로, `ready`였던 task는 `ready`로 돌아간다.
  - `second_different_answer_is_closed`
  - `cancel_restores_tasks`
  - `validate_limits`(21개 항목, 7개 선택지, 없는 recommended)
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**: `cargo test -p krill-core` PASS
- [ ] **Step 5: 커밋** `feat(core): 사용자 결정 묶음과 waiting_user 상태`

---

### Task 8: 완료 기준 명령 실행기 (daemon)

**Files:**
- Create: `crates/krill-daemon/src/orch/verify/process.rs`
- Modify: `crates/krill-daemon/src/orch.rs` (`pub(crate) mod verify;`), `crates/krill-daemon/src/orch/verify.rs` 생성
- Test: `process.rs` `#[cfg(test)]`(unix 시험은 `#[cfg(unix)]`)

**Interfaces:**
- Produces:
  - `pub(crate) struct CommandSpec<'a> { pub command: &'a str, pub cwd: &'a Path, pub env: &'a [(String, String)], pub timeout: Duration }`
  - `pub(crate) struct CommandResult { pub exit_code: Option<i32>, pub timed_out: bool, pub duration: Duration, pub tail: String }`(`tail`은 끝 65 536바이트를 lossy UTF-8로 변환한 것)
  - `pub(crate) fn run(spec: &CommandSpec<'_>) -> io::Result<CommandResult>`:
    - Unix는 `/bin/sh -c`로 실행하고 `process_group(0)`을 쓴다. Windows는 `agent_cli`가 쓰는 셸 방식을 따른다.
    - `env_clear()` 뒤 spec.env만 넣는다. `KRILL_TERMINAL_ID`는 한 번 더 걸러 낸다.
    - stdout과 stderr를 한 파이프 순서로 합친다. 두 리더 스레드가 공유 `VecDeque<u8>` 링 버퍼(상한 65 536)에 쓴다.
    - 시간 초과면 프로세스 그룹에 SIGTERM을 보내고, 5초 뒤 SIGKILL을 보낸다.
  - `pub(crate) const COMMAND_TIMEOUT: Duration = Duration::from_secs(600)`, `pub(crate) const OUTPUT_TAIL: usize = 65_536`, `pub(crate) const MESSAGE_TAIL: usize = 16_384`, `pub(crate) const KILL_GRACE: Duration = Duration::from_secs(5)`

- [ ] **Step 1: 실패하는 시험**
  - `env_excludes_krill_terminal_id`: env에 `KRILL_TERMINAL_ID=7`과 `FOO=bar`를 넣고 `env`를 실행하면 tail에 `FOO=bar`가 있고 `KRILL_TERMINAL_ID`는 없다.
  - `uses_given_path`: env의 PATH에만 있는 임시 실행 파일이 실행된다.
  - `output_is_capped_to_tail`: 200 000바이트를 출력하면 `tail.len() <= 65_536`이고 마지막 줄이 들어 있다.
  - `timeout_kills_the_process_group`: `sleep 100 & sleep 100`에 1초 제한을 주면 `timed_out=true`이고, 3초 안에 돌아오고, 자식 `sleep`의 pid가 살아 있지 않다(pid 파일로 확인).
  - `nonzero_exit_is_reported`
- [ ] **Step 2: 실패 확인**: `cargo test -p krill-daemon orch::verify::process` FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(daemon): 완료 기준 명령 실행기(시간 제한·출력 상한·환경 격리)`

---

### Task 9: 검사 대기열과 worker_done 연결 (daemon)

**Files:**
- Modify: `crates/krill-daemon/src/orch/verify.rs` (`Verifier`)
- Create: `crates/krill-core/src/orch/settings.rs` (`config.toml [orch]` 읽기: `max_parallel_checks`, `handover_after`)
- Modify: `crates/krill-daemon/src/server.rs` (`Server`에 `verifier: Arc<Verifier>`)
- Modify: `crates/krill-daemon/src/server/methods/orch/mail.rs` (`settle`: 울타리가 켜진 succeeded는 `begin_verify` 뒤 `verifier.kick()`)
- Modify: `crates/krill-daemon/src/server/methods/orch.rs` (`restore`: `clear_verify_claims` 뒤 kick, `verifying`이면 자동 닫기 보류)
- Modify: `crates/krill-daemon/src/server/methods/orch/worker.rs` (`show`: 검사 기록, `queued` 수, `bounce_count`)
- Test: `crates/krill/tests/cli/orchestration.rs`(실제 데몬·CLI 통합 시험이 있는 곳)

**Interfaces:**
- Consumes: Task 6 `begin_verify`, `claim_verify`, `record_check`, `conclude_verify`, `clear_verify_claims`. Task 8 `run`. Task 3 `classify`. Task 4 `changes_since`.
- Produces:
  - `pub struct OrchSettings { pub max_parallel_checks: usize, pub handover_after: u32 }`, `pub fn settings::load(home: &Path) -> io::Result<OrchSettings>`: `[orch]` 표만 느슨하게 읽고, 다른 키는 무시한다(봇 설정과 같은 파일을 공유하므로).
  - `pub(crate) struct Verifier`, `pub(crate) fn kick(self: &Arc<Self>, server: Weak<…>)`:
    - 실행 중인 스레드 수가 `max_parallel_checks`보다 적으면 스레드를 하나 띄운다.
    - 스레드는 `claim_verify`를 반복한다.
    - 각 dispatch마다 다음을 한다.
      1. `changes_since(workdir, base_commit)`. 실패하면 `check_key="base"` 실패다.
      2. `classify`
      3. 위반이 없으면 명령을 순서대로 돌린다. 명령당 600초, 전체 시간은 `verify_timeout_secs`(기본 1800, 최대 3600)이다.
      4. `record_check`
      5. `worker_alive`(runtime 터미널이 Exited·Unreachable이 아니고, holder pid가 기록과 같고, agent가 있음) 계산
      6. `conclude_verify`
      7. Conclusion에 맞게 깨우기와 자동 닫기를 한다. Completed나 Failed면 코디네이터를 깨우고 자동 닫기를 예약한다. Bounced면 워커를 깨운다.
    - claim이 비면 스레드는 끝난다.
  - 코디네이터 메시지 payload에 `queued_checks: u32`(그 시점 `verifying` 중 미claim 수)를 넣는다.
- 검사 실행은 SQLite 트랜잭션 밖에서 한다. claim과 conclude만 짧은 쓰기 트랜잭션이다.

- [ ] **Step 1: 실패하는 통합 시험** (기존 `COORDINATOR`/`WORKER` 스크립트 패턴. 워커 스크립트는 파일을 고친 뒤 `worker_done`을 보낸다)
  - `fenced_worker_passes_checks_and_completes`: allow `src/**`, done_cmd `test -f src/ok`
  - `fenced_violation_bounces_then_passes`: 워커가 처음에 `Cargo.lock`을 고치고 보고한다. note를 받으면 되돌리고 다시 보고한다. 결과는 completed이고, `dispatch_checks` 2행(실패 1, 통과 1)이다.
  - `second_worker_done_while_verifying_is_rejected`: 느린 done_cmd(`sleep 3`) 중에 다시 보고하면 오류가 난다.
  - `restart_requeues_verifying_once`: 검사 중 데몬을 재시작하면 `dispatch_checks`의 통과 행이 정확히 1개다.
  - `parallel_check_limit_queues_and_reports_count`: `max_parallel_checks=1`, 워커 2개, 느린 명령이면 두 번째 완료 메시지 payload의 `queued_checks`는 0이고 첫 번째 메시지 시점에는 1이다. 또는 `worker-show`의 `queued`로 확인한다.
- [ ] **Step 2: 실패 확인**: `cargo test -p krill --test cli orchestration` FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(daemon): worker_done 울타리 검사 대기열과 돌려보내기`

---

### Task 10: 준비·생성·계약·takeover RPC와 수신자 고정 (daemon)

**Files:**
- Modify: `crates/krill-daemon/src/server/methods/orch/worker.rs` (`prepare`, `spawn`)
- Modify: `crates/krill-daemon/src/server/methods/orch/task.rs` (`task_create`, `task_update`, `run_contract`, `task_takeover`)
- Modify: `crates/krill-daemon/src/server/methods/orch/mail.rs` (워커 수신자 고정, `reason`)
- Modify: `crates/krill-daemon/src/server/methods/orch.rs` (`call` 분기)
- Test: `crates/krill/tests/cli/orchestration.rs`

**Interfaces:**
- Consumes: Task 5 `repo_rules::read/snapshot`, `runs::contract`. Task 6 `create`, `bind_worker`, `takeover`. Task 4 `head`, `dirty_paths`.
- Produces(동작):
  - `task_create` / `prepare`(인라인 task):
    - 호출자가 활성 worker dispatch의 터미널이면 fence나 kind가 있을 때 `fence_forbidden`이다.
    - fence가 active이면 코디네이터 cwd의 `git::toplevel`에서 `repo_rules::read`를 하고 `snapshot`해서 저장한다.
  - `task_update`: 워커 호출자의 상태 변경은 기존대로 막는다. 울타리 필드는 이 RPC로 바꾸지 않는다.
  - `prepare`:
    - task 울타리가 켜져 있고 `placement == "current"`면 `fence_requires_worktree`다.
    - `placement == "new"`면 다음을 한다.
      1. `base_commit = head(코디네이터 toplevel)`
      2. `dirty_paths` 중 run contract에 걸리는 것이 있으면 `contract_dirty`(경로 목록 포함)다.
      3. 나머지 dirty 경로는 `skipped_uncommitted`(처음 20개)와 `skipped_total`로 돌려준다.
    - `PreparedWorker.fenced`를 채운다.
  - `spawn`:
    - `run.cwd`를 canonicalize한 값이 코디네이터 cwd와 같고 울타리가 켜져 있으면 `fence_requires_worktree`이며, dispatch는 `fail_start`로 처리한다.
    - `base_commit`이 없으면(경로 지정) `head(run.cwd)`를 쓴다.
    - `bind_worker`에 `Placement { workdir: run.cwd, base_commit, env: run.env }`를 넘긴다.
  - `run_contract`: 코디네이터만 쓸 수 있고, 워커는 `fence_forbidden`이다. `edit_contract` 결과 목록을 돌려준다.
  - `task_takeover`:
    - 호출자 터미널의 `TermInfo.agent`가 없으면 invalid("코디네이터 터미널이 에이전트가 아님")다. 설계는 `coordinator` agent 표기를 허용하자고 했지만, 실제 에이전트 종류를 기록하면 CHECK 변경이 필요 없다(계획상 결정).
    - workdir = 요청값 또는 마지막 워커 dispatch의 workdir, env = 요청 env, base_commit = 마지막 워커 dispatch의 base_commit
    - `dispatches::takeover`
  - `send`/`ask`:
    - 호출자가 활성 worker dispatch의 터미널이고 `kind`가 question·escalation·status이면, 수신자가 자기 run이 아닐 때 invalid("워커는 코디네이터에게만 보낼 수 있습니다")다. `bot_mail_guard` 예외는 유지한다.
    - escalation의 `reason`(기본 `blocked`)을 payload에 넣는다.
  - `worker_done`: `mode == takeover`이면 Task 9 검사 경로로 가되 `classify(..., skip_paths=true)`이고, tests·packages는 `warning=1, ok=1`로 기록한다.

- [ ] **Step 1: 실패하는 통합 시험**
  - `fenced_task_rejects_current_worktree`
  - `new_worktree_starts_from_coordinator_head_and_reports_skipped`: 코디네이터 worktree에서 계약 파일을 커밋하고, 계약 밖 파일 하나를 수정한 채 띄운다. 워커 worktree에 계약 커밋이 있고, 결과의 `skipped_total == 1`이며, `base_commit`이 코디네이터 HEAD와 같다.
  - `dirty_contract_is_refused`
  - `worker_cannot_set_fence_or_contract`(`fence_forbidden`)
  - `worker_cannot_mail_me_or_other_runs`
  - `escalation_reason_is_in_payload`
  - `worker_edit_of_krill_toml_does_not_change_checks`: 워커가 workdir의 `krill.toml` `done_cmds`를 `true`로 바꾸고 보고한다. 결과는 `path:krill.toml` 위반이고, 실행된 명령은 스냅샷 명령이다(`dispatch_checks`에 `cmd:` 키가 없거나 원래 명령 출력이 있다).
  - `takeover_runs_commands_and_warns_on_tests_and_packages`
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(daemon): 울타리 task 준비·계약 경로·takeover와 워커 수신자 고정`

---

### Task 11: 결정 RPC와 푸시 (daemon)

**Files:**
- Create: `crates/krill-daemon/src/server/methods/orch/decision.rs`
- Modify: `crates/krill-daemon/src/server/methods/orch.rs`, `crates/krill-daemon/src/push.rs` (`Kind::Decision`, `schedule_decision(id)`)
- Modify: `crates/krill-daemon/src/server/methods/bots.rs`(Inbox 목록 출력에 `decision_id`가 나오는지 확인하고, 필요하면 수정)
- Test: `crates/krill/tests/cli/orchestration.rs`, `push.rs` 단위 시험

**Interfaces:**
- Consumes: Task 7 전부
- Produces:
  - `decide`:
    - 코디네이터 run만 쓸 수 있다. `draft`, `append_to`, `cancel` 중 정확히 하나여야 한다.
    - 새 묶음이면 트랜잭션 뒤 `push.schedule_decision(id)`를 부른다.
    - 코디네이터가 봇 Home Chat이면 그 Home Chat에 요약 note(wake=false)와 `decision_id`를 남긴다.
  - `decision_answer`:
    - 호출자 터미널(key가 있을 때)이 run 코디네이터, 활성 worker dispatch, 봇 Home Chat 중 하나면 `decision_forbidden`이다.
    - receipt는 key가 있으면 `RequestKey`를 쓰고, 없으면 `(caller 0, request_id)`를 쓴다(GUI 호출).
    - 완료되면 코디네이터를 깨운다.
  - `decision_list`
  - 푸시: `Kind::Decision`은 `"decision"`으로 직렬화하고, `term` 필드에는 `d<id>`를 넣는다(게이트웨이 정규식 `^[A-Za-z0-9_-]{1,64}$`에 맞음). 디바운스 키는 `(0, Decision)`이 아니라 decision id별이다. append는 푸시하지 않는다.

- [ ] **Step 1: 실패하는 시험**
  - `decide_answer_wakes_coordinator_and_resumes_task`(CLI로 `decide --file`과 `decide-answer --recommended`)
  - `agent_terminal_cannot_answer_decision`(`decision_forbidden`)
  - `gui_style_answer_without_caller_is_accepted`(RPC 직접 호출, key 없음)
  - `append_does_not_push_again`(push 단위 시험. 가짜 sender로 호출 횟수 1)
  - `home_chat_coordinator_also_gets_inbox_item`
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(daemon): 사용자 결정 RPC와 결정 푸시`

---

### Task 12: 푸시 게이트웨이 `decision` 종류

**Files:**
- Modify: `gateway/push/src/index.ts`(`pushKind`), `gateway/push/src/fcm.ts`(`PushKind`)
- Test: `gateway/push/test/gateway.test.ts`

**Interfaces:**
- Produces: 게이트웨이가 `kind: "decision"`을 받아 FCM data `{v:"1", kind:"decision", term:"d<id>", daemon}`로 전달한다.

- [ ] **Step 1: 실패하는 시험** `accepts decision kind`(400이 아님, FCM mock 호출 data.kind === "decision")
- [ ] **Step 2: 실패 확인**: `cd gateway/push && npm test` FAIL
- [ ] **Step 3: 두 파일의 허용 목록에 `"decision"` 추가**
- [ ] **Step 4: 통과 확인**: `npm test` PASS
- [ ] **Step 5: 커밋** `feat(gateway): 결정 푸시 종류 허용`
- 배포(`wrangler deploy`)는 하지 않는다. 바깥으로 나가는 작업이라 사용자 승인을 따로 받는다. 배포 전까지 데몬의 결정 푸시는 게이트웨이가 400으로 거절한다. 데몬은 이를 진단 로그로만 남기고, Inbox 항목은 정상으로 남는다(Task 11 시험이 가짜 sender로 이를 보장). 앱의 결정 화면과 푸시 처리는 GUI 작업에서 한다.

---

### Task 13: CLI — 슬롯 해석·인자 조립·새 명령

**Files:**
- Create: `crates/krill/src/agents/slots.rs` (슬롯 설정, 접기, 인자 조립)
- Modify: `crates/krill/src/agents/config.rs` (`Config`에 `orch: Option<OrchConfig>`. `deny_unknown_fields` 유지)
- Modify: `crates/krill/src/commands/orchestration/worker.rs` (`--kind --slot --slot-arg --promote --allow --deny --done-cmd --verify-timeout`, `current` 사전 거부, `new`에 `base` 전달, env 수집)
- Modify: `crates/krill/src/commands/orchestration.rs` (`TaskCreate` 플래그, `slots`, `run-contract`, `task-takeover`, `decide`, `decide-answer`, `decision-list`, `send --reason`)
- Modify: `docs/superpowers/specs/2026-12-10-krill-orch-tiers-design.md` (krill.toml 읽는 주체를 데몬으로 고침. 전역 제약 참고)
- Test: `slots.rs` `#[cfg(test)]`, `crates/krill/tests/cli/orchestration.rs`

**Interfaces:**
- Consumes: Task 1 타입. Task 10·11 RPC.
- Produces:
  - `pub(crate) struct Slot { pub name: String, pub agent: Agent, pub model: Option<String>, pub args: Vec<String>, pub on_repeat: OnRepeat }`, `pub(crate) enum OnRepeat { Handover, Promote }`
  - `pub(crate) struct OrchConfig { pub slots: Vec<Slot>, pub kinds: BTreeMap<TaskKind, String> }`: 슬롯 이름 중복, 없는 슬롯을 가리키는 kinds, 잘못된 agent면 오류이고, 메시지에 파일 경로와 키를 담는다(기존 config 오류 관례).
  - `pub(crate) fn fold(grade: u8, slots: usize) -> usize`: `round((g-1)*(n-1)/2)`, 반올림은 위쪽(`((g-1)*(n-1) + 1) / 2`), n=0이면 호출하지 않는다.
  - `pub(crate) fn pick(config: &OrchConfig, kind: Option<TaskKind>, slot: Option<&str>, promote_from: Option<u32>) -> Result<Option<(usize, &Slot)>, Error>`: `slot` > `promote_from+1` > `kinds` 연결 > `fold`. promote 대상이 없으면 `promote_unavailable`이다.
  - `pub(crate) struct Resolved { pub agent: Agent, pub argv: Vec<String>, pub slot: Option<(String, u32)> }`, `pub(crate) fn assemble(base: Vec<String>, explicit_agent: Option<Agent>, explicit_model: Option<String>, slot_args: Option<Vec<String>>, picked: Option<(usize, &Slot)>) -> Result<Resolved, Error>`
    - agent = 명시 agent > 슬롯 agent. 둘 다 없으면 오류다.
    - argv = base + (명시 agent가 슬롯 agent와 다르면 [] / `--slot-arg`가 있으면 그것 / 아니면 slot.args) + `--model` (명시 > 슬롯)
  - `worker-start`의 `--agent`는 선택 인자가 된다. kind·slot·promote가 없으면 지금처럼 필수다.
  - `--promote`: `worker-show --dispatch <retry_of>`로 `slot_index`를 읽고 `pick(promote_from)`을 부른다.
  - `--worktree new`이고 `prepared.base_commit`이 있으면 `WorktreeCreateParams.base = Some(base_commit)`이다.
  - env 수집: `run::prepare`가 이미 만드는 env를 그대로 쓴다. 지금 `run::prepare`가 PATH를 넣는지 확인하고, 없으면 현재 프로세스의 `PATH`를 더한다.
  - `slots`: 해석된 슬롯 표와 종류→슬롯 표를 출력한다(`--json`이면 `result.slots`, `result.kinds`, `result.next`).
  - `decide --file <json>`(`DecisionDraft`), `decide --append <id> --file`, `decide --cancel <id>`. `decide-answer --id D (--recommended | --pick N=K ... | --text N=...)`. 반복할 수 있다.

- [ ] **Step 1: 실패하는 시험**

```rust
#[test]
fn fold_maps_grades_for_one_to_four_slots() {
    assert_eq!([1, 2, 3].map(|g| fold(g, 1)), [0, 0, 0]);
    assert_eq!([1, 2, 3].map(|g| fold(g, 2)), [0, 1, 1]);
    assert_eq!([1, 2, 3].map(|g| fold(g, 3)), [0, 1, 2]);
    assert_eq!([1, 2, 3].map(|g| fold(g, 4)), [0, 2, 3]);
}

#[test]
fn explicit_values_beat_slot_and_foreign_agent_drops_slot_args() {
    let slot = codex_slot("core", "gpt-6.2-sol", &["-c", "model_reasoning_effort=medium"]);
    let r = assemble(vec!["--yolo".into()], None, Some("gpt-x".into()), None, Some((1, &slot))).unwrap();
    assert_eq!(r.argv, ["--yolo", "-c", "model_reasoning_effort=medium", "--model", "gpt-x"]);
    let r = assemble(vec![], Some(Agent::Claude), None, None, Some((1, &slot))).unwrap();
    assert_eq!(r.argv, ["--model", "gpt-6.2-sol"]);
    let r = assemble(vec![], None, None, Some(vec!["-c".into(), "model_reasoning_effort=low".into()]), Some((1, &slot))).unwrap();
    assert_eq!(r.argv, ["-c", "model_reasoning_effort=low", "--model", "gpt-6.2-sol"]);
}
```

  - `kinds_override_and_unknown_slot_errors`, `promote_past_top_is_unavailable`
  - 통합 시험 `worker_start_without_slots_behaves_as_before`: config에 `[orch]`가 없으면 `--agent claude --model m`의 receipt JSON이 기존 시험의 기대와 같다.
  - 통합 시험 `worker_start_kind_uses_folded_slot`: 2슬롯 config에 `--kind ui`를 주면 dispatch의 slot은 1번 슬롯 이름이다.
- [ ] **Step 2: 실패 확인**: `cargo test -p krill` FAIL
- [ ] **Step 3: 구현.** 설계 문서의 "`krill.toml` 읽는 시점" 줄을 "데몬이 task 생성 트랜잭션에서 코디네이터 쪽 저장소 루트의 `krill.toml`을 읽어 스냅샷한다"로 고친다.
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: 커밋** `feat(cli): orchestration 슬롯 해석과 울타리·결정 명령`

---

### Task 14: preamble 계약 절

**Files:**
- Modify: `crates/krill-core/src/orch/preamble.rs` (`DispatchPreamble`에 `contract: Option<ContractText<'a>>`)
- Create: `crates/krill-core/src/orch/preamble_fenced.snapshot`
- Modify: `crates/krill-daemon/src/server/methods/orch/worker.rs` (`prepare`가 계약 절 데이터를 넘김)
- Test: `preamble.rs`

**Interfaces:**
- Produces: `pub struct ContractText<'a> { pub allow: &'a [String], pub deny: &'a [String], pub done_cmds: &'a [String] }`. 절의 문구는 설계 §2 "preamble" 블록 그대로이고, `=== TASK ===` 바로 앞에 넣는다. allow가 비면 `any path not forbidden below`라고 쓴다. 기존 스냅샷(`preamble.snapshot`)은 바뀌지 않는다. 워커 절차에 escalation `--reason`을 보여 주는 명령 줄을 하나 더할지는 넣지 않는다. 스냅샷 호환을 지키기 위해서다.

- [ ] **Step 1: 실패하는 시험** `fenced_preamble_snapshot`(새 파일과 일치), 기존 `worker_preamble_snapshot`은 그대로 통과한다.
- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인**: `cargo test -p krill-core orch::preamble`
- [ ] **Step 5: 커밋** `feat(core): 울타리 task preamble 계약 절`

(Task 10의 시험이 preamble 문구에 기대지 않으므로, 이 작업은 Task 10 뒤 어디서 해도 된다.)

---

### Task 15: 스킬·상태 문서·마감 검증

**Files:**
- Modify: `skills/krill-orchestration/SKILL.md`
- Create: `skills/krill-orchestration/references/fences.md`, `references/handover.md`, `references/decisions.md`
- Modify: `docs/krill/status.md` (날짜 절 추가, "남은 계획" 갱신)

- [ ] **Step 1: SKILL.md에 코디네이터 절차를 더한다.** 설계 §8의 다섯 단계를 넣고, 각 단계에 실제 명령 예시를 하나씩 붙인다(`run-contract --add`, `slots`, `worker-start --kind ui --allow ... --done-cmd ... --worktree new`, `task-takeover`, `decide --file`). 워커 절차 세 줄도 더한다. 본문은 영어로 쓴다(기존 스킬과 같음).
- [ ] **Step 2: references 세 파일 작성**(각 설계 절 요약과 오류 코드 대응)
- [ ] **Step 3: status.md에 기록한다.** 변경 요약, 시험 수, 미배포 게이트웨이, 앱 화면 미구현을 적는다.
- [ ] **Step 4: 전체 검사**: `scripts/check-rust.sh` → 0 실패, 경고 0. `cargo build --release` → 성공. `cd gateway/push && npm test` → PASS. 통과한 시험 수를 기록한다.
- [ ] **Step 5: 커밋** `docs(orch): 등급·울타리·결정 스킬 안내와 개발 상태`
- main 통합은 하지 않는다. 사용자 승인 뒤 `origin/main`을 먼저 병합하고 검사를 다시 돌린 다음에 한다.
