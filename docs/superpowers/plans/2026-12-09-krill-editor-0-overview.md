# krill 편집기 구현 계획 — 개요와 계획 사이 계약

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md)

설계가 데몬·Rust 코어·데스크톱 화면·모바일에 걸쳐 커서 계획을 일곱 개로 나눈다. 각 계획은 혼자 테스트할 수 있는 결과를 낸다. 이 문서는 계획 사이에 오가는 이름과 형태를 고정한다. 각 계획은 이 계약을 바꾸지 않고, 바꿔야 하면 이 문서를 먼저 고친다.

## 계획 목록과 순서

| 계획 | 파일 | 결과 | 선행 |
| --- | --- | --- | --- |
| 1 | `2026-12-09-krill-editor-1-daemon-files.md` | 데몬의 파일 읽기·쓰기, 열린 문서 버퍼와 편집 임대, 여러 파일 원자 적용, 열린 파일 감시, 복구 파일, 전체 검색, git 확장 | 없음 |
| 2 | `2026-12-09-krill-editor-2-lsp.md` | 언어 서버 찾기·실행·수명(10분 유휴, 동시 3개), LSP 세션 다중화, 서버발 요청 경로, 상태·메모리 | 1 |
| 3 | `2026-12-09-krill-editor-3-core-crate.md` | `krill-editor` 크레이트: tree-sitter 증분 강조, 테스트·`main` 위치와 실행 명령 템플릿, LSP 위치 변환·요청 조립, frb API | 없음(1과 병행) |
| 4 | `2026-12-09-krill-editor-4-desktop-editor.md` | 데스크톱 편집기 기본: re_editor 저장소 안 사본과 패치, 편집기 탭, 저장·충돌, 임대 표시, 강조 연결, diff 화면(가상 줄, 오른쪽 편집), 줄 메모 보내기, git gutter·blame·이력 | 1, 3, GUI 계획 5의 D3 |
| 5 | `2026-12-09-krill-editor-5-desktop-intelligence.md` | 언어 서버 화면(완성·hover·진단·이름 바꾸기·코드 액션·심볼·계층·서식·인레이 힌트), 여러 파일 미리보기, 전체 검색·빠른 열기 화면, 실행 ▶, 상태줄 | 2, 4 |
| 6 | `2026-12-09-krill-editor-6-multi-cursor.md` | re_editor 선택 모델을 목록으로 바꾸는 패치, Alt-클릭·⌘D·세로 선택 | 4 |
| 7 | `2026-12-09-krill-editor-7-mobile.md` | 모바일 시험 관문, diff 검토·줄 메모·간단 수정·진단 표시. 막히면 검토·메모만 | 1, 3, 4, GUI 계획 6 |

## 공통 제약

