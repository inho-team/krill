# krill 편집기 구현 계획 — 개요와 계획 사이 계약

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md)

설계가 데몬·Rust 코어·데스크톱 화면·모바일에 걸쳐 있어서 계획을 일곱 개로 나눈다. 각 계획은 혼자 테스트할 수 있는 결과를 낸다. 이 문서는 계획 사이에 오가는 이름과 형태를 고정한다. 각 계획은 이 계약을 바꾸지 않고, 바꿔야 하면 이 문서를 먼저 고친다.

이 판은 일곱 계획 초안의 "개요 계약에 대한 메모"를 모아 고친 것이다. 각 계약 끝의 "(결함 출처)"는 어느 계획 메모에서 나온 결정인지 적는다.

## 계획 목록과 순서

| 계획 | 파일 | 결과 | 선행 |
| --- | --- | --- | --- |
| 1 | `2026-12-09-krill-editor-1-daemon-files.md` | 데몬의 파일 읽기·쓰기, 열린 문서 버퍼와 편집 임대, 여러 파일 원자 적용(파일 만들기·이름 바꾸기·지우기 포함), 열린 파일 감시(`notify`), 복구 파일, 전체 검색, git 확장, 공유 `text`·`uri` 모듈 | 없음 |
| 2 | `2026-12-09-krill-editor-2-lsp.md` | 언어 서버 찾기·실행·수명(10분 유휴, 동시 3개), LSP 세션 다중화, 지연 응답·취소, 서버발 요청 경로, 상태·capabilities·메모리 | 1 |
| 3 | `2026-12-09-krill-editor-3-core-crate.md` | `krill-editor` 크레이트(client 계층): tree-sitter 증분 강조, 테스트·`main` 위치와 실행 명령, 의미 토큰 해석, LSP 요청 조립·응답 해석·진단 저장소, frb API | 1의 Task 2(공유 `text`·`lsp` 언어 표) |
| 4 | `2026-12-09-krill-editor-4-desktop-editor.md` | 데스크톱 편집기 기본: 디자인 체크포인트, re_editor 저장소 안 사본과 패치, 편집 묶음(`lastEditBatch`), 편집기 탭, 저장·충돌, 임대 표시, 강조 연결, diff 화면, 줄 메모, git gutter·blame·이력 | 1, 3, GUI 계획 5의 D3 |
| 5 | `2026-12-09-krill-editor-5-desktop-intelligence.md` | 언어 서버 화면(완성·hover·진단·이름 바꾸기·코드 액션·심볼·계층·서식·인레이 힌트·의미 강조), 진단 저장소, 여러 파일 미리보기, 전체 검색·바꾸기·빠른 열기, 실행 ▶, 상태줄 | 2, 3, 4 |
| 6 | `2026-12-09-krill-editor-6-multi-cursor.md` | re_editor 선택 모델을 목록으로 바꾸는 패치, Alt-클릭·⌘D·⌘⇧L·Esc·세로 선택, 커서별 붙여넣기, 입력기, 성능 확인 | 4 |
| 7 | `2026-12-09-krill-editor-7-mobile.md` | 모바일 실기기 관문, diff 검토·줄 메모·간단 수정·진단 표시. 관문 실패 시 검토·메모만 | 1, 3, 4, 5(진단 저장소), GUI 계획 6 |

## 공통 제약

