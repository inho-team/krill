# krill 편집기 계획 1 — 데몬 파일·문서·검색·git 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데몬이 편집기용 파일 읽기·쓰기(해시 조건), 열린 문서 버퍼·버전·편집 임대, 여러 파일 원자 적용, 열린 파일만의 감시, 24시간 복구 파일, `.gitignore`를 따르는 스트리밍 전체 검색, git 파일 단위 확장(blame·이력·show·hunk)을 RPC로 제공한다.

**Architecture:** 와이어 타입은 `krill-protocol::editor`(새 모듈)와 기존 `git.rs`에 둔다. 순수 규칙과 외부 명령(UTF-16 변경 적용, 파일 분류·해시·원자 쓰기, 검색, git 래퍼)은 `krill-core`에, 상태를 가진 부분(연결 식별, 연결별 이벤트 우편함, `DocStore`, 복구 파일, 감시 스레드, 검색 스레드)은 `krill-daemon::editor`에 둔다. 아무 문서도 열려 있지 않고 검색이 없으면 데몬에는 빈 맵만 남고 스레드는 하나도 없다.

**Tech Stack:** Rust 1.96.1, serde, sha2(기존), rustix `event::kqueue`(기존 의존성, macOS 감시), 새 의존성 `ignore`·`grep-searcher`·`grep-regex`·`grep-matcher`(모두 `Unlicense OR MIT`)

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md), 계약: [2026-12-09-krill-editor-0-overview.md](2026-12-09-krill-editor-0-overview.md) 계약 1–3

## Global Constraints

- 코드 규칙은 `CLAUDE.md`를 따른다. 배포 코드에 `unwrap`·`expect`·`panic!`·`println!`·인덱스 접근 금지, 함수 80줄·인자 6개·중첩 4단계·인지 복잡도 15 이하, `mod.rs` 금지, 주석은 영어, `#[allow]` 금지.
- 각 태스크의 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약`이고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.
- 계층 표는 바꾸지 않는다. 이 계획은 새 크레이트를 만들지 않는다.
- 새 외부 의존성은 `ignore`, `grep-searcher`, `grep-regex`, `grep-matcher` 넷이다. 구현 시점 최신 안정판을 `=x.y.z`로 고정하고 `cargo deny check`를 통과시킨다. `notify`는 라이선스가 `CC0-1.0`이라 허용 목록 밖이므로 쓰지 않는다.
- 개요 계약 1–3의 메서드 이름·필드·이벤트·오류 코드를 그대로 쓴다. 바꿔야 할 결함은 맨 끝 "개요 계약에 대한 메모"에만 적는다.
- 위치는 `{ line, character }`, `character`는 UTF-16 코드 단위, 줄은 0부터. 해시는 파일 바이트의 sha256 소문자 hex. 경로는 데몬 머신의 절대 경로 문자열.
- 상한(값을 그대로 상수로 둔다): 열린 문서 200개, 편집 상한 50,000줄 또는 5 MiB(`5 * 1024 * 1024` 바이트, 넘으면 읽기 전용), 읽기 상한 8 MiB(넘으면 `fs_too_large`, 내 판단), 검색 결과 10,000개, 동시 검색 4개, 복구 파일 24시간, `git.log_file` limit 1–200, hunk patch 1 MiB.
- 메모리: 열린 문서·검색이 없을 때 데몬에 편집기 스레드가 없고 버퍼·감시가 없다. 감시는 열린 문서 경로에만 두고, 저장소 전체 감시자나 주기 스캔을 두지 않는다.
- 편집기 오류는 orch와 같은 모양으로 낸다: `RpcError { code: -32003, message: <오류 코드>, data: {"detail": …} }`. 예외는 잘못된 인자(`-32602 "invalid_params"`)와 열린 문서 수 초과(`-32005 "too_many"`, 기존 코드).
- `fs.list`(GUI 계획 5 Task 7)와 그 파일(`krill-protocol/src/fs.rs`, `methods/fs.rs`)은 건드리지 않는다. 이 계획의 파일 메서드는 `editor.rs`에 둔다.

## Review Focus

1. **한글·이모지가 섞인 줄의 편집:** `doc.change`의 `character`가 UTF-16 단위라 "한글😀a"에서 이모지 뒤 위치는 3이다. 서로게이트 쌍 가운데를 가리키면 버퍼를 깨지 않고 거절한다. → Task 2 `applies_utf16_ranges_with_hangul_and_emoji`, `rejects_position_inside_surrogate_pair`.
2. **심볼릭 링크로 프로젝트 밖 탈출:** 등록된 저장소 안의 `link -> /etc`를 통해 `link/hosts`를 읽거나 쓰면 `fs_forbidden`이다. → Task 6 `symlink_escape_is_forbidden`.
3. **1 MiB 넘는 파일 열기:** 기존 응답 대기열 상한이 1 MiB라 3 MB 소스 파일이 `response_too_large`로 막히면 안 된다. → Task 5 `text_reply_above_one_mib_is_admitted`, Task 6 `fs_read_three_megabytes`.
4. **편집 중인 기기의 연결이 끊김:** 데스크톱이 저장하지 않은 채 끊기면 임대만 풀리고 폰이 `doc.lease`로 저장 안 된 내용을 그대로 받는다. → Task 7 `disconnect_keeps_buffer_and_frees_lease`.
5. **에이전트의 원자 저장(임시 파일 + rename)과 내 저장의 메아리:** 열린 문서를 에이전트가 rename으로 바꾸면 감시가 따라가고, 내 `doc.save`가 만든 변경은 `disk` 이벤트를 만들지 않는다. → Task 10 `atomic_rename_by_agent_is_seen`, `own_save_does_not_raise_disk_event`.

---

### Task 1: 프로토콜 — `editor` 모듈, git 확장 타입, 이벤트, 오류 코드

**Files:**
- Create: `crates/krill-protocol/src/editor.rs`
- Modify: `crates/krill-protocol/src/lib.rs`(`pub mod editor;`), `crates/krill-protocol/src/api.rs`(`METHODS`, `Event`), `crates/krill-protocol/src/git.rs`, `crates/krill-protocol/src/errors.rs`, `crates/krill-protocol/src/paths.rs`
- Test: `crates/krill-protocol/src/editor.rs` 안 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces (`krill_protocol::editor`):
  - 메서드 상수: `FS_READ = "fs.read"`, `FS_WRITE = "fs.write"`, `DOC_OPEN = "doc.open"`, `DOC_CLOSE = "doc.close"`, `DOC_CHANGE = "doc.change"`, `DOC_LEASE = "doc.lease"`, `DOC_SAVE = "doc.save"`, `DOC_REVERT = "doc.revert"`, `EDIT_APPLY = "edit.apply"`, `SEARCH_TEXT = "search.text"`, `SEARCH_CANCEL = "search.cancel"`, `SEARCH_FILES = "search.files"`
  - `Position { line: u32, character: u32 }`, `Range { start: Position, end: Position }`, `Change { range: Option<Range>, text: String }`, `Holder { conn: String, device: String }`
  - `FsReadParams { path }` → `FsReadResult { text: Option<String>, binary: bool, hash: String, read_only: bool }`
  - `FsWriteParams { key: RequestKey, path, text, base_hash: Option<String> }` → `HashResult { hash }`
  - `DocPathParams { path }`(`doc.open`·`doc.close`), `DocKeyParams { key, path }`(`doc.lease`·`doc.save`·`doc.revert`), `DocChangeParams { key, path, version: i64, changes: Vec<Change> }`
  - `DocOpenResult { version: i64, text: String, disk_hash: String, dirty: bool, lease: Option<Holder>, read_only: bool }`, `DocVersionResult { version }`, `DocTextResult { version, text }`
  - `Base`: `#[serde(rename_all = "lowercase")] enum { Version(i64), Hash(String) }` → JSON `{"version":3}` / `{"hash":"…"}`
  - `FileEdit { path, base: Base, changes: Vec<Change> }`, `EditApplyParams { key, edits: Vec<FileEdit> }`, `EditConflict { path, reason: String }`, `EditApplyResult { applied: bool, conflicts: Vec<EditConflict> }`
  - `SearchTextParams { key, root, query, regex: bool, case: bool, word: bool, include: Vec<String>, exclude: Vec<String> }` → `SearchStarted { id: u64 }`; `SearchCancelParams { id: u64 }`; `SearchFilesParams { root }` → `SearchFilesResult { paths: Vec<String>, truncated: bool }`; `SearchHit { path, line: u32, character: u32, preview: String }`
  - `DocEventKind`: `#[serde(rename_all = "lowercase")] enum { Changed, Lease, Disk, Saved }`
  - `RequestKey`는 `krill_protocol::orch::RequestKey`를 다시 쓴다(`pub use`).