- 코드 규칙은 `CLAUDE.md`를 따른다. 각 태스크 커밋 전에 `scripts/check-rust.sh`(Rust)와 `flutter analyze`·`flutter test`(앱)를 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약` + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 계층 표는 바꾸지 않는다. 새 크레이트는 `krill-editor`(frontend) 하나다.
- 새 외부 의존성은 `deny.toml` 허용 목록 안에서 고르고 버전을 `=x.y.z`로 고정한다. Flutter 패키지도 정확한 버전으로 고정한다.
- 상한: 열린 문서 200개, 편집 상한 5만 줄 또는 5 MB(넘으면 읽기 전용), 검색 결과 1만 개, 언어 서버 동시 3개, 유휴 10분, 복구 파일 24시간.
- 메모리: 편집기를 쓰지 않을 때 데몬·앱 메모리가 이 계획들 전과 같다. 1만 줄 나란히 diff에서 앱 증가 100 MiB 이하.
- 시험 근거: 브랜치 `spike/editor-re-editor`의 `spikes/flutter-editor/`(코드·측정 도구 재사용 가능).

## 계약 1: 위치와 텍스트

- 모든 위치는 LSP와 같은 `{ line: u32, character: u32 }`이고 `character`는 **UTF-16 코드 단위**다. Dart 문자열 offset과 같은 단위라 앱 변환이 없다. 데몬은 언어 서버와 `positionEncoding` 협상 없이 UTF-16을 쓴다.
- 변경은 LSP `TextDocumentContentChangeEvent`와 같은 모양: `{ range: Option<Range>, text: String }`(range 없으면 전체 교체).
- 해시는 파일 바이트의 sha256 소문자 hex.
- 경로는 데몬 머신의 절대 경로 문자열. 데몬은 열려는 경로가 등록된 project·worktree 안인지 확인한다(밖이면 `fs_forbidden`).

## 계약 2: 프로토콜 (`krill-protocol`)

모듈 `editor.rs`(계획 1), `lsp.rs`(계획 2). git 추가 메서드는 기존 `git.rs`에 더한다(계획 1). 변경 요청은 기존 규칙대로 `key: RequestKey`를 첫 필드로 받는다.

| 메서드 | 요청 → 응답 | 계획 |
| --- | --- | --- |
| `fs.read` | `{ path }` → `{ text: Option<String>, binary: bool, hash, read_only: bool }` | 1 |
| `fs.write` | `{ key, path, text, base_hash: Option<String> }` → `{ hash }` / `fs_conflict` | 1 |
| `doc.open` | `{ path }` → `{ version: i64, text, disk_hash, dirty: bool, lease: Option<Holder>, read_only: bool }` | 1 |
| `doc.close` | `{ path }` → `{}` | 1 |
| `doc.change` | `{ key, path, version, changes: Vec<Change> }` → `{ version }` / `doc_not_leased`·`doc_version_mismatch` | 1 |
| `doc.lease` | `{ key, path }` → `{ version, text }` (임대 가져오기, 미저장 내용 포함) | 1 |
| `doc.save` | `{ key, path }` → `{ hash }` / `fs_conflict` | 1 |
| `doc.revert` | `{ key, path }` → `{ version, text }` | 1 |
| `edit.apply` | `{ key, edits: Vec<{ path, base: Base, changes }> }` → `{ applied: bool, conflicts: Vec<{ path, reason }> }`, `Base = Version(i64) | Hash(String)` | 1 |
| `search.text` | `{ key, root, query, regex, case, word, include, exclude }` → `{ id }` + 이벤트 | 1 |
| `search.cancel` | `{ id }` → `{}` | 1 |
| `search.files` | `{ root }` → `{ paths: Vec<String>, truncated: bool }` | 1 |
| `git.blame` | `{ path }` → `{ lines: Vec<BlameLine> }` | 1 |
| `git.log_file` | `{ path, limit }` → `{ commits }` | 1 |
| `git.show` | `{ path, commit }` → `{ text }` | 1 |
| `git.stage_hunk` / `git.revert_hunk` | `{ key, path, patch }` → `{}` | 1 |
| `lsp.request` | `{ key, path, method, params: Value }` → `{ result: Value }` / `lsp_unavailable`·`lsp_error` | 2 |
| `lsp.notify` | `{ path, method, params }` → `{}` | 2 |
| `lsp.reply` | `{ token, result: Value }` → `{}` (서버발 요청에 기기가 답함) | 2 |
| `lsp.status` | `{}` → `{ servers: Vec<{ lang, root, pid, footprint_bytes, state, last_used }> }` | 2 |
| `lsp.stop` | `{ key, lang, root }` → `{}` | 2 |

`Holder { conn: String, device: String }`. 이벤트(`api::Event`):

| 이벤트 | 필드 | 받는 쪽 | 계획 |
| --- | --- | --- | --- |
| `Doc` | `{ path, kind: "changed"|"lease"|"disk"|"saved", version, changes: Option<Vec<Change>>, holder: Option<Holder>, disk_hash: Option<String> }` | 그 문서를 연 연결 | 1 |
| `SearchHits` | `{ id, hits: Vec<{ path, line, character, preview }>, done: bool, truncated: bool }` | 요청한 연결 | 1 |
| `Lsp` | `{ lang, root, method, params: Value, token: Option<String> }` (`token`이 있으면 `lsp.reply`로 답해야 하는 서버발 요청) | 진단·진행률은 그 문서를 연 연결 전부, 서버발 요청은 원인 요청을 보낸 연결 | 2 |

오류 코드: `fs_conflict`, `fs_forbidden`, `fs_too_large`, `fs_binary`, `doc_not_open`, `doc_not_leased`, `doc_version_mismatch`, `edit_conflict`, `search_too_many`, `lsp_unavailable`, `lsp_not_installed`, `lsp_error`.

## 계약 3: 데몬 내부

- 계획 1의 `DocStore`(`crates/krill-daemon/src/editor/docs.rs`)가 열린 문서 버퍼·버전·임대·연결별 열기를 갖는다. 계획 2는 `DocStore`의 관찰자로 붙는다:
  - `trait DocObserver { fn opened(&self, path, version, text); fn changed(&self, path, version, changes); fn closed(&self, path); fn saved(&self, path); }`
  - 언어 서버의 `didOpen`·`didChange`·`didClose`·`didSave`는 이 관찰자에서만 나간다.
- 연결이 끊기면 `DocStore`가 그 연결의 열린 문서를 닫고 임대를 푼다(버퍼는 남김). 모든 연결이 닫은 미저장 문서는 `<세션 폴더>/editor-recovery/`에 24시간 보관한다.
- 파일 감시는 열린 문서 경로에만 둔다(`notify` 계열 크레이트 또는 플랫폼 API, 계획 1이 고름).

## 계약 4: `krill-editor` 크레이트와 브리지 (계획 3)

- `crates/krill-editor/`(frontend). 모듈: `highlight`(tree-sitter 증분 강조), `run`(테스트·`main` 위치 쿼리와 명령 템플릿), `lsp`(요청 조립·응답 해석 도우미, 진단 저장), `text`(UTF-16 위치 변환, 변경 적용).
- `krill-bridge/src/api/editor.rs`가 frb로 낸다. 최소 API:
  - `Highlighter::new(lang: String, text: String) -> Highlighter`, `edit(&mut self, change: Change, new_version: i64)`, `spans(&self, first_line: u32, last_line: u32) -> Vec<LineSpans>`(`LineSpans { line, spans: Vec<{ start, end, kind: String }> }`, `kind`는 `keyword|string|comment|type|function|variable|number|operator|punctuation|...`)
  - `run_targets(lang: String, text: String) -> Vec<RunTarget>`(`RunTarget { line, kind: "test"|"main", name, command: String }`, 명령은 설정 템플릿 적용 결과)
  - `lang_of(path: String) -> Option<String>`(확장자 → `rust|typescript|javascript|dart|java|kotlin|csharp|c|python|go`)
- 언어 id 문자열은 위 열 개로 고정하고 계획 2의 서버 표도 같은 id를 쓴다.

## 계약 5: 앱 (계획 4–7)

- 위치: `app/lib/editor/`(공통 모델·위젯), `app/lib/editor/desktop/`, `app/lib/editor/mobile/`, `app/third_party/re_editor/`(고정 사본, `PATCHES.md`에 패치 목록).
- 편집기 탭은 앱 로컬 상태다. 공유 레이아웃(`layout.*`)에 넣지 않는다.
- `EditorDocument`(Dart, 계획 4): `path`, `version`, `leaseHolder`, `dirty`, `diskHash`, `readOnly`, re_editor 컨트롤러, `Highlighter` 핸들. 계획 5·6·7은 이 클래스를 넓혀 쓴다.
