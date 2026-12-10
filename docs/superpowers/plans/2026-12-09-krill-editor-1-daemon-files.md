# krill 편집기 계획 1 — 데몬 파일·문서·검색·git 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데몬이 편집기용 파일 읽기·쓰기(해시 조건), 열린 문서 버퍼·버전·편집 임대, 여러 파일 원자 적용(텍스트 수정·파일 만들기·이름 바꾸기·지우기), 열린 파일만의 감시, 24시간 복구 파일, `.gitignore`를 따르는 스트리밍 전체 검색, git 파일 단위 확장(blame·이력·show·hunk)을 RPC로 제공한다. 데몬과 앱이 함께 쓰는 위치·변경 적용·파일 URI·언어 표를 `krill-protocol`에 한 벌만 만든다.

**Architecture:** 와이어 타입은 `krill-protocol::editor`(새 모듈)와 기존 `git.rs`에 둔다. 데몬과 `krill-editor`(client 계층)가 똑같이 해석해야 하는 위치·변경 적용(`text`), 파일 URI(`uri`), 확장자 → 언어 표(`lsp::Lang`)는 두 쪽이 함께 쓸 수 있는 `krill-protocol`에 둔다(Task 2). 파일 규칙과 외부 명령(파일 분류·해시·원자 쓰기, 검색, git 래퍼)은 `krill-core`에, 상태를 가진 부분(연결 식별, 연결별 이벤트 우편함, `DocStore`, 복구 파일, 감시, 검색 스레드)은 `krill-daemon::editor`에 둔다. 아무 문서도 열려 있지 않고 검색이 없으면 데몬에는 빈 맵만 남고 편집기 스레드는 하나도 없다.

**Tech Stack:** Rust 1.96.1, serde, sha2(기존), 새 의존성 `notify`(`CC0-1.0`, 파일 감시, 사용자 승인 2026-12-10)와 `ignore`·`grep-searcher`·`grep-regex`·`grep-matcher`(모두 `Unlicense OR MIT`)

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md), 계약: [2026-12-09-krill-editor-0-overview.md](2026-12-09-krill-editor-0-overview.md) 계약 1–3

## Global Constraints