- Produces (`api::Event`): `Doc { path: String, kind: DocEventKind, version: i64, changes: Option<Vec<Change>>, holder: Option<Holder>, disk_hash: Option<String> }`(태그 `"doc"`), `#[serde(rename = "search_hits")] SearchHits { id: u64, hits: Vec<SearchHit>, done: bool, truncated: bool }`
- Produces (`git.rs`): `GIT_BLAME = "git.blame"`, `GIT_LOG_FILE = "git.log_file"`, `GIT_SHOW = "git.show"`, `GIT_STAGE_HUNK = "git.stage_hunk"`, `GIT_REVERT_HUNK = "git.revert_hunk"`; `GitPathParams { path }`, `BlameLine { start: u32, count: u32, commit: String, author: String, time: i64, summary: String }`(연속한 줄 묶음 하나, `start`는 0부터), `GitBlameResult { lines: Vec<BlameLine> }`, `GitLogFileParams { path, limit: u32 }`, `FileCommit { commit, path /*그 커밋에서의 저장소 상대 경로*/, author, time: i64, summary }`, `GitLogFileResult { commits: Vec<FileCommit> }`, `GitShowParams { path, commit }`, `GitShowResult { text }`, `GitHunkParams { key, path, patch }`
- Produces (`errors.rs`): `FS_CONFLICT = "fs_conflict"`, `FS_FORBIDDEN = "fs_forbidden"`, `FS_TOO_LARGE = "fs_too_large"`, `FS_BINARY = "fs_binary"`, `DOC_NOT_OPEN = "doc_not_open"`, `DOC_NOT_LEASED = "doc_not_leased"`, `DOC_VERSION_MISMATCH = "doc_version_mismatch"`, `EDIT_CONFLICT = "edit_conflict"`, `SEARCH_TOO_MANY = "search_too_many"`. LSP 코드는 계획 2가 더한다.
- Produces (`paths.rs`): `SessionPaths::editor_recovery(&self) -> PathBuf` = `root.join("editor-recovery")`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn base_is_externally_tagged() {
    assert_eq!(serde_json::to_value(Base::Version(3)).unwrap(), json!({"version": 3}));
    assert_eq!(serde_json::to_value(Base::Hash("ab".into())).unwrap(), json!({"hash": "ab"}));
}

#[test]
fn whole_document_change_has_null_range() {
    let change: Change = serde_json::from_value(json!({"range": null, "text": "x"})).unwrap();
    assert!(change.range.is_none());
}

#[test]
fn editor_events_use_snake_case_tags() {
    let hits = Event::SearchHits { id: 1, hits: vec![], done: true, truncated: false };
    assert_eq!(serde_json::to_value(&hits).unwrap()["type"], "search_hits");
    let doc = Event::Doc { path: "/r/a".into(), kind: DocEventKind::Lease, version: 2,
        changes: None, holder: None, disk_hash: None };
    let value = serde_json::to_value(&doc).unwrap();
    assert_eq!((value["type"].as_str(), value["kind"].as_str()), (Some("doc"), Some("lease")));
}