- 코드 규칙은 `CLAUDE.md`를 따른다. 각 태스크 커밋 전에 `scripts/check-rust.sh`(Rust)와 `flutter analyze`·`flutter test`(앱)를 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약` + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 계층 표(`[layers]`)는 바꾸지 않는다. 새 크레이트는 `krill-editor` 하나이고 **client 계층**에 등록한다(사용자 결정 2026-12-10). protocol만 쓰므로 client 규칙에 맞고, frontend인 `krill-bridge`가 의존할 수 있다. `architecture.toml`의 client 설명에 "프런트엔드가 공유하는 편집기 도우미"를 덧붙인다.
- 새 외부 의존성은 `deny.toml` 허용 목록 안에서 고르고 버전을 `=x.y.z`로 고정한다. Flutter 패키지도 정확한 버전으로 고정한다.
  - **예외 승인:** 파일 감시용 `notify` 크레이트를 위해 `CC0-1.0`을 허용 목록에 더한다(사용자 결정 2026-12-10). 계획 1이 이 변경만 담은 커밋으로 넣는다.
- 상한: 열린 문서 200개, 편집 상한 5만 줄 또는 5 MB(넘으면 읽기 전용), 읽기 상한 8 MiB(넘으면 `fs_too_large`), 검색 결과 1만 개, 동시 검색 4개(연결당 아님, 데몬 전체), 언어 서버 동시 3개, 유휴 10분, 복구 파일 24시간.
- 메모리: 편집기를 쓰지 않을 때 데몬·앱 메모리가 이 계획들 전과 같다. 데스크톱에서 1만 줄 나란히 diff는 앱 증가 100 MiB 이하. 모바일 1만 줄 열기는 앱 증가 80 MiB 이하(계획 7 관문 M1, 사용자 결정 2026-12-10).
- 시험 근거: 브랜치 `spike/editor-re-editor`의 `spikes/flutter-editor/`(코드·측정 도구 재사용 가능).

## 계약 1: 위치와 텍스트

- 모든 위치는 LSP와 같은 `{ line: u32, character: u32 }`이고 `character`는 **UTF-16 코드 단위**다. Dart 문자열 offset과 같은 단위라 앱 변환이 없다. 데몬은 언어 서버와 `positionEncoding` 협상 없이 UTF-16을 쓴다.
- `line`은 **문서 줄**이다. re_editor의 선택·그리기 줄은 접힘을 반영한 화면 줄이므로, 앱은 계약 5의 `EditorDocument.docLineOf`/`displayLineOf`로 바꾼 뒤에 프로토콜에 쓴다. (6-4)
- 변경은 LSP `TextDocumentContentChangeEvent`와 같은 모양: `Change { range: Option<Range>, text: String }`(range 없으면 전체 교체).
- **한 요청 안의 변경 목록은 순차 적용한다.** 앞 변경을 적용한 결과에 다음 변경을 적용한다(LSP `didChange`와 같다). 여러 커서 편집은 시작 위치 내림차순으로 내서 어느 해석이든 같은 결과가 되게 한다. (6-1)
- 범위 밖 위치는 줄 끝·문서 끝으로 잘라 내고, 뒤집힌 범위(`start > end`)는 `invalid_range` 오류다. 서러게이트 쌍 가운데를 가리키는 위치는 쌍 앞으로 내린다.
- 이 타입들과 적용 함수는 **`krill-protocol::text`** 하나에 둔다: `Position`, `Range`, `Change`, `apply(text: &mut String, changes: &[Change]) -> Result<(), TextError>`, `offset_of(text, Position) -> usize`(UTF-8 바이트), `position_of(text, usize) -> Position`. 데몬(`krill-core`)과 `krill-editor`가 같은 함수를 쓴다. 따로 구현하지 않는다. (1-11, 3-7)
- 해시는 파일 바이트의 sha256 소문자 hex.
- 경로는 데몬 머신의 절대 경로 문자열. 데몬은 경로가 등록된 project·worktree 안인지 확인한다(밖이면 `fs_forbidden`).
- 파일 URI는 **`krill-protocol::uri::file_uri(path) -> String`**, `path_of(uri) -> Option<PathBuf>` 하나로 만든다. 데몬의 `didOpen`과 앱 요청의 `textDocument.uri`가 같은 문자열이어야 서버가 같은 문서로 본다. (3-8)
- 언어 id는 `rust|typescript|javascript|dart|java|kotlin|csharp|c|python|go` 열 개로 고정한다. 확장자 → 언어 표는 **`krill-protocol::lsp`**의 `Lang`, `lang_of(path) -> Option<Lang>`, `Lang::id() -> &str` 하나에 둔다. `.tsx`·`.jsx`도 각각 `typescript`·`javascript`다(문법 구분은 계약 4 `Highlighter::for_path`가 한다). (2-4, 3-6) 같은 모듈에 `Lang::server_lang()`(JS → `typescript` 서버), `Lang::language_id()`(LSP `languageId`, 예: `typescriptreact`는 경로로 구분), `FromStr`(언어 id 문자열 해석)을 두고 계획 2는 이것만 쓴다.

## 계약 2: 프로토콜 (`krill-protocol`)

모듈 `text.rs`·`uri.rs`·`editor.rs`(계획 1), `lsp.rs`(계획 2, `Lang`은 계획 1 Task 2가 먼저 만든다). git 추가 메서드는 기존 `git.rs`에 더한다(계획 1).

### 요청 키

앱에는 호출 터미널이 없으므로 편집기 메서드는 기존 `RequestKey`(`caller.terminal` 필수)를 쓰지 않는다. 변경 요청은 첫 필드로 **`key: EditKey { request_id: String }`**를 받는다. 같은 연결에서 같은 `request_id`를 다른 입력으로 다시 보내면 `request_conflict`. 영속 멱등 기록은 하지 않고 연결이 살아 있는 동안만 기억한다. (1-1, 4-1, 5-8)

### 메서드

| 메서드 | 요청 → 응답 | 계획 |
| --- | --- | --- |
| `fs.read` | `{ path }` → `{ text: Option<String>, binary: bool, hash, read_only: bool }` | 1 |
| `fs.write` | `{ key, path, text, base_hash: Option<String> }` → `{ hash }` / `fs_conflict` | 1 |
| `doc.open` | `{ path }` → `DocOpen { path: String, version: i64, text, disk_hash: Option<String>, dirty: bool, lease: Option<Holder>, you: Holder, read_only: bool }` | 1 |
| `doc.close` | `{ path }` → `{}` | 1 |
| `doc.change` | `{ key, path, version, changes: Vec<Change> }` → `{ version }` / `doc_not_leased`·`doc_version_mismatch` | 1 |
| `doc.lease` | `{ key, path }` → `{ version, text, you: Holder }` (임대 가져오기, 미저장 내용 포함) | 1 |
| `doc.save` | `{ key, path, base_hash: Option<String>, expect_missing?: bool }` → `{ hash }` / `fs_conflict` | 1 |
| `doc.revert` | `{ key, path }` → `{ version, text }` | 1 |
| `edit.apply` | `{ key, steps: Vec<EditStep> }` → `{ applied: bool, conflicts: Vec<{ path, reason }> }` | 1 |
| `search.text` | `{ key, root, query, regex, case, word, include, exclude }` → `{ id }` + 이벤트 | 1 |
| `search.cancel` | `{ id }` → `{}` | 1 |
| `search.files` | `{ root }` → `{ paths: Vec<String>, truncated: bool }` (`root` 상대 경로) | 1 |
| `editor.settings` | `{ lang }` → `{ run_templates: Vec<RunTemplate> }` (데몬 머신 `config.toml [editor.run.<lang>]`, 없으면 빈 목록. `RunTemplate`은 `krill_protocol::editor`에 두고(계획 1 Task 1) 데몬·`krill-editor`·브리지가 같이 쓴다) | 1 |
| `fs.project_dir` | `{ path }` → `{ dir }` (`path`에서 위로 올라가며 `Cargo.toml`·`go.mod`·`build.gradle*`·`package.json`·`pubspec.yaml`·`*.csproj`·`pyproject.toml`이 있는 가장 가까운 폴더, 등록된 project·worktree 루트를 넘지 않음, 없으면 그 루트. `dir`은 `path`의 조상 절대 경로다. 이 폴더는 실행 ▶의 `cwd`용이고, 언어 서버 루트(계획 2: Cargo workspace면 가장 바깥, C#은 `.sln` 우선 등)와는 일부러 규칙이 다르다.) | 1 |
| `git.blame` | `{ path }` → `{ lines: Vec<BlameLine> }` | 1 |
| `git.log_file` | `{ path, limit }` → `{ commits: Vec<FileCommit> }` | 1 |
| `git.show` | `{ path, commit }` → `{ text }` / `not_found` | 1 |
| `git.stage_hunk` / `git.revert_hunk` | `{ key, path, patch }` → `{}` / `edit_conflict` | 1 |
| `lsp.request` | `{ request_id, target: LspTarget, method, params: Value }` → `{ result: Value }` / `lsp_unavailable`·`lsp_not_installed`·`lsp_error`·`lsp_cancelled` | 2 |
| `lsp.cancel` | `{ request_id }` → `{}` | 2 |
| `lsp.notify` | `{ target: LspTarget, method, params }` → `{}` | 2 |
| `lsp.reply` | `{ token, result: Option<Value>, error: Option<{ code: i64, message }> }` → `{}` | 2 |
| `lsp.status` | `{}` → `{ servers: Vec<LspServer> }` | 2 |
| `lsp.stop` | `{ key, lang, root }` → `{}` | 2 |

타입:

- `Holder { conn: String, device: String }`. `conn`은 연결 id의 10진 문자열, `device`는 로컬이면 `"local"`, 원격이면 기기 ID. **자기 임대 판별은 `you`와 `Holder` 전체 비교**로 한다. (1-2, 4-2, 7-1)
- `doc.open`은 **임대를 자동으로 잡지 않는다.** 편집하려면 `doc.lease`를 부른다. 같은 연결이 이미 연 문서에 `doc.open`을 다시 부르면 현재 상태를 돌려주는 재동기화다(열기 횟수는 늘지 않는다). (1-2, 7-4)
- `doc.open` 응답의 `path`는 데몬이 정규화한 절대 경로다. Windows의 `\\?\` 접두사는 벗기고 UNC 경로의 선행 `\\`는 유지한다. 앱은 응답과 `Doc` 이벤트의 `path`에 공통으로 쓰이는 이 문자열을 문서 키로 사용한다. Windows에서는 이 접두사를 벗긴 경로에 마침표나 공백으로 끝나는 이름 또는 예약 이름(`con` 등)이 있으면 원래 파일에 다시 접근하지 못할 수 있다.
- 모든 연결이 닫은 뒤 남은 복구 파일은 다음 `doc.open`이 버퍼로 다시 불러오고 `dirty: true`로 돌려준다. (4-6)
- `doc.save`의 `expect_missing` 기본값은 `false`다. 기본 저장에서 `base_hash: None`이면 디스크 해시가 버퍼의 `disk_hash`와 같을 때만 쓰고, `Some(h)`면 디스크 해시가 `h`일 때만 덮어쓴다. 해시가 다르면 `fs_conflict`를 반환한다. `expect_missing: true`면 디스크에 경로가 없을 때 버퍼 내용으로 새 파일을 만들고, 이미 파일이 있으면 `fs_conflict`를 반환한다. 이 경우 `base_hash`는 사용하지 않는다. 디스크 파일이 읽기 상한을 넘으면 `fs_too_large`를 반환한다. 성공하면 `Doc{kind:"saved"}`. 앱은 덮어쓰기에 `fs.write`를 쓰지 않는다. (1-5, 4-5, 7-5)
- `EditStep`(LSP `documentChanges`와 같은 순서로 차례 적용):
  - `Text { path, base: Base, changes: Vec<Change> }`, `Base = Version(i64) | Hash(String)`
  - `Create { path, overwrite: bool, ignore_if_exists: bool }`
  - `Rename { from, to, overwrite: bool, ignore_if_exists: bool }` (열린 문서면 버퍼·임대·열기를 새 경로로 옮긴다)
  - `Delete { path, recursive: bool, ignore_if_not_exists: bool }`
  - 하나라도 기준이 안 맞으면 아무것도 적용하지 않고 `applied: false`. (5-11)
- `LspTarget = Path { path } | Workspace { lang, root }`. `Workspace`는 문서 없이 쓰는 요청(`workspace/symbol` 등)에 쓴다. (5-6)
- `LspServer { lang, root, server: String, pid: Option<u32>, footprint_bytes: u64, state: "starting"|"running"|"restarting"|"failed"|"stopping", last_used, capabilities: Option<Value> }`. `capabilities`는 서버 `initialize` 결과의 `capabilities` 원문이다(실행 중일 때만 있음). `javascript` 문서는 `typescript` 서버 인스턴스를 같이 쓰고 `lang: "typescript"`로 나온다. (2-5, 2-6, 2-9, 3-9, 5-1, 5-4)
- `BlameLine { line: u32, commit, author, time, summary }`, `FileCommit { commit, author, time, subject }`. 시간은 RFC 3339. 커밋되지 않은 줄의 `commit`은 40자 `0`. (4-7)

### `lsp.request` 실행 방식

- 데몬은 `lsp.request`를 **지연 응답**으로 처리한다. 연결 worker는 요청을 등록하고 다음 요청으로 넘어가므로, 느린 LSP 요청이 같은 연결의 터미널 입력과 `doc.change`를 막지 않는다(계획 2 Task 5가 RPC 서버에 지연 응답을 더한다). (2-3)
- `request_id`는 앱이 정하는 취소 id다. 같은 연결에서 진행 중인 id를 다시 쓰면 `request_conflict`. `lsp.cancel`은 서버에 `$/cancelRequest`를 보내고 원 요청을 `lsp_cancelled`로 끝낸다. 이미 끝났으면 아무것도 하지 않는다. (2-3, 2-10, 5-2)
- 문서를 늦게 연 기기도 진단을 받도록, 데몬은 `doc.open` 직후 그 문서의 마지막 `publishDiagnostics`를 그 연결에 `Lsp` 이벤트로 다시 보낸다. 별도 `krill/*` 메서드는 두지 않는다. (2-5)

### 응답·이벤트 크기

- 텍스트나 줄별 목록을 돌려주는 여섯 메서드(`fs.read`, `doc.open`, `doc.lease`, `doc.revert`, `git.show`, `git.blame`)는 응답 상한을 `MAX_PAYLOAD`(16 MiB)로 올린다. 나머지는 기존 1 MiB. (1-3)
- 이벤트 스트림 상한(4 MiB)을 넘는 `Doc` 이벤트는 `changes: None`으로 보낸다. **`changes: None`이면 받는 쪽은 `doc.open`으로 재동기화한다.** (1-4)

### 이벤트(`api::Event`)

와이어 태그는 variant마다 `#[serde(rename = "…")]`로 명시한다. (1-9, 4-3, 5-10)

| 이벤트 | 태그 | 필드 | 받는 쪽 | 계획 |
| --- | --- | --- | --- | --- |
| `Doc` | `"doc"` | `{ path, kind: "changed"|"lease"|"disk"|"saved"|"renamed", version, changes: Option<Vec<Change>>, holder: Option<Holder>, disk_hash: Option<String>, new_path: Option<String> }` | 그 문서를 연 연결 | 1 |
| `SearchHits` | `"search_hits"` | `{ id, hits: Vec<{ path, line, character, end_character, preview }>, done: bool, truncated: bool }` | 요청한 연결 | 1 |
| `Lsp` | `"lsp"` | `{ lang, root, method, params: Value, token: Option<String> }` (`token`이 있으면 `lsp.reply`로 답해야 하는 서버발 요청) | 진단·진행률은 그 문서를 연 연결 전부, 서버발 요청은 원인 요청을 보낸 연결 | 2 |

`Doc` `kind`별 의미:

- `changed`: 임대 가진 연결의 편집. `changes`는 순차 적용.
- `lease`: 임대가 옮겨짐. `holder`가 새 소유자(`None`이면 풀림).
- `disk`: 디스크가 바뀜. 버퍼가 깨끗하면 데몬이 다시 읽어 `changes`(전체 교체)를 싣고 `version`을 올린다. 버퍼가 dirty면 버퍼는 그대로 두고 `changes: None`, `disk_hash`만 갱신한다(앱은 충돌 표시). **`disk_hash: None`은 디스크에서 지워짐**이다. (4-6, 7-6)
- `saved`: 저장됨. `disk_hash`가 새 해시.
- `renamed`: `edit.apply`의 `Rename`으로 옮겨짐. `new_path`가 새 경로.

`SearchHits.end_character`는 같은 줄 안의 일치 끝(UTF-16)이다. 여러 줄에 걸친 일치는 줄 끝으로 자른다. 바꾸기는 앱이 이 범위로 `edit.apply` `Text` 단계(`Base::Hash`)를 만든다. 정규식 치환 문자열(`$1`)은 Rust `regex`의 문법을 따르며, 앱은 일치 텍스트에 다시 적용하기 위해 데몬 `search.text`를 쓴 같은 질의만 쓴다(Dart `RegExp`로 다시 찾지 않는다). 치환 결과 계산은 계약 4의 `krill-editor::search::expand_replacement`가 한다. (5-5)

### 오류 코드

`fs_conflict`, `fs_forbidden`, `fs_too_large`, `fs_binary`, `doc_not_open`, `doc_not_leased`, `doc_version_mismatch`, `edit_conflict`(`git.revert_hunk`가 미저장 열린 문서를 만남), `invalid_range`, `search_too_many`, `lsp_unavailable`, `lsp_not_installed`, `lsp_error`, `lsp_cancelled`, 그리고 기존 `not_found`·`request_conflict`.

오류는 기존 RPC 오류 형식을 따른다. 앱은 `message`의 코드 이름 앞부분으로 가린다. `lsp_not_installed`는 `data: { install: String }`에 설치 안내 명령을 싣는다. (5-9)

## 계약 3: 데몬 내부

- 연결 식별: 계획 1 Task 5가 `ConnId(u64)`, `Peer { conn, origin }`, `Peer::holder() -> Holder`, `Outbox { register, send(conn, event), send_all(conns, &event) }`를 만든다. 연결 지정 이벤트(`Doc`, `SearchHits`, `Lsp`)는 모두 `Outbox`로 보낸다. 기존 `RuntimeEvent` 방송은 건드리지 않는다. (2-1)
- 계획 1의 `DocStore`(`crates/krill-daemon/src/editor/docs.rs`)가 열린 문서 버퍼·버전·임대·연결별 열기를 갖는다. 계획 2는 관찰자로 붙는다:
  - `trait DocObserver: Send + Sync { fn opened(&self, path: &Path, version: i64, text: &str); fn changed(&self, path: &Path, version: i64, changes: &[Change]); fn closed(&self, path: &Path); fn saved(&self, path: &Path); fn renamed(&self, from: &Path, to: &Path); fn attached(&self, path: &Path, conn: ConnId); }`
  - `opened`는 문서 버퍼가 처음 생길 때 한 번, `attached`는 연결이 `doc.open`할 때마다(재동기화 포함) 불린다. 계획 2는 `attached`에서 마지막 진단을 그 연결에 다시 보낸다.
  - 관찰자는 `DocStore` 잠금 안에서 불린다. **관찰자 안에서 `DocStore`를 다시 부르지 않는다.** 할 일은 관찰자 자신의 대기열에 넣고 잠금 밖에서 처리한다. (1-10)
  - 계획 2가 쓰는 읽기 메서드(잠금 밖에서 부름): `openers(&self, path) -> Vec<ConnId>`, `open_paths(&self) -> Vec<PathBuf>`, `text(&self, path) -> Option<(i64, String)>`. 계획 1이 만든다. (2-2)
  - 언어 서버의 `didOpen`·`didChange`·`didClose`·`didSave`는 이 관찰자에서만 나간다. `renamed`는 `didClose`(옛 URI) + `didOpen`(새 URI)으로 보낸다.
- 연결이 끊기면 `DocStore`가 그 연결의 열린 문서를 닫고 임대를 푼다(버퍼는 남김). 모든 연결이 닫은 미저장 문서는 `<세션 폴더>/editor-recovery/`에 24시간 보관한다.
- 파일 감시는 열린 문서 경로에만 둔다. `notify` 크레이트를 쓴다(macOS FSEvents, Windows ReadDirectoryChangesW). 문서가 없으면 감시 스레드도 없다.
- 셸 환경: CLI가 `<세션 폴더>/shell-env.json`에 허용 목록 변수만 쓰고, 계획 2가 서버를 띄울 때 읽는다. 셸에서 `krill`을 한 번도 쓰지 않았으면 도구 체인 경로 찾기만 동작한다. (2-8)

## 계약 4: `krill-editor` 크레이트와 브리지 (계획 3)

- `crates/krill-editor/`(**client 계층**, `krill-protocol`만 의존). 모듈:
  - `highlight`: tree-sitter 증분 강조
  - `run`: 테스트·`main` 위치 쿼리와 명령 템플릿
  - `semantic`: LSP 의미 토큰 해석(legend 적용)
  - `lsp`: LSP 요청 조립, 응답 해석(완성·hover·시그니처·위치·심볼·인레이·서식·계층·codeLens), `WorkspaceEdit`·코드 액션 → `EditStep` 변환, **진단 저장소**(설계 §구성 "LSP 메시지 조립·해석, 진단·심볼 캐시"). 앱(계획 5·7)은 LSP JSON을 Dart에서 직접 조립·해석하지 않고 이 API를 쓴다. 데스크톱과 모바일이 같은 진단 저장소를 쓴다. (5-3, 7-3)
  - `search`: 정규식 치환 문자열 전개(`expand_replacement`)
  - `text`: `krill-protocol::text` 재수출
- `krill-bridge/src/api/editor.rs`가 frb로 낸다. API:
  - `Highlighter::new(lang: String, text: String) -> Result<Highlighter>`, `Highlighter::for_path(path: String, text: String) -> Option<Highlighter>`(`.tsx`·`.jsx` 문법 구분). 처음 버전은 0. (3-6, 3-10)
  - `edit(&self, changes: Vec<Change>, new_version: i64)`: `#[frb(sync)]`. 변경을 대기열에 넣기만 하고 바로 돌아온다. `new_version`은 이전보다 커야 한다(같거나 작으면 무시). (3-4, 6-2)
  - `spans(&self, seq: u64, first_line: u32, last_line: u32) -> Spans { seq, version, lines: Vec<LineSpans> }`: 비동기. 대기열의 변경으로 다시 파싱한 뒤 범위의 강조를 돌려준다. 뒤에 더 새 `spans` 호출이 와 있으면 계산하지 않고 `lines`를 빈 목록으로 돌려준다. **앱은 자기가 마지막으로 보낸 `seq`의 응답만 적용한다.** (3-5, 4-4)
  - `LineSpans { line, spans: Vec<{ start, end, kind: String }> }`. `kind`는 열두 개로 닫는다: `keyword string comment type function variable number operator punctuation constant property attribute`. (3-2)
  - `release(&self)`: 파스 트리와 문서 자원을 바로 버린다. 탭을 닫을 때 Dart의 `HighlighterLifecycle.close()`가 `release()`와 frb 핸들의 `dispose()`를 차례로 부른다. (7-7)
  - `run_targets(lang: String, path: String, root: String, cwd: String, text: String, templates: Vec<RunTemplate>) -> Vec<RunTarget>`. `RunTarget { line, kind: "test"|"main", name, command: String, cwd: String }`. 데몬이 다른 머신일 수 있으므로 `cwd`는 앱이 계산하지 않고 데몬의 `fs.project_dir`(계약 2)로 받아 넘긴다. `templates`는 `config.toml [editor.run.<lang>]` 덮어쓰기이고, 계획 5가 `editor.settings`로 받아 넘긴다. (3-3, 5-7)
  - `semantic_legend(capabilities_json: String, lang: String) -> Option<SemanticLegend>`, `decode_semantic(legend, data: Vec<u32>) -> Vec<LineSpans>`.
  - `expand_replacement(pattern: String, case: bool, matched: String, replacement: String) -> Result<String>`.
  - `lang_of(path: String) -> Option<String>`: `krill-protocol::lsp::lang_of`에 위임한다.
  - LSP 도우미(계획 3 Task 13 끝의 이름 표가 기준이고, 계획 5·7은 그 이름을 쓴다): 요청 params 조립 함수들(`*_params(...) -> String`, JSON 문자열), 응답 해석 함수들(`parse_*(json: String) -> Result<타입>`, 입력은 `lsp.request` 응답 전체 `{"result": …}`), `workspace_edit_needs_base(edit_json) -> Vec<String>`(기준이 필요한 경로)와 `workspace_edit_to_steps(edit_json, bases: Vec<PathBase>) -> Result<Vec<EditStep>>`(앱이 열린 문서는 `Version`, 아니면 `fs.read` 해시로 `Hash` 기준을 채움), `Diagnostics` 저장소(`apply_publish`, `apply_pull`, `for_path`, `counts`, `summary`, `shift`, `remove`, `clear`).
- **LSP 문서 버전 = `DocStore` 버전.** 계획 2는 `didOpen`·`didChange`의 `version`에 `DocStore` 버전을 그대로 쓴다. 그래서 서버가 준 `textDocument.version`을 `Base::Version`으로 바로 쓸 수 있다.
- 문법 크레이트 10개(Kotlin은 강조 쿼리가 있는 `tree-sitter-kotlin-sg`). 앱 바이너리 증가 추정 약 20 MiB(arm64). 계획 3 Task 5가 데스크톱 크기를, 계획 7 Task 1이 iOS·Android 교차 빌드 가능 여부와 크기를 잰다. (7-7)

## 계약 5: 앱 (계획 4–7)

- 위치: `app/lib/editor/`(공통 모델·위젯), `app/lib/editor/desktop/`, `app/lib/editor/mobile/`, `app/third_party/re_editor/`(고정 사본, `PATCHES.md`에 패치 목록).
- 편집기 탭은 앱 로컬 상태다. 공유 레이아웃(`layout.*`)에 넣지 않는다.
- **디자인:** 편집기·diff 화면의 토큰과 와이어프레임은 계획 4 Task 1(사용자 승인 체크포인트)이 DESIGN.md에 더한다. 계획 5·6·7은 그 토큰을 쓰고, 계획 4 Task 1이 합쳐진 뒤 시작한다. (4-8)
- `EditorDocument`(Dart, `app/lib/editor/document.dart`, 계획 4): `path`, `version`, `leaseHolder`, `you`, `bool get leasedByMe`, `dirty`, `diskHash`, `readOnly`, re_editor 컨트롤러, `Highlighter` 핸들. 메서드:
  - `applyEvent(DocEvent)`: `Doc` 이벤트 적용. `changes: None`이면 `doc.open`으로 재동기화.
  - `docLineOf(int displayLine)`, `displayLineOf(int docLine)`: 접힘 변환. (6-4)
  - `requestKey()`: `EditKey` 생성(한 곳).
  - 생성자 `autoLease`(기본 `true`): `open()`이 임대가 비어 있으면 `doc.lease`를 부를지. 모바일 검토는 `false`.
  - 계획 5·6·7은 이 클래스를 넓혀 쓴다.
- **편집 → `Change` 변환:** 계획 4가 re_editor 컨트롤러 패치로 `lastEditBatch`(문서 줄 기준 `Change` 목록, 시작 위치 내림차순)를 낸다. 단일 커서 편집도 이 묶음을 쓰고, 계획 6이 여러 커서로 넓힌다. 한 사용자 편집은 `doc.change` 한 번과 `Highlighter.edit` 한 번이다. (6-3) 앱이 만든 편집(완성 수락, 덮어쓰기, hunk 되돌리기)은 컨트롤러 `applyLocalEdits(edits, {caretAfter})`(되돌리기 한 단위), 데몬에서 온 편집은 `applyExternalEdits`로 넣는다.
- 계획 4가 내고 다른 계획이 쓰는 Dart 이름(계획 4의 실제 이름이 기준이며, 계획 5·7은 그 이름에 맞춘다): `parseUnifiedDiff`, `LineComment`·`formatLineComment`, diff 색 토큰, 강조 합성 지점(`spanBuilder`), 거터 지시자(`indicatorBuilder`), 위치↔좌표 API, 파일 열기 함수(`openEditor`), 데몬 원시 이벤트 스트림. (5-12, 7-2)
- **진단 저장소:** 저장은 계약 4의 Rust `Diagnostics`가 한다. 이를 감싸 화면에 알리는 Dart 래퍼 `app/lib/editor/diagnostics.dart`는 계획 5가 만들고 계획 7이 재사용한다. (7-3)
- **단축키(macOS 기준, Windows는 ⌘→Ctrl, ⌥→Alt):** ⌘D 다음 일치 추가, ⌘⇧L 모든 일치 선택, Esc 커서 하나로, ⌥-클릭 커서 추가, ⌥-끌기 세로 선택, ⌘⇧K 줄 삭제, ⌥⇧↓/⌥⇧↑ 줄 복제(⌥⇧↑는 선택이 위 블록에 남는다, VS Code와 같음), ⌥↓/⌥↑ 줄 이동, ⌘/ 줄 주석. 상류 re_editor의 ⌘D(줄 삭제)는 패치로 바꾼다. 나머지 단축키는 계획 4 Task 1의 키 표를 따른다. (6-5)