- 코드 규칙은 `CLAUDE.md`를 따른다. 배포 코드에 `unwrap`·`expect`·`panic!`·`println!`·인덱스 접근 금지, 함수 80줄·인자 6개·중첩 4단계·인지 복잡도 15 이하, `mod.rs` 금지, 주석은 영어, `#[allow]` 금지. 이 계획은 `unsafe`를 쓰지 않는다.
- 각 태스크의 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약`이고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.
- 계층 표는 바꾸지 않는다. 이 계획은 새 크레이트를 만들지 않는다.
- 새 외부 의존성은 `notify`, `ignore`, `grep-searcher`, `grep-regex`, `grep-matcher` 다섯이다. 구현 시점 최신 안정판을 `=x.y.z`로 고정하고 `cargo deny check`를 통과시킨다. `notify`의 `CC0-1.0`은 Task 11의 첫 단계가 `deny.toml` 허용 목록에 더하고, 그 변경만 담은 커밋으로 넣는다.
- 개요 계약 1–3의 메서드 이름·필드·이벤트·오류 코드를 그대로 쓴다. 개요와 맞지 않거나 개요가 정하지 않아 가정한 것은 맨 끝 "개요 반영 결과"에 적는다.
- 위치는 `{ line, character }`, `character`는 UTF-16 코드 단위, 줄은 0부터. 한 요청의 변경 목록은 순차 적용한다. 해시는 파일 바이트의 sha256 소문자 hex. 경로는 데몬 머신의 절대 경로 문자열.
- 상한(값을 그대로 상수로 둔다): 열린 문서 200개, 편집 상한 50,000줄 또는 5 MiB(`5 * 1024 * 1024` 바이트, 넘으면 읽기 전용), 읽기 상한 8 MiB(넘으면 `fs_too_large`), 텍스트·줄 목록 응답 16 MiB(`wire::MAX_PAYLOAD`, 여섯 메서드), 이벤트 4 MiB(`wire::MAX_PENDING`, 넘는 `Doc` 이벤트는 `changes: None`), 검색 결과 10,000개, 동시 검색 4개(데몬 전체), 복구 파일 24시간, `git.log_file` limit 1–200, hunk patch 1 MiB.
- 메모리: 열린 문서·검색이 없을 때 데몬에 편집기 스레드가 없고 버퍼·감시가 없다. 감시는 열린 문서 경로에만 두고, 저장소 전체 감시자나 주기 스캔을 두지 않는다.
- 편집기 오류는 orch와 같은 모양으로 낸다: `RpcError { code: -32003, message: <오류 코드>, data: {"detail": …} }`. 예외는 잘못된 인자(`-32602 "invalid_params"`)와 열린 문서 수 초과(`-32005 "too_many"`, 기존 코드).
- `fs.list`(GUI 계획 5 Task 7)와 그 파일(`krill-protocol/src/fs.rs`, `methods/fs.rs`)은 건드리지 않는다. 이 계획의 파일 메서드는 `editor.rs`에 둔다.
- 감시는 macOS(FSEvents)와 Windows(ReadDirectoryChangesW)에서 동작하고 테스트도 두 플랫폼 CI에서 돈다. Linux는 `notify`가 inotify로 컴파일되지만 검증하지 않는다(Linux 보류).

## Review Focus

1. **한글·이모지가 섞인 줄의 편집:** `character`가 UTF-16 단위라 "한글😀a"에서 이모지 뒤 위치는 4다. 서러게이트 쌍 가운데(3)를 가리키면 쌍 앞(2)으로 내리고 버퍼를 깨지 않는다. → Task 2 `applies_utf16_ranges_with_hangul_and_emoji`, `position_inside_surrogate_pair_snaps_before`.
2. **심볼릭 링크로 프로젝트 밖 탈출:** 등록된 저장소 안의 `link -> /etc`를 통해 `link/hosts`를 읽거나 쓰면 `fs_forbidden`이다. → Task 6 `symlink_escape_is_forbidden`.
3. **1 MiB 넘는 파일 열기:** 기존 응답 대기열 상한이 1 MiB라 3 MB 소스 파일이 `response_too_large`로 막히면 안 된다. → Task 5 `text_reply_above_one_mib_is_admitted`, Task 6 `fs_read_three_megabytes`.
4. **편집 중인 기기의 연결이 끊김:** 데스크톱이 저장하지 않은 채 끊기면 임대만 풀리고 폰이 `doc.lease`로 저장 안 된 내용을 그대로 받는다. → Task 7 `disconnect_keeps_buffer_and_frees_lease`.
5. **에이전트의 원자 저장(임시 파일 + rename)과 내 저장의 메아리:** 열린 문서를 에이전트가 rename으로 바꾸면 감시가 따라가고, 내 `doc.save`가 만든 변경은 `disk` 이벤트를 만들지 않는다. → Task 11 `atomic_rename_by_agent_is_seen`, `own_save_does_not_raise_disk_event`.
6. **열린 문서의 이름 바꾸기:** `edit.apply`의 `Rename`이 미저장 버퍼·임대·열기 목록을 새 경로로 옮기고, 한 단계라도 기준이 안 맞으면 앞 단계의 파일 만들기·지우기까지 아무것도 남지 않는다. → Task 10 `rename_moves_open_doc_buffer_and_lease`, `failed_step_leaves_everything`.

---

### Task 1: 프로토콜 — `editor` 모듈, 위치 타입, git 확장 타입, 이벤트, 오류 코드

**Files:**
- Create: `crates/krill-protocol/src/editor.rs`, `crates/krill-protocol/src/text.rs`(이 태스크는 와이어 타입만, 함수는 Task 2)
- Modify: `crates/krill-protocol/src/lib.rs`(`pub mod editor; pub mod text;`), `crates/krill-protocol/src/api.rs`(`METHODS`, `Event`), `crates/krill-protocol/src/git.rs`, `crates/krill-protocol/src/errors.rs`, `crates/krill-protocol/src/paths.rs`
- Test: `crates/krill-protocol/src/editor.rs` 안 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces (`krill_protocol::text`, 계약 1): `Position { line: u32, character: u32 }`(`Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize`), `Range { start: Position, end: Position }`, `Change { #[serde(default, skip_serializing_if = "Option::is_none")] range: Option<Range>, text: String }`(LSP의 `rangeLength`는 무시)
- Produces (`krill_protocol::editor`):
  - 메서드 상수: `FS_READ = "fs.read"`, `FS_WRITE = "fs.write"`, `DOC_OPEN = "doc.open"`, `DOC_CLOSE = "doc.close"`, `DOC_CHANGE = "doc.change"`, `DOC_LEASE = "doc.lease"`, `DOC_SAVE = "doc.save"`, `DOC_REVERT = "doc.revert"`, `EDIT_APPLY = "edit.apply"`, `SEARCH_TEXT = "search.text"`, `SEARCH_CANCEL = "search.cancel"`, `SEARCH_FILES = "search.files"`, `FS_PROJECT_DIR = "fs.project_dir"`, `EDITOR_SETTINGS = "editor.settings"`
  - `EditKey { request_id: String }`(계약 2 "요청 키"). 기존 `orch::RequestKey`는 쓰지 않는다.
  - `Holder { conn: String, device: String }`
  - `FsReadParams { path }` → `FsReadResult { text: Option<String>, binary: bool, hash: String, read_only: bool }`
  - `FsWriteParams { key: EditKey, path, text, base_hash: Option<String> }` → `HashResult { hash }`
  - `DocPathParams { path }`(`doc.open`·`doc.close`), `DocKeyParams { key, path }`(`doc.lease`·`doc.revert`), `DocSaveParams { key, path, base_hash: Option<String>, expect_missing?: bool }`, `DocChangeParams { key, path, version: i64, changes: Vec<Change> }`
  - `DocOpenResult { path: String, version: i64, text: String, disk_hash: Option<String>, dirty: bool, lease: Option<Holder>, you: Holder, read_only: bool }`, `DocLeaseResult { version, text, you: Holder }`, `DocVersionResult { version }`, `DocTextResult { version, text }`(`doc.revert`)
  - `Base`: `#[serde(rename_all = "lowercase")] enum { Version(i64), Hash(String) }` → JSON `{"version":3}` / `{"hash":"…"}`
  - `EditStep`: `#[serde(tag = "kind", rename_all = "lowercase")] enum { Text { path, base: Base, changes: Vec<Change> }, Create { path, overwrite: bool, ignore_if_exists: bool }, Rename { from, to, overwrite: bool, ignore_if_exists: bool }, Delete { path, recursive: bool, ignore_if_not_exists: bool } }`. `bool` 필드는 `#[serde(default)]`(없으면 `false`).
  - `EditApplyParams { key, steps: Vec<EditStep> }`, `EditConflict { path, reason: String }`, `EditApplyResult { applied: bool, conflicts: Vec<EditConflict> }`
  - `SearchTextParams { key, root, query, regex: bool, case: bool, word: bool, include: Vec<String>, exclude: Vec<String> }` → `SearchStarted { id: u64 }`; `SearchCancelParams { id: u64 }`; `SearchFilesParams { root }` → `SearchFilesResult { paths: Vec<String>, truncated: bool }`(`root` 상대 경로); `SearchHit { path, line: u32, character: u32, end_character: u32, preview: String }`
  - `FsProjectDirParams { path }` → `FsProjectDirResult { dir: String }`(계약 2 `fs.project_dir`)
  - `RunTemplate { lang: String, test: Option<String>, main: Option<String> }`(계약 4 `run_targets`의 `templates` 원소, 모양은 계획 3 Task 7이 정한 것을 여기로 옮겨 데몬·`krill-editor`·브리지가 같이 쓴다. `test`·`main`은 `#[serde(default)]`)
  - `EditorSettingsParams { lang: String }` → `EditorSettingsResult { run_templates: Vec<RunTemplate> }`(계약 2 `editor.settings`)
  - `DocEventKind`: `#[serde(rename_all = "lowercase")] enum { Changed, Lease, Disk, Saved, Renamed }`
- Produces (`api::Event`, 태그는 variant마다 명시): `#[serde(rename = "doc")] Doc { path: String, kind: DocEventKind, version: i64, changes: Option<Vec<Change>>, holder: Option<Holder>, disk_hash: Option<String>, new_path: Option<String> }`, `#[serde(rename = "search_hits")] SearchHits { id: u64, hits: Vec<SearchHit>, done: bool, truncated: bool }`
- Produces (`git.rs`): `GIT_BLAME = "git.blame"`, `GIT_LOG_FILE = "git.log_file"`, `GIT_SHOW = "git.show"`, `GIT_STAGE_HUNK = "git.stage_hunk"`, `GIT_REVERT_HUNK = "git.revert_hunk"`; `GitPathParams { path }`, `BlameLine { line: u32, commit: String, author: String, time: String, summary: String }`(줄 하나, `line`은 0부터, `time`은 RFC 3339, 커밋 안 된 줄의 `commit`은 40자 `0`), `GitBlameResult { lines: Vec<BlameLine> }`, `GitLogFileParams { path, limit: u32 }`, `FileCommit { commit: String, author: String, time: String, subject: String }`, `GitLogFileResult { commits: Vec<FileCommit> }`, `GitShowParams { path, commit }`, `GitShowResult { text }`, `GitHunkParams { key: EditKey, path, patch }`
- Produces (`errors.rs`): `FS_CONFLICT = "fs_conflict"`, `FS_FORBIDDEN = "fs_forbidden"`, `FS_TOO_LARGE = "fs_too_large"`, `FS_BINARY = "fs_binary"`, `DOC_NOT_OPEN = "doc_not_open"`, `DOC_NOT_LEASED = "doc_not_leased"`, `DOC_VERSION_MISMATCH = "doc_version_mismatch"`, `EDIT_CONFLICT = "edit_conflict"`, `INVALID_RANGE = "invalid_range"`, `SEARCH_TOO_MANY = "search_too_many"`. LSP 코드는 계획 2가 더한다. `not_found`·`request_conflict`는 기존 것을 쓴다.
- Produces (`paths.rs`): `SessionPaths::editor_recovery(&self) -> PathBuf` = `root.join("editor-recovery")`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn base_is_externally_tagged() {
    assert_eq!(serde_json::to_value(Base::Version(3)).unwrap(), json!({"version": 3}));
    assert_eq!(serde_json::to_value(Base::Hash("ab".into())).unwrap(), json!({"hash": "ab"}));
}

#[test]
fn edit_steps_are_tagged_by_kind_and_flags_default_false() {
    let step: EditStep = serde_json::from_value(json!({"kind": "rename", "from": "/r/a", "to": "/r/b"})).unwrap();
    assert_eq!(step, EditStep::Rename { from: "/r/a".into(), to: "/r/b".into(),
        overwrite: false, ignore_if_exists: false });
    let text = EditStep::Text { path: "/r/a".into(), base: Base::Version(2), changes: vec![] };
    assert_eq!(serde_json::to_value(&text).unwrap()["kind"], "text");
}

#[test]
fn whole_document_change_omits_range() {
    let change: Change = serde_json::from_value(json!({"range": null, "text": "x"})).unwrap();
    assert!(change.range.is_none());
    assert_eq!(serde_json::to_value(&change).unwrap(), json!({"text": "x"}));
}

#[test]
fn editor_events_use_explicit_tags() {
    let hits = Event::SearchHits { id: 1, hits: vec![], done: true, truncated: false };
    assert_eq!(serde_json::to_value(&hits).unwrap()["type"], "search_hits");
    let doc = Event::Doc { path: "/r/a".into(), kind: DocEventKind::Renamed, version: 2,
        changes: None, holder: None, disk_hash: None, new_path: Some("/r/b".into()) };
    let value = serde_json::to_value(&doc).unwrap();
    assert_eq!((value["type"].as_str(), value["kind"].as_str(), value["new_path"].as_str()),
        (Some("doc"), Some("renamed"), Some("/r/b")));
}

#[test]
fn search_hit_carries_end_character() {
    let hit = SearchHit { path: "/r/a".into(), line: 0, character: 2, end_character: 5, preview: "x".into() };
    assert_eq!(serde_json::to_value(&hit).unwrap()["end_character"], 5);
}

#[test]
fn every_editor_method_is_advertised() {
    for method in [FS_READ, FS_WRITE, DOC_OPEN, DOC_CLOSE, DOC_CHANGE, DOC_LEASE, DOC_SAVE,
        DOC_REVERT, EDIT_APPLY, SEARCH_TEXT, SEARCH_CANCEL, SEARCH_FILES, FS_PROJECT_DIR,
        EDITOR_SETTINGS, GIT_BLAME, GIT_LOG_FILE, GIT_SHOW, GIT_STAGE_HUNK, GIT_REVERT_HUNK] {
        assert!(api::METHODS.contains(&method), "{method}");
    }
}

#[test]
fn run_template_fields_default_to_none() {
    let template: RunTemplate = serde_json::from_value(json!({"lang": "rust", "test": "cargo test {name}"})).unwrap();
    assert_eq!(template, RunTemplate { lang: "rust".into(), test: Some("cargo test {name}".into()), main: None });
    let result = EditorSettingsResult { run_templates: vec![template] };
    assert_eq!(serde_json::to_value(&result).unwrap()["run_templates"][0]["lang"], "rust");
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol editor` → 컴파일 실패(`Base` 없음)
- [ ] **Step 3: 구현** — 모든 공개 타입에 `Clone, Debug, Deserialize, Eq, PartialEq, Serialize`와 문서 주석을 단다. `Event`의 기존 `rename_all = "lowercase"`는 그대로 두고, 새 variant에 `#[serde(rename = "…")]`를 명시한다. `hello::PROTOCOL`은 바꾸지 않는다(새 메서드는 `METHODS` 광고로 알린다).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol` → PASS
- [ ] **Step 5: 커밋** — `feat(protocol): 편집기 파일·문서·검색·git 확장 메서드와 이벤트 추가`

### Task 2: 프로토콜 — 공유 `text`·`uri`·언어 표(`lsp::Lang`)

데몬(`doc.change`, `edit.apply`)과 앱(`krill-editor`의 강조)이 같은 `Change`를 같은 바이트로 적용해야 한다. 둘이 따로 구현하면 한글·CRLF·범위 밖 위치 처리에서 갈라지고, 그 결과는 실패 조건 "내용이 섞인다"다. 데몬은 client 크레이트를, `krill-editor`는 core 크레이트를 쓸 수 없으므로 둘 다 쓰는 `protocol`에 둔다. `krill-core`에는 따로 구현하지 않는다. 파일 URI와 확장자 → 언어 표도 같은 이유로 여기 둔다(계획 2의 `didOpen`과 앱 요청의 `textDocument.uri`가 같은 문자열이어야 한다). 외부 의존성은 없다. 계획 3은 이 태스크가 끝난 뒤 시작할 수 있다.

**Files:**
- Create: `crates/krill-protocol/src/uri.rs`, `crates/krill-protocol/src/lsp.rs`
- Modify: `crates/krill-protocol/src/text.rs`(Task 1의 타입에 함수 추가), `crates/krill-protocol/src/lib.rs`(`pub mod uri; pub mod lsp;`)
- Test: 각 파일 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces (`krill_protocol::text`, 계약 1):
  - `pub enum TextError { InvalidRange }`(`Display`는 `"invalid_range"`)
  - `pub fn apply(text: &mut String, changes: &[Change]) -> Result<(), TextError>` — 순차 적용. 하나라도 실패하면 `text`는 그대로
  - `pub fn offset_of(text: &str, pos: Position) -> usize` — UTF-16 위치 → UTF-8 바이트 offset(잘라 냄)
  - `pub fn position_of(text: &str, offset: usize) -> Position`
  - `pub struct LineIndex`(`Clone, Debug, PartialEq, Eq`): `new(text: &str) -> Self`, `line_count(&self) -> u32`, `line_span(&self, text: &str, line: u32) -> Option<std::ops::Range<usize>>`(줄바꿈 제외), `offset(&self, text: &str, pos: Position) -> usize`, `position(&self, text: &str, offset: usize) -> Position`
  - `pub struct ByteEdit { pub start: usize, pub old_end: usize, pub new_end: usize }`
  - `pub fn apply_change(text: &mut String, index: &mut LineIndex, change: &Change) -> Result<ByteEdit, TextError>` — 한 변경을 적용하고 색인을 증분 갱신한다(계획 3의 증분 파싱용)
  - `pub fn utf16_len(s: &str) -> u32`, `pub fn utf16_to_byte(line: &str, character: u32) -> usize`, `pub fn byte_to_utf16(line: &str, byte: usize) -> u32`
- Produces (`krill_protocol::uri`, 계약 1): `pub fn file_uri(path: &str) -> String`, `pub fn path_of(uri: &str) -> Option<PathBuf>`
- Produces (`krill_protocol::lsp`, 계약 1): `pub enum Lang { Rust, Typescript, Javascript, Dart, Java, Kotlin, Csharp, C, Python, Go }`(`Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash`, serde lowercase), `Lang::ALL: [Lang; 10]`, `Lang::id(self) -> &'static str`, `impl FromStr for Lang`(`id()`의 역, 열 개 id만, 대소문자 구분, 실패는 `Err(())`), `pub fn lang_of(path: &str) -> Option<Lang>`, `pub fn server_lang(lang: Lang) -> Lang`(`Javascript` → `Typescript`, 나머지는 자기 자신. 언어 서버 인스턴스 키), `pub fn language_id(path: &str) -> Option<&'static str>`(LSP `didOpen`의 `languageId`: 확장자 `tsx` → `"typescriptreact"`, `jsx` → `"javascriptreact"`, 그 밖은 `lang_of(path)`의 `id()`). 계획 2는 이 넷을 쓰기만 하고 같은 파일에 `lsp.*` RPC 타입을 더한다.

규칙(계약 1을 따르고, 계약이 정하지 않은 부분을 여기서 정한다):
- 줄바꿈은 `\n`, `\r\n`, `\r`(LSP와 같다). 줄 수는 줄바꿈 수 + 1. 줄바꿈 바이트는 그대로 보존한다.
- 줄 길이를 넘는 `character`는 줄 끝(줄바꿈 앞), 마지막 줄을 넘는 `line`은 문서 끝으로 잘라 낸다. 서러게이트 쌍 가운데는 그 글자 앞으로 내린다. 바이트 offset이 글자 경계가 아니면 앞 경계로 내린다.
- 뒤집힌 범위는 자르기 전 원래 위치로 판정한다: `range.start > range.end`(`Position`의 `Ord`)면 `InvalidRange`. 자르기와 내리기는 순서를 보존하므로 판정을 통과한 범위는 자른 뒤에도 뒤집히지 않는다. `apply`는 모든 변경의 범위를 먼저 판정하고, 통과하면 차례로 적용한다(그래서 실패 시 `text`가 그대로다).
- `apply_change`의 색인 갱신: 시작 줄의 시작점부터 새 텍스트 끝 다음 한 글자까지 다시 훑고(`\r` 뒤 `\n` 결합을 잡으려고), 옛 `old_end` 뒤의 줄 시작점은 `new_end - old_end`만큼 옮긴다.
- URI: 경로가 `X:\` 또는 `X:/`(Windows 드라이브)로 시작하면 `\`를 `/`로 바꾸고 앞에 `/`를 붙인다. 그 뒤 `A–Z a–z 0–9 - . _ ~ /`와 드라이브 뒤 `:` 밖의 바이트는 대문자 `%XX`로 바꾸고 앞에 `file://`를 붙인다. `path_of`는 `file://` 뒤 authority가 비었거나 `localhost`인 것만 받고, 대소문자 hex를 모두 풀며, 풀린 결과가 UTF-8이 아니거나 `%2F`·`%00`이 있으면 `None`. `/X:/…`는 `X:\…`로 되돌린다. (2026-12-10 보강) 드라이브 문자는 양쪽 모두 대문자로 맞추고, `path_of`는 디코딩한 뒤 드라이브를 찾아 `file:///c%3A/…`도 같은 경로로 읽는다. `file_uri`는 `\\?\` 접두사를 벗기고 UNC 경로(`\\srv\share\…`, `\\?\UNC\…`)를 `file://srv/share/…`로 만들며, `path_of`는 다른 authority를 UNC 경로로 되돌린다. 루트 바로 아래 `X:` 폴더라는 POSIX 해석은 버린다.
- 확장자(소문자 비교): `rs`; `ts mts cts tsx` → `typescript`; `js mjs cjs jsx` → `javascript`; `dart`; `java`; `kt kts` → `kotlin`; `cs` → `csharp`; `c h` → `c`; `py pyi` → `python`; `go`. `id()`는 계약 1의 열 개 문자열이다.

- [ ] **Step 1: 실패하는 테스트 작성**

`text.rs`:

```rust
#[test]
fn utf16_columns_count_surrogate_pairs() {
    let line = "a😀b";
    assert_eq!(utf16_to_byte(line, 3), 5);
    assert_eq!(byte_to_utf16(line, 5), 3);
    assert_eq!(utf16_to_byte(line, 2), 1); // inside the pair snaps before it
    assert_eq!(utf16_to_byte(line, 99), 6);
    assert_eq!(utf16_to_byte("한글x", 2), 6);
}

#[test]
fn applies_utf16_ranges_with_hangul_and_emoji() {
    let mut text = String::from("한글😀a\nb");
    apply(&mut text, &[change((0, 4), (0, 5), "Z")]).unwrap(); // after the emoji (2 + 2 units)
    assert_eq!(text, "한글😀Z\nb");
}

#[test]
fn position_inside_surrogate_pair_snaps_before() {
    let mut text = String::from("😀");
    apply(&mut text, &[change((0, 1), (0, 1), "x")]).unwrap();
    assert_eq!(text, "x😀");
}

#[test]
fn changes_apply_in_sequence() {
    let mut text = String::from("abc");
    apply(&mut text, &[change((0, 0), (0, 0), "X"), change((0, 2), (0, 2), "Y")]).unwrap();
    assert_eq!(text, "XaYbc"); // the second change sees the first
    let mut text = String::from("abc");
    apply(&mut text, &[change((0, 2), (0, 2), "Y"), change((0, 0), (0, 0), "X")]).unwrap();
    assert_eq!(text, "XabYc"); // descending multi-cursor order gives the same result either way
}

#[test]
fn inverted_range_is_invalid_and_batch_leaves_text_unchanged() {
    let mut text = String::from("abcdef");
    let result = apply(&mut text, &[change((0, 0), (0, 0), "X"), change((0, 5), (0, 2), "Y")]);
    assert_eq!(result, Err(TextError::InvalidRange));
    assert_eq!(text, "abcdef");
}

#[test]
fn offset_clamps_past_line_and_document_end() {
    let text = "ab\r\ncd";
    assert_eq!(offset_of(text, Position { line: 0, character: 99 }), 2);
    assert_eq!(offset_of(text, Position { line: 99, character: 0 }), text.len());
    assert_eq!(position_of(text, 4), Position { line: 1, character: 0 });
}

#[test]
fn crlf_and_cr_are_line_breaks() {
    let text = "a\r\nb\rc\nd";
    let index = LineIndex::new(text);
    assert_eq!(index.line_count(), 4);
    assert_eq!(index.line_span(text, 0), Some(0..1));
    assert_eq!(index.position(text, 2), Position { line: 0, character: 1 });
}

#[test]
fn crlf_lines_are_preserved_byte_for_byte() {
    let mut text = String::from("a\r\nb\r\n");
    apply(&mut text, &[change((1, 0), (1, 1), "c")]).unwrap();
    assert_eq!(text, "a\r\nc\r\n");
}

#[test]
fn null_range_replaces_everything() {
    let mut text = String::from("old");
    apply(&mut text, &[Change { range: None, text: "x".into() }]).unwrap();
    assert_eq!(text, "x");
}

#[test]
fn apply_change_replaces_range_and_reports_bytes() {
    let mut text = String::from("fn main() {}");
    let mut index = LineIndex::new(&text);
    let edit = apply_change(&mut text, &mut index, &change((0, 3), (0, 7), "실행")).unwrap();
    assert_eq!(text, "fn 실행() {}");
    assert_eq!(edit, ByteEdit { start: 3, old_end: 7, new_end: 9 });
}

#[test]
fn inserting_lf_after_cr_merges_line_break() {
    // "a\rb": insert "\n" at (1,0) → "a\r\nb", line_count 2, line_span(1) == Some(3..4)
    // then delete (0,1)-(1,0) → "ab", line_count 1
}

#[test]
fn incremental_index_matches_rebuild() {
    // Fixed-seed LCG, 500 random edits over text mixing 한글, 😀, "\r\n", "\n", "\r".
    // After every edit: assert_eq!(index, LineIndex::new(&text)).
}
```

`change((l0, c0), (l1, c1), text)`는 테스트 모듈의 도우미다.

`uri.rs`:

```rust
#[test]
fn file_uri_percent_encodes() {
    assert_eq!(file_uri("/tmp/a b/한.rs"), "file:///tmp/a%20b/%ED%95%9C.rs");
    assert_eq!(file_uri("/x/#?%.rs"), "file:///x/%23%3F%25.rs");
    assert_eq!(file_uri(r"C:\src\a.rs"), "file:///C:/src/a.rs");
}

#[test]
fn path_of_round_trips_and_rejects_ambiguous_forms() {
    for p in ["/a/b.rs", "/tmp/a b/한.rs", "/x/#?%.rs"] {
        assert_eq!(path_of(&file_uri(p)), Some(PathBuf::from(p)));
    }
    assert_eq!(path_of("file:///a/%ed%95%9c"), Some(PathBuf::from("/a/한")));
    assert_eq!(path_of("file://localhost/tmp/x%3a.rs"), Some(PathBuf::from("/tmp/x:.rs")));
    assert_eq!(path_of("file:///C:/src/a.rs"), Some(PathBuf::from(r"C:\src\a.rs")));
    for uri in ["untitled:1", "http://x/a", "file://host/a", "file:///a%2Fb", "file:///a%00", "file:///a/%FF"] {
        assert_eq!(path_of(uri), None, "{uri}");
    }
}
```

`lsp.rs`:

```rust
#[test]
fn lang_of_covers_ten_languages() {
    for (path, lang) in [("a.rs", "rust"), ("a.TSX", "typescript"), ("a.mjs", "javascript"),
        ("b.jsx", "javascript"), ("a.dart", "dart"), ("A.java", "java"), ("b.kts", "kotlin"),
        ("c.cs", "csharp"), ("d.h", "c"), ("e.pyi", "python"), ("f.go", "go")] {
        assert_eq!(lang_of(path).map(Lang::id), Some(lang), "{path}");
    }
    assert_eq!(lang_of("Makefile"), None);
    assert_eq!(lang_of("a.cpp"), None);
}

#[test]
fn lang_ids_round_trip() {
    for lang in Lang::ALL {
        assert_eq!(lang.id().parse::<Lang>(), Ok(lang));
        assert_eq!(serde_json::to_value(lang).unwrap(), json!(lang.id()));
    }
    assert!("cpp".parse::<Lang>().is_err());
    assert!("Rust".parse::<Lang>().is_err());
}

#[test]
fn javascript_uses_typescript_server() {
    assert_eq!(server_lang(Lang::Javascript), Lang::Typescript);
    for lang in Lang::ALL.into_iter().filter(|l| *l != Lang::Javascript) {
        assert_eq!(server_lang(lang), lang);
    }
}

#[test]
fn language_id_distinguishes_jsx_and_tsx() {
    for (path, id) in [("a.tsx", "typescriptreact"), ("a.JSX", "javascriptreact"),
        ("a.ts", "typescript"), ("a.mjs", "javascript"), ("a.rs", "rust")] {
        assert_eq!(language_id(path), Some(id), "{path}");
    }
    assert_eq!(language_id("Makefile"), None);
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol text:: uri:: lsp::` → 컴파일 실패(`apply` 없음)
- [ ] **Step 3: 구현** — 위 규칙대로. `LineIndex`는 줄 시작 바이트 offset의 `Vec<usize>`만 든다. `apply`는 `LineIndex`를 한 번 만들고 `apply_change`를 차례로 부른다. `offset_of`·`position_of`는 색인 없이 한 번 훑는 편의 함수다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol text:: uri:: lsp::` → PASS, `scripts/check-rust.sh` → `check-rust: OK`
- [ ] **Step 5: 커밋** — `feat(protocol): 편집기 위치 변환·변경 적용·파일 URI·언어 표 공용 모듈 추가`

### Task 3: 코어 — 파일 분류·해시·원자 쓰기, 프로젝트 폴더, 실행 템플릿 설정

**Files:**
- Create: `crates/krill-core/src/editor.rs`, `crates/krill-core/src/editor/file.rs`, `crates/krill-core/src/editor/project.rs`, `crates/krill-core/src/editor/settings.rs`
- Modify: `crates/krill-core/src/lib.rs`(`pub mod editor;`)
- Test: `editor/file.rs`·`editor/project.rs`·`editor/settings.rs` `mod tests`

**Interfaces:**
- Produces (`krill_core::editor`):
  - 상수 `EDIT_MAX_BYTES: usize = 5 * 1024 * 1024`, `EDIT_MAX_LINES: usize = 50_000`, `READ_MAX_BYTES: u64 = 8 * 1024 * 1024`, `MAX_OPEN_DOCS: usize = 200`
  - `file::hash(bytes: &[u8]) -> String`
  - `file::exceeds_edit_limit(text: &str) -> bool` — 바이트 또는 줄 수(`LineIndex::line_count`)가 편집 상한을 넘는지
  - `pub enum Loaded { Text { text: String, hash: String, read_only: bool }, Binary { hash: String } }`
  - `file::load(path: &Path) -> Result<Loaded, FileError>`; `pub enum FileError { NotFound, NotAFile, TooLarge, Io(io::Error) }`
  - `file::write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()>`
  - 텍스트 적용은 `krill_protocol::text::apply`를 쓴다. 이 크레이트에 따로 두지 않는다.
  - `project::PROJECT_MARKERS: [&str; 5] = ["Cargo.toml", "go.mod", "package.json", "pubspec.yaml", "pyproject.toml"]` — 이름이 고정된 표지. 여기에 이름이 `build.gradle`로 시작하는 파일과 `.csproj`로 끝나는 파일을 더한다(계약 2 `fs.project_dir`의 표지 목록)
  - `project::project_dir(path: &Path, root: &Path) -> PathBuf` — `path`가 디렉터리면 그 폴더, 아니면(파일이거나 아직 없으면) 부모 폴더에서 시작해 `root`까지(포함) 위로 올라가며 표지가 있는 첫 폴더. 없으면 `root`. `path`가 `root` 밖이면 `root`. 고정 이름은 `Path::is_file`로, `build.gradle*`·`*.csproj`는 그 폴더의 `read_dir` 한 번으로 본다. 읽기 실패는 표지 없음으로 본다
  - `settings::run_templates(home: &Path, lang: Lang) -> io::Result<Vec<RunTemplate>>` — `<home>/config.toml`의 `[editor.run.<lang.id()>]` 표(`test`·`main` 문자열, 둘 다 선택)를 `RunTemplate { lang: lang.id(), test, main }` 하나로 돌려준다. 파일이나 표가 없으면 빈 목록. 다른 키는 무시한다. TOML 문법 오류·문자열이 아닌 값은 `InvalidData`. 기존 `bots::config::load`와 같은 방식(`toml::from_str`, 파일 없음은 기본값)이다

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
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
fn write_atomic_replaces_and_leaves_no_temp() {
    // existing file → after write_atomic content replaced, directory has exactly one entry
}

#[test]
#[cfg(unix)]
fn write_atomic_keeps_mode() { /* existing mode 0o640 → still 0o640 */ }

// editor/project.rs (temp directories)
#[test]
fn project_dir_is_nearest_marker_below_root() {
    // <tmp>/svc/App.csproj, <tmp>/jvm/build.gradle.kts, <tmp>/py/pyproject.toml, <tmp>/crates/k/Cargo.toml:
    // project_dir(<tmp>/svc/src/A.cs, <tmp>) == <tmp>/svc; same for jvm and py;
    // project_dir(<tmp>/crates/k/src/lib.rs, <tmp>) == <tmp>/crates/k; <tmp>/none/x.c → <tmp>
}
#[test]
fn project_dir_never_climbs_above_root() {
    // <tmp>/Cargo.toml exists, root <tmp>/repo: project_dir(<tmp>/repo/x.go, <tmp>/repo) == <tmp>/repo;
    // path outside root → root
}
#[test]
fn directory_path_starts_from_itself() { /* <tmp>/a/go.mod: project_dir(<tmp>/a, <tmp>) == <tmp>/a */ }

// editor/settings.rs
#[test]
fn run_templates_read_one_language_table() {
    // config.toml "[editor.run.go]\ntest = \"gotestsum {dir}\"\n[editor.run.c]\nmain = \"make run\"\n":
    // run_templates(home, Lang::Go) == [RunTemplate { lang: "go", test: Some("gotestsum {dir}"), main: None }];
    // Lang::Rust → []; missing config.toml → []; "test = 3" → Err(InvalidData)
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --lib editor` → 컴파일 실패
- [ ] **Step 3: 구현** — `project_dir`·`run_templates`는 위 규칙대로. `load`는 `metadata().len()`으로 `READ_MAX_BYTES`를 먼저 확인하고 읽는다. 바이너리 판정은 NUL 바이트 또는 UTF-8 실패. `write_atomic`은 같은 디렉터리에 `.<이름>.krill-<pid>-<n>.tmp`를 만들고 기존 권한을 복사(유닉스), `sync_all`, `rename`한다. Windows에서도 `std::fs::rename`이 기존 파일을 바꾼다. 실패하면 임시 파일을 지운다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core --lib editor` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 편집기 파일 분류·해시·원자 쓰기·프로젝트 폴더·실행 템플릿 설정 추가`

### Task 4: 코어 — git 파일 단위 확장(blame·이력·show·hunk 적용)

**Files:**
- Create: `crates/krill-core/src/git/file.rs`
- Modify: `crates/krill-core/src/git.rs`(`mod file; pub use file::{…}`), `crates/krill-core/src/git/capture.rs`(출력 상한 인자와 stdin 입력)
- Test: `crates/krill-core/tests/git_file.rs`(기존 `tests/git_status.rs`의 `Repo` 도우미 방식), `git/file.rs` `mod tests`(시간 형식)

**Interfaces:**
- Consumes: 기존 `command`, `checked_output`, `TIMEOUT`, `toplevel`; Task 3 `READ_MAX_BYTES`
- Produces:
  - `capture::run_limited(command: Command, timeout: Duration, limit: usize, input: Option<&[u8]>) -> io::Result<(Output, bool)>` — 기존 `run_bounded`는 이것을 `STDOUT_LIMIT`, `None`으로 부른다
  - `pub fn blame(file: &Path) -> Result<Vec<BlameLine>, GitError>` — `git blame --incremental -- <rel>`. 줄마다 하나, `line` 순. 커밋 안 된 줄은 `commit = "0"*40`, `author = "Not Committed Yet"`
  - `pub fn log_file(file: &Path, limit: u32) -> Result<Vec<FileCommit>, GitError>` — `git log --follow -n <limit> -z --format=%H%x00%an%x00%aI%x00%s -- <rel>`; limit은 1–200로 자른다
  - `pub fn show(file: &Path, commit: &str) -> Result<Vec<u8>, GitError>` — `commit`은 `HEAD`, `INDEX`(→ `:<rel>`), 또는 `^[0-9a-f]{4,40}$`, 그 밖은 `INVALID_PARAMS`. `<commit>:<rel>`이 없으면 `git log --follow --name-only -z --format=%H -- <rel>`로 그 커밋에서의 옛 경로를 찾아 한 번 다시 시도하고, 그래도 없거나 커밋이 없으면 `GitError` 코드 `NOT_FOUND`. 출력 상한 `READ_MAX_BYTES`, 넘으면 코드 `FS_TOO_LARGE`
  - `pub enum HunkTarget { Index, WorkTree }`, `pub fn apply_hunk(file: &Path, patch: &str, target: HunkTarget, reverse: bool) -> Result<(), GitError>` — `git apply [--cached] [--reverse] --recount --whitespace=nowarn -`, patch는 stdin
  - `pub fn patch_paths(patch: &str) -> Vec<String>` — `diff --git`/`---`/`+++` 줄의 `a/`·`b/` 경로(`/dev/null` 제외)
  - `fn rfc3339(unix_seconds: i64, tz: &str) -> String` — blame의 `author-time`·`author-tz`(`+0900`)를 `2026-12-10T09:00:00+09:00`으로. 날짜 크레이트를 더하지 않고 일수 → 연월일 변환을 직접 한다
  - `file`은 절대 파일 경로이고, 저장소 상대 경로는 `toplevel(parent)` 기준으로 만든다

- [ ] **Step 1: 실패하는 테스트 작성** — `blame_marks_each_line_and_uncommitted`(두 커밋으로 3줄 + 작업 트리 1줄 → 항목 4개, `line` 0–3, 마지막 `commit == "0"*40`·`author == "Not Committed Yet"`, 모든 `time`이 RFC 3339), `log_file_follows_rename`(a→b rename 뒤 `log_file(b)`가 커밋 2개, `subject` 순서와 `time` 형식), `log_limit_is_clamped`(limit 0 → 1개, 500 → 200개 이하), `show_reads_head_and_index`(작업 트리 수정 뒤 `HEAD`·`INDEX`가 옛 내용), `show_follows_old_path_of_renamed_file`(a→b rename 뒤 `show(b, 첫 커밋)` = a의 옛 내용), `show_missing_is_not_found`(없는 커밋 `"deadbeef"`, 그 커밋에 없는 파일 → 코드 `not_found`), `show_rejects_option_like_commit`(`"--output=x"` → `invalid_params`), `stage_hunk_updates_index_only`(`git diff` 출력의 hunk를 `Index`로 적용 → `git diff --cached`에 나타나고 작업 트리 그대로), `revert_hunk_restores_worktree`(`WorkTree`, `reverse: true` → 파일이 HEAD 내용), `patch_paths_lists_both_sides`, 단위 테스트 `rfc3339_formats_offsets`(`(0, "+0900")` → `"1970-01-01T09:00:00+09:00"`, `(951782400, "-0130")` → `"2000-02-28T22:30:00-01:30"`).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_file` → 컴파일 실패
- [ ] **Step 3: 구현** — `--incremental` 출력은 `<sha> <orig> <final> <count>` 줄 뒤 처음 보는 커밋에만 `author`·`author-time`·`author-tz`·`summary`가 온다. 커밋별 메타를 맵에 모았다가 묶음을 줄 하나씩 펼쳐 `line` 순으로 정렬한다. 모든 git 호출에 `--literal-pathspecs`를 붙인다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core --test git_file` → PASS
- [ ] **Step 5: 커밋** — `feat(core): git blame·파일 이력·show·hunk 적용 래퍼 추가`

### Task 5: 데몬 — 연결 식별, 연결별 이벤트 우편함, 큰 텍스트 응답

**Files:**
- Create: `crates/krill-daemon/src/editor.rs`, `crates/krill-daemon/src/editor/outbox.rs`
- Modify: `crates/krill-daemon/src/lib.rs`(`mod editor;`), `crates/krill-daemon/src/server.rs`(`Server.editor`, `Server.next_conn`, `Peer`), `crates/krill-daemon/src/server/connection.rs`(연결 ID 배정, 끊김 통지, 응답 상한), `crates/krill-daemon/src/server/worker.rs`, `crates/krill-daemon/src/server/methods.rs`(`dispatch`가 `&Peer`를 받음), `crates/krill-daemon/src/events.rs`
- Test: `editor/outbox.rs` `mod tests`, `server/connection.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor.rs`(새 파일, `tests/rpc.rs`에 `#[path]` 모듈 추가)

**Interfaces:**
- Produces (계약 3):
  - `pub(crate) struct ConnId(pub(crate) u64)`(`Copy, Ord`), `pub(crate) struct Peer { conn: ConnId, origin: ConnectionOrigin }`, `Peer::holder(&self) -> Holder` — `conn`은 10진 문자열, `device`는 로컬이면 `"local"`, 원격이면 기기 ID
  - `pub(crate) struct Outbox`: `register(&self, conn: ConnId, wake: Weak<Wake>) -> OutboxSub`, `send(&self, conn: ConnId, event: Event) -> bool`(등록이 없거나 넘치면 `false`), `send_all(&self, conns: impl IntoIterator<Item = ConnId>, event: &Event)`
  - `OutboxSub`: `try_recv(&self) -> Option<Event>`, `missed(&self) -> bool`; drop하면 등록이 풀린다
  - 상한: 연결당 1024개 또는 8 MiB(직렬화 크기 추정), 넘으면 `missed`가 서고 `Events`는 기존처럼 `Missed` + snapshot을 보낸다
  - `pub(crate) struct Editor { outbox: Arc<Outbox>, … }`, `Editor::new(paths: &SessionPaths) -> Self`, `Editor::disconnected(&self, conn: ConnId)`(이 태스크에서는 빈 구현, Task 6·7·13이 채움)
  - `methods::reply_limit(method: &str) -> usize` — `fs.read`·`doc.open`·`doc.lease`·`doc.revert`·`git.show`·`git.blame`은 `wire::MAX_PAYLOAD`(16 MiB), 그 밖은 `RESPONSE_BYTES`(1 MiB)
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

### Task 6: 데몬 — 경로 범위, 요청 영수증, `fs.read`·`fs.write`·`fs.project_dir`·`editor.settings`

**Files:**
- Create: `crates/krill-daemon/src/editor/scope.rs`, `crates/krill-daemon/src/editor/receipts.rs`, `crates/krill-daemon/src/server/methods/editor.rs`
- Modify: `crates/krill-daemon/src/editor.rs`(`EditorError`, `Editor.receipts`, `disconnected`가 그 연결의 영수증을 버림), `crates/krill-daemon/src/server/methods.rs`(`call_more`에서 편집기 메서드로 보냄)
- Test: `editor/scope.rs`·`editor/receipts.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor.rs`

**Interfaces:**
- Consumes: Task 3 `file::{load, hash, write_atomic, exceeds_edit_limit}`·`project::project_dir`·`settings::run_templates`, Task 2 `Lang`(`FromStr`), `Store::repos`, `Store::worktrees`(경로 목록), 기존 `bots::jobs::krill_home(&paths.root)`(`config.toml`이 있는 폴더)
- Produces:
  - `scope::roots(store: &StoreHandle) -> Result<Vec<PathBuf>, EditorError>` — 등록된 repo·worktree 경로를 canonicalize
  - `scope::resolve(roots: &[PathBuf], path: &str) -> Result<PathBuf, EditorError>` — 절대 경로만 받는다. 있는 가장 가까운 조상을 canonicalize하고 나머지 이름을 붙인다(`..` 금지). 결과가 어느 root 아래에도 없거나 `.git` 디렉터리 안이면 `fs_forbidden`
  - `pub(crate) enum EditorError { Code { code: &'static str, detail: String }, Conflict { disk_hash: Option<String> }, NotFound, TooMany, Invalid(String), Io(io::Error) }`와 `From<EditorError> for RpcError`(Global Constraints의 모양, `Conflict`는 `message "fs_conflict"`, `data.disk_hash`)
  - `Receipts::run(&self, conn: ConnId, method: &str, key: &EditKey, params: &Value, f: impl FnOnce() -> Result<Value, RpcError>) -> Result<Value, RpcError>` — 계약 2 "요청 키". `(conn, request_id)`로 기억한다. 같은 연결의 같은 `request_id`에 같은 메서드·입력(`key`를 뺀 params)이면 저장한 성공 결과를 재생하고, 다른 입력이면 `request_conflict`. 연결당 최근 256개, 결과 64 KiB 넘는 것은 입력 지문만 남기고 재생 대신 다시 실행한다(다시 실행해도 같은 효과를 내는 메서드만 그렇다). 영속 기록은 하지 않는다.
  - `Receipts::forget(&self, conn: ConnId)` — `Editor::disconnected`가 부른다
  - `fs.write` 규칙(이 태스크): `base_hash: Some(h)`면 디스크 해시가 `h`일 때만 쓰고 아니면 `fs_conflict{disk_hash}`; `None`이면 파일이 없을 때만 만든다(있으면 `fs_conflict`). 쓸 텍스트가 편집 상한을 넘으면 `fs_too_large`.
  - `fs.read`: 바이너리면 `text: None, binary: true`; 읽기 상한(8 MiB) 넘으면 `fs_too_large`; 없으면 `not_found`
  - `scope::root_of(roots: &[PathBuf], resolved: &Path) -> Option<&Path>` — `resolved`를 담은 root 중 가장 깊은 것(worktree가 repo 안에 있어도 worktree가 이긴다)
  - `fs.project_dir`(계약 2): `path`를 `resolve`하고(밖이면 `fs_forbidden`) `project_dir(resolved, root_of(..))`를 부른다. 응답 `dir`는 요청 `path`의 조상으로 표기한다. 정규화한 경로에서 올라간 단계 수만큼 요청 `path`의 끝 이름을 떼어 만든다(앱이 `{file}`을 `cwd` 기준 상대 경로로 만들 때 접두가 같아야 해서다). 경로가 없어도 범위 안이면 답한다(새 파일). 읽기 전용 메서드라 `key`를 받지 않는다.
  - `editor.settings`(계약 2): `lang`을 `str::parse::<Lang>()`으로 읽고(실패하면 `invalid_params`) `run_templates(krill_home, lang)`을 돌려준다. `config.toml`을 읽지 못하거나 형식이 틀리면 경고를 로그에 남기고 빈 목록을 돌려준다(편집기를 막지 않는다). 캐시하지 않고 부를 때마다 읽는다(앱은 문서를 열 때 한 번 부른다).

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
#[cfg(unix)]
fn symlink_escape_is_forbidden() { /* repo/link -> home/outside; fs.read repo/link/x → "fs_forbidden" */ }
#[test]
fn git_dir_is_forbidden() { /* repo/.git/config → "fs_forbidden" */ }
#[test]
fn fs_read_three_megabytes() { /* 3 MB text file → text.len() == 3 MB, read_only false */ }
#[test]
fn fs_read_binary_and_too_large() { /* NUL file → binary true, text null; 9 MiB → "fs_too_large" */ }
#[test]
fn same_request_id_replays() {
    // fs.write twice with key {"request_id": "w1"} and the same input → second returns same hash, no conflict;
    // same id with different text → "request_conflict"; another connection may reuse "w1"
}
#[test]
fn project_dir_finds_crate_inside_repo() {
    // repo/Cargo.toml, repo/crates/k/Cargo.toml: fs.project_dir repo/crates/k/src/lib.rs → {"dir": repo/crates/k};
    // repo/docs/a.md → {"dir": repo}; not-yet-existing repo/crates/k/src/new.rs → repo/crates/k
}
#[test]
fn project_dir_outside_projects_is_forbidden() { /* daemon.home/outside/x.rs → "fs_forbidden" */ }
#[test]
fn editor_settings_reads_run_table() {
    // KRILL_HOME/config.toml "[editor.run.go]\ntest = \"gotestsum {dir}\"":
    // editor.settings {"lang": "go"} → {"run_templates": [{"lang": "go", "test": "gotestsum {dir}", "main": null}]};
    // {"lang": "rust"} → {"run_templates": []}; {"lang": "cobol"} → "invalid_params";
    // broken config.toml → {"run_templates": []}
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc editor::` → FAIL(`method_not_found`)
- [ ] **Step 3: 구현** — 편집기 메서드는 `methods/editor.rs`의 `call(server, peer, method, args) -> Option<Result<Value, RpcError>>`로 모은다(해당 없으면 `None`을 돌려 다음 분기로). 변경 메서드(`key`를 받는 것)는 모두 `Receipts::run`을 거친다. 디스크 확인과 쓰기 사이 경쟁을 줄이려고 해시 비교 직전에 다시 읽는다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --test rpc editor::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 프로젝트 범위 확인, 해시 조건 fs.read·fs.write, fs.project_dir·editor.settings 추가`

### Task 7: 데몬 — `DocStore`(버퍼·버전·연결별 열기·임대·실시간 변경·끊김·관찰자)

**Files:**
- Create: `crates/krill-daemon/src/editor/docs.rs`
- Modify: `crates/krill-daemon/src/editor.rs`(`Editor.docs`, `disconnected`), `crates/krill-daemon/src/server/methods/editor.rs`(`doc.*`, `fs.write` 뒤 `disk_changed`)
- Test: `editor/docs.rs` `mod tests`(가짜 감시·임시 디렉터리), `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: `krill_protocol::text::apply`, Task 3 `file::*`; Task 5 `Outbox`, `ConnId`, `Peer::holder`; Task 6 `EditorError`
- Produces (계약 3):
  - `pub(crate) trait DocObserver: Send + Sync { fn opened(&self, path: &Path, version: i64, text: &str); fn changed(&self, path: &Path, version: i64, changes: &[Change]); fn closed(&self, path: &Path); fn saved(&self, path: &Path); fn renamed(&self, from: &Path, to: &Path); fn attached(&self, path: &Path, conn: ConnId); }`
    - `opened`는 버퍼가 처음 생길 때 한 번, `attached`는 연결이 `doc.open`할 때마다(재동기화 포함, `opened` 다음) 불린다. `changed`는 `doc.change`·`edit.apply`·`doc.revert`·깨끗한 버퍼의 `disk` 다시 읽기(전체 교체 한 개)에서, `closed`는 버퍼가 사라질 때, `renamed`는 Task 10에서 불린다.
    - **잠금 규칙:** 관찰자는 `DocStore` 잠금 안에서 버퍼 변경 순서대로 불린다. 관찰자 안에서 `DocStore`를 다시 부르지 않는다. 할 일은 관찰자 자신의 대기열에 넣고 잠금 밖에서 처리한다. 이 규칙을 `DocObserver` 문서 주석에 적는다.
  - 읽기 메서드(계약 3, 계획 2가 잠금 밖에서 부름. 잠금을 잠깐 쥐고 복사해 돌려준다): `openers(&self, path: &Path) -> Vec<ConnId>`, `open_paths(&self) -> Vec<PathBuf>`, `text(&self, path: &Path) -> Option<(i64, String)>`
  - `pub(crate) trait Watch: Send + Sync { fn watch(&self, path: &Path); fn unwatch(&self, path: &Path); }`(Task 11이 실제 구현)
  - `DocStore::new(recovery: Recovery, outbox: Arc<Outbox>, watch: Arc<dyn Watch>) -> Arc<Self>`, `add_observer(&self, observer: Arc<dyn DocObserver>)`
  - `open(&self, actor: &Actor, path: &Path) -> Result<DocOpenResult, EditorError>`, `close(&self, conn: ConnId, path: &Path) -> Result<(), EditorError>`, `change(&self, conn, path, version: i64, changes: &[Change]) -> Result<i64, EditorError>`, `lease(&self, actor: &Actor, path) -> Result<DocLeaseResult, EditorError>`, `save(&self, conn, path, base_hash: Option<&str>, expect_missing: bool) -> Result<String, EditorError>`, `revert(&self, conn, path) -> Result<DocTextResult, EditorError>`, `disconnect(&self, conn: ConnId)`, `disk_changed(&self, path: &Path)`, `is_dirty(&self, path: &Path) -> bool`, `open_count(&self) -> usize`
  - `pub(crate) struct Actor { conn: ConnId, holder: Holder }`
  - `DOC_EVENT_BYTES: usize = wire::MAX_PENDING`(4 MiB)
  - 규칙(계약 2):
    - 버전은 처음 열 때 1, 버퍼가 바뀔 때마다 +1. `doc.change`의 `version`은 변경을 적용할 기준 버전이고 응답은 새 버전이다.
    - `doc.open`은 임대를 잡지 않는다. 응답의 `you`는 `actor.holder`, `lease`는 지금 임대 보유자다. 같은 연결이 이미 연 문서에 다시 부르면 현재 상태를 돌려주는 재동기화다(열기 목록은 그대로, `attached`만 다시 불림). 편집하려면 `doc.lease`를 부른다(임대 시간 제한 없음, 닫기·끊김·가져오기로만 바뀜).
    - `doc.open` 응답의 `path`는 데몬이 정규화한 절대 경로다. Windows의 `\\?\` 접두사는 벗기고 UNC 경로의 선행 `\\`는 유지한다. 앱은 응답과 `Doc` 이벤트의 `path`에 공통으로 쓰이는 이 문자열을 문서 키로 사용한다. Windows에서는 이 접두사를 벗긴 경로에 마침표나 공백으로 끝나는 이름 또는 예약 이름(`con` 등)이 있으면 원래 파일에 다시 접근하지 못할 수 있다.
    - `doc.lease`는 연 연결만(`doc_not_open`). 임대를 옮기고 미저장 내용을 포함한 `{ version, text, you }`를 돌려주며, 다른 연 연결에 `lease` 이벤트(`holder: Some(새 보유자)`)를 보낸다. 읽기 전용 문서는 `fs_too_large`.
    - `doc.change`·`doc.save`·`doc.revert`는 임대 보유 연결만(`doc_not_leased`), 연 적 없는 연결은 `doc_not_open`, 버전 불일치는 `doc_version_mismatch`, 뒤집힌 범위는 `invalid_range`, 결과가 편집 상한을 넘으면 `fs_too_large`. 바이너리의 `doc.open`은 `fs_binary`, 읽기 상한 초과는 `fs_too_large`. 201번째 경로는 `too_many`.
    - `doc.save`의 `expect_missing` 기본값은 `false`다. 기본 저장에서 `base_hash: None`이면 디스크 해시가 버퍼의 `disk_hash`와 같을 때만 쓰고, `Some(h)`면 디스크 해시가 `h`일 때만 덮어쓴다. 해시가 다르면 `fs_conflict{disk_hash}`를 반환한다. `expect_missing: true`면 `base_hash` 대신 디스크에 파일이 없을 것을 기대한다. 파일이 없으면 원자적으로 새 파일을 만들고, 이미 있으면 `fs_conflict`를 반환한다. 복구 파일에서 연 문서에도 적용한다. 디스크 파일이 읽기 상한을 넘으면 기존과 같이 `fs_too_large`를 반환한다. 성공하면 `disk_hash` 갱신, `dirty = false`, `saved` 관찰자, 다른 연 연결에 `saved` 이벤트(`disk_hash: Some(새 해시)`).
    - `doc.revert`는 디스크를 다시 읽어 버퍼를 바꾸고(버전 +1, `dirty = false`), 다른 연 연결에 `changed`(전체 교체)를 보낸다.
    - `fs.write`는 `DocStore`를 거치지 않고 디스크에 쓴다. 쓴 경로가 열린 문서면 `methods/editor.rs`가 쓰기 직후 `disk_changed`를 불러 바깥 변경과 같게 처리한다.
    - 이벤트는 그 문서를 연 연결 중 원인 연결을 뺀 곳에 보낸다(`disk`는 전부). 직렬화 크기 추정(변경 텍스트 합 + 변경당 256바이트)이 `DOC_EVENT_BYTES`를 넘으면 `changes: None`으로 보낸다. **`changes: None`이면 받는 쪽은 `doc.open`으로 재동기화한다.**
    - `disconnect`·`close`: 그 연결을 열기 목록에서 빼고, 임대를 가졌으면 풀어 남은 연 연결에 `lease`(holder `None`) 이벤트를 보낸다. 열기 목록이 비면 미저장이면 복구 파일에 넘기고(Task 8) 버퍼를 지우고 `unwatch`, `closed`를 부른다.
    - `disk_changed`(계약 2 `disk`): 새 해시가 버퍼의 `disk_hash`와 같으면 무시(내 저장의 메아리). 깨끗한 버퍼는 다시 읽어 버전 +1, `changes: Some([전체 교체])`, `disk_hash: Some(새 해시)`, `changed` 관찰자. dirty 버퍼는 버퍼와 버전을 그대로 두고 `changes: None`, `disk_hash`만 갱신한 `disk` 이벤트. 파일이 사라지면 버퍼는 그대로 두고 `disk_hash: None`(지워짐)으로 보낸다. 다시 읽은 파일이 바이너리·읽기 상한 초과면 지워짐과 같게 다룬다.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
// editor/docs.rs
#[test]
fn open_reports_you_and_takes_no_lease() { /* a.open → you == a.holder, lease None, dirty false, disk_hash Some */ }
#[test]
fn reopen_on_same_connection_resyncs() {
    // a opens twice → openers(path) == [a]; observer saw [opened, attached, attached]; second result has same text
}
#[test]
fn second_device_sees_live_changes() {
    // a, b open; a leases; a.change(v1, insert "x") → 2; b's outbox gets Doc{kind: Changed, version: 2,
    // changes: Some([...])}; a's outbox gets nothing
}
#[test]
fn only_lease_holder_can_change() { /* b.change → doc_not_leased; c never opened → doc_not_open */ }
#[test]
fn stale_version_is_rejected() { /* change(v1) twice → second doc_version_mismatch, buffer unchanged */ }
#[test]
fn inverted_range_is_invalid_range() { /* change with start > end → code "invalid_range", version unchanged */ }
#[test]
fn lease_takeover_carries_unsaved_text() {
    // a leases and types "hello" (unsaved); b.lease → DocLeaseResult{text contains "hello", version 2, you: b};
    // a gets Doc{kind: Lease, holder: Some(b)}
}
#[test]
fn save_conflicts_when_disk_moved() { /* external write between open and save(None) → Conflict{disk_hash: Some(new)} */ }
#[test]
fn save_with_base_hash_overwrites_after_conflict() {
    // external write → save(None) Conflict{new}; save(Some(new)) → Ok, file == buffer text, dirty false,
    // b gets Doc{kind: Saved, disk_hash: Some(..)}; save(Some(stale)) on a later conflict → Conflict
}
#[test]
fn observer_sees_calls_in_order() { /* recorded == [opened, attached, changed, saved, closed] */ }
#[test]
fn read_methods_copy_under_lock() { /* openers == opened conns only; open_paths lists the doc; text == (latest version, buffer) */ }
#[test]
fn closing_last_clean_doc_frees_everything() { /* open_count() == 0 and fake watch saw unwatch */ }
#[test]
fn two_hundred_and_first_doc_is_refused() { /* EditorError::TooMany */ }
#[test]
fn large_change_event_omits_changes() { /* 4.5 MiB insert (under the 5 MiB edit cap) → peer event changes == None */ }
#[test]
fn disk_change_reloads_clean_and_flags_dirty() {
    // clean: disk_changed → version +1, Disk event changes Some([full replace]); dirty: version same,
    // changes None, disk_hash new; removed file → disk_hash None, buffer kept
}
```

```rust
// tests/rpc/editor_docs.rs
#[test]
fn disconnect_keeps_buffer_and_frees_lease() {
    // desktop opens, leases, changes without saving, then drops its socket;
    // phone (second client, already open) gets Doc{kind:"lease", holder:null};
    // phone doc.lease → text includes the unsaved edit, you != the desktop's earlier lease holder
}
#[test]
fn doc_events_reach_only_openers() { /* third client subscribed but not opened gets no "doc" event */ }
#[test]
fn fs_write_to_open_doc_acts_like_external_write() {
    // clean open doc; fs.write with matching base_hash → other opener gets kind "disk" with full replace
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::docs` → 컴파일 실패
- [ ] **Step 3: 구현** — 상태는 `Mutex<BTreeMap<PathBuf, Doc>>` 하나다. `Doc { text, version, disk_hash: Option<String>, dirty, lease: Option<(ConnId, Holder)>, openers: BTreeSet<ConnId>, read_only }`. 이벤트는 잠금 안에서 만들고 `Outbox`에 넣는다(`Outbox`는 자기 잠금만 쓰고 `DocStore`를 부르지 않는다). 이 태스크의 복구는 `Recovery`의 빈 구현(저장·꺼내기 모두 아무것도 안 함)으로 두고 Task 8에서 채운다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::docs` 와 `cargo test -p krill-daemon --test rpc editor_docs::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 열린 문서 버퍼와 편집 임대를 가진 DocStore 추가`

### Task 8: 데몬 — 복구 파일(24시간)

**Files:**
- Create: `crates/krill-daemon/src/editor/recovery.rs`
- Modify: `crates/krill-daemon/src/editor/docs.rs`(닫을 때 저장, 열 때 꺼냄), `crates/krill-daemon/src/server.rs`(`restore_services`에서 한 번 `sweep`)
- Test: `editor/recovery.rs`·`editor/docs.rs` `mod tests`

**Interfaces:**
- Consumes: Task 1 `SessionPaths::editor_recovery`, Task 3 `file::{hash, write_atomic}`
- Produces:
  - `RECOVERY_TTL_MS: i64 = 24 * 60 * 60 * 1000`
  - `Recovery::new(dir: PathBuf) -> Self`(디렉터리는 처음 저장할 때 만든다)
  - `store(&self, path: &Path, disk_hash: Option<&str>, text: &str, now_ms: i64) -> io::Result<()>` — 파일 이름 `sha256(path).json`, 내용 `{ path, disk_hash, text, saved_at_ms }`, 유닉스 권한 0600
  - `take(&self, path: &Path, now_ms: i64) -> io::Result<Option<Recovered>>` — 꺼내면 지운다, 만료분은 지우고 `None`; `Recovered { disk_hash: Option<String>, text: String }`
  - `sweep(&self, now_ms: i64) -> io::Result<usize>` — 만료 파일을 지운 개수
  - 복원 규칙(계약 2): `doc.open`에서 버퍼가 없고 복구본이 있으면 버퍼 = 복구 텍스트, `dirty = true`, 버퍼 `disk_hash` = 복구본의 `disk_hash`, 응답 `dirty: true`. `opened` 관찰자에는 복구 텍스트를 넘긴다. 디스크가 그 사이 바뀌었으면 기본 `doc.save`는 `fs_conflict`를 반환한다. 파일이 삭제됐다면 `doc.save { expect_missing: true }`로 다시 만들 수 있다. 복구 기록은 저장하거나 되돌릴 때까지 유지하며, 만료 정리는 데몬 시작 시와 5분마다 실행한다.

- [ ] **Step 1: 실패하는 테스트 작성** — `store_then_take_round_trips`, `take_ignores_and_deletes_expired`(`now = saved + TTL + 1`), `sweep_counts_only_expired`, `closing_dirty_doc_writes_recovery_and_reopen_restores`(마지막 연결이 닫음 → 파일 1개, 다시 열면 `dirty: true`, 텍스트 같음, 파일 0개), `recovered_buffer_conflicts_when_disk_moved_on`(복구 뒤 디스크가 바뀌었으면 `save(None)` → `Conflict`), `clean_close_writes_nothing`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::recovery` → 컴파일 실패
- [ ] **Step 3: 구현** — 시간은 인자로 받아 테스트가 고정한다. 데몬 쪽 호출부만 `SystemTime::now()`를 밀리초로 바꾼다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 모든 기기가 닫은 미저장 문서를 24시간 복구 파일로 보관`

### Task 9: 데몬 — `edit.apply` 텍스트 단계와 전부 또는 전무 적용

**Files:**
- Create: `crates/krill-daemon/src/editor/apply.rs`, `crates/krill-daemon/src/editor/apply/plan.rs`
- Modify: `crates/krill-daemon/src/editor/docs.rs`(`apply` 진입점), `crates/krill-daemon/src/server/methods/editor.rs`
- Test: `editor/apply.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: Task 6 `scope::resolve`, Task 7 `DocStore` 내부 상태, `krill_protocol::text::apply`
- Produces:
  - `pub(crate) enum Step { Text { path: PathBuf, base: Base, changes: Vec<Change> }, Create { … }, Rename { … }, Delete { … } }` — `EditStep`의 경로를 `scope::resolve`한 것. 해석에 실패한 경로는 `methods/editor.rs`가 `"forbidden"` 충돌로 모으고, 하나라도 있으면 `DocStore`를 부르지 않고 `applied: false`를 돌려준다.
  - `DocStore::apply(&self, conn: ConnId, steps: &[Step]) -> Result<EditApplyResult, EditorError>`
  - 충돌 `reason` 값(고정): `"leased"`(다른 연결이 임대), `"version"`(열린 문서인데 기준 버전이 다르거나 `Base::Hash`), `"hash"`(닫힌 파일인데 디스크 해시가 다르거나 `Base::Version`), `"binary"`, `"too_large"`, `"forbidden"`, `"not_found"`, `"range"`(`invalid_range`), 그리고 Task 10의 `"exists"`, `"not_empty"`, `"dirty"`, `"open"`
  - 규칙(계약 2, `EditStep`은 차례 적용):
    - **계획 단계:** 잠금을 쥔 채 경로 → 상태(열린 버퍼 / 디스크 내용 / 없음)의 가상 표에 단계를 차례로 적용해 최종 텍스트를 메모리에서 만든다. 기준(`Base`)은 묶음 시작 시점의 상태와 비교한다. 같은 묶음의 앞 단계가 이미 건드린 경로(앞 `Text`, Task 10의 `Create`·`Rename` 대상)는 기준을 다시 보지 않는다. 충돌은 모든 단계를 끝까지 검사해 모은다.
    - 충돌이 하나라도 있으면 아무것도 바꾸지 않고 `applied: false`와 전체 충돌 목록을 돌려준다. 이 경로의 응답은 `edit_conflict` 오류가 아니라 `applied: false` 결과다.
    - **적용 단계:** 열린 문서는 버퍼에 쓴다(문서마다 버전 +1 한 번, `dirty`, 그 문서의 변경을 이어 붙인 `changed` 이벤트 하나와 `changed` 관찰자). 임대를 아무도 갖지 않은 열린 문서도 버퍼에 쓴다. 닫힌 파일은 임시 파일을 모두 쓴 뒤 차례로 rename하고, 원래 바이트를 되돌리기 기록에 남긴다. rename 중 실패하면 기록을 거꾸로 되돌리고 `EditorError::Io`를 돌려준다.
  - 이 태스크는 `Text` 단계만 받는다. `Create`·`Rename`·`Delete`는 Task 10이 붙일 때까지 `invalid_params`로 거절한다.

- [ ] **Step 1: 실패하는 테스트 작성** — `all_or_nothing_when_one_file_is_leased`(파일 3개 중 1개를 다른 연결이 임대 → `applied false`, `conflicts == [{path, "leased"}]`, 나머지 두 파일 디스크·버퍼 그대로), `open_doc_gets_buffer_edit_not_disk`(열린 문서는 디스크 해시가 그대로이고 버퍼 버전 +1, 다른 연결에 `changed` 이벤트), `closed_file_is_written_when_hash_matches`, `wrong_base_kind_conflicts`(열린 문서에 `Hash` → `"version"`, 닫힌 파일에 `Version` → `"hash"`), `inverted_range_conflicts_without_writing`(`"range"`), `same_path_twice_applies_in_order`(같은 열린 문서에 `Text` 두 단계, 둘 다 묶음 시작 버전 → 차례 적용, 버전 +1 한 번, 이벤트 하나), `forbidden_path_conflicts`(RPC, 프로젝트 밖 경로 → `"forbidden"`, 다른 파일 그대로), `write_failure_rolls_back`(`#[cfg(unix)]`, 두 번째 대상 디렉터리를 읽기 전용으로 → 첫 파일 원래 내용, 오류).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::apply` → 컴파일 실패
- [ ] **Step 3: 구현** — 검사와 적용 전체를 `DocStore` 잠금 하나 안에서 한다(파일 크기 상한이 있어 잠금 시간이 묶인다). 계획 단계는 `apply/plan.rs`에 두고 디스크를 바꾸지 않는다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::apply` 와 `--test rpc editor_docs::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 여러 파일 텍스트 수정을 전부 또는 전무로 적용하는 edit.apply 추가`

### Task 10: 데몬 — `edit.apply` 파일 만들기·이름 바꾸기·지우기

**Files:**
- Modify: `crates/krill-daemon/src/editor/apply.rs`, `crates/krill-daemon/src/editor/apply/plan.rs`, `crates/krill-daemon/src/editor/docs.rs`(열린 문서 옮기기, `renamed` 관찰자·이벤트), `crates/krill-daemon/src/server/methods/editor.rs`(Task 9의 임시 거절 제거)
- Test: `editor/apply.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: Task 7 `Watch`, `DocObserver`, Task 9 계획·되돌리기 기록
- Produces(계약 2 `EditStep`, LSP `CreateFile`·`RenameFile`·`DeleteFile`과 같은 뜻):
  - `Create { path, overwrite, ignore_if_exists }`: 없으면 빈 파일을 만든다(없는 부모 디렉터리도 만든다). 있으면 `overwrite`는 빈 내용으로 바꾸고, `ignore_if_exists`는 건너뛰고, 둘 다 아니면 `"exists"`. 대상이 열린 문서이고 `overwrite`면 `"open"`.
  - `Rename { from, to, overwrite, ignore_if_exists }`: `from`이 없으면 `"not_found"`. `to`가 있으면 `overwrite`는 대신하고, `ignore_if_exists`는 건너뛰고, 둘 다 아니면 `"exists"`. `to`(또는 그 아래)가 열린 문서면 `"open"`. `from`(디렉터리면 그 아래 포함)의 열린 문서를 다른 연결이 임대 중이면 `"leased"`. 디렉터리도 옮긴다.
  - `Delete { path, recursive, ignore_if_not_exists }`: 없으면 `ignore_if_not_exists`는 건너뛰고 아니면 `"not_found"`. 비지 않은 디렉터리에 `recursive: false`면 `"not_empty"`. 그 아래 열린 문서가 dirty면 `"dirty"`, 다른 연결이 임대 중이면 `"leased"`.
  - 적용 단계(되돌리기 기록 유지): `Create`는 만든 파일·디렉터리를 기록, `Rename`은 역방향 rename을 기록, `Delete`는 대상을 같은 디렉터리의 `.<이름>.krill-del-<pid>-<n>`으로 rename해 두었다가 모든 단계가 성공한 뒤 지운다(실패하면 되돌린다).
  - 열린 문서 옮기기(계약 2·3): 성공한 `Rename`마다 `from` 아래의 열린 문서를 새 경로로 다시 키를 매긴다. 버퍼·버전·`dirty`·`disk_hash`·임대·열기 목록이 그대로 옮겨진다. `unwatch(옛 경로)`·`watch(새 경로)`, `renamed(from, to)` 관찰자(문서마다), 그 문서를 연 연결 전부(원인 연결 포함)에 `Doc { path: 옛 경로, kind: Renamed, version, new_path: Some(새 경로) }`.
  - 지운 열린 문서는 버퍼를 남기고 연 연결 전부에 `disk` 이벤트(`disk_hash: None`)를 보낸다.
  - 이벤트·관찰자 호출은 묶음 전체가 성공한 뒤 단계 순서대로 낸다.

- [ ] **Step 1: 실패하는 테스트 작성** — `create_then_text_in_one_batch`(`Create /r/new.rs` + `Text { base: Hash(빈 해시) }` → 파일 내용이 변경 결과), `create_existing_conflicts_unless_flags`(`"exists"`; `ignore_if_exists` → 그대로; `overwrite` → 빈 파일), `rename_moves_open_doc_buffer_and_lease`(a가 열고 임대하고 저장 안 한 편집 → `Rename` 뒤 디스크 파일이 옮겨지고, `text(new)`에 미저장 편집, 임대 보유자 그대로, a·b에 `kind: Renamed, new_path`, 관찰자 `renamed`, 새 경로로 `doc.change` 성공, 옛 경로는 `doc_not_open`), `rename_directory_moves_nested_docs`, `rename_onto_open_doc_conflicts`(`"open"`), `delete_dirty_open_doc_conflicts`(`"dirty"`), `delete_clean_open_doc_reports_disk_gone`(`kind: Disk, disk_hash: None`, 버퍼 남음), `delete_non_empty_dir_needs_recursive`(`"not_empty"`), `failed_step_leaves_everything`(`Create a`, `Rename b→c`, `Delete d`, 틀린 해시의 `Text e` → `applied false`, 디스크의 a·b·c·d·e 그대로), `apply_failure_undoes_resource_steps`(`#[cfg(unix)]`, 읽기 전용 디렉터리로 `Rename`이 적용 단계에서 실패 → 앞 `Create`한 파일 없음, 앞 `Delete`한 파일 복원, 오류).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --lib editor::apply` → FAIL(`invalid_params`)
- [ ] **Step 3: 구현** — 가상 표는 디렉터리 단위 `Rename`·`Delete`를 위해 경로 접두로 찾는다. 열린 문서 키 바꾸기는 같은 잠금 안에서 한다. 복구 파일은 경로 키라 옮기지 않는다(열린 문서는 버퍼에 있으므로 복구 파일이 없다).
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --lib editor::` 와 `--test rpc editor_docs::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): edit.apply에 파일 만들기·이름 바꾸기·지우기 단계 추가`

### Task 11: 데몬 — 열린 파일만 감시(`notify`)

**Files:**
- Modify(Step 1, 따로 커밋): `deny.toml`
- Create: `crates/krill-daemon/src/editor/watch.rs`
- Modify: `crates/krill-daemon/Cargo.toml`(`notify = "=x.y.z"`, 기본 기능), `Cargo.lock`, `crates/krill-daemon/src/editor.rs`(실제 `Watch` 연결, `Editor::idle`)
- Test: `editor/watch.rs` `mod tests`, `editor.rs` `mod tests`, `crates/krill-daemon/tests/rpc/editor_docs.rs`

**Interfaces:**
- Consumes: Task 7 `Watch`, `DocStore::disk_changed`
- Produces:
  - `editor::watch::FileWatcher::new(on_change: Box<dyn Fn(&Path) + Send + Sync>) -> Arc<Self>`, `impl Watch for FileWatcher`, `is_running(&self) -> bool`
  - 상수 `DEBOUNCE: Duration = 100ms`
  - 규칙(계약 3): 첫 `watch`에서 `notify::RecommendedWatcher`(macOS FSEvents, Windows ReadDirectoryChangesW)와 디바운스 스레드 `editor-watch`를 만든다. 파일 자체가 아니라 **부모 디렉터리**를 `RecursiveMode::NonRecursive`로 감시하고(디렉터리별 참조 수), 이벤트 경로가 감시 중인 파일일 때만 모은다. 그래서 임시 파일 + rename 저장, 지우기 뒤 다시 만들기를 다시 걸지 않고 따라간다. `need_rescan`이나 감시 오류가 오면 감시 중인 파일 전부를 알린다. 마지막 경로를 `unwatch`하면 `RecommendedWatcher`와 채널 송신 쪽을 버려 백엔드 스레드와 `editor-watch`가 함께 끝난다. 유휴 중 주기적으로 깨어나지 않는다(`recv`로 기다리고, 디바운스 동안만 `recv_timeout`).
  - `unsafe`도 플랫폼별 코드도 두지 않는다.

- [ ] **Step 1: 라이선스 허용(이 변경만 담은 커밋)** — `deny.toml`의 `[licenses] allow`에 `"CC0-1.0"`을 알파벳 순서 자리(`"BSD-3-Clause"` 다음)에 더하고 바로 위에 `# CC0-1.0: notify (editor file watching), approved 2026-12-10.` 주석을 단다. `cargo deny check licenses` → PASS. 커밋: `chore(deny): 파일 감시용 notify의 CC0-1.0 라이선스 허용`. 이 커밋에는 `deny.toml`만 담는다.
- [ ] **Step 2: 실패하는 테스트 작성**

```rust
// editor/watch.rs (runs on macOS and Windows CI)
#[test]
fn atomic_rename_by_agent_is_seen() {
    // watch a.txt; write tmp then rename over a.txt → on_change(a.txt) within 2 s;
    // a second plain write afterwards is also reported (no re-arming needed)
}
#[test]
fn deleted_then_recreated_is_seen() { /* remove → report; create again → report */ }
#[test]
fn sibling_file_is_ignored() { /* watch a.txt; write b.txt in the same dir → no report within 500 ms */ }
#[test]
fn watch_thread_exits_when_last_path_is_unwatched() { /* watch, unwatch → !is_running() within 1 s */ }
#[test]
fn burst_is_debounced() { /* 20 writes in 20 ms → at most 2 reports */ }
```

```rust
// tests/rpc/editor_docs.rs
#[test]
fn own_save_does_not_raise_disk_event() {
    // a leases, changes, saves; b (opener) gets "saved" and then no "doc" event of kind "disk" within 500 ms
}
#[test]
fn agent_write_reloads_clean_doc_and_flags_dirty_doc() {
    // clean: external write → b gets kind "disk" with changes [{text: new}] (range omitted) and version +1;
    // dirty: external write → kind "disk", changes null, disk_hash new; then doc.save (base_hash null) → "fs_conflict";
    // removed: delete the file → kind "disk", disk_hash null
}
```

```rust
// editor.rs mod tests (in-process Editor with a temp SessionPaths)
#[test]
fn closing_editor_releases_watch_and_buffers() {
    // two actors open and close the same doc → Editor::idle() == true
    // (open_count 0, watcher not running, no searches)
}
```

- [ ] **Step 3: 실패 확인** — `cargo test -p krill-daemon --lib editor::watch` → 컴파일 실패
- [ ] **Step 4: 구현** — `notify` 콜백은 경로만 채널로 보낸다. `editor-watch`가 경로 집합으로 모아 디바운스 뒤 `on_change`를 잠금 밖에서 부른다. `Editor::new`가 `Weak<DocStore>`를 잡은 클로저로 `disk_changed`를 연결한다. `Editor::idle(&self) -> bool`(테스트·진단용)을 더한다. FSEvents가 경로를 정규화해 돌려주므로(`/private/var` 등) 비교는 canonicalize한 부모 + 파일 이름으로 한다.
- [ ] **Step 5: 통과 확인** — `cargo test -p krill-daemon --lib editor::` 와 `--test rpc editor_docs::` → PASS, `cargo deny check` → PASS
- [ ] **Step 6: 커밋** — `feat(daemon): 열린 문서만 감시하고 바깥 변경을 문서에 반영`

### Task 12: 코어 — 전체 텍스트 검색과 파일 목록

**Files:**
- Create: `crates/krill-core/src/search.rs`, `crates/krill-core/src/search/text.rs`, `crates/krill-core/src/search/files.rs`
- Modify: `crates/krill-core/Cargo.toml`(`ignore`, `grep-searcher`, `grep-regex`, `grep-matcher` `=x.y.z`), `crates/krill-core/src/lib.rs`, `Cargo.lock`
- Test: `crates/krill-core/tests/search.rs`

**Interfaces:**
- Consumes: `krill_protocol::text::byte_to_utf16`
- Produces (`krill_core::search`):
  - 상수 `MAX_HITS: usize = 10_000`, `BATCH_HITS: usize = 200`, `BATCH_INTERVAL: Duration = 50ms`, `PREVIEW_CHARS: usize = 200`, `SKIP_FILE_BYTES: u64 = 5 * 1024 * 1024`, `MAX_FILES: usize = 50_000`
  - `pub struct TextQuery { root: PathBuf, query: String, regex: bool, case: bool, word: bool, include: Vec<String>, exclude: Vec<String> }`
  - `pub fn text(query: &TextQuery, cancel: &AtomicBool, sink: &mut dyn FnMut(Vec<SearchHit>) -> bool) -> Result<TextEnd, SearchError>`; `pub struct TextEnd { truncated: bool, cancelled: bool }`. `sink`가 `false`를 돌려주면 취소로 끝낸다. `SearchHit.path`는 절대 경로(`edit.apply` `Text` 단계에 그대로 쓰도록), `character`·`end_character`는 같은 줄 안의 UTF-16 시작·끝이고 여러 줄에 걸친 일치는 줄 끝으로 자른다(계약 2).
  - `pub fn files(root: &Path) -> Result<FileList, SearchError>`; `pub struct FileList { paths: Vec<String>, truncated: bool }` — **`root` 상대 경로**, 구분자는 `/`, 이름순, `MAX_FILES`에서 자른다
  - `pub enum SearchError { Invalid(String), Io(io::Error) }`

- [ ] **Step 1: 실패하는 테스트 작성** — `respects_gitignore_and_skips_git_dir`(`.gitignore`의 `target/`, `.git/` 안 일치가 없다. 숨김 파일 `.github/x`는 찾는다), `reports_utf16_range_and_zero_based_line`(`"가나 foo"` 둘째 줄 → `line 1, character 3, end_character 6`; `"😀foo"` → `character 2, end_character 5`), `multiline_match_is_clipped_to_line_end`(정규식 `"a\nb"` → 첫 줄 `end_character` = 그 줄 길이), `word_and_case_flags`(`word` 켜면 `foobar`가 빠지고, `case` 끄면 `FOO`가 잡힌다), `include_exclude_globs`(`include ["*.rs"]`, `exclude ["gen/**"]`), `stops_at_ten_thousand_hits`(10,001개 → 합계 10,000, `truncated: true`), `batches_are_bounded`(각 배치 ≤ 200), `cancel_flag_stops_walk`(첫 배치에서 `cancel` 세움 → `cancelled: true`), `long_line_preview_is_windowed`(10,000자 한 줄 → `preview`가 200자 이하이고 일치를 포함), `binary_files_are_skipped`, `invalid_regex_is_invalid`(`"("` → `SearchError::Invalid`), `files_lists_sorted_relative_paths`(`["a.rs", "src/b.rs"]`, Windows에서도 `/`).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test search` → 컴파일 실패
- [ ] **Step 3: 구현** — `ignore::WalkBuilder`(직렬, `hidden(false)`, `git_ignore(true)`, `filter_entry`로 `.git` 제외, 이름순 정렬)와 `OverrideBuilder`(include는 그대로, exclude는 `!` 접두), `grep_regex::RegexMatcherBuilder`(`case_insensitive(!case)`, `word(word)`, 정규식이 아니면 `regex::escape`), `grep_searcher::SearcherBuilder`(`BinaryDetection::quit(0)`, 줄 번호 켬). 일치 바이트 범위를 줄 안 offset으로 바꿔 `byte_to_utf16`으로 변환한다. 미리보기는 일치 시작 40자 앞부터 200자. 빈 `query`는 `Invalid`.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core --test search` → PASS, `cargo deny check` → PASS
- [ ] **Step 5: 커밋** — `feat(core): .gitignore를 따르는 전체 텍스트 검색과 파일 목록 추가`

### Task 13: 데몬 — `search.text` 스트리밍·취소, `search.files`

**Files:**
- Create: `crates/krill-daemon/src/editor/search.rs`
- Modify: `crates/krill-daemon/src/editor.rs`(`Editor.searches`, `disconnected`가 그 연결의 검색 취소), `crates/krill-daemon/src/server/methods/editor.rs`
- Test: `crates/krill-daemon/tests/rpc/search.rs`(새 파일, `tests/rpc.rs`에 모듈 추가), `editor.rs` `mod tests`

**Interfaces:**
- Consumes: Task 12 `search::{text, files, TextQuery}`, Task 5 `Outbox`, Task 6 `scope::resolve`·`Receipts`
- Produces:
  - `MAX_SEARCHES: usize = 4` — **데몬 전체**의 동시 검색 수(연결당 아님)
  - `Searches::start(&self, conn: ConnId, query: TextQuery, outbox: Arc<Outbox>) -> Result<u64, EditorError>` — 진행 중인 검색이 이미 4개면 `search_too_many`. 검색마다 스레드 `editor-search` 하나, 끝나면 사라진다.
  - `Searches::cancel(&self, conn: ConnId, id: u64) -> Result<(), EditorError>` — 다른 연결의 ID는 `not_found`
  - `Searches::cancel_conn(&self, conn: ConnId)`
  - 이벤트(태그 `"search_hits"`): 배치마다 `SearchHits { id, hits, done: false, truncated: false }`, 끝에 `{ hits: [], done: true, truncated }` 한 번. 우편함이 넘치면(`send == false`) 검색을 멈추고 마지막 이벤트를 보내지 않는다(받는 쪽은 `Missed`로 끝을 안다). 취소하면 `done: true` 이벤트를 보낸다.
  - `search.files`는 동기 응답이다. 경로는 `root` 상대다. 결과 JSON이 응답 예산(`RESPONSE_BYTES - 128`)을 넘으면 거기서 잘라 `truncated: true`.

- [ ] **Step 1: 실패하는 테스트 작성** — `search_streams_batches_then_done`(파일 3개 일치 → 이벤트 hits 합이 3, 각 hit에 `end_character`, 마지막 `done: true`), `search_respects_gitignore_over_rpc`, `search_root_outside_projects_is_forbidden`, `fifth_search_is_too_many`(아주 큰 트리에서 두 클라이언트가 검색 2개씩 진행 중일 때 다섯 번째 → `"search_too_many"`), `cancel_ends_search`(`search.cancel` 뒤 `done: true` 이벤트, 다른 클라이언트의 cancel은 `not_found`), `disconnect_cancels_searches`(`editor.rs` 단위 테스트: 검색 중 `disconnected(conn)` → 1초 안에 `Editor::idle()`), `search_files_returns_relative_paths`(`paths`가 `root` 상대), `search_files_truncates_by_budget`(긴 이름 파일 20,000개 → `truncated: true`, 응답 성공).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc search::` → FAIL
- [ ] **Step 3: 구현** — `search.text`의 `key`는 Task 6 `Receipts`를 거쳐 같은 연결의 같은 `request_id` 재시도에 같은 `id`를 돌려준다. 동시 수 세기와 등록은 `Searches`의 잠금 하나에서 한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --test rpc search::` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 스트리밍 전체 검색과 파일 목록 RPC 추가`

### Task 14: 데몬 — git blame·이력·show·hunk RPC

**Files:**
- Modify: `crates/krill-daemon/src/server/methods/git.rs`, `crates/krill-daemon/src/server/methods.rs`(git 확장 메서드 분기)
- Test: `crates/krill-daemon/tests/rpc/git.rs`

**Interfaces:**
- Consumes: Task 4 `git::{blame, log_file, show, apply_hunk, patch_paths, HunkTarget}`, Task 6 `scope::resolve`·`Receipts`, Task 7 `DocStore::{is_dirty, disk_changed}`
- Produces:
  - `git.blame`·`git.log_file`·`git.show`·`git.stage_hunk`·`git.revert_hunk`는 모두 경로 범위를 먼저 확인한다(`git.show`는 지금 없는 옛 경로도 받도록 Task 6 `resolve`의 조상 규칙을 쓴다).
  - `git.blame`은 `{ lines: Vec<BlameLine> }`(줄마다 하나). 결과가 응답 예산을 넘으면 `response_too_large`(기존 동작). `git.log_file`은 `{ commits: Vec<FileCommit> }`.
  - `git.show`는 큰 텍스트 응답 상한(Task 5)을 쓴다. 바이너리면 `fs_binary`, 커밋이나 그 커밋의 파일이 없으면 `not_found`.
  - hunk: `key`는 `EditKey`이고 `Receipts`를 거친다. `patch_paths`의 모든 경로가 요청 파일의 저장소 상대 경로와 같아야 한다(아니면 `invalid_params`). patch 1 MiB 초과는 `invalid_params`.
  - `git.revert_hunk`: 그 파일이 열려 있고 미저장이면 `edit_conflict`(버퍼와 디스크가 갈라지지 않게, 계약 2 오류 코드의 쓰임). 열려 있고 깨끗하면 적용 뒤 바로 `disk_changed`를 불러 감시를 기다리지 않고 버퍼를 다시 읽는다. `git.stage_hunk`은 작업 트리를 바꾸지 않으므로 열린 문서를 보지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성** — `blame_over_rpc`(줄 수만큼 항목, `line`·`author`·RFC 3339 `time`), `log_file_over_rpc_limits`(`subject`·`time` 필드), `show_head_after_edit`(작업 트리 수정 뒤 `HEAD` 텍스트가 옛 내용), `show_unknown_commit_is_not_found`, `show_binary_is_fs_binary`, `stage_hunk_rejects_patch_for_other_file`(`b`의 hunk를 `a` 경로로 → `invalid_params`), `stage_then_status_shows_staged`(`git.status`의 그 항목 `index == 'M'`), `revert_hunk_on_dirty_open_doc_is_edit_conflict`, `revert_hunk_reloads_clean_open_doc`(다른 연결에 `disk` 이벤트, `doc.open` 텍스트 = HEAD 내용).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc git::` → FAIL
- [ ] **Step 3: 구현** — 기존 `git_error`에 `fs_too_large`·`invalid_params`·`not_found` 코드 매핑을 더한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon --test rpc git::` 와 `scripts/check-rust.sh` → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 편집기용 git blame·파일 이력·show·hunk RPC 추가`

---

## 다음 계획에 넘기는 약속

- 계획 2: `DocStore::add_observer`로 붙는다. `DocObserver`는 계약 3의 여섯 메서드(`renamed`·`attached` 포함)이고 `DocStore` 잠금 안에서 불리므로 관찰자 안에서 `DocStore`를 다시 부르지 않는다. 잠금 밖에서는 `openers`·`open_paths`·`text`를 쓴다(Task 7이 만들었으니 계획 2 Task 10은 더하지 않는다). 서버발 이벤트(`Event::Lsp`)는 `Editor.outbox.send`/`send_all`로 보낸다. `Peer`·`ConnId`·`Actor`·`EditorError`·`Receipts`를 재사용한다. 언어 표는 `krill_protocol::lsp::{Lang, lang_of, server_lang, language_id}`와 `Lang`의 `FromStr`(Task 2)을 쓰고 같은 파일에 `lsp.*` 타입만 더한다. 파일 URI는 `krill_protocol::uri`를 쓴다(`krill-core::lsp::uri`를 따로 두지 않는다).
- 계획 3: `krill_protocol::text`(`apply`·`offset_of`·`position_of`·`LineIndex`·`ByteEdit`·`apply_change`·UTF-16 도우미)와 `uri`는 Task 2가 만들었으니 재수출만 한다. 뒤집힌 범위는 `apply_change`도 `InvalidRange`로 돌려준다(계획 3 초안의 "그 자리 삽입"과 다르다). `RunTemplate`은 `krill_protocol::editor`(Task 1)에 있으니 재수출해 쓴다. `run_targets`의 `cwd`는 `fs.project_dir`(Task 6)가 계산하므로 `krill-editor`는 표지를 찾지 않는다.
- 계획 5: 실행 ▶의 `cwd`는 `fs.project_dir { path }`의 `dir`, `templates`는 `editor.settings { lang }`의 `run_templates`를 그대로 `run_targets`에 넘긴다.
- 계획 4·7(앱): `doc.open`은 임대를 주지 않으니 편집하려면 `doc.lease`를 부른다. 자기 임대는 `you`와 `Holder` 전체 비교로 안다. 같은 연결의 `doc.open` 재호출은 재동기화다. `Doc` 이벤트의 `changes: null`과 이벤트 스트림의 `missed`는 `doc.open`으로 다시 받으라는 뜻이다. 덮어쓰기 충돌 뒤 "내 버전으로 저장"은 `doc.save { base_hash: 충돌 오류의 data.disk_hash }`를 사용한다. 디스크에서 삭제된 파일을 다시 만드는 경우 `doc.save { expect_missing: true }`를 사용한다. `disk` 이벤트의 `disk_hash: null`은 디스크에서 지워짐이다. `renamed` 이벤트를 받으면 탭 경로를 `new_path`로 바꾼다.

## 자체 검토

- **설계 대비:** 4절 실행 ▶의 작업 폴더·명령 덮어쓰기(Task 3·6 `fs.project_dir`·`editor.settings`), 2절 해시 조건 저장·충돌(Task 6·7), 열린 파일만 감시·닫으면 해제·미저장 시 충돌 표시(Task 7·11), 5만 줄/5 MB 읽기 전용·바이너리(Task 3·7), 3절 열린 문서 버퍼·임대·임대 이어받기·끊김·복구 24시간(Task 7·8), `edit.apply` 전부 또는 전무와 여러 파일 `rename`(Task 9·10), 4절 검색 정규식·대소문자·단어·glob·`.gitignore`·1만 개·스트리밍(Task 12·13), git blame·hunk·파일 이력(Task 4·14), 8절 RPC 목록(Task 1). `fs.watch`·`fs.unwatch`는 계약에서 `doc.open`·`doc.close`에 흡수됐다. 목표 7(편집기를 안 쓸 때 메모리 그대로)은 Task 5 빈 우편함, Task 11·13 `Editor::idle`로 확인한다.
- **개요 대비:** 계약 1의 `text`·`uri`·`Lang`(Task 2), 계약 2의 메서드·타입·이벤트 태그·오류 코드(Task 1)와 응답·이벤트 크기(Task 5·7), 계약 3의 `ConnId`·`Peer`·`Outbox`(Task 5), `DocObserver`·잠금 규칙·읽기 메서드(Task 7), 끊김·복구(Task 7·8), `notify` 감시(Task 11)를 이름 그대로 쓴다.
- **타입 일관성:** `Change`·`Holder`·`EditKey`·`EditStep`·`SearchHit`·`BlameLine`·`FileCommit`은 Task 1에서 정하고 이후 그대로 쓴다. `DocStore` 메서드 이름은 Task 7에서 정하고 Task 8–14가 같은 이름을 쓴다.
- **비율:** 코드 블록은 테스트 이름과 핵심 단언만 담고, 본문은 시그니처·규칙·상수로 둔다.

## 개요 반영 결과

개요의 (1-1)–(1-11) 결정을 모두 반영했다.

| 메모 | 반영 위치 |
| --- | --- |
| 1 `EditKey { request_id }`, `caller` 무시 우회 제거 | Task 1, Task 6 `Receipts`(연결 단위, 영속 기록 없음) |
| 2 `you: Holder`, `doc.open` 임대 없음·재동기화·복구 `dirty: true`, `disk_hash: Option` | Task 1, Task 7, Task 8 |
| 3 `doc.save { base_hash }` 강제 덮어쓰기, `fs.write` 저장 인정 제거 | Task 1, Task 7 |
| 4 `edit.apply { key, steps }`, Rename 시 문서 옮기기·`renamed` | Task 1, Task 9, 새 Task 10 |
| 5 `krill-protocol::text`·`uri`·`lsp::Lang`, `krill-core::editor::text` 제거 | Task 1(타입), Task 2(함수, 계획 3 Task 1 테스트 벡터 포함) |
| 6 `notify`, `CC0-1.0` 단독 커밋, kqueue·`unsafe` 제거, Windows 지원 | Task 11 |
| 7 응답 16 MiB·읽기 8 MiB·이벤트 4 MiB 넘으면 `changes: None` | Task 5, Task 6, Task 7 |
| 8 `disk` 의미, `disk_hash: None` = 지워짐 | Task 7, Task 11 |
| 9 `search.files` 상대 경로, `end_character`, 이벤트 태그 | Task 1, Task 12, Task 13 |
| 10 `DocObserver`(`renamed`·`attached`)·잠금 규칙·읽기 메서드 | Task 7, Task 10 |
| 11 `BlameLine`·`FileCommit` 모양, `git.show` `not_found`, `edit_conflict`, 동시 검색 4개(데몬 전체) | Task 1, Task 4, Task 13, Task 14 |
| 계약 2 `fs.project_dir`·`editor.settings`, `RunTemplate`을 프로토콜로 옮김 | Task 1(타입), Task 3(`project_dir`·`run_templates`), Task 6(RPC) |
| 계약 1 언어 표의 `server_lang`·`language_id`·`FromStr`(계획 2가 쓰는 것) | Task 2 |

태스크 번호가 바뀌었다. Task 2(공유 모듈)와 Task 5(연결 식별)는 개요가 가리키는 번호 그대로다. 옛 Task 2의 코어 파일 부분은 Task 3, git 코어는 Task 4, 코어 검색은 Task 12로 옮겼다.

남은 의문(개요가 정하지 않아 이 계획이 가정한 것):

1. **같은 묶음 안의 기준(`Base`):** 기준은 묶음 시작 시점과 비교하고, 앞 단계가 이미 건드린 경로는 다시 보지 않는다. 열린 문서는 묶음당 버전 +1 한 번이다.
2. **`Create`·`Rename`·`Delete`의 열린 문서 충돌:** 개요는 `Rename`의 `from` 이동만 정했다. 열린 문서를 덮는 `Create`·`Rename`의 대상은 `"open"`, dirty 문서 지우기는 `"dirty"`, 비지 않은 디렉터리는 `"not_empty"`로 거절하고, 깨끗한 열린 문서를 지우면 버퍼를 남기고 `disk`(`disk_hash: None`)를 보낸다. 새 `reason` 값 넷은 개요에 없다.
3. **열린 문서에 대한 `fs.write`:** 개요가 정하지 않았다. 버퍼를 거치지 않고 디스크에 쓰고 바깥 변경으로 처리한다(임대 검사 없음, `base_hash`가 덮어쓰기를 막는다).
4. **`FileCommit`에 경로가 없다:** rename 이전 커밋을 `git.show`로 열 수 있도록 데몬이 `--follow`로 옛 경로를 찾아 한 번 다시 시도한다.
5. **`git.blame` 응답 크기:** 개요가 `git.blame`을 16 MiB 메서드에 넣었다(Task 5 `reply_limit`에 반영).
6. **`SearchHit.path`:** 개요는 `search.files`만 상대 경로로 정했다. 검색 결과 경로는 `edit.apply`에 그대로 쓰도록 절대 경로로 두었다.
7. **`search.files` 상한:** 개요에 값이 없어 `MAX_FILES` 50,000과 1 MiB 응답 예산 중 먼저 닿는 쪽에서 자른다.
8. **텍스트 응답의 JSON 이스케이프:** 8 MiB 파일도 이스케이프가 많으면 16 MiB를 넘어 `response_too_large`가 될 수 있다. 드문 경우라 따로 다루지 않았다.
9. **Windows 경로의 URI:** 데몬을 Windows에서 돌리는 것은 범위 밖이지만 감시가 Windows를 지원하므로 `file_uri`·`path_of`에 드라이브 문자 규칙을 넣었다.
10. **`fs.project_dir`의 표기:** 개요는 `dir`의 표기를 정하지 않았다. 앱이 `{file}`을 상대 경로로 만들 수 있게 요청 `path`의 조상으로 돌려준다(정규화한 경로로 바꾸지 않는다).
11. **`editor.settings`의 설정 오류:** 개요는 "없으면 빈 목록"만 정했다. `config.toml`이 깨져도 빈 목록을 돌려주고 로그에 남긴다.