#[test]
fn every_editor_method_is_advertised() {
    for method in [FS_READ, FS_WRITE, DOC_OPEN, DOC_CLOSE, DOC_CHANGE, DOC_LEASE, DOC_SAVE,
        DOC_REVERT, EDIT_APPLY, SEARCH_TEXT, SEARCH_CANCEL, SEARCH_FILES, GIT_BLAME,
        GIT_LOG_FILE, GIT_SHOW, GIT_STAGE_HUNK, GIT_REVERT_HUNK] {
        assert!(api::METHODS.contains(&method), "{method}");
    }
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol editor` → 컴파일 실패(`Base` 없음)
- [ ] **Step 3: 구현** — 모든 공개 타입에 `Clone, Debug, Deserialize, Eq, PartialEq, Serialize`와 문서 주석을 단다. `hello::PROTOCOL`은 바꾸지 않는다(새 메서드는 `METHODS` 광고로 알린다).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol` → PASS
- [ ] **Step 5: 커밋** — `feat(protocol): 편집기 파일·문서·검색·git 확장 메서드와 이벤트 추가`

### Task 2: 코어 — UTF-16 변경 적용, 파일 분류·해시·원자 쓰기

**Files:**
- Create: `crates/krill-core/src/editor.rs`, `crates/krill-core/src/editor/text.rs`, `crates/krill-core/src/editor/file.rs`
- Modify: `crates/krill-core/src/lib.rs`(`pub mod editor;`)
- Test: 각 파일 `mod tests`

**Interfaces:**
- Produces (`krill_core::editor`):
  - 상수 `EDIT_MAX_BYTES: usize = 5 * 1024 * 1024`, `EDIT_MAX_LINES: usize = 50_000`, `READ_MAX_BYTES: u64 = 8 * 1024 * 1024`, `MAX_OPEN_DOCS: usize = 200`
  - `text::apply(text: &mut String, changes: &[Change]) -> Result<(), TextError>` — 변경을 순서대로 적용, 하나라도 실패하면 `text`는 그대로
  - `text::offset(text: &str, pos: Position) -> Result<usize, TextError>` — UTF-16 위치 → UTF-8 바이트 offset
  - `text::line_count(text: &str) -> usize`
  - `pub enum TextError { OutOfRange, InsideSurrogate, Inverted }`(`Display`)
  - `file::hash(bytes: &[u8]) -> String`
  - `pub enum Loaded { Text { text: String, hash: String, read_only: bool }, Binary { hash: String } }`
  - `file::load(path: &Path) -> Result<Loaded, FileError>`; `pub enum FileError { NotFound, NotAFile, TooLarge, Io(io::Error) }`
  - `file::write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()>`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn applies_utf16_ranges_with_hangul_and_emoji() {
    let mut text = String::from("한글😀a\nb");
    apply(&mut text, &[change((0, 3), (0, 4), "Z")]).unwrap(); // after the emoji (2 + 2 units)
    assert_eq!(text, "한글😀Z\nb");
}

#[test]
fn rejects_position_inside_surrogate_pair() {
    let mut text = String::from("😀");
    assert_eq!(apply(&mut text, &[change((0, 1), (0, 1), "x")]), Err(TextError::InsideSurrogate));
    assert_eq!(text, "😀");
}

#[test]
fn failed_batch_leaves_text_unchanged() { /* first change valid, second OutOfRange → text equals original */ }

#[test]
fn crlf_lines_are_preserved_byte_for_byte() {
    let mut text = String::from("a\r\nb\r\n");
    apply(&mut text, &[change((1, 0), (1, 1), "c")]).unwrap();
    assert_eq!(text, "a\r\nc\r\n");
}

#[test]
fn null_range_replaces_everything() { /* Change { range: None, text: "x" } → "x" */ }

#[test]
fn hash_matches_known_vector() {
    assert_eq!(hash(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
}

#[test]
fn load_classifies_files() {
    // b"a\0b" → Binary; invalid UTF-8 → Binary; 50_001 lines → Text { read_only: true };
    // EDIT_MAX_BYTES + 1 bytes of 'a' → read_only: true; READ_MAX_BYTES + 1 → Err(TooLarge);
    // missing → Err(NotFound); directory → Err(NotAFile)
}

#[test]
#[cfg(unix)]
fn write_atomic_keeps_mode_and_leaves_no_temp() {
    // existing file mode 0o640 → after write_atomic mode is 0o640, content replaced,
    // directory has exactly one entry
}
```

`change((l0, c0), (l1, c1), text)`는 테스트 모듈의 도우미다.

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --lib editor` → 컴파일 실패
- [ ] **Step 3: 구현** — 줄 구분은 LSP처럼 `\n`, `\r\n`, `\r`이다. 줄 끝을 넘는 `character`, 문서 끝을 넘는 `line`은 `OutOfRange`(동기화 어긋남을 숨기지 않으려고 자르지 않는다). 배치는 복사본에 적용한 뒤 성공하면 바꾼다. `load`는 `metadata().len()`으로 `READ_MAX_BYTES`를 먼저 확인하고 읽는다. 바이너리 판정은 NUL 바이트 또는 UTF-8 실패. `write_atomic`은 같은 디렉터리에 `.<이름>.krill-<pid>-<n>.tmp`를 만들고 기존 권한을 복사, `sync_all`, `rename`한다. 실패하면 임시 파일을 지운다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core --lib editor` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 편집기 UTF-16 변경 적용과 파일 분류·원자 쓰기 추가`

### Task 3: 코어 — git 파일 단위 확장(blame·이력·show·hunk 적용)

**Files:**
- Create: `crates/krill-core/src/git/file.rs`
- Modify: `crates/krill-core/src/git.rs`(`mod file; pub use file::{…}`), `crates/krill-core/src/git/capture.rs`(출력 상한 인자와 stdin 입력)
- Test: `crates/krill-core/tests/git_file.rs`(기존 `tests/git_status.rs`의 `Repo` 도우미 방식)

**Interfaces:**
- Consumes: 기존 `command`, `checked_output`, `TIMEOUT`, `toplevel`
- Produces:
  - `capture::run_limited(command: Command, timeout: Duration, limit: usize, input: Option<&[u8]>) -> io::Result<(Output, bool)>` — 기존 `run_bounded`는 이것을 `STDOUT_LIMIT`, `None`으로 부른다
  - `pub fn blame(file: &Path) -> Result<Vec<BlameLine>, GitError>` — `git blame --incremental -- <rel>`; 커밋 안 된 줄은 `commit = "0"*40`, `author = "Not Committed Yet"`
  - `pub fn log_file(file: &Path, limit: u32) -> Result<Vec<FileCommit>, GitError>` — `git log --follow -n <limit> -z --name-only --format=%H%x00%an%x00%at%x00%s -- <rel>`; limit은 1–200로 자른다
  - `pub fn show(file: &Path, commit: &str) -> Result<Vec<u8>, GitError>` — `commit`은 `HEAD`, `INDEX`(→ `:<rel>`), 또는 `^[0-9a-f]{4,40}$`, 그 밖은 `INVALID_PARAMS`; 출력 상한 `READ_MAX_BYTES`, 넘으면 `GitError` 코드 `FS_TOO_LARGE`
  - `pub enum HunkTarget { Index, WorkTree }`, `pub fn apply_hunk(file: &Path, patch: &str, target: HunkTarget, reverse: bool) -> Result<(), GitError>` — `git apply [--cached] [--reverse] --recount --whitespace=nowarn -`, patch는 stdin
  - `pub fn patch_paths(patch: &str) -> Vec<String>` — `diff --git`/`---`/`+++` 줄의 `a/`·`b/` 경로(`/dev/null` 제외)
  - `file`은 절대 파일 경로이고, 저장소 상대 경로는 `toplevel(parent)` 기준으로 만든다

- [ ] **Step 1: 실패하는 테스트 작성** — `blame_groups_runs_and_marks_uncommitted`(두 커밋으로 3줄 + 작업 트리 1줄 → 묶음 3개, 마지막 `author == "Not Committed Yet"`, `start`는 0부터), `log_file_follows_rename`(a→b rename 뒤 `log_file(b)`의 두 번째 커밋 `path == "a"`), `log_limit_is_clamped`(limit 0 → 1개, 500 → 200개 이하), `show_reads_head_and_index`(작업 트리 수정 뒤 `HEAD`·`INDEX`가 옛 내용), `show_rejects_option_like_commit`(`"--output=x"` → `invalid_params`), `stage_hunk_updates_index_only`(`git diff` 출력의 hunk를 `Index`로 적용 → `git diff --cached`에 나타나고 작업 트리 그대로), `revert_hunk_restores_worktree`(`WorkTree`, `reverse: true` → 파일이 HEAD 내용), `patch_paths_lists_both_sides`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_file` → 컴파일 실패
- [ ] **Step 3: 구현** — `--incremental` 출력은 `<sha> <orig> <final> <count>` 줄 뒤 처음 보는 커밋에만 `author`·`author-time`·`summary`가 온다. 커밋별 메타를 맵에 모았다가 묶음을 `start` 순으로 정렬한다. 모든 git 호출에 `--literal-pathspecs`를 붙인다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core --test git_file` → PASS
- [ ] **Step 5: 커밋** — `feat(core): git blame·파일 이력·show·hunk 적용 래퍼 추가`

### Task 4: 코어 — 전체 텍스트 검색과 파일 목록

**Files:**
- Create: `crates/krill-core/src/search.rs`, `crates/krill-core/src/search/text.rs`, `crates/krill-core/src/search/files.rs`
- Modify: `crates/krill-core/Cargo.toml`(`ignore`, `grep-searcher`, `grep-regex`, `grep-matcher` `=x.y.z`), `crates/krill-core/src/lib.rs`, `Cargo.lock`
- Test: `crates/krill-core/tests/search.rs`

**Interfaces:**
- Produces (`krill_core::search`):
  - 상수 `MAX_HITS: usize = 10_000`, `BATCH_HITS: usize = 200`, `BATCH_INTERVAL: Duration = 50ms`, `PREVIEW_CHARS: usize = 200`, `SKIP_FILE_BYTES: u64 = 5 * 1024 * 1024`, `MAX_FILES: usize = 10_000`
  - `pub struct TextQuery { root: PathBuf, query: String, regex: bool, case: bool, word: bool, include: Vec<String>, exclude: Vec<String> }`
  - `pub fn text(query: &TextQuery, cancel: &AtomicBool, sink: &mut dyn FnMut(Vec<SearchHit>) -> bool) -> Result<TextEnd, SearchError>`; `pub struct TextEnd { truncated: bool, cancelled: bool }`. `sink`가 `false`를 돌려주면 취소로 끝낸다.
  - `pub fn files(root: &Path) -> Result<FileList, SearchError>`; `pub struct FileList { paths: Vec<String>, truncated: bool }`(절대 경로, 이름순)
  - `pub enum SearchError { Invalid(String), Io(io::Error) }`

- [ ] **Step 1: 실패하는 테스트 작성** — `respects_gitignore_and_skips_git_dir`(`.gitignore`의 `target/`, `.git/` 안 일치가 없다. 숨김 파일 `.github/x`는 찾는다), `reports_utf16_character_and_zero_based_line`(`"가나 foo"` 둘째 줄 → `line 1, character 3`), `word_and_case_flags`(`word` 켜면 `foobar`가 빠지고, `case` 끄면 `FOO`가 잡힌다), `include_exclude_globs`(`include ["*.rs"]`, `exclude ["gen/**"]`), `stops_at_ten_thousand_hits`(10,001개 → 합계 10,000, `truncated: true`), `batches_are_bounded`(각 배치 ≤ 200), `cancel_flag_stops_walk`(첫 배치에서 `cancel` 세움 → `cancelled: true`), `long_line_preview_is_windowed`(10,000자 한 줄 → `preview`가 200자 이하이고 일치를 포함), `binary_files_are_skipped`, `invalid_regex_is_invalid`(`"("` → `SearchError::Invalid`), `files_lists_sorted_absolute_paths`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test search` → 컴파일 실패
- [ ] **Step 3: 구현** — `ignore::WalkBuilder`(직렬, `hidden(false)`, `git_ignore(true)`, `filter_entry`로 `.git` 제외, 이름순 정렬)와 `OverrideBuilder`(include는 그대로, exclude는 `!` 접두), `grep_regex::RegexMatcherBuilder`(`case_insensitive(!case)`, `word(word)`, 정규식이 아니면 `regex::escape`), `grep_searcher::SearcherBuilder`(`BinaryDetection::quit(0)`, 줄 번호 켬). 미리보기는 일치 시작 40자 앞부터 200자. 빈 `query`는 `Invalid`.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core --test search` → PASS, `cargo deny check` → PASS
- [ ] **Step 5: 커밋** — `feat(core): .gitignore를 따르는 전체 텍스트 검색과 파일 목록 추가`

### Task 5: 데몬 — 연결 식별, 연결별 이벤트 우편함, 큰 텍스트 응답

**Files:**
- Create: `crates/krill-daemon/src/editor.rs`, `crates/krill-daemon/src/editor/outbox.rs`
- Modify: `crates/krill-daemon/src/lib.rs`(`mod editor;`), `crates/krill-daemon/src/server.rs`(`Server.editor`, `Server.next_conn`, `Peer`), `crates/krill-daemon/src/server/connection.rs`(연결 ID 배정, 끊김 통지, 응답 상한), `crates/krill-daemon/src/server/worker.rs`, `crates/krill-daemon/src/server/methods.rs`(`dispatch`가 `&Peer`를 받음), `crates/krill-daemon/src/events.rs`
- Test: `editor/outbox.rs` `mod tests`, `server/connection.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor.rs`(새 파일, `tests/rpc.rs`에 `#[path]` 모듈 추가)

**Interfaces:**
- Produces:
  - `pub(crate) struct ConnId(pub(crate) u64)`(`Copy, Ord`), `pub(crate) struct Peer { conn: ConnId, origin: ConnectionOrigin }`, `Peer::holder(&self) -> Holder` — `conn`은 10진 문자열, `device`는 로컬이면 `"local"`, 원격이면 기기 ID
  - `pub(crate) struct Outbox`: `register(&self, conn: ConnId, wake: Weak<Wake>) -> OutboxSub`, `send(&self, conn: ConnId, event: Event) -> bool`(등록이 없거나 넘치면 `false`), `send_all(&self, conns: impl IntoIterator<Item = ConnId>, event: &Event)`
  - `OutboxSub`: `try_recv(&self) -> Option<Event>`, `missed(&self) -> bool`; drop하면 등록이 풀린다
  - 상한: 연결당 1024개 또는 8 MiB(직렬화 크기 추정), 넘으면 `missed`가 서고 `Events`는 기존처럼 `Missed` + snapshot을 보낸다
  - `pub(crate) struct Editor { outbox: Arc<Outbox>, … }`, `Editor::new(paths: &SessionPaths) -> Self`, `Editor::disconnected(&self, conn: ConnId)`(이 태스크에서는 빈 구현, Task 7·11이 채움)
  - `methods::reply_limit(method: &str) -> usize` — `fs.read`·`doc.open`·`doc.lease`·`doc.revert`·`git.show`는 `wire::MAX_PAYLOAD`, 그 밖은 `RESPONSE_BYTES`
  - `Connection::reply`의 대기열 규칙: 대기열이 `RESPONSE_BYTES` 이하일 때 그 메서드의 `reply_limit` 이하 패킷 하나를 받는다. 넘는 응답은 지금처럼 `response_too_large`.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
// editor/outbox.rs
#[test]
fn send_reaches_only_the_registered_connection() { /* register c1, c2; send(c1) → c1 has it, c2 empty */ }
#[test]
fn unregistered_connection_drops_event() { /* send(c9) == false, nothing allocated */ }
#[test]
fn overflow_marks_missed() { /* 1025 sends without recv → missed() */ }
#[test]
fn dropping_sub_unregisters() { /* drop(sub); send(c1) == false */ }

// server/connection.rs
#[test]
fn text_reply_above_one_mib_is_admitted() {
    // bounded_packet(response(3 << 20), None, Continue, MAX_PAYLOAD) keeps the result
}
```

```rust
// tests/rpc/editor.rs
#[test]
fn events_subscribe_still_starts_with_snapshot() {
    // two clients each call events.subscribe → first event of each is {"type":"snapshot","terms":[]}
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::outbox server::connection` → 컴파일 실패
- [ ] **Step 3: 구현** — `Server.next_conn: AtomicU64`(1부터). `serve_connection`이 ID를 배정해 `Peer`를 만들고, 스코프가 끝나면 `server.editor.disconnected(conn)`을 부른다. `Events::subscribe`는 `(runtime, outbox_sub, wake)`를 받고 `next`에서 런타임 이벤트 다음에 우편함을 비운다. 우편함은 빈 `BTreeMap`이라 등록이 없으면 할당이 없다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon` → PASS(기존 `oversized_response_becomes_bounded_error`, `events_arrive_in_order_after_snapshot` 포함)
- [ ] **Step 5: 커밋** — `feat(daemon): 연결 ID와 연결별 편집기 이벤트 우편함 추가`

### Task 6: 데몬 — 경로 범위, 요청 영수증, `fs.read`·`fs.write`

**Files:**
- Create: `crates/krill-daemon/src/editor/scope.rs`, `crates/krill-daemon/src/editor/receipts.rs`, `crates/krill-daemon/src/server/methods/editor.rs`
- Modify: `crates/krill-daemon/src/editor.rs`(`EditorError`), `crates/krill-daemon/src/server/methods.rs`(`call_more`에서 편집기 메서드로 보냄)
- Test: `editor/scope.rs`·`editor/receipts.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor.rs`

**Interfaces:**
- Consumes: Task 2 `file::{load, hash, write_atomic}`, `Store::repos`, `Store::worktrees`(경로 목록)
- Produces:
  - `scope::roots(store: &StoreHandle) -> Result<Vec<PathBuf>, EditorError>` — 등록된 repo·worktree 경로를 canonicalize
  - `scope::resolve(roots: &[PathBuf], path: &str) -> Result<PathBuf, EditorError>` — 절대 경로만 받는다. 있는 가장 가까운 조상을 canonicalize하고 나머지 이름을 붙인다(`..` 금지). 결과가 어느 root 아래에도 없거나 `.git` 디렉터리 안이면 `fs_forbidden`
  - `pub(crate) enum EditorError { Code { code: &'static str, detail: String }, Conflict { disk_hash: Option<String> }, NotFound, TooMany, Invalid(String), Io(io::Error) }`와 `From<EditorError> for RpcError`(Global Constraints의 모양, `Conflict`는 `message "fs_conflict"`, `data.disk_hash`)
  - `Receipts::run(&self, method: &str, key: &RequestKey, params: &Value, f: impl FnOnce() -> Result<Value, RpcError>) -> Result<Value, RpcError>` — `request_id`로 성공 결과를 재생, 같은 ID에 다른 payload면 `request_conflict`. 최대 256개, 10분, 결과 64 KiB 넘는 것은 저장하지 않음(다시 실행해도 같은 효과를 내는 메서드만 그렇다). `key.caller`는 보지 않는다.
  - `fs.write` 규칙(이 태스크): `base_hash: Some(h)`면 디스크 해시가 `h`일 때만 쓰고 아니면 `fs_conflict{disk_hash}`; `None`이면 파일이 없을 때만 만든다(있으면 `fs_conflict`). 결과 텍스트가 편집 상한을 넘으면 `fs_too_large`.
  - `fs.read`: 바이너리면 `text: None, binary: true`; 읽기 상한 넘으면 `fs_too_large`; 없으면 `not_found`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
// tests/rpc/editor.rs (repo registered with repo.add)
#[test]
fn fs_write_requires_matching_hash() {
    // read → hash h; agent writes the file; fs.write base_hash h → error message "fs_conflict",
    // data.disk_hash == new hash; file content is the agent's
}
#[test]
fn fs_write_none_base_only_creates() { /* new path OK; existing path → fs_conflict */ }
#[test]
fn path_outside_projects_is_forbidden() { /* daemon.home/outside.txt → "fs_forbidden" */ }
#[test]
fn symlink_escape_is_forbidden() { /* repo/link -> home/outside; fs.read repo/link/x → "fs_forbidden" */ }
#[test]
fn git_dir_is_forbidden() { /* repo/.git/config → "fs_forbidden" */ }
#[test]
fn fs_read_three_megabytes() { /* 3 MB text file → text.len() == 3 MB, read_only false */ }
#[test]
fn fs_read_binary_and_too_large() { /* NUL file → binary true, text null; 9 MiB → "fs_too_large" */ }
#[test]
fn same_request_id_replays() { /* fs.write twice with same key → second returns same hash, no conflict */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc editor::` → FAIL(`method_not_found`)
- [ ] **Step 3: 구현** — 편집기 메서드는 `methods/editor.rs`의 `call(server, peer, method, args) -> Option<Result<Value, RpcError>>`로 모은다(해당 없으면 `None`을 돌려 다음 분기로). 디스크 확인과 쓰기 사이 경쟁을 줄이려고 해시 비교 직전에 다시 읽는다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --test rpc editor::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 프로젝트 범위 확인과 해시 조건 fs.read·fs.write 추가`

### Task 7: 데몬 — `DocStore`(버퍼·버전·연결별 열기·임대·실시간 변경·끊김)

**Files:**
- Create: `crates/krill-daemon/src/editor/docs.rs`
- Modify: `crates/krill-daemon/src/editor.rs`(`Editor.docs`, `disconnected`), `crates/krill-daemon/src/server/methods/editor.rs`(`doc.*`, `fs.write`를 `DocStore` 경유로)
- Test: `editor/docs.rs` `mod tests`(가짜 감시·임시 디렉터리), `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: Task 2 `text::apply`, `file::*`; Task 5 `Outbox`, `ConnId`, `Peer::holder`; Task 6 `EditorError`
- Produces (계약 3):
  - `pub(crate) trait DocObserver: Send + Sync { fn opened(&self, path: &Path, version: i64, text: &str); fn changed(&self, path: &Path, version: i64, changes: &[Change]); fn closed(&self, path: &Path); fn saved(&self, path: &Path); }` — `DocStore` 잠금 안에서 순서대로 불린다. 관찰자는 `DocStore`를 다시 부르면 안 된다.
  - `pub(crate) trait Watch: Send + Sync { fn watch(&self, path: &Path); fn unwatch(&self, path: &Path); }`(Task 10이 실제 구현)
  - `DocStore::new(recovery: Recovery, outbox: Arc<Outbox>, watch: Arc<dyn Watch>) -> Arc<Self>`, `add_observer(&self, observer: Arc<dyn DocObserver>)`
  - `open(&self, actor: &Actor, path: &Path) -> Result<DocOpenResult, EditorError>`, `close(&self, conn: ConnId, path: &Path) -> Result<(), EditorError>`, `change(&self, conn, path, version: i64, changes: &[Change]) -> Result<i64, EditorError>`, `lease(&self, actor: &Actor, path) -> Result<DocTextResult, EditorError>`, `save(&self, conn, path) -> Result<String, EditorError>`, `revert(&self, conn, path) -> Result<DocTextResult, EditorError>`, `write_file(&self, conn, path, text: &str, base_hash: Option<&str>) -> Result<String, EditorError>`, `disconnect(&self, conn: ConnId)`, `disk_changed(&self, path: &Path)`, `is_dirty(&self, path: &Path) -> bool`, `open_count(&self) -> usize`
  - `pub(crate) struct Actor { conn: ConnId, holder: Holder }`
  - 규칙:
    - 버전은 처음 열 때 1, 버퍼가 바뀔 때마다 +1. `doc.change`의 `version`은 변경을 적용할 기준 버전이고 응답은 새 버전이다.
    - `doc.open`은 임대를 주지 않는다. 편집하려면 `doc.lease`를 부른다(임대 시간 제한 없음, 닫기·끊김·가져오기로만 바뀜, 내 판단).
    - `doc.change`·`doc.save`·`doc.revert`는 임대 보유 연결만(`doc_not_leased`), 연 적 없는 연결은 `doc_not_open`, 버전 불일치는 `doc_version_mismatch`, 결과가 편집 상한을 넘으면 `fs_too_large`. 읽기 전용 문서의 `doc.lease`는 `fs_too_large`, 바이너리의 `doc.open`은 `fs_binary`. 201번째 경로는 `too_many`.
    - `doc.save`는 버퍼의 기준 디스크 해시와 지금 디스크 해시가 다르면 `fs_conflict{disk_hash}`.
    - `fs.write`가 열린 문서 경로이면 다른 연결이 임대 중일 때 `doc_not_leased`. 쓴 텍스트가 버퍼와 같으면 그 문서를 저장된 것으로 본다(기준 해시 갱신, `dirty=false`, `saved` 이벤트). 충돌 뒤 "내 것으로 덮기"는 이 경로를 쓴다.
    - 이벤트는 그 문서를 연 연결 중 원인 연결을 뺀 곳에 보낸다(디스크 변경은 전부). 변경 텍스트 합이 256 KiB를 넘으면 `changes: None`으로 보내고, 받는 쪽은 `doc.open`으로 다시 받는다.
    - `disconnect`·`close`: 그 연결을 열기 목록에서 빼고 임대를 풀어 `lease`(holder `None`) 이벤트를 보낸다. 열기 목록이 비면 미저장이면 복구 파일에 넘기고(Task 8) 버퍼를 지우고 `unwatch`, `closed`를 부른다.
    - `disk_changed`: 새 해시가 기준 해시와 같으면 무시(내 저장의 메아리). 깨끗한 버퍼는 다시 읽어 버전 +1, `disk` 이벤트(`changes`는 전체 교체, `disk_hash: Some`). 미저장 버퍼는 건드리지 않고 `disk` 이벤트(`changes: None`)만. 파일이 사라지면 `disk_hash: None`.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
// editor/docs.rs
#[test]
fn second_device_sees_live_changes() {
    // a, b open; a leases; a.change(v1, insert "x") → 2; b's outbox gets Doc{kind: Changed, version: 2,
    // changes: Some([...])}; a's outbox gets nothing
}
#[test]
fn only_lease_holder_can_change() { /* b.change → doc_not_leased; b never opened → doc_not_open */ }
#[test]
fn stale_version_is_rejected() { /* change(v1) twice → second doc_version_mismatch, buffer unchanged */ }
#[test]
fn lease_takeover_carries_unsaved_text() {
    // a leases and types "hello" (unsaved); b.lease → DocTextResult{text contains "hello", version 2};
    // a gets Doc{kind: Lease, holder: Some(b)}
}
#[test]
fn save_conflicts_when_disk_moved() { /* external write between open and save → Conflict{disk_hash: Some(new)} */ }
#[test]
fn observer_sees_open_change_save_close_in_order() { /* recorded calls == [opened, changed, saved, closed] */ }
#[test]
fn closing_last_clean_doc_frees_everything() { /* open_count() == 0 and fake watch saw unwatch */ }
#[test]
fn two_hundred_and_first_doc_is_refused() { /* EditorError::TooMany */ }
#[test]
fn large_change_event_omits_changes() { /* 300 KiB insert → peer event changes == None */ }
#[test]
fn fs_write_matching_buffer_marks_saved() { /* dirty buffer; external write; fs.write(text=buffer, base=new) → dirty false */ }
```

```rust
// tests/rpc/editor_docs.rs
#[test]
fn disconnect_keeps_buffer_and_frees_lease() {
    // desktop opens, leases, changes without saving, then drops its socket;
    // phone (second client, already open) gets Doc{kind:"lease", holder:null};
    // phone doc.lease → text includes the unsaved edit; holder.conn of the earlier lease event
    // differs from the phone's
}
#[test]
fn doc_events_reach_only_openers() { /* third client subscribed but not opened gets no "doc" event */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::docs` → 컴파일 실패
- [ ] **Step 3: 구현** — 상태는 `Mutex<BTreeMap<PathBuf, Doc>>` 하나다. `Doc { text, version, base_hash: Option<String>, dirty, lease: Option<(ConnId, Holder)>, openers: BTreeSet<ConnId>, read_only }`. 이 태스크의 복구는 `Recovery`의 빈 구현(저장·꺼내기 모두 아무것도 안 함)으로 두고 Task 8에서 채운다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::docs` 와 `cargo test -p krill-daemon --test rpc editor_docs::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 열린 문서 버퍼와 편집 임대를 가진 DocStore 추가`

### Task 8: 데몬 — 복구 파일(24시간)

**Files:**
- Create: `crates/krill-daemon/src/editor/recovery.rs`
- Modify: `crates/krill-daemon/src/editor/docs.rs`(닫을 때 저장, 열 때 꺼냄), `crates/krill-daemon/src/server.rs`(`restore_services`에서 한 번 `sweep`)
- Test: `editor/recovery.rs`·`editor/docs.rs` `mod tests`

**Interfaces:**
- Consumes: Task 1 `SessionPaths::editor_recovery`, Task 2 `file::{hash, write_atomic}`
- Produces:
  - `RECOVERY_TTL_MS: i64 = 24 * 60 * 60 * 1000`
  - `Recovery::new(dir: PathBuf) -> Self`(디렉터리는 처음 저장할 때 만든다)
  - `store(&self, path: &Path, base_hash: Option<&str>, text: &str, now_ms: i64) -> io::Result<()>` — 파일 이름 `sha256(path).json`, 내용 `{ path, base_hash, text, saved_at_ms }`, 유닉스 권한 0600
  - `take(&self, path: &Path, now_ms: i64) -> io::Result<Option<Recovered>>` — 꺼내면 지운다, 만료분은 지우고 `None`; `Recovered { base_hash: Option<String>, text: String }`
  - `sweep(&self, now_ms: i64) -> io::Result<usize>` — 만료 파일을 지운 개수
  - 복원 규칙: `doc.open`에서 버퍼가 없고 복구본이 있으면 버퍼 = 복구 텍스트, `dirty = true`, 기준 해시 = 복구본의 `base_hash`. 디스크가 그 사이 바뀌었으면 `doc.save`가 `fs_conflict`를 낸다(조용히 덮지 않음). `sweep`은 데몬 시작과 `doc.open` 때만 돈다(타이머 없음).

- [ ] **Step 1: 실패하는 테스트 작성** — `store_then_take_round_trips`, `take_ignores_and_deletes_expired`(`now = saved + TTL + 1`), `sweep_counts_only_expired`, `closing_dirty_doc_writes_recovery_and_reopen_restores`(마지막 연결이 닫음 → 파일 1개, 다시 열면 `dirty: true`, 텍스트 같음, 파일 0개), `recovered_buffer_conflicts_when_disk_moved_on`(복구 뒤 디스크가 바뀌었으면 `save` → `Conflict`), `clean_close_writes_nothing`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::recovery` → 컴파일 실패
- [ ] **Step 3: 구현** — 시간은 인자로 받아 테스트가 고정한다. 데몬 쪽 호출부만 `SystemTime::now()`를 밀리초로 바꾼다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 모든 기기가 닫은 미저장 문서를 24시간 복구 파일로 보관`

### Task 9: 데몬 — `edit.apply` 여러 파일 원자 적용

**Files:**
- Create: `crates/krill-daemon/src/editor/apply.rs`
- Modify: `crates/krill-daemon/src/editor/docs.rs`(`apply` 진입점), `crates/krill-daemon/src/server/methods/editor.rs`
- Test: `editor/apply.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: Task 6 `scope::resolve`, Task 7 `DocStore` 내부 상태
- Produces:
  - `DocStore::apply(&self, conn: ConnId, edits: &[(PathBuf, FileEdit)]) -> Result<EditApplyResult, EditorError>`
  - 충돌 `reason` 값(고정): `"leased"`(다른 연결이 임대), `"version"`(열린 문서인데 기준 버전이 다르거나 `Base::Hash`), `"hash"`(닫힌 파일인데 디스크 해시가 다르거나 `Base::Version`), `"binary"`, `"too_large"`, `"forbidden"`, `"not_found"`, `"range"`(변경 적용 실패), `"duplicate"`(같은 경로가 두 번)
  - 규칙: 모든 파일을 먼저 검사하고 새 텍스트를 메모리에서 만든다. 충돌이 하나라도 있으면 아무것도 바꾸지 않고 `applied: false`와 전체 충돌 목록을 돌려준다. 없으면 열린 문서는 버퍼에(버전 +1, `dirty`, `changed` 이벤트·관찰자), 닫힌 파일은 임시 파일을 모두 쓴 뒤 차례로 rename한다. rename 중 실패하면 이미 바꾼 파일을 원래 바이트로 되돌리고 `EditorError::Io`를 돌려준다. 이 경로의 응답은 `edit_conflict` 오류가 아니라 `applied: false` 결과다.

- [ ] **Step 1: 실패하는 테스트 작성** — `all_or_nothing_when_one_file_is_leased`(파일 3개 중 1개를 다른 연결이 임대 → `applied false`, `conflicts == [{path, "leased"}]`, 나머지 두 파일 디스크·버퍼 그대로), `open_doc_gets_buffer_edit_not_disk`(열린 문서는 디스크 해시가 그대로이고 버퍼 버전 +1, 다른 연결에 `changed` 이벤트), `closed_file_is_written_when_hash_matches`, `wrong_base_kind_conflicts`(열린 문서에 `Hash` → `"version"`), `bad_range_conflicts_without_writing`, `rename_failure_rolls_back`(두 번째 대상 디렉터리를 읽기 전용으로 → 첫 파일 원래 내용, 오류).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::apply` → 컴파일 실패
- [ ] **Step 3: 구현** — 검사와 적용 전체를 `DocStore` 잠금 하나 안에서 한다(파일 크기 상한이 있어 잠금 시간이 묶인다).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::apply` 와 `--test rpc editor_docs::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 여러 파일 수정을 전부 또는 전무로 적용하는 edit.apply 추가`

### Task 10: 데몬 — 열린 파일만 감시(macOS kqueue)

**Files:**
- Create: `crates/krill-daemon/src/platform/watch.rs`, `crates/krill-daemon/src/platform/watch/kqueue.rs`, `crates/krill-daemon/src/platform/watch/none.rs`, `crates/krill-daemon/src/editor/watch.rs`
- Modify: `crates/krill-daemon/src/platform.rs`(`pub(crate) mod watch;`), `crates/krill-daemon/src/editor.rs`(실제 `Watch` 연결)
- Test: `editor/watch.rs` `mod tests`(macOS에서만 실행), `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: Task 7 `Watch`, `DocStore::disk_changed`
- Produces:
  - `editor::watch::FileWatcher::new(on_change: Box<dyn Fn(&Path) + Send + Sync>) -> Arc<Self>`, `impl Watch for FileWatcher`, `is_running(&self) -> bool`
  - 상수 `DEBOUNCE: Duration = 100ms`
  - 규칙: 첫 `watch`에서 스레드 `editor-watch`를 띄우고, 감시 목록이 비면 스레드가 끝난다. 파일 fd에 `NOTE_WRITE | NOTE_EXTEND | NOTE_ATTRIB | NOTE_DELETE | NOTE_RENAME`을 건다. 삭제·rename이면 fd를 닫고 디바운스 뒤 같은 경로를 다시 연다. 파일이 없으면 부모 디렉터리에 `NOTE_WRITE`를 걸어 다시 생기기를 기다린다. 깨우기는 `EVFILT_USER`로 해서 유휴 중 주기적으로 깨어나지 않는다. macOS 밖에서는 `none.rs`가 아무것도 하지 않는다(Linux는 보류, Windows 데몬은 범위 밖).
  - `kqueue.rs`만 `#![expect(unsafe_code, reason = "rustix kevent is unsafe because registered descriptors must outlive the queue")]`, 각 `unsafe` 앞에 `// SAFETY:`.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
#[cfg(target_os = "macos")]
fn atomic_rename_by_agent_is_seen() {
    // watch a.txt; write tmp then rename over a.txt → on_change(a.txt) within 2 s;
    // a second plain write afterwards is also reported (re-armed on the new inode)
}
#[test]
#[cfg(target_os = "macos")]
fn deleted_then_recreated_is_seen() { /* remove → report; create again → report */ }
#[test]
#[cfg(target_os = "macos")]
fn watch_thread_exits_when_last_path_is_unwatched() { /* watch, unwatch → !is_running() within 1 s */ }
#[test]
#[cfg(target_os = "macos")]
fn burst_is_debounced() { /* 20 writes in 20 ms → at most 2 reports */ }
```

```rust
// tests/rpc/editor_docs.rs (both tests #[cfg(target_os = "macos")]: other platforms have no watcher)
#[test]
fn own_save_does_not_raise_disk_event() {
    // a leases, changes, saves; b (opener) gets "saved" and then no "doc" event of kind "disk" within 500 ms
}
#[test]
fn agent_write_reloads_clean_doc_and_flags_dirty_doc() {
    // clean: external write → b gets kind "disk" with changes Some([{range: null, text: new}]);
    // dirty: external write → kind "disk", changes null, disk_hash new; then doc.save → "fs_conflict"
}
```

```rust
// editor.rs mod tests (in-process Editor with a temp SessionPaths)
#[test]
#[cfg(target_os = "macos")]
fn closing_editor_releases_watch_and_buffers() {
    // two actors open and close the same doc → Editor::idle() == true
    // (open_count 0, watcher not running, no searches)
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::watch` → 컴파일 실패
- [ ] **Step 3: 구현** — 감시 이벤트는 경로 맵으로 모아 디바운스 뒤 `on_change`를 잠금 밖에서 부른다. `Editor::new`가 `Weak<DocStore>`를 잡은 클로저로 `disk_changed`를 연결한다. `Editor::idle(&self) -> bool`(테스트·진단용)을 더한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::` 와 `--test rpc editor_docs::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 열린 문서만 감시하고 바깥 변경을 문서에 반영`

### Task 11: 데몬 — `search.text` 스트리밍·취소, `search.files`

**Files:**
- Create: `crates/krill-daemon/src/editor/search.rs`
- Modify: `crates/krill-daemon/src/editor.rs`(`Editor.searches`, `disconnected`가 그 연결의 검색 취소), `crates/krill-daemon/src/server/methods/editor.rs`
- Test: `crates/krill-daemon/tests/rpc/search.rs`(새 파일, `tests/rpc.rs`에 모듈 추가)

**Interfaces:**
- Consumes: Task 4 `search::{text, files, TextQuery}`, Task 5 `Outbox`, Task 6 `scope::resolve`
- Produces:
  - `MAX_SEARCHES: usize = 4`
  - `Searches::start(&self, conn: ConnId, query: TextQuery, outbox: Arc<Outbox>) -> Result<u64, EditorError>` — 동시 4개를 넘으면 `search_too_many`. 검색마다 스레드 `editor-search` 하나, 끝나면 사라진다.
  - `Searches::cancel(&self, conn: ConnId, id: u64) -> Result<(), EditorError>` — 다른 연결의 ID는 `not_found`
  - `Searches::cancel_conn(&self, conn: ConnId)`
  - 이벤트: 배치마다 `SearchHits { id, hits, done: false, truncated: false }`, 끝에 `{ hits: [], done: true, truncated }` 한 번. 우편함이 넘치면(`send == false`) 검색을 멈추고 마지막 이벤트를 보내지 않는다(받는 쪽은 `Missed`로 끝을 안다). 취소하면 `done: true` 이벤트를 보낸다.
  - `search.files`는 동기 응답이다. 결과 JSON이 응답 예산(`RESPONSE_BYTES - 128`)을 넘으면 거기서 잘라 `truncated: true`.

- [ ] **Step 1: 실패하는 테스트 작성** — `search_streams_batches_then_done`(파일 3개 일치 → 이벤트 hits 합이 3, 마지막 `done: true`), `search_respects_gitignore_over_rpc`, `search_root_outside_projects_is_forbidden`, `fifth_search_is_too_many`(아주 큰 트리에서 검색 4개 진행 중 다섯 번째 → `"search_too_many"`), `cancel_ends_search`(`search.cancel` 뒤 `done: true` 이벤트, 다른 클라이언트의 cancel은 `not_found`), `disconnect_cancels_searches`(`editor.rs` 단위 테스트: 검색 중 `disconnected(conn)` → 1초 안에 `Editor::idle()`), `search_files_truncates_by_budget`(긴 이름 파일 20,000개 → `truncated: true`, 응답 성공).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc search::` → FAIL
- [ ] **Step 3: 구현** — `search.text`의 `key`는 Task 6 `Receipts`를 거쳐 같은 `request_id` 재시도에 같은 `id`를 돌려준다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --test rpc search::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 스트리밍 전체 검색과 파일 목록 RPC 추가`

### Task 12: 데몬 — git blame·이력·show·hunk RPC

**Files:**
- Modify: `crates/krill-daemon/src/server/methods/git.rs`, `crates/krill-daemon/src/server/methods.rs`(git 확장 메서드 분기)
- Test: `crates/krill-daemon/tests/rpc/git.rs`

**Interfaces:**
- Consumes: Task 3 `git::{blame, log_file, show, apply_hunk, patch_paths, HunkTarget}`, Task 6 `scope::resolve`·`Receipts`, Task 7 `DocStore::{is_dirty, disk_changed}`
- Produces:
  - `git.blame`·`git.log_file`·`git.show`·`git.stage_hunk`·`git.revert_hunk`는 모두 경로 범위를 먼저 확인한다(`git.show`는 지금 없는 옛 경로도 받도록 Task 6 `resolve`의 조상 규칙을 쓴다).
  - `git.blame` 결과가 응답 예산을 넘으면 `response_too_large`(기존 동작). `git.show`는 큰 텍스트 응답 상한(Task 5)을 쓰고, 바이너리면 `fs_binary`.
  - hunk: `patch_paths`의 모든 경로가 요청 파일의 저장소 상대 경로와 같아야 한다(아니면 `invalid_params`). patch 1 MiB 초과는 `invalid_params`.
  - `git.revert_hunk`: 그 파일이 열려 있고 미저장이면 `edit_conflict`(버퍼와 디스크가 갈라지지 않게). 열려 있고 깨끗하면 적용 뒤 바로 `disk_changed`를 불러 감시를 기다리지 않고 버퍼를 다시 읽는다.

- [ ] **Step 1: 실패하는 테스트 작성** — `blame_over_rpc`(묶음 수와 `author`), `log_file_over_rpc_limits`, `show_head_after_edit`(작업 트리 수정 뒤 `HEAD` 텍스트가 옛 내용), `show_binary_is_fs_binary`, `stage_hunk_rejects_patch_for_other_file`(`b`의 hunk를 `a` 경로로 → `invalid_params`), `stage_then_status_shows_staged`(`git.status`의 그 항목 `index == 'M'`), `revert_hunk_on_dirty_open_doc_is_edit_conflict`, `revert_hunk_reloads_clean_open_doc`(다른 연결에 `disk` 이벤트, `doc.open` 텍스트 = HEAD 내용).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc git::` → FAIL
- [ ] **Step 3: 구현** — 기존 `git_error`에 `fs_too_large`·`invalid_params` 코드 매핑을 더한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --test rpc git::` 와 `scripts/check-rust.sh` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 편집기용 git blame·파일 이력·show·hunk RPC 추가`

---

## 다음 계획에 넘기는 약속

- 계획 2: `DocStore::add_observer`로 붙는다. 관찰자는 잠금 안에서 불리므로 `DocStore`를 다시 부르지 않는다. 서버발 이벤트(`Event::Lsp`)는 `Editor.outbox.send`/`send_all`로 보낸다. `Peer`·`ConnId`·`Actor`·`EditorError`·`Receipts`를 재사용한다.
- 계획 4·7(앱): `doc.open`은 임대를 주지 않으니 편집하려면 `doc.lease`를 부른다. `changed` 이벤트의 `changes: null`과 이벤트 스트림의 `missed`는 `doc.open`으로 다시 받으라는 뜻이다. 충돌 뒤 "내 것으로 덮기"는 `fs.write { text: 버퍼, base_hash: 새 디스크 해시 }`다. `doc.save`의 충돌 오류는 `data.disk_hash`를 준다.

## 자체 검토

- **설계 대비:** 2절 해시 조건 저장·충돌(Task 6·7), 열린 파일만 감시·닫으면 해제·미저장 시 충돌 표시(Task 10), 5만 줄/5 MB 읽기 전용·바이너리(Task 2·7), 3절 열린 문서 버퍼·임대·임대 이어받기·끊김·복구 24시간(Task 7·8), `edit.apply` 전부 또는 전무(Task 9), 4절 검색 정규식·대소문자·단어·glob·`.gitignore`·1만 개·스트리밍(Task 4·11), git blame·hunk·파일 이력(Task 3·12), 8절 RPC 목록(Task 1). `fs.watch`·`fs.unwatch`는 계약에서 `doc.open`·`doc.close`에 흡수됐다. 목표 7(편집기를 안 쓸 때 메모리 그대로)은 Task 5 빈 우편함, Task 10·11 `Editor::idle`로 확인한다.
- **타입 일관성:** `Change`·`Holder`·`SearchHit`·`BlameLine`·`FileCommit`은 Task 1에서 정하고 이후 그대로 쓴다. `DocStore` 메서드 이름은 Task 7에서 정하고 Task 8–12가 같은 이름을 쓴다.
- **비율:** 코드 블록은 테스트 이름과 핵심 단언만 담고, 본문은 시그니처·규칙·상수로 둔다.

## 개요 계약에 대한 메모

계약은 바꾸지 않았다. 아래는 개요 문서를 고칠 때 볼 것이다.

1. **`RequestKey.caller.terminal`:** 기존 `RequestKey`는 터미널 ID를 요구하지만 앱 기기에는 터미널이 없다. 이 계획은 앱이 `terminal: 0`을 보내고 데몬이 편집기 메서드에서 `caller`를 무시하게 했다. 편집기 전용 `{ request_id }` 키가 더 맞다.
2. **연결이 자기 `Holder.conn`을 모른다:** `lease` 이벤트의 holder가 자기인지 판단할 수 없다. 이 계획은 `doc.open`이 임대를 주지 않게 해서 앱이 `doc.lease` 성공으로 자기 임대를 안다. `hello` 결과나 `doc.open` 결과에 자기 `conn`을 넣는 편이 낫다.
3. **응답 크기:** 기존 응답 대기열 상한(1 MiB)으로는 5 MB 편집 상한의 파일을 돌려줄 수 없다. 이 계획은 텍스트를 돌려주는 다섯 메서드에 `MAX_PAYLOAD`(16 MiB) 응답을 허용하고, `fs_too_large`의 기준을 읽기 8 MiB로 정했다. 개요에 이 기준이 없다.
4. **이벤트 스트림 상한(4 MiB):** 큰 전체 교체를 이벤트로 보낼 수 없어 `changes: None`을 "다시 받기" 뜻으로 썼다. 개요에 이 뜻을 적어야 계획 4·7이 따른다.
5. **충돌 뒤 덮어쓰기 경로가 없다:** `doc.save`에 강제 옵션이 없어 `fs.write`(버퍼와 같은 텍스트, 새 디스크 해시)를 저장으로 인정했다. `doc.save { base_hash }` 같은 명시 경로가 낫다.
6. **`edit_conflict`의 쓰임:** `edit.apply`는 계약대로 `applied: false` 결과를 돌려주므로 이 오류 코드를 쓰지 않는다. 이 계획은 `git.revert_hunk`가 미저장 열린 문서를 만났을 때 쓴다.
7. **`DocOpenResult.disk_hash: String`:** 열린 뒤 파일이 지워지면 값이 없다. 이 계획은 빈 문자열을 쓴다. `Option<String>`이 맞다.
8. **`search.files`의 절대 경로:** 1 MiB 응답 안에 약 1만 개만 들어간다. 큰 저장소의 빠른 열기에는 root 상대 경로가 낫다.
9. **이벤트 와이어 태그:** `Event`는 `rename_all = "lowercase"`라 `SearchHits`가 `"searchhits"`가 된다. 이 계획은 `"search_hits"`로 명시했다. 개요가 태그 문자열을 적어 두면 앱 계획이 헷갈리지 않는다.
10. **`DocObserver` 인자 타입과 호출 문맥:** 개요는 타입을 적지 않았다. 이 계획은 `&Path`·`i64`·`&str`·`&[Change]`로 정하고 `DocStore` 잠금 안에서 부른다. 계획 2는 관찰자 안에서 `DocStore`를 다시 부르면 안 된다.
11. **UTF-16 변경 적용의 중복:** 계층 규칙상 데몬은 `krill-editor`(frontend)의 `text` 모듈을 쓸 수 없어 `krill-core::editor::text`에 같은 규칙을 따로 둔다. 두 구현이 같은 테스트 벡터를 쓰도록 계획 3에 알린다.
