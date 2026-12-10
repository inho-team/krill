# krill 편집기 계획 3 — `krill-editor` 크레이트와 브리지 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 편집기의 Rust 로직(tree-sitter 증분 강조, 테스트·`main` 위치와 실행 명령, 의미 토큰 해석, 정규식 치환 전개, LSP 요청 조립·응답 해석·진단 저장)을 client 계층 `krill-editor` 크레이트로 만들고 `krill-bridge`로 Flutter에 낸다.

**Architecture:** UTF-16 위치·변경 적용(`krill-protocol::text`), 파일 URI(`krill-protocol::uri`), 확장자 → 언어 표(`krill-protocol::lsp::Lang`·`lang_of`)는 계획 1 Task 2가 만들고, 이 계획은 그것을 그대로 쓴다(`krill-editor::text`는 재수출, `lang_of`는 위임). `krill-editor`는 문서마다 tree-sitter 트리를 들고, `edit`은 텍스트에 변경을 반영하고 `InputEdit`를 쌓기만 하며, 파싱은 다음 `spans` 때 한 번에 한다. `spans`는 앱이 매기는 `seq`로 최신 요청만 일하고 화면 근처 줄의 강조만 계산한다. 테스트·`main`은 언어별 tree-sitter 쿼리로 찾고 명령은 앱이 넘긴 설정 템플릿과 프로젝트 폴더(`cwd`, 데몬의 `fs.project_dir`가 구해 앱이 넘김)로 만든다. LSP 도우미는 앱이 `lsp.request`로 보낼 params JSON을 만들고, 받은 결과(합집합 타입)를 frb가 다루기 쉬운 평평한 구조로 바꾸며, `WorkspaceEdit`를 계약 2의 `EditStep` 목록으로 바꾸고, 데스크톱·모바일이 함께 쓰는 진단 저장소를 둔다. 앱(계획 5·7)은 LSP JSON을 Dart에서 직접 조립·해석하지 않는다.

**Tech Stack:** Rust 1.96.1, tree-sitter `=0.27.2`, 문법 크레이트 10개(아래 표), `streaming-iterator =0.1.9`, `lsp-types =0.97.0`, `regex =1.13.2`, serde·serde_json, flutter_rust_bridge 2.13.0

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) (§1 구성 요소, §3 언어 서버, §4 테스트·실행, §6 문법 강조). 계약: [개요](2026-12-09-krill-editor-0-overview.md) 계약 1·2·4.

**선행 조건:** 계획 1 Task 2가 `main`에 합쳐져 있어야 한다(`krill-protocol::text`의 `Position`·`Range`·`Change`·`apply`·`offset_of`·`position_of`, `krill-protocol::uri`의 `file_uri`·`path_of`, `krill-protocol::lsp`의 `Lang`·`lang_of`·`Lang::id`). Task 10은 계획 1의 `krill-protocol::editor::{EditStep, Base}`도, Task 7은 `krill-protocol::editor::RunTemplate`(계획 1 Task 1)도 쓴다. 위치·변경 적용의 테스트 벡터(서로게이트 쌍, CRLF·CR, 범위 밖 위치, 뒤집힌 범위, URI 인코딩)는 계획 1 Task 2에 있다.

## Global Constraints

- 코드 규칙은 `CLAUDE.md`를 따른다. 배포 코드에 `unwrap`·`expect`·`panic!`·`println!`·인덱스 접근 금지, 함수 80줄·인자 6개·중첩 4단계·인지 복잡도 15 이하, `mod.rs` 금지(`foo.rs` + `foo/`), `#[allow]` 금지, 주석은 영어. `usize`↔`u32` 변환은 `u32::try_from(..).unwrap_or(u32::MAX)` 같은 포화 변환으로 하고 `as` 캐스트 lint를 끄지 않는다.
- 각 태스크 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 브리지를 바꾼 태스크는 `cd app && flutter analyze`도 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약`이고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.
- 새 크레이트는 `crates/krill-editor/` 하나이고 **client 계층**이다(사용자 결정 2026-12-10). `krill-protocol`만 의존한다. `[lints] workspace = true`, `architecture.toml [crates]`에 `krill-editor = "client"` 등록이 필요하다. 계층 표의 `may_use`는 바꾸지 않는다.
- 위치는 `{ line: u32, character: u32 }`, `character`는 UTF-16 코드 단위, `line`은 문서 줄이다. 변경은 `{ range: Option<Range>, text: String }`, range가 없으면 전체 교체이고, 한 목록의 변경은 순차 적용한다(계약 1). 위치 변환과 적용은 `krill-protocol::text` 함수만 쓰고 따로 구현하지 않는다.
- 언어 id는 `rust|typescript|javascript|dart|java|kotlin|csharp|c|python|go` 열 개로 고정한다(계약 1). 확장자 판별은 `krill_protocol::lsp::lang_of`에 위임한다.
- 강조 kind는 열두 개로 닫는다: `keyword|string|comment|type|function|variable|number|operator|punctuation|constant|property|attribute`(계약 4).
- 상한: 강조·실행 대상 찾기는 5 MiB(5,242,880바이트) 또는 5만 줄을 넘으면 하지 않는다(설계 §2 편집 상한과 같다). 한 번의 `spans` 요청은 최대 1,000줄, 쌓인 `InputEdit`가 1,024개를 넘으면 전체 다시 파싱으로 접는다. 완성 항목 1,000개, 심볼 1만 개, 진단은 파일당 1,000개·파일 2,000개·전체 2만 개이며 `message`와 `raw_json`은 각각 4 KiB까지 보관한다. 의미 토큰은 20만 개까지 보관한다.
- 성능 목표: 개발 머신(M3 Pro) release 빌드에서 1만 줄 파일 한 글자 편집 후 화면 60줄 강조까지 p95 ≤ 8.33 ms(120 Hz 한 프레임).
- 메모리: 편집기를 열지 않으면 아무것도 상주하지 않는다. 문법 쿼리는 마지막 `Highlighter`가 사라지면 해제한다(전역 캐시는 `Weak`만 든다). `dispose`는 트리와 텍스트를 바로 버린다. 상주 스레드를 만들지 않는다.
- 새 외부 의존성은 아래 표가 전부다. 버전은 `=x.y.z`로 고정하고 `cargo deny check`를 통과시킨다.

| 크레이트 | 버전 | 라이선스 | 비고 |
| --- | --- | --- | --- |
| `tree-sitter` | `=0.27.2` | MIT | 기본 기능(`std`)만. `wasm` 기능을 켜지 않는다 |
| `streaming-iterator` | `=0.1.9` | MIT OR Apache-2.0 | `QueryCaptures` 순회 |
| `tree-sitter-rust` | `=0.24.2` | MIT | `HIGHLIGHTS_QUERY` |
| `tree-sitter-typescript` | `=0.23.2` | MIT | `LANGUAGE_TYPESCRIPT`, `LANGUAGE_TSX`, `HIGHLIGHTS_QUERY` |
| `tree-sitter-javascript` | `=0.25.0` | MIT | `HIGHLIGHT_QUERY`, `JSX_HIGHLIGHT_QUERY` (단수 이름) |
| `tree-sitter-dart` | `=0.3.0` | MIT | `HIGHLIGHTS_QUERY` |
| `tree-sitter-java` | `=0.23.5` | MIT | `HIGHLIGHTS_QUERY` |
| `tree-sitter-kotlin-sg` | `=0.4.1` | MIT | `HIGHLIGHTS_QUERY`. 공식 `tree-sitter-kotlin-ng 1.1.0`은 크레이트와 상류 v1.1.0 태그 모두 강조 쿼리가 없어 쓰지 않는다 |
| `tree-sitter-c-sharp` | `=0.24.0` | MIT | `HIGHLIGHTS_QUERY` |
| `tree-sitter-c` | `=0.24.2` | MIT | `HIGHLIGHT_QUERY` (단수 이름) |
| `tree-sitter-python` | `=0.25.0` | MIT | `HIGHLIGHTS_QUERY` |
| `tree-sitter-go` | `=0.25.0` | MIT | `HIGHLIGHTS_QUERY` |
| `lsp-types` | `=0.97.0` | MIT | 끌려오는 `fluent-uri 0.1.4`(MIT), `serde_repr`·`bitflags 1.3.2`(MIT OR Apache-2.0) |
| `regex` | `=1.13.2` | MIT OR Apache-2.0 | 치환 전개(Task 14). 이미 `Cargo.lock`에 있는 버전(계획 1의 `grep-regex`가 끌어옴) |

문법 크레이트는 모두 `tree-sitter-language ^0.1`에만 의존하므로 `tree-sitter 0.27.2`와 함께 쓸 수 있다. 문법 ABI는 14–15이고 0.27.2의 최소 호환 ABI는 13이다. 빌드 의존 `cc`는 이미 `Cargo.lock`에 있다(1.13.0). 허용 목록 밖 라이선스는 없다.

## Review Focus

1. **한글·이모지 줄:** `"😀한"`처럼 서로게이트 쌍과 한글이 섞인 줄에서 강조 범위가 UTF-16 단위로 맞다. 위치 변환 자체의 벡터는 계획 1 Task 2가 갖고, 이 계획은 그 함수를 줄 조각에 불러 열을 구한다. → Task 3 `columns_are_utf16_after_emoji_and_korean`.
2. **CRLF·CR 파일:** `\r\n`과 `\r`이 한 줄바꿈으로 세어지고, `\r` 뒤에 `\n`을 넣으면 줄이 합쳐지며, 줄 끝 `\r`에는 강조가 걸리지 않는다. 강조 쪽 줄 색인이 `krill-protocol::text::position_of`와 같은 줄을 센다. → Task 3 `lines_agree_with_protocol_positions`, `cr_then_lf_edit_merges_lines`, `crlf_terminators_are_not_highlighted`.
3. **순서가 어긋난 편집:** 같은 버전이 두 번 오거나 버전이 거꾸로 오거나 뒤집힌 범위가 오면 조용히 섞지 않고 강조를 멈춘 뒤, 전체 교체가 오면 다시 맞춘다. → Task 3 `stale_version_freezes_until_full_replace`, `invalid_range_freezes_until_full_replace`.
4. **따옴표·공백이 든 테스트 이름:** `it("it's ok")`, `test('adds (1+1)')`의 실행 명령이 셸에서 한 인자로 넘어가고 정규식 문자는 이스케이프된다. → Task 7 `names_with_quotes_are_shell_quoted`.
5. **아주 큰 파일:** 5만 줄 또는 5 MiB를 넘는 파일은 파싱하지 않고(트리 메모리 없음) 빈 강조와 빈 실행 대상을 즉시 돌려준다. → Task 3 `oversized_text_is_plain`, Task 6 `oversized_text_has_no_targets`.
6. **파일 연산이 섞인 WorkspaceEdit:** 만들기·이름 바꾸기·지우기와 텍스트 편집이 LSP 순서대로 `EditStep`이 되고, 기준(`Base`)이 없는 텍스트 편집은 조용히 적용되지 않는다. → Task 10 `document_changes_keep_order_with_file_ops`, `missing_base_is_error`.
7. **진단 위치 따라가기:** 편집 뒤 진단이 줄·열을 따라 옮겨지고 편집 범위와 겹친 진단은 사라진다. → Task 11 `shift_moves_and_drops_diagnostics`.

---

## 파일 구조

| 파일 | 맡는 일 |
| --- | --- |
| `architecture.toml` | `krill-editor = "client"` 등록, client 계층 설명 보강 |
| `crates/krill-editor/src/lib.rs` | 모듈 선언 |
| `crates/krill-editor/src/error.rs` | `EditorError` |
| `crates/krill-editor/src/text.rs` | `krill_protocol::text` 재수출(계약 4의 `text` 모듈) |
| `crates/krill-editor/src/lang.rs`, `lang/grammar.rs` | 언어 id → 문법, `lang_of` 위임, 강조 쿼리 컴파일과 `Weak` 캐시 |
| `crates/krill-editor/src/highlight.rs` | `Highlighter` 공개 API, `seq` 판정, 상한 |
| `crates/krill-editor/src/highlight/kind.rs` | `Kind`와 캡처 이름 → kind 표 |
| `crates/krill-editor/src/highlight/lines.rs` | 줄 시작 바이트 색인(tree-sitter `Point` 계산용, 비공개) |
| `crates/krill-editor/src/highlight/doc.rs` | 편집 쪽 상태(텍스트, 줄 색인, 쌓인 `InputEdit`, 버전) |
| `crates/krill-editor/src/highlight/paint.rs` | 캡처 → 줄별 겹치지 않는 span |
| `crates/krill-editor/src/semantic.rs` | 의미 토큰 legend 읽기와 해독(`LineSpans`로) |
| `crates/krill-editor/src/run.rs`, `run/detect.rs`, `run/template.rs` | 실행 대상 찾기, 이름 한정, 명령 템플릿(`cwd`는 인자로 받는다) |
| `crates/krill-editor/queries/run/<grammar>.scm` | 언어별 테스트·`main` 쿼리(10개, `typescript.scm`은 TSX도 씀) |
| `crates/krill-editor/src/lsp.rs`, `lsp/request.rs`, `lsp/response.rs`, `lsp/response/{completion,inline,navigation,semantic}.rs`, `lsp/workspace_edit.rs`, `lsp/code_action.rs`, `lsp/diagnostics.rs` | LSP params 조립, 응답 해석, `EditStep` 변환, 진단 저장 |
| `crates/krill-editor/src/search.rs` | 정규식 치환 문자열 전개 |
| `crates/krill-editor/tests/{highlight,run,lsp,search}.rs`, `tests/perf.rs` | 공개 API 테스트, 성능·메모리 측정 |
| `crates/krill-bridge/src/api/editor.rs`, `api/editor/lsp.rs` | frb로 내는 타입과 함수 |
| `crates/krill-bridge/tests/editor.rs` | 브리지 함수 테스트(데몬 없이) |
| `app/lib/src/rust/api/editor.dart`, `editor/lsp.dart`, `frb_generated*.dart` | 생성물(`app/tool/codegen.sh`) |

---

### Task 1: (계획 1 Task 2로 옮김)

이 자리에 있던 `krill-protocol`의 위치·변경 적용·파일 URI 태스크는 개요 계약 1에 따라 계획 1 Task 2가 맡는다. 테스트 벡터도 그쪽으로 옮겼다. 태스크 번호는 개요가 가리키는 Task 5·12·13과 맞추려고 그대로 두고, 이 계획은 Task 2부터 시작한다. 시작 전에 `cargo test -p krill-protocol text:: uri:: lsp::`가 통과하는지 확인한다. 실패하거나 모듈이 없으면 시작하지 않고 보고한다.

### Task 2: `krill-editor` 크레이트, client 계층 등록, 언어 → 문법, 강조 쿼리

**Files:**
- Create: `crates/krill-editor/Cargo.toml`, `src/lib.rs`, `src/error.rs`, `src/text.rs`, `src/lang.rs`, `src/lang/grammar.rs`, `src/highlight.rs`(이 태스크에서는 `pub mod kind;`만), `src/highlight/kind.rs`
- Modify: `architecture.toml`(`[layers.client] description`, `[crates]`에 `krill-editor = "client"`), `Cargo.lock`
- Test: `lang.rs`, `lang/grammar.rs`, `highlight/kind.rs`의 `mod tests`

**Interfaces:**
- Consumes: 계획 1 Task 2 `krill_protocol::text`, `krill_protocol::lsp::{Lang, lang_of}`(`lang_of(path: &str) -> Option<Lang>`, `Lang::id(self) -> &str`)
- Produces:
  - `src/text.rs`: `pub use krill_protocol::text::{apply, offset_of, position_of, Change, Position, Range, TextError};`(glob 재수출은 쓰지 않는다)
  - `pub fn lang_of(path: &str) -> Option<String>` — `krill_protocol::lsp::lang_of(path).map(|l| l.id().to_owned())`. 표를 따로 두지 않는다.
  - `pub enum Grammar { Rust, TypeScript, Tsx, JavaScript, Dart, Java, Kotlin, CSharp, C, Python, Go }`, `pub const ALL_GRAMMARS: [Grammar; 11]`
  - `pub fn grammar_for(lang: &str, path: Option<&str>) -> Option<Grammar>` — 계약의 언어 id 열 개만 받고 그 밖은 `None`
  - `pub fn grammar_for_path(path: &str) -> Option<Grammar>` — `lang_of(path)`와 `grammar_for`를 잇는다
  - `pub(crate) struct GrammarQueries { pub(crate) language: tree_sitter::Language, pub(crate) highlights: tree_sitter::Query, pub(crate) kinds: Vec<Option<Kind>> }` (`kinds`는 캡처 index별)
  - `pub(crate) fn queries(grammar: Grammar) -> Result<Arc<GrammarQueries>, EditorError>`, 테스트용 `pub(crate) fn is_cached(grammar: Grammar) -> bool`
  - `pub enum Kind { Keyword, String, Comment, Type, Function, Variable, Number, Operator, Punctuation, Constant, Property, Attribute }`, `pub fn as_str(self) -> &'static str`(소문자), `pub fn kind_of_capture(name: &str) -> Option<Kind>`
  - `pub enum EditorError { UnknownLang(String), Query { grammar: &'static str, message: String }, Json(String), Lsp { code: &'static str, message: String }, Search { code: &'static str, message: String } }` (`Display`, `std::error::Error`)

결정:
- 확장자 판별은 하지 않는다. `.tsx`·`.jsx` 문법 구분만 여기서 한다: `grammar_for("typescript", path)`는 경로가 `.tsx`로 끝나면(대소문자 무시) `Tsx`, 아니면 `TypeScript`. `javascript`는 JSX를 포함한 쿼리를 쓰므로 `.jsx`도 `JavaScript`다.
- 강조 쿼리 원문: TypeScript = JS `HIGHLIGHT_QUERY` + TS `HIGHLIGHTS_QUERY`, Tsx = 그 뒤에 JS `JSX_HIGHLIGHT_QUERY`, JavaScript = `HIGHLIGHT_QUERY` + `JSX_HIGHLIGHT_QUERY`, 나머지는 각 크레이트의 쿼리 하나. 이어 붙일 때 사이에 `"\n"`.
- 쿼리를 컴파일한 뒤 일반 술어(`Query::general_predicates(i)`가 비어 있지 않은 패턴, 예: kotlin의 `#lua-match?`)를 가진 패턴은 `disable_pattern`으로 끈다. `#eq?`·`#match?`·`#any-of?`는 tree-sitter가 평가하고, `#is-not? local`·`#set!`은 속성이라 무시된다.
- 캐시: `static CACHE: Mutex<[Weak<GrammarQueries>; 11]>`. 살아 있는 `Arc`가 있으면 그것을, 없으면 새로 컴파일한다. 독(poison)된 잠금은 `PoisonError::into_inner`로 계속 쓴다.
- 캡처 이름 → kind 표. 먼저 전체 이름, 없으면 첫 마디로 찾는다. 표에 없거나 `_`로 시작하거나 `embedded`·`none`이면 강조하지 않는다.

| 전체 이름 | kind |
| --- | --- |
| `variable.builtin` | keyword |
| `keyword.operator` | operator |

| 첫 마디 | kind |
| --- | --- |
| `keyword` `include` `conditional` `repeat` `exception` | keyword |
| `string` `character` `escape` | string |
| `comment` | comment |
| `type` `constructor` `module` `namespace` `tag` | type |
| `function` `method` | function |
| `variable` `parameter` | variable |
| `number` `float` | number |
| `constant` `boolean` | constant |
| `operator` | operator |
| `punctuation` `delimiter` | punctuation |
| `property` `field` | property |
| `attribute` `label` | attribute |

`Cargo.toml`: `krill-protocol = { path = "../krill-protocol" }`, 표의 tree-sitter 크레이트 12개(`=` 고정), `serde`·`serde_json`은 워크스페이스와 같은 `=1.0.230`·`=1.0.157`, `[lints] workspace = true`. `lsp-types`는 Task 8, `regex`는 Task 14에서 넣는다.

`architecture.toml`:
- `[layers.client] description`을 `"Connection library used by every front end to talk to the daemon, and editor helpers shared by front ends."`로 바꾼다("프런트엔드가 공유하는 편집기 도우미"를 덧붙인 것. 파일의 다른 설명과 같이 영어로 쓴다). `may_use`는 그대로 `["protocol"]`이다.
- `[crates]`에 `krill-editor = "client"`를 더한다.

- [ ] **Step 1: 계층 설명 커밋** — `[layers.client] description`만 바꾸고 `python3 -I scripts/check-architecture.py`가 통과하는지 본 뒤, 그 변경만 담아 커밋한다: `chore(arch): client 계층 설명에 프런트엔드 공유 편집기 도우미 추가`. 계층 규칙(`may_use`)은 바뀌지 않는다.
- [ ] **Step 2: 실패하는 테스트 작성**

```rust
#[test]
fn grammar_for_accepts_contract_ids_only() {
    let ids = ["rust", "typescript", "javascript", "dart", "java", "kotlin", "csharp", "c", "python", "go"];
    for id in ids { assert!(grammar_for(id, None).is_some(), "{id}"); }
    assert_eq!(grammar_for("cobol", None), None);
    assert_eq!(grammar_for("TypeScript", None), None); // ids are case-sensitive
}

#[test]
fn tsx_only_for_tsx_paths() {
    assert_eq!(grammar_for("typescript", Some("/a/x.TSX")), Some(Grammar::Tsx));
    assert_eq!(grammar_for("typescript", Some("/a/x.ts")), Some(Grammar::TypeScript));
    assert_eq!(grammar_for("typescript", None), Some(Grammar::TypeScript));
    assert_eq!(grammar_for("javascript", Some("/a/x.jsx")), Some(Grammar::JavaScript));
}

#[test]
fn lang_of_delegates_to_protocol() {
    for path in ["/a/b.rs", "/a/B.TSX", "C:\\a\\b.kt", "/a/x.h", "/a/Makefile", "/a/.rs", "/a/b.pyi"] {
        assert_eq!(lang_of(path), krill_protocol::lsp::lang_of(path).map(|l| l.id().to_owned()), "{path}");
    }
    assert_eq!(grammar_for_path("/a/b.tsx"), Some(Grammar::Tsx));
    assert_eq!(grammar_for_path("/a/Makefile"), None);
}

#[test]
fn every_grammar_query_compiles() { for g in ALL_GRAMMARS { assert!(queries(g).is_ok(), "{g:?}"); } }

#[test]
fn every_capture_is_mapped_or_ignored() {
    // For every capture name of every grammar: kind_of_capture(name).is_some()
    // or name starts with '_' or is "embedded" / "none".
}

#[test]
fn query_cache_is_released_after_last_user() {
    let a = queries(Grammar::Rust).unwrap();
    let b = queries(Grammar::Rust).unwrap();
    assert!(Arc::ptr_eq(&a, &b));
    drop((a, b));
    assert!(!is_cached(Grammar::Rust));
}
```

- [ ] **Step 3: 실패 확인** — `cargo test -p krill-editor` → 컴파일 실패
- [ ] **Step 4: 구현** — 위 결정대로. 문법은 `tree_sitter::Language::new(tree_sitter_rust::LANGUAGE)`처럼 안전한 변환만 쓴다(`unsafe` 없음). `architecture.toml [crates]`에 `krill-editor = "client"`를 더한다.
- [ ] **Step 5: 통과 확인** — `cargo test -p krill-editor` → PASS, `python3 -I scripts/check-architecture.py` → 통과, `cargo deny --all-features check` → `licenses ok`, `scripts/check-rust.sh` → OK
- [ ] **Step 6: 커밋** — `feat(editor): client 계층 krill-editor 크레이트와 10개 언어 문법·강조 쿼리 추가`

### Task 3: `Highlighter` — 증분 파싱과 화면 범위 강조

**Files:**
- Modify: `crates/krill-editor/src/highlight.rs`
- Create: `src/highlight/lines.rs`, `src/highlight/doc.rs`, `src/highlight/paint.rs`
- Test: `crates/krill-editor/tests/highlight.rs`, `highlight/lines.rs`의 `mod tests`

**Interfaces:**
- Consumes: 계획 1 Task 2 `apply`·`offset_of`·`position_of`·`Change`·`TextError`, Task 2 `Grammar`·`grammar_for`·`grammar_for_path`·`queries`·`Kind`
- Produces:
  - `pub struct Span { pub start: u32, pub end: u32, pub kind: Kind }`, `pub struct LineSpans { pub line: u32, pub spans: Vec<Span> }` (`start`·`end`는 그 줄 안의 UTF-16 열)
  - `pub struct Spans { pub seq: u64, pub version: i64, pub lines: Vec<LineSpans> }`
  - `pub const MAX_HIGHLIGHT_BYTES: usize = 5 * 1024 * 1024; pub const MAX_HIGHLIGHT_LINES: u32 = 50_000; pub const MAX_SPAN_LINES: u32 = 1_000; const MAX_PENDING_EDITS: usize = 1_024;`
  - `impl Highlighter`:
    - `pub fn new(lang: &str, text: String) -> Result<Highlighter, EditorError>` — 처음 버전은 0. 계약의 언어 id가 아니면 `EditorError::UnknownLang`. 상한 초과나 쿼리 실패면 plain(파싱 없음).
    - `pub fn for_path(path: &str, text: String) -> Option<Highlighter>` — `grammar_for_path`로 `.tsx`·`.jsx`를 구분한다. 모르는 확장자면 `None`.
    - `pub fn edit(&self, changes: &[Change], new_version: i64)` — 파싱하지 않고 텍스트 반영과 `InputEdit` 쌓기만 한다.
    - `pub fn spans(&self, seq: u64, first_line: u32, last_line: u32) -> Spans` — 쌓인 편집으로 다시 파싱한 뒤 범위의 강조. 더 큰 `seq`가 이미 왔으면 계산하지 않고 `lines: vec![]`.
    - `pub fn dispose(&self)` — 트리·텍스트·쌓인 편집을 버린다. 이후 `edit`은 무시, `spans`는 빈 `lines`.
    - `pub fn is_plain(&self) -> bool`
  - 비공개 `Lines`(`highlight/lines.rs`): 줄 시작 바이트 offset의 `Vec<usize>`. `new(text)`, `line_count()`, `line_span(text, line) -> Option<Range<usize>>`(줄바꿈 제외), `point(offset) -> tree_sitter::Point`(행, 바이트 열), `update(text, start, old_end, new_end)`.

구조와 흐름(결정):
- 잠금 둘과 원자값 하나: `doc: Mutex<DocState>`(텍스트, `Lines`, 쌓인 `InputEdit` 또는 "전체 다시", 버전, `desynced`, `disposed`), `parse: Mutex<Option<ParseState>>`(`Parser`, `Option<Tree>`, `Arc<GrammarQueries>`, `QueryCursor`, 마지막으로 파싱한 텍스트·`Lines`·버전), `latest_seq: AtomicU64`. `edit`은 `doc`만 잠깐 잡으므로 강조 계산 중에도 막히지 않는다(계약 4의 `#[frb(sync)]` 조건). 첫 파싱은 `new`가 아니라 첫 `spans`에서 한다.
- `edit` 규칙: `disposed`면 무시. `new_version <= version`이면 무시하고 `desynced = true`. `desynced`일 때는 range 없는 변경이 나올 때까지 목록의 변경을 버린다. 변경은 목록 순서대로 하나씩:
  - range 없음: 텍스트·`Lines`를 새로 만들고 쌓인 편집을 "전체 다시"로 바꾸고 `desynced = false`.
  - range 있음: 적용 전에 `offset_of(text, start)`·`offset_of(text, end)`로 시작·옛 끝 바이트를, `Lines::point`로 `Point`를 구한다. `apply(&mut text, slice::from_ref(change))`가 `Err`(예: `invalid_range`)면 그 뒤 변경을 버리고 `desynced = true`. 성공하면 새 끝 = 시작 + `change.text.len()`, `Lines::update` 후 새 끝 `Point`를 구해 `InputEdit`를 쌓는다. 1,024개를 넘으면 "전체 다시"로 접는다.
  - 목록을 다 처리했고 `desynced`가 아니면 `version = new_version`. 적용 결과가 상한을 넘으면 plain으로 바꾸고 트리를 버린다(다음 `spans`에서).
- `Lines`의 줄바꿈은 계약 1과 같은 `\n`·`\r\n`·`\r`이다. `update`는 시작 줄의 시작점부터 새 텍스트 끝 다음 한 글자까지 다시 훑고(`\r` 뒤 `\n` 결합을 잡으려고), 옛 `old_end` 뒤의 줄 시작점은 `new_end - old_end`만큼 옮긴다. UTF-16 계산은 하지 않는다(그건 `krill-protocol::text`가 한다).
- `spans` 흐름: `latest_seq.fetch_max(seq)`의 이전 값이 `seq`보다 크면 바로 빈 `lines`. `parse`를 잡은 뒤 `latest_seq`를 한 번 더 확인해 밀렸으면 빈 `lines`. `doc`을 잠깐 잡아 쌓인 편집을 꺼내고, 버전이 바뀌었을 때만 텍스트·`Lines`를 복제한다. 트리에 `tree.edit`를 차례로 적용하고 옛 트리로 다시 파싱한다("전체 다시"면 옛 트리 없이). `QueryCursor::set_byte_range`를 요청 줄의 시작~끝 바이트로 두고 캡처를 모은다. 돌려주는 `version`은 이번에 파싱한 텍스트의 버전이다(밀린 응답은 마지막으로 파싱한 버전).
- 줄 범위: `first_line > last_line`이면 빈 목록. `last_line`은 문서 마지막 줄과 `first_line + MAX_SPAN_LINES - 1` 중 작은 값으로 줄인다. 범위 안의 **모든 줄을** span이 없어도 결과에 넣는다(앱이 옛 색을 지우도록). 그래서 빈 `lines`는 "밀린 요청" 또는 "범위가 비었음"뿐이고, 앱은 자기가 마지막으로 보낸 `seq`의 응답만 적용한다(계약 4).
- 칠하기(`paint.rs`): 같은 바이트 범위에선 대부분의 문법이 뒤 패턴을 우선한다. Go와 Rust는 앞 패턴을 우선하며, Rust의 `field_identifier`에서는 메서드 패턴이 일반 필드 패턴 뒤에 있어 뒤 패턴을 우선한다. 캡처를 시작 오름차순, 끝 내림차순, 패턴 우선순위 순으로 정렬해 칠한다. 줄마다 자르고, 줄바꿈 바이트는 빼고, 이웃한 같은 kind는 합친다. 열은 UTF-16 단위다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/highlight.rs`, 도우미 `fn spans_of(h: &Highlighter, first: u32, last: u32) -> Vec<LineSpans>`는 테스트 전역 카운터로 증가하는 `seq`를 넘겨 `spans`를 부르고 `lines`를 돌려준다)

```rust
#[test]
fn rust_line_has_expected_kinds() {
    let h = Highlighter::new("rust", r#"fn main() { let s = "hi"; } // 끝"#.into()).unwrap();
    let line = &spans_of(&h, 0, 0)[0].spans;
    for want in [(0, 2, Kind::Keyword), (3, 7, Kind::Function), (12, 15, Kind::Keyword), (20, 24, Kind::String), (28, 32, Kind::Comment)] {
        assert!(line.contains(&Span { start: want.0, end: want.1, kind: want.2 }), "{want:?} in {line:?}");
    }
}

#[test]
fn unknown_lang_is_error_and_unknown_path_is_none() {
    assert!(matches!(Highlighter::new("cobol", "x".into()), Err(EditorError::UnknownLang(_))));
    assert!(Highlighter::for_path("/a/Makefile", "x".into()).is_none());
}

#[test]
fn for_path_uses_tsx_grammar() { /* "const a = <div/>;" in /a/x.tsx → a span of kind Type on "div"; same text in x.ts has none */ }

#[test]
fn later_pattern_wins_for_same_node() {
    // python "FOO = 1" → Span(0, 3, Constant); javascript "function foo() {}" → Span(9, 12, Function)
}

#[test]
fn columns_are_utf16_after_emoji_and_korean() {
    // rust `let s = "😀한"; // c` → Span(8, 13, String) and Span(15, 19, Comment)
}

#[test]
fn block_comment_covers_middle_line() {
    // "/* a\n b\n c */\nfn x() {}", spans(1, 1).lines == [LineSpans { line: 1, spans: [Span(0, 2, Comment)] }]
}

#[test]
fn crlf_terminators_are_not_highlighted() { /* "// a\r\n// b\r\n": both lines' comment span ends at 4 */ }

#[test]
fn cr_then_lf_edit_merges_lines() {
    // rust "// a\r// b": 2 lines; edit [insert "\n" at (1, 0)] v1 → still 2 lines, line 1 is "// b";
    // edit [delete (0,4)-(1,0)] v2 → 1 line "// a// b", one comment span 0..8
}

#[test]
fn viewport_bounds() {
    // 3-line doc: spans(5, 3).lines is empty; spans(0, 10_000).lines has lines 0, 1, 2 exactly
}

#[test]
fn span_lines_are_capped() { /* 5,000-line doc: spans(0, 4_999).lines.len() == 1_000 */ }

#[test]
fn incremental_edits_match_fresh_parse() {
    // 300-line Rust text, fixed-seed LCG, 300 random single-change edits inserting/deleting
    // `"`, "/*", "*/", "\n", "\r", "\r\n", "한글", "😀", "fn x() {}" (positions snapped by the protocol rules).
    // Every 30 edits: spans_of(incremental, 0, last) == spans_of(&Highlighter::new("rust", current_text), 0, last)
    // where current_text is built with krill_protocol::text::apply on a separate String.
}

#[test]
fn multi_change_edit_is_sequential() {
    // "abc def": edit([(0,4)-(0,7) "y", (0,0)-(0,3) "x"], 1) → same spans as a fresh "x y"
}

#[test]
fn superseded_request_returns_empty_lines() {
    let h = Highlighter::new("rust", "fn a() {}".into()).unwrap();
    let newer = h.spans(2, 0, 0);
    let older = h.spans(1, 0, 0);
    assert_eq!(newer.seq, 2);
    assert_eq!(newer.lines.len(), 1);
    assert_eq!((older.seq, older.lines.len()), (1, 0));
}

#[test]
fn first_version_is_zero_and_spans_report_version() {
    // new → spans(..).version == 0; edit(.., 1) → spans(..).version == 1
}

#[test]
fn stale_version_freezes_until_full_replace() {
    // edit v1 ok → version 1; same v1 again → ignored, version 1, desynced;
    // ranged v2 ignored → version 1; full replace v3 → version 3 and spans reflect the new text
}

#[test]
fn invalid_range_freezes_until_full_replace() {
    // edit with start > end at v1 → version 0, spans unchanged; ranged v2 ignored; full replace v3 → version 3
}

#[test]
fn oversized_text_is_plain() {
    // 50_001 lines, and separately 5 MiB + 1 byte: is_plain(), every requested line has empty spans
}

#[test]
fn many_pending_edits_collapse_to_reset() {
    // 2,000 single-char edits without spans, then spans equal a fresh parse of the final text
}

#[test]
fn dispose_drops_state() {
    // dispose(); edit(.., 1) ignored; spans(..) has empty lines and version 0
}
```

`highlight/lines.rs`:

```rust
#[test]
fn lines_agree_with_protocol_positions() {
    // Fixed-seed text mixing 한글, 😀, "\r\n", "\n", "\r": for every line i,
    // krill_protocol::text::position_of(text, line_start(i)) == Position { line: i, character: 0 },
    // and line_count() == position_of(text, text.len()).line + 1.
}

#[test]
fn incremental_index_matches_rebuild() {
    // Fixed-seed LCG, 500 random byte-boundary edits over the same alphabet.
    // After every edit: assert_eq!(lines, Lines::new(&text)).
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test highlight` → 컴파일 실패
- [ ] **Step 3: 구현** — 위 구조와 흐름대로. 파싱이 `None`을 돌려주면 그 요청은 빈 span 줄들로 답한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): tree-sitter 증분 파싱과 화면 범위 강조 추가`

### Task 4: 의미 토큰 legend와 해독

의미 토큰은 앱이 받아 tree-sitter 강조 위에 덮는다(계약 4의 `decode_semantic`이 `LineSpans`를 돌려준다). `Highlighter`는 의미 토큰을 들지 않는다.

**Files:**
- Create: `crates/krill-editor/src/semantic.rs`
- Modify: `src/lib.rs`
- Test: `semantic.rs`의 `mod tests`

**Interfaces:**
- Consumes: Task 2 `Kind`, Task 3 `Span`·`LineSpans`
- Produces:
  - `pub struct SemanticLegend { pub lang: String, pub token_types: Vec<String>, pub token_modifiers: Vec<String> }`
  - `pub fn semantic_legend(capabilities: &serde_json::Value, lang: &str) -> Option<SemanticLegend>` — 입력은 `lsp.status` 서버 항목의 `capabilities` 원문(계약 2 `LspServer.capabilities`). `semanticTokensProvider.legend`를 읽는다. 시험·호환용으로 initialize 결과 모양(`capabilities.semanticTokensProvider.legend`)도 받는다. 없거나 `lang`이 계약 id가 아니면 `None`.
  - `pub const MAX_SEMANTIC_TOKENS: usize = 200_000;`
  - `pub fn decode_semantic(legend: &SemanticLegend, data: &[u32]) -> Vec<LineSpans>` — 5개씩 상대 좌표를 풀고 줄별로 묶는다. 끝의 불완전한 묶음과 kind가 없는 타입은 버린다. 20만 개에서 멈춘다. 줄은 오름차순, 한 줄의 span은 시작 오름차순이고 겹치면 뒤 토큰을 버린다.
  - `pub fn semantic_kind(lang: &str, token_type: &str, modifiers: &[&str]) -> Option<Kind>`

결정:
- 공통 타입 → kind: `namespace type class enum interface struct typeParameter`→type, `parameter variable`→variable(`readonly` 수식이 있으면 constant), `property event`→property, `enumMember`→constant, `function method macro`→function, `keyword modifier`→keyword, `comment`→comment, `string regexp`→string, `number`→number, `operator`→operator, `decorator`→attribute, 그 밖은 `None`.
- `legend.lang`은 서버 고유 타입에 쓴다. `rust`(rust-analyzer): `selfKeyword selfTypeKeyword`→keyword, `builtinType`→type, `boolean`→constant, `lifetime attribute`→attribute, `formatSpecifier`→punctuation, `escapeSequence`→string. `dart`(analysis server): `annotation`→attribute, `boolean`→constant. 공통 표가 먼저, 없을 때만 언어 표를 본다.
- 다중 줄 토큰은 받지 않는다(계획 2의 initialize가 `multilineTokenSupport: false`). 토큰이 편집을 따라 옮겨지는 처리는 앱(계획 5)이 한다.

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn decodes_relative_tokens_into_line_spans() {
    let legend = legend("rust", &["variable", "function", "keyword"], &[]);
    let got = decode_semantic(&legend, &[0, 4, 4, 0, 0, 1, 2, 3, 1, 0, 0, 5, 2, 2, 0, 9]);
    assert_eq!(got, vec![
        LineSpans { line: 0, spans: vec![Span { start: 4, end: 8, kind: Kind::Variable }] },
        LineSpans { line: 1, spans: vec![Span { start: 2, end: 5, kind: Kind::Function }, Span { start: 7, end: 9, kind: Kind::Keyword }] },
    ]);
}

#[test]
fn readonly_variable_is_constant() { /* modifiers ["readonly"], bitmask 1 → Constant */ }

#[test]
fn language_specific_types() {
    // semantic_kind("rust", "selfKeyword", &[]) == Some(Keyword); semantic_kind("go", "selfKeyword", &[]) == None
}

#[test]
fn legend_read_from_status_capabilities() {
    // {"semanticTokensProvider":{"legend":{"tokenTypes":["a"],"tokenModifiers":["b"]},"full":true}} → Some
    // {"capabilities":{"semanticTokensProvider":{...}}} → Some; {} → None; Value::Null → None; lang "cobol" → None
}

#[test]
fn unknown_types_and_trailing_partial_group_dropped() {}

#[test]
fn decode_stops_at_cap() { /* 200_001 tokens → total span count 200_000 */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor semantic` → 컴파일 실패
- [ ] **Step 3: 구현** — 위 결정대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): 의미 토큰 legend 읽기와 줄별 해독 추가`

### Task 5: 성능·메모리·바이너리 크기 측정

**Files:**
- Create: `crates/krill-editor/tests/perf.rs`, `crates/krill-editor/examples/size_probe.rs`, `crates/krill-editor/examples/size_base.rs`

**Interfaces:**
- Consumes: Task 3 `Highlighter`

- [ ] **Step 1: 측정 테스트 작성** — 모두 `#[ignore = "release-only measurement"]`, 결과를 `println!`으로 남긴다(테스트 코드라 허용).
  - `fn rust_fixture(lines: usize) -> String`: 시드 고정, 20줄 묶음 반복(한글 문서 주석 `/// 항목 {i} 설명`, `pub fn item_{i}(x: u32) -> u32 {`, 문자열 `"문자열 {i}"`, `match`, `for`, `#[cfg(test)] mod tests_{i} { #[test] fn t() {} }` 등). `assert_eq!(text.lines().count(), 10_000)`, 바이트 크기 300,000–400,000(시험 픽스처 351,293바이트와 같은 규모).
  - `edit_then_visible_spans_fits_frame_budget`: `new` + 첫 `spans(1, 0, 59)` 시간을 출력한다. 5,000번째 줄 가운데에 한 글자씩 200번 넣으며 회마다 `edit(&[change], v)` → `spans(seq, 4_970, 5_029)` 시간을 잰다. p50·p95·최대를 출력하고 **p95 ≤ 8.33 ms**를 단언한다.
  - `edit_call_returns_immediately`: 같은 픽스처에서 `edit` 한 번의 시간 p95를 출력하고 ≤ 0.5 ms를 단언한다(UI 스레드 `#[frb(sync)]` 호출).
  - `unterminated_comment_at_top_recovers`: 0번째 줄 앞에 `/*`를 넣고 `spans(_, 4_970, 5_029)`가 100 ms 안이며 모든 span이 comment인지 단언한다. 그 두 글자를 지우면 처음과 같은 span으로 돌아오는지도 단언한다.
  - `#[cfg(unix)] highlighter_memory_for_10k_lines`: `ps -o rss= -p <pid>`로 `new` 앞과 첫 `spans` 뒤를 재고, 증가분을 출력하며 ≤ 24 MiB를 단언한다. `dispose` 뒤 다시 재어 출력한다.
- [ ] **Step 2: 실행** — `cargo test -p krill-editor --release --test perf -- --ignored --nocapture` → PASS와 수치 출력. 단언이 실패하면 상한을 고치지 말고 수치와 함께 멈추고 보고한다.
- [ ] **Step 3: 바이너리 크기** — 이 시점의 브리지는 아직 `krill-editor`에 의존하지 않으므로 예제 두 개로 잰다. `examples/size_probe.rs`는 11개 문법 각각으로 `Highlighter`를 만들어 `spans`를 한 번 부르고, `examples/size_base.rs`는 `fn main() {}`만 있다. `cargo build --release --locked -p krill-editor --examples` 후 `stat -f %z target/release/examples/size_probe`와 `…/size_base`의 차이를 커밋 본문에 적는다. 브리지 dylib 기준 수치는 Task 12 Step 6에서 다시 잰다. 예상은 arm64 기준 약 +20 MiB다(문법 `parser.c`·`scanner.c`를 `clang -O2`로 컴파일한 text+data 합, 추정): C# 6.9, Kotlin 5.5, Dart 1.4, TSX 1.4, TS 1.3, Rust 1.1, C 0.6, Python 0.4, Java 0.4, JS 0.4, Go 0.2 MiB. macOS 유니버설 빌드는 두 아키텍처라 두 배다.
- [ ] **Step 4: 메모리 해석 기록** — 같은 커밋 본문에 적는다. 파싱 표는 읽기 전용 상수라 파일에 기반한 깨끗한 페이지이고, macOS `phys_footprint`에 들어가지 않으며 쓰는 문법만 들어온다. 그래서 "편집기를 쓰지 않을 때 앱 메모리 변화 없음"이 예상이고, 실제 앱 footprint 측정은 계획 4가 한다. Windows CI에서 C# `parser.c`(36 MB) 컴파일 시간이 늘 수 있다는 점도 적는다.
- [ ] **Step 5: 커밋** — `test(editor): 1만 줄 강조 성능·메모리·바이너리 크기 측정 추가` (`scripts/check-rust.sh` 통과 후)

### Task 6: 테스트·`main` 위치 찾기

**Files:**
- Create: `crates/krill-editor/src/run.rs`, `src/run/detect.rs`, `queries/run/{rust,typescript,javascript,dart,java,kotlin,csharp,c,python,go}.scm`
- Test: `crates/krill-editor/tests/run.rs`

**Interfaces:**
- Consumes: Task 2 `Grammar`·`queries`(언어만), Task 3 상한 상수
- Produces:
  - `pub enum TargetKind { Test, Main }` (`as_str`: `"test"`·`"main"`)
  - `pub struct Target { pub line: u32, pub kind: TargetKind, pub name: String, pub scopes: Vec<String>, pub package: Option<String> }` — `scopes`는 바깥부터 감싼 이름들
  - `pub fn detect(grammar: Grammar, text: &str) -> Result<Vec<Target>, EditorError>` — 줄 순서. 상한을 넘으면 `Ok(vec![])`. 실행 쿼리는 부를 때마다 컴파일하고 캐시하지 않는다(작고, 유휴 메모리를 남기지 않으려고).

찾기 규칙(쿼리는 `@test.name`·`@main` 캡처를 쓰고, 감싼 이름은 Rust 코드가 조상 노드를 올라가며 모은다). `line`은 이름 노드(호출형은 호출 시작)의 줄이다.

| 언어 | 테스트 | main | scopes / package |
| --- | --- | --- | --- |
| Rust | 바로 앞 형제 `attribute_item`의 경로 마지막 마디가 `test`인 `function_item`(`#[test]`, `#[tokio::test]`) | 최상위 `fn main` | 감싼 `mod_item` 이름 |
| Go | 이름이 `Test`로 시작하고 다음 글자가 소문자가 아니며, 인자 하나의 타입이 `*testing.T` | `package main`의 `func main` | 없음 |
| Python | 최상위 또는 이름이 `Test`로 시작하는 클래스 바로 안의 `def test*`(데코레이터 포함) | 최상위 `if __name__ == "__main__":`, 이름 `__main__` | 클래스 이름 |
| Dart | 호출 대상 `test`·`testWidgets`, 첫 인자가 보간 없는 문자열 | 최상위 `main`. 단 테스트를 하나라도 찾으면 main은 내지 않는다 | 감싼 `group('…')` 제목 |
| TS·JS | 호출 대상 `test`·`it`, 첫 인자가 문자열 또는 치환 없는 템플릿 문자열 | 없음 | 감싼 `describe('…')` 제목 |
| Java | 수식자에 `@Test`·`@ParameterizedTest`·`@RepeatedTest`가 있는 메서드 | `static void main(String[] …)` | 감싼 클래스들, package는 `package` 선언 |
| Kotlin | `@Test`가 붙은 `fun` | 최상위 `fun main` | 감싼 클래스들, package는 `package` 헤더 |
| C# | 특성 `Fact`·`Theory`·`Test`·`TestCase`·`TestMethod`·`DataTestMethod`가 붙은 메서드 | `static … Main(`. 없고 최상위 문장이 있으면 첫 최상위 문장 줄에 이름 `Program` | 감싼 클래스들, package는 블록·파일 범위 `namespace` |
| C | 없음 | `main` 함수 정의 | 없음 |

- [ ] **Step 1: 실패하는 테스트 작성** — 언어마다 고정 픽스처로 `(line, kind, name, scopes, package)` 전체 목록을 단언한다.

```rust
#[test]
fn rust_tests_and_main() {
    let text = "fn main() {}\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn adds() {}\n    #[tokio::test]\n    async fn waits() {}\n    fn helper() {}\n}\n";
    assert_eq!(summary(detect(Grammar::Rust, text)?), vec![
        (0, "main", "main", vec![], None),
        (4, "test", "adds", vec!["tests"], None),
        (6, "test", "waits", vec!["tests"], None),
    ]);
}
```

  나머지: `go_requires_testing_t`(`TestAdd`만, `Testable`·`TestHelper(x int)` 제외, `main`), `python_test_functions_and_classes`(`test_a`, `TestB::test_c`, `Helper` 안 `test_d` 제외, `__main__`), `dart_groups_and_main`(`("t 1", ["g"])`, `("w", [])`, main 없음; 테스트 없는 파일은 main), `ts_describe_it_test`(템플릿 치환 `${y}`가 있는 제목 제외), `javascript_same_rules`, `java_annotations_nested_and_main`(`CalcTest$Inner`은 scopes `["CalcTest", "Inner"]`, package `a.b`), `kotlin_test_and_main`, `csharp_attributes_and_namespaces`(블록·파일 범위 둘 다), `c_main_only`, `syntax_errors_still_find_targets`(닫히지 않은 중괄호 앞의 Rust 테스트는 찾는다), `oversized_text_has_no_targets`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test run` → 컴파일 실패
- [ ] **Step 3: 구현** — 위 표대로. 쿼리 파일은 `include_str!`로 넣는다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor --test run` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): tree-sitter로 10개 언어 테스트·main 위치 찾기 추가`

### Task 7: 실행 명령 템플릿

**Files:**
- Create: `crates/krill-editor/src/run/template.rs`
- Modify: `src/run.rs`
- Test: `tests/run.rs`

**Interfaces:**
- Consumes: Task 6 `detect`·`Target`, Task 2 `grammar_for`, 계획 1 Task 1 `krill_protocol::editor::RunTemplate { lang: String, test: Option<String>, main: Option<String> }`(`run`이 재수출한다. 데몬 `editor.settings`가 `config.toml [editor.run.<lang>]`에서 읽어 주고 앱(계획 5)이 그대로 넘긴다)
- Produces:
  - `pub use krill_protocol::editor::RunTemplate;`
  - `pub struct RunTarget { pub line: u32, pub kind: TargetKind, pub name: String, pub command: String, pub cwd: String }` — `command == ""`이면 실행할 명령이 없다(앱은 ▶를 끄고 설정을 안내). `cwd`는 명령을 돌릴 폴더(인자 `cwd` 그대로)
  - `pub fn run_targets(lang: &str, path: &str, root: &str, cwd: &str, text: &str, templates: &[RunTemplate]) -> Vec<RunTarget>` — 계약 4 함수. 오류는 빈 목록
  - `pub fn default_template(lang: &str, kind: TargetKind, vitest: bool) -> Option<&'static str>`, `pub fn render(template: &str, values: &Placeholders) -> String`, `pub fn shell_quote(value: &str) -> String`

경로 없이 부르는 옛 `run_targets(lang, text)`는 두지 않는다.

작업 폴더(`cwd`):
- 이 크레이트는 표지를 찾지 않는다. 데몬이 다른 머신일 수 있어서 앱이 데몬의 `fs.project_dir { path }`(계획 1 Task 6)로 받은 `dir`를 `cwd`로 넘긴다(계약 4).
- `cwd`가 빈 문자열이면 `root`를 쓴다.
- 경로 비교(`{file}`·`{dir}` 계산)는 `/`와 `\`를 모두 구분자로 보고, 끝 구분자를 떼고 한다. 결과는 입력의 구분자를 그대로 쓴다.

자리표시자(`{file}`·`{dir}`은 `cwd` 기준이다. 명령이 `cwd`에서 돌기 때문):

| 이름 | 값 |
| --- | --- |
| `{name}` | 테스트·함수 이름 그대로 |
| `{qualified}` | Rust `모듈경로::scopes::name`, Python `{file}::바깥클래스::안쪽클래스::name`, Dart·TS·JS scopes와 이름을 공백으로 이음, Java·Kotlin `package.바깥$안쪽.name`, C# `namespace.바깥+안쪽.name`, Go `name`, main은 감싼 클래스 이름(JVM·C#) |
| `{qualified_re}` | `{qualified}`의 정규식 메타문자(`\ . + * ? ( ) [ ] { } ^ $ |`)를 `\`로 이스케이프 |
| `{file}` | `cwd` 기준 상대 경로. `cwd` 밖이면 절대 경로 |
| `{dir}` | `{file}`의 디렉터리에 `./`를 붙인 값, `cwd` 자체면 `.`, `cwd` 밖이면 절대 디렉터리 |
| `{stem}` | 파일 이름에서 확장자를 뺀 값 |
| `{target}` | Rust 전용. 크레이트 기준 상대 경로가 `tests/`로 시작하면 `--test <stem>`, `src/bin/<stem>.rs`면 `--bin <stem>`, 그 밖은 빈 문자열 |

Rust 모듈 경로는 크레이트의 `src/` 뒤를 `::`로 잇고 `.rs`를 뗀다. `src/lib.rs`·`src/main.rs`·`src/bin/*`는 빈 경로, `src/foo/mod.rs`는 `foo`, 최상위 `tests/` 파일은 빈 경로다.

기본 템플릿(설계 §4):

| 언어 | test | main |
| --- | --- | --- |
| rust | `cargo test {target} {qualified} -- --exact` | `cargo run {target}` |
| go | `go test -run '^{name}$' {dir}` | `go run {dir}` |
| python | `pytest {qualified}` | `python3 {file}` |
| dart | `dart test {file} --plain-name {qualified}` | `dart run {file}` |
| typescript·javascript | 파일에 `from 'vitest'`·`from "vitest"`가 있으면 `npx vitest run {file} -t {qualified_re}`, 없으면 `npx jest {file} -t {qualified_re}` | 없음 |
| java | `./gradlew test --tests {qualified}` | `java {file}` |
| kotlin | `./gradlew test --tests {qualified}` | `./gradlew run` |
| csharp | `dotnet test --filter FullyQualifiedName={qualified}` | `dotnet run` |
| c | 없음(사용자 설정만) | 없음(사용자 설정만) |

렌더링 규칙: 값에 `[A-Za-z0-9_./:=@%+,-]` 밖의 글자가 있으면 POSIX 작은따옴표로 감싸고 안의 `'`는 `'\''`로 바꾼다. 명령은 데몬 머신(macOS·Linux)의 셸에서 돌므로 Windows 앱에서도 POSIX 규칙이다. 템플릿은 자리표시자를 따옴표로 감싸지 않는다(Go의 `'^{name}$'`만 예외로, Go 테스트 이름은 식별자라 따옴표가 붙지 않는다). 모르는 `{...}`는 그대로 둔다. 렌더 뒤 따옴표 밖의 연속 공백을 하나로 줄이고 앞뒤를 자른다. `templates`에서 `lang`이 같은 항목이 있으면 기본값보다 앞서고, 빈 문자열이면 그 kind를 끈다(`command == ""`). `.tsx`는 `grammar_for(lang, Some(path))`로 TSX 문법을 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성** (아래 테스트는 `run_targets(lang, path, root, cwd, text, templates)`에 `cwd`를 직접 넘긴다. 파일 시스템을 보지 않는다)

```rust
#[test]
fn rust_commands_use_module_path_and_crate_cwd() {
    // root "/r", cwd "/r/crates/k":
    // /r/crates/k/src/net/tcp.rs  mod tests { #[test] fn adds } → "cargo test net::tcp::tests::adds -- --exact", cwd "/r/crates/k"
    // /r/crates/k/src/lib.rs      → "cargo test tests::adds -- --exact"
    // /r/crates/k/src/main.rs     fn main → "cargo run"
    // /r/crates/k/src/bin/tool.rs fn main → "cargo run --bin tool"
    // /r/crates/k/tests/api.rs    #[test] fn smoke → "cargo test --test api smoke -- --exact"
}

#[test]
fn go_command_runs_package_dir_from_module_root() {
    // cwd "/r": /r/pkg/calc/calc_test.go → "go test -run '^TestAdd$' ./pkg/calc", cwd "/r";
    // /r/cmd/app/main.go → "go run ./cmd/app"; /r/x_test.go → "go test -run '^TestAdd$' ."
}

#[test]
fn cwd_is_passed_through_and_empty_falls_back_to_root() {
    // cwd "/r/a": every target's cwd == "/r/a", {file} relative to "/r/a";
    // cwd "": cwd == root "/r";
    // windows separators: path "C:\\r\\a\\b_test.go", cwd "C:\\r\\a" → cwd "C:\\r\\a", "go test -run '^TestA$' ."
}

#[test]
fn python_pytest_node_id() { /* cwd /r/py: /r/py/tests/test_calc.py → "pytest tests/test_calc.py::TestCalc::test_adds", main "python3 tests/test_calc.py" */ }

#[test]
fn dart_plain_name_joins_groups() { /* cwd /r: "dart test test/calc_test.dart --plain-name 'g t 1'" */ }

#[test]
fn js_runner_from_imports() {
    // cwd /r/web, /r/web/src/a.test.ts:
    // with `import { it } from "vitest"` → "npx vitest run src/a.test.ts -t 'math adds'"; without → "npx jest src/a.test.ts -t 'math adds'"
}

#[test]
fn jvm_and_dotnet_qualified_names() {
    // "./gradlew test --tests a.b.CalcTest.adds", "./gradlew test --tests 'a.b.CalcTest$Inner.deep'",
    // "dotnet test --filter FullyQualifiedName=A.B.CalcTests.Adds", nested "FullyQualifiedName=A.B.Outer+Inner.M"
}

#[test]
fn user_template_overrides_default() {
    // Go test "gotestsum -- -run {name} {dir}" is used; C main "make run" → "make run";
    // C without a template → ""; rust test Some("") → ""; a template for another lang is ignored
}

#[test]
fn names_with_quotes_are_shell_quoted() {
    // it("it's ok") → "-t 'it'\\''s ok'"; test('adds (1+1)') → "-t 'adds \\(1\\+1\\)'"
}

#[test]
fn paths_outside_cwd_stay_absolute() { /* root "/r", cwd "/r", path "/other/x_test.go" → cwd "/r", "... /other" */ }

#[test]
fn unknown_lang_has_no_targets() { /* run_targets("cobol", ..) → [] */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test run` → 컴파일 실패
- [ ] **Step 3: 구현** — 위 표와 규칙대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor --test run` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): 언어별 테스트·main 실행 명령 템플릿 추가`

### Task 8: LSP params 조립

앱은 `lsp.request { request_id, target, method, params }`의 `params`를 이 함수들로 만든다(계약 2). 메서드 이름은 앱이 LSP 문자열 그대로 넘긴다. resolve 계열(`completionItem/resolve`, `codeAction/resolve`, `codeLens/resolve`)의 params는 해석 결과의 `raw_json` 그대로라 조립 함수가 없다.

**Files:**
- Create: `crates/krill-editor/src/lsp.rs`, `src/lsp/request.rs`
- Modify: `src/lib.rs`, `crates/krill-editor/Cargo.toml` (`lsp-types = "=0.97.0"`), `Cargo.lock`
- Test: `tests/lsp.rs`

**Interfaces:**
- Consumes: 계획 1 Task 2 `file_uri`·`Position`·`Range`
- Produces (`krill_editor::lsp::request`, 모두 `params` JSON 문자열을 돌려준다):

| 함수 | 쓰는 메서드 | 본문 |
| --- | --- | --- |
| `position_params(path: &str, position: Position) -> String` | `textDocument/hover`·`signatureHelp`·`definition`·`implementation`·`typeDefinition`·`prepareRename`·`prepareCallHierarchy`·`prepareTypeHierarchy` | `{textDocument:{uri}, position}` |
| `completion_params(path: &str, position: Position, trigger: Option<&str>) -> String` | `textDocument/completion` | trigger가 있으면 `context:{triggerKind:2, triggerCharacter}`, 없으면 `{triggerKind:1}` |
| `references_params(path: &str, position: Position, include_declaration: bool) -> String` | `textDocument/references` | `context:{includeDeclaration}` |
| `rename_params(path: &str, position: Position, new_name: &str) -> String` | `textDocument/rename` | `newName` |
| `code_action_params<'a>(path: &str, range: Range, diagnostics: impl IntoIterator<Item = (Range, &'a str)>, only: &[String]) -> Result<String, EditorError>` | `textDocument/codeAction` | `context:{diagnostics:[진단…], only?}`. 각 `Diagnostic.raw_json`의 `range`를 현재 `Diagnostic.range`로 바꾼다. `only`가 비면 키를 뺀다 |
| `execute_command_params(command: &str, arguments_json: &str) -> Result<String, EditorError>` | `workspace/executeCommand` | `{command, arguments}`. `arguments_json`은 Task 9 `Command.arguments_json` |
| `document_params(path: &str) -> String` | `textDocument/documentSymbol`·`semanticTokens/full`·`codeLens` | `{textDocument:{uri}}` |
| `semantic_tokens_delta_params(path: &str, previous_result_id: &str) -> String` | `textDocument/semanticTokens/full/delta` | `previousResultId` |
| `range_params(path: &str, range: Range) -> String` | `textDocument/semanticTokens/range`·`inlayHint` | `{textDocument:{uri}, range}` |
| `workspace_symbol_params(query: &str) -> String` | `workspace/symbol` | `{query}` |
| `formatting_params(path: &str, tab_size: u32, insert_spaces: bool) -> String` | `textDocument/formatting` | `options:{tabSize, insertSpaces}` |
| `range_formatting_params(path: &str, range: Range, tab_size: u32, insert_spaces: bool) -> String` | `textDocument/rangeFormatting` | `range`, `options` |
| `hierarchy_item_params(item_json: &str) -> Result<String, EditorError>` | `callHierarchy/incomingCalls`·`outgoingCalls`·`typeHierarchy/supertypes`·`subtypes` | `{item: 원문}`. `item_json`은 Task 9 `HierarchyItem.raw_json` |
| `document_diagnostic_params(path: &str, previous_result_id: Option<&str>) -> String` | `textDocument/diagnostic` | `previousResultId`는 있을 때만 |

본문은 LSP 3.17 모양 그대로 `serde_json::json!`으로 만든다(`textDocument.uri`는 `file_uri(path)`). `*_json` 인자가 JSON이 아닐 때만 `EditorError::Json`.

- [ ] **Step 1: 실패하는 테스트 작성** — `completion_params_match_lsp`(경로 `/r/a b.rs`, 위치 (3,4), trigger `"."` → 본문 JSON 전체 일치, `uri`는 `file_uri("/r/a b.rs")`와 같은 문자열; trigger 없음 → `{"triggerKind":1}`), `position_params_shape`, `references_include_declaration`, `rename_carries_new_name`, `code_action_passes_diagnostics_and_only`(빈 `only`는 키 없음), `execute_command_arguments_are_raw`, `delta_and_diagnostic_previous_result_id`, `formatting_options`, `hierarchy_item_wrapped`, `bad_json_argument_is_error`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test lsp` → 컴파일 실패
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor --test lsp` → PASS, `cargo deny --all-features check` → OK, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): LSP 요청 params 조립 추가`

### Task 9: LSP 응답 해석 — 완성·설명·시그니처·위치·심볼·인레이·서식·계층·codeLens·의미 토큰

**Files:**
- Create: `crates/krill-editor/src/lsp/response.rs`, `src/lsp/response/completion.rs`, `src/lsp/response/inline.rs`(hover·signature·inlay·prepareRename·text edits), `src/lsp/response/navigation.rs`(위치·심볼·계층·codeLens), `src/lsp/response/semantic.rs`
- Test: `tests/lsp.rs`

**Interfaces:**
- Consumes: 계획 1 Task 2 `path_of`·`Range`·`Position`, `lsp-types`의 응답 타입으로 역직렬화
- Produces (모든 `parse_*`는 `lsp.request` 응답 원문 `{"result": …}`을 받는다. `result`가 없으면 `EditorError::Json("missing result")`. URI → 경로는 `path_of`이고 UTF-8이 아닌 경로는 건너뛴다):
  - `pub(crate) fn result_of(response: &str) -> Result<serde_json::Value, EditorError>`
  - `pub struct TextEdit { pub range: Range, pub new_text: String }`, `pub struct Command { pub title: String, pub command: String, pub arguments_json: String }`
  - `pub struct CompletionItem { label, detail: Option<String>, kind: Option<String>, documentation: Option<String>, insert_text: String, is_snippet: bool, edit: Option<TextEdit>, additional_edits: Vec<TextEdit>, sort_text: String, filter_text: String, preselect: bool, raw_json: String }`, `pub struct CompletionList { pub incomplete: bool, pub items: Vec<CompletionItem> }`, `pub fn parse_completion(response: &str) -> Result<CompletionList, EditorError>`, `pub fn parse_completion_item(response: &str) -> Result<CompletionItem, EditorError>`(resolve 결과)
  - `pub struct Hover { pub markdown: String, pub range: Option<Range> }`, `pub fn parse_hover(response: &str) -> Result<Option<Hover>, EditorError>`
  - `pub struct ParamRange { pub start: u32, pub end: u32 }`, `pub struct Signature { pub label: String, pub documentation: Option<String>, pub parameters: Vec<ParamRange> }`, `pub struct SignatureHelp { pub signatures: Vec<Signature>, pub active_signature: u32, pub active_parameter: Option<u32> }`, `pub fn parse_signature_help(response: &str) -> Result<Option<SignatureHelp>, EditorError>`
  - `pub struct Location { pub path: String, pub range: Range }`, `pub fn parse_locations(response: &str) -> Result<Vec<Location>, EditorError>`
  - `pub struct Symbol { name, detail: Option<String>, kind: String, path: Option<String>, range: Range, selection_range: Range, depth: u32 }`, `pub fn parse_symbols(response: &str) -> Result<Vec<Symbol>, EditorError>`
  - `pub struct InlayHint { pub position: Position, pub label: String, pub kind: Option<String>, pub padding_left: bool, pub padding_right: bool }`, `pub fn parse_inlay_hints(response: &str) -> Result<Vec<InlayHint>, EditorError>`
  - `pub struct PrepareRename { pub range: Option<Range>, pub placeholder: Option<String> }`, `pub fn parse_prepare_rename(response: &str) -> Result<Option<PrepareRename>, EditorError>`
  - `pub fn parse_text_edits(response: &str) -> Result<Vec<TextEdit>, EditorError>`
  - `pub struct HierarchyItem { name, kind: String, detail: Option<String>, path: String, range: Range, selection_range: Range, raw_json: String }`, `pub struct CallSite { pub item: HierarchyItem, pub ranges: Vec<Range> }`, `pub fn parse_hierarchy_items(response: &str) -> Result<Vec<HierarchyItem>, EditorError>`, `pub fn parse_calls(response: &str, incoming: bool) -> Result<Vec<CallSite>, EditorError>`
  - `pub struct CodeLens { pub range: Range, pub command: Option<Command>, pub raw_json: String }`, `pub fn parse_code_lenses(response: &str) -> Result<Vec<CodeLens>, EditorError>`, `pub fn parse_code_lens(response: &str) -> Result<CodeLens, EditorError>`(resolve 결과)
  - `pub struct SemanticTokens { pub result_id: Option<String>, pub data: Vec<u32> }`, `pub fn parse_semantic_tokens(response: &str, previous: &[u32]) -> Result<Option<SemanticTokens>, EditorError>` — full·range 결과(`data`)와 delta 결과(`edits`를 `previous`에 적용)를 모두 받는다. `null`이면 `None`

결정:
- 완성: 서버 응답이 불완전하거나 정렬한 결과를 1,000개로 줄였으면 `incomplete = true`다. `textEdit`가 있으면 그것이 `insert_text`(InsertReplaceEdit는 `insert` 범위), 없으면 `insertText`, 그것도 없으면 `label`. `insertTextFormat == 2`면 `is_snippet`. `sortText`·`filterText`가 없으면 `label`. 정렬 기준은 (sort_text, label)이다. `kind`·심볼 kind는 LSP 명세 이름을 소문자 camelCase로 쓴다(`function`, `typeParameter`).
- 설명: 문자열은 그대로, `{language, value}`는 ```` ```{language}\n{value}\n``` ````, 배열은 `"\n\n"`로 잇고, `plaintext` MarkupContent는 ```` ```text ```` 울타리로 감싼다. `null`이면 `None`.
- 시그니처: 매개변수 label이 `[start, end]`면 그대로 쓴다. 문자열이면 여는 괄호 다음부터 찾기 시작해 앞 매개변수의 끝에서 이어 찾는다. 위치는 UTF-16 단위이며, 찾지 못하면 (0, 0)이다.
- 위치: `null`·Location·Location[]·LocationLink[](`targetUri` + `targetSelectionRange`). `file:`이 아닌 URI는 건너뛴다.
- 심볼: DocumentSymbol 트리는 전위 순회로 펴서 `depth`를 매기고 `path: None`. SymbolInformation·WorkspaceSymbol은 `depth: 0`에 경로를 넣는다. range 없는 WorkspaceSymbol은 (0,0)–(0,0). 1만 개에서 자른다.
- 인레이: label 조각은 이어 붙이고, kind 1→`"type"`, 2→`"parameter"`.
- prepareRename: `null`이면 `None`, `{defaultBehavior: true}`면 range·placeholder 모두 `None`.
- 호출 계층: incoming은 `from`+`fromRanges`, outgoing은 `to`+`fromRanges`.
- 의미 토큰 delta: `edits`를 `start` 내림차순으로 `previous` 복사본에 적용한다(`deleteCount`만큼 지우고 `data` 삽입). 범위를 벗어나면 `EditorError::Lsp { code: "bad_semantic_delta", .. }`(앱은 full로 다시 요청한다). full·delta 결과를 20만 토큰(100만 정수)으로 줄였으면 `result_id`를 비운다.

- [ ] **Step 1: 실패하는 테스트 작성** — `completion_accepts_array_and_list`, `completion_text_edit_wins_over_insert_text`, `insert_replace_edit_uses_insert_range`, `snippet_flag_from_insert_text_format`, `completion_capped_at_1000_sorted`, `completion_resolve_single_item`, `hover_variants_become_markdown`(5가지 + `null`), `signature_param_labels_as_offsets_or_strings`, `locations_accept_single_array_and_links`, `non_file_locations_are_skipped`, `document_symbols_flatten_with_depth`, `symbol_information_has_path`, `inlay_label_parts_concatenate`, `prepare_rename_variants`, `formatting_null_is_empty`, `call_hierarchy_incoming_uses_from`, `code_lens_with_and_without_command`, `semantic_full_and_delta`(`previous [0,0,1,0,0, 1,0,1,0,0]`, delta `{start:5, deleteCount:5, data:[2,0,1,0,0]}` → `[0,0,1,0,0, 2,0,1,0,0]`, `resultId` 유지), `bad_semantic_delta_is_error`, `missing_result_is_error`. 각 테스트는 LSP 명세 예시 모양의 JSON 원문과 기대 구조체 전체를 비교한다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test lsp` → 컴파일 실패
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor --test lsp` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): LSP 응답을 화면용 구조로 해석하는 함수 추가`

### Task 10: WorkspaceEdit·코드 액션 → `EditStep`

`WorkspaceEdit`(rename 결과, 코드 액션의 `edit`, 서버발 `workspace/applyEdit`의 `edit`)를 계약 2의 `edit.apply` 단계 목록으로 바꾼다. 파일 만들기·이름 바꾸기·지우기도 지원한다.

**Files:**
- Create: `crates/krill-editor/src/lsp/workspace_edit.rs`, `src/lsp/code_action.rs`
- Test: `tests/lsp.rs`

**Interfaces:**
- Consumes: Task 9 `TextEdit`·`Command`·`result_of`, 계획 1 `krill_protocol::text::Change`, `krill_protocol::uri::path_of`, `krill_protocol::editor::{EditStep, Base}`(계약 2: `Text { path, base: Base, changes }`, `Create { path, overwrite, ignore_if_exists }`, `Rename { from, to, overwrite, ignore_if_exists }`, `Delete { path, recursive, ignore_if_not_exists }`, `Base = Version(i64) | Hash(String)`)
- Produces:
  - `pub struct PathBase { pub path: String, pub base: Base }`
  - `pub fn parse_rename(response: &str) -> Result<Option<String>, EditorError>` — rename 결과의 `WorkspaceEdit` 원문(JSON 문자열). `null`이면 `None`
  - `pub struct ApplyEditRequest { pub label: Option<String>, pub edit_json: String }`, `pub fn parse_apply_edit_request(params_json: &str) -> Result<ApplyEditRequest, EditorError>` (`Lsp` 이벤트 `params`)
  - `pub fn workspace_edit_needs_base(edit_json: &str) -> Result<Vec<String>, EditorError>` — LSP 버전이 없는 텍스트 편집의 경로(처음 나온 순서, 중복 없음)
  - `pub fn workspace_edit_to_steps(edit_json: &str, bases: &[PathBase]) -> Result<Vec<EditStep>, EditorError>`
  - `pub fn text_edits_to_changes(edits: &[TextEdit]) -> Result<Vec<Change>, EditorError>`
  - `pub struct CodeAction { title, kind: Option<String>, preferred: bool, disabled_reason: Option<String>, edit_json: Option<String>, command: Option<Command>, needs_resolve: bool, raw_json: String }`, `pub fn parse_code_actions(response: &str) -> Result<Vec<CodeAction>, EditorError>`, `pub fn parse_code_action(response: &str) -> Result<CodeAction, EditorError>`(resolve 결과)

결정:
- 단계 순서: `documentChanges`가 있으면 그 배열 순서 그대로, 없으면 `changes` 맵을 경로 오름차순으로(맵에는 순서가 없으므로 결정적으로). 둘 다 있으면 LSP 규칙대로 `documentChanges`만 쓴다.
- 텍스트 편집 → `EditStep::Text`: 같은 경로의 텍스트 편집 항목이 여럿이면 그 경로의 첫 `Text` 단계에 원래 순서대로 합친다(LSP는 한 문서의 편집을 모두 원래 문서 좌표로 내지만, 계획 1의 `edit.apply`는 같은 경로의 `Text` 단계를 차례로 적용하므로 단계를 나누면 둘째 단계의 좌표가 어긋나기 때문). 그 사이에 같은 경로를 건드리는 파일 연산(`Create`·`Rename`의 `from`·`to`·`Delete`)이 있으면 합칠 수 없으므로 `EditorError::Lsp { code: "edit_order", .. }`. `AnnotatedTextEdit`는 `TextEdit`로 보고, `changeAnnotations`는 무시한다(앱이 늘 미리보기를 보인다).
- 기준: `textDocument.version`이 숫자면 `Base::Version(v)`(데몬이 `didOpen`·`didChange`에 문서 버전을 그대로 보내므로 같은 수다). `null`이거나 `changes` 맵 항목이면 `bases`에서 그 경로를 찾는다. 없으면 `EditorError::Lsp { code: "missing_base", message: path }`. 앱은 `workspace_edit_needs_base`로 경로를 받아 열린 문서는 `Base::Version(문서 버전)`, 닫힌 파일은 `fs.read`의 `hash`로 `Base::Hash`를 채운다.
- 파일 연산: `CreateFile` → `Create { overwrite, ignore_if_exists }`, `RenameFile` → `Rename { from, to, overwrite, ignore_if_exists }`, `DeleteFile` → `Delete { recursive, ignore_if_not_exists }`. `options`가 없거나 값이 없으면 `false`.
- `file:`이 아닌 URI나 UTF-8이 아닌 경로는 `EditorError::Lsp { code: "unsupported_uri", message: uri }`(앱은 적용을 막고 알린다).
- 단계 수 상한은 두지 않는다(데몬 `edit.apply`가 검사한다). 변경 목록 변환은 `text_edits_to_changes`로 한다.
- `text_edits_to_changes`: 원래 문서 좌표의 편집을 (시작 내림차순, 원래 index 내림차순)으로 정렬해 앞에서부터 순차 적용해도 맞는 `Change` 목록으로 만든다(계약 1의 순차 적용, 시작 위치 내림차순). 같은 자리 삽입 두 개는 원래 순서대로 들어간다. 빈 범위가 아닌 두 편집이 겹치거나 삽입이 다른 편집 범위 안쪽에 있으면 `EditorError::Lsp { code: "overlapping_edits", .. }`.
- 코드 액션: `Command`만 있는 항목은 `kind: None`, `command`만 둔다. `edit`와 `command`가 모두 없으면 `needs_resolve = true`. `edit_json`은 `edit`의 원문이다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `changes_map_becomes_sorted_text_steps`(`{"changes":{"file:///b.rs":[…],"file:///a.rs":[…]}}`, bases 둘 → `/a.rs`, `/b.rs` 순 `Text`, 각 `Base`는 bases 값)
  - `versioned_document_edit_uses_lsp_version`(`textDocument.version: 7` → `Base::Version(7)`, bases 무시)
  - `document_changes_keep_order_with_file_ops`(`[CreateFile /n.rs, TextDocumentEdit /n.rs (version null), RenameFile /a.rs→/b.rs, DeleteFile /old {recursive:true}]` + bases `[/n.rs Hash("e3b0…")]` → `[Create, Text, Rename, Delete]`, 옵션 값 일치)
  - `same_file_entries_merge_in_order`(같은 경로 두 항목 → `Text` 하나, 변경은 순차 적용 결과가 두 번 차례로 적용한 것과 같음)
  - `file_op_between_same_path_edits_is_edit_order_error`
  - `missing_base_is_error`(`version: null`이고 bases 없음 → `lsp`/`missing_base`)
  - `needs_base_lists_unversioned_paths`(changes 맵 둘 + versioned 하나 → 버전 없는 둘만)
  - `non_file_uri_is_error`
  - `text_edits_apply_in_reverse_order`(`"abc def"`에 `[(0,0)-(0,3) "x", (0,4)-(0,7) "y"]` → `krill_protocol::text::apply`로 차례로 적용해 `"x y"`; 같은 자리 삽입 `"A"`, `"B"` → `"AB…"`)
  - `overlapping_edits_rejected`
  - `code_action_and_command_union`, `code_action_resolve_single`, `apply_edit_request_params`(label 있음·없음), `rename_null_is_none`
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test lsp` → 컴파일 실패
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor --test lsp` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): WorkspaceEdit·코드 액션을 EditStep으로 변환 추가`

### Task 11: 진단 저장소

데스크톱(계획 5)과 모바일(계획 7)이 같은 저장소를 쓴다. 화면에 알리는 Dart 래퍼(`app/lib/editor/diagnostics.dart`)는 계획 5가 만든다(계약 5).

**Files:**
- Create: `crates/krill-editor/src/lsp/diagnostics.rs`
- Test: 같은 파일 `mod tests`

**Interfaces:**
- Consumes: 계획 1 Task 2 `path_of`·`Change`·`Range`, Task 9 `result_of`
- Produces:
  - `pub enum Severity { Error, Warning, Information, Hint }` (`as_str`: 소문자 `"error"`·`"warning"`·`"information"`·`"hint"`. frb `Diagnostic.severity` 문자열이 이 값이다)
  - `pub struct Diagnostic { pub range: Range, pub severity: Severity, pub message: String, pub source: Option<String>, pub code: Option<String>, pub tags: Vec<String>, pub raw_json: String }` (`tags`: `"unnecessary"`·`"deprecated"`, `raw_json`은 `code_action_params`로 보낼 서버 데이터다. `shift`는 `Diagnostic.range`만 옮기고, 요청을 만들 때 `raw_json`의 `range`를 현재 범위로 바꾼다)
  - `pub struct PathSummary { pub path: String, pub errors: u32, pub warnings: u32 }`
  - `pub struct DiagnosticCounts { pub errors: u32, pub warnings: u32, pub information: u32, pub hints: u32 }`
  - `pub struct Diagnostics`:
    - `new()`
    - `apply_publish(&mut self, params_json: &str) -> Result<Option<String>, EditorError>` — `textDocument/publishDiagnostics`의 `params` 원문(`Lsp` 이벤트 `params`). 바뀐 경로를 돌려준다
    - `apply_pull(&mut self, path: &str, response: &str) -> Result<bool, EditorError>` — `textDocument/diagnostic` 응답. 바뀌었으면 `true`
    - `result_id(&self, path: &str) -> Option<String>`
    - `for_path(&self, path: &str) -> Vec<Diagnostic>`
    - `counts(&self) -> DiagnosticCounts` — 저장된 전체 합
    - `summary(&self) -> Vec<PathSummary>`
    - `shift(&mut self, path: &str, changes: &[Change])` — 순차 적용
    - `remove(&mut self, path: &str)`, `clear(&mut self)`
  - `pub const MAX_DIAGNOSTICS_PER_FILE: usize = 1_000; pub const MAX_DIAGNOSTIC_FILES: usize = 2_000; pub const MAX_DIAGNOSTICS_TOTAL: usize = 20_000;`

결정: 키는 경로다(URI는 `path_of`로 바꾼다. 계약 1). 빈 목록은 경로를 지운다. severity가 없으면 Error. 같은 경로의 `version`이 저장된 것보다 작으면 무시한다(같으면 받는다. 데몬이 `doc.open` 뒤 마지막 진단을 다시 보내기 때문). 파일당 상한은 심각한 것 먼저, 같으면 위치 순으로 남긴다. 파일 수 상한을 넘으면 가장 오래 갱신되지 않은 경로를 지운다. 전체 진단 수 상한을 넘으면 진단이 있는 경로 중 가장 오래 갱신되지 않은 경로부터 지운다. `raw_json`을 줄일 때도 유효한 JSON 객체와 필수 필드를 유지한다. pull 응답이 `unchanged`면 그대로 두고 `false`, `full`이면 바꾸고 `resultId`를 저장한다. `for_path`는 (시작 위치, 심각도)로 정렬하고, `summary`는 경로순이다. `file:`이 아닌 URI는 무시한다.

`shift` 규칙(변경마다 차례로): range 없는 변경은 그 경로의 진단을 모두 지운다. range 있는 변경 `[s, e)`를 새 텍스트(줄 수 `n`, 마지막 줄 UTF-16 길이 `w`)로 바꿀 때, 진단 끝이 `s` 이하인 것은 그대로, 진단 범위가 `[s, e)`와 겹치거나 `s == e`인 삽입 위치를 안쪽에 품은 것은 지운다(삽입 위치가 진단 시작이나 끝에 딱 붙으면 지우지 않고 옮긴다), 진단 시작이 `e` 이상인 것은 옮긴다: `e.line`보다 뒤 줄은 줄만 `n - 1 - (e.line - s.line)`만큼, `e.line`과 같은 줄의 위치는 줄을 `s.line + n - 1`로, 열을 `(n == 1이면 s.character + w, 아니면 w) + (원래 열 - e.character)`로. 진단 끝도 같은 규칙으로 옮긴다.

- [ ] **Step 1: 실패하는 테스트 작성** — `publish_replaces_and_empty_removes`, `missing_severity_is_error`, `older_version_ignored_same_version_accepted`, `per_file_cap_keeps_most_severe`, `file_cap_evicts_least_recent`, `pull_unchanged_keeps_previous`, `counts_and_summary`, `non_file_uri_ignored`, `shift_moves_and_drops_diagnostics`(줄 0·2·3 진단; `(1,0)` 삽입 `"a\nb"` → 줄 2·3 진단이 3·4로; 줄 2 진단과 겹치는 삭제 → 사라짐; 같은 줄 뒤쪽 진단은 열이 넣은 폭만큼 옮긴다), `shift_full_replace_clears_path`, `shift_is_sequential`(두 변경 목록 = 한 번씩 두 번).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor diagnostics` → 컴파일 실패
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor diagnostics` → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5: 커밋** — `feat(editor): 경로별 진단 저장소와 편집 따라 옮기기 추가`

리뷰 후 macOS arm64 릴리스 시험 `shift_1000_diagnostics_keeps_original_payloads`에서 진단 1,000개(각각 약 2 KiB)의 범위를 한 줄씩 옮기는 데 6.9 µs가 걸렸다. 진단 등록과 결과 검증은 측정에서 제외했다.

### Task 12: 브리지 — 강조·실행·의미 토큰·언어 API

**Files:**
- Modify: `crates/krill-bridge/Cargo.toml` (`krill-editor = { path = "../krill-editor" }`), `src/api.rs` (`pub mod editor;`), `src/frb_generated.rs`(생성), `Cargo.lock`
- Create: `crates/krill-bridge/src/api/editor.rs`, `crates/krill-bridge/tests/editor.rs`
- Modify(생성): `app/lib/src/rust/api/editor.dart`, `app/lib/src/rust/frb_generated*.dart`

**Interfaces:**
- Consumes: Task 3·4·7 공개 API, Task 2 `lang_of`
- Produces (계약 4 그대로. Dart 이름은 frb가 camelCase로 바꾼다):
  - frb 구조체(브리지 크레이트에 정의하고 `From`으로 `krill-editor`·`krill-protocol` 타입과 바꾼다): `Position { line: u32, character: u32 }`, `Range { start, end }`, `Change { range: Option<Range>, text: String }`, `Span { start: u32, end: u32, kind: String }`, `LineSpans { line: u32, spans: Vec<Span> }`, `Spans { seq: u64, version: i64, lines: Vec<LineSpans> }`, `RunTarget { line: u32, kind: String, name: String, command: String, cwd: String }`, `RunTemplate { lang: String, test: Option<String>, main: Option<String> }`, `SemanticLegend { lang: String, token_types: Vec<String>, token_modifiers: Vec<String> }`
  - `#[frb(opaque)] pub struct Highlighter`:
    - `pub fn new(lang: String, text: String) -> Result<Highlighter>` — 모르는 id는 `Err("lang:<id>")`
    - `pub fn for_path(path: String, text: String) -> Option<Highlighter>` — `.tsx`·`.jsx` 구분, 모르는 확장자는 `None`
    - `#[frb(sync)] pub fn edit(&self, changes: Vec<Change>, new_version: i64)` — 대기열에 넣기만 한다
    - `pub fn spans(&self, seq: u64, first_line: u32, last_line: u32) -> Spans` — 비동기. 밀린 요청은 빈 `lines`
    - `#[frb(sync)] pub fn release(&self)` — Dart의 `HighlighterLifecycle.close()`가 이 메서드를 호출한 뒤 frb 핸들을 `dispose()`한다.
  - `pub fn run_targets(lang: String, path: String, root: String, cwd: String, text: String, templates: Vec<RunTemplate>) -> Vec<RunTarget>` — 비동기. `cwd`는 앱이 데몬 `fs.project_dir`로 받은 `dir`(계약 4), `templates`는 `editor.settings`의 `run_templates`
  - `#[frb(sync)] pub fn semantic_legend(capabilities_json: String, lang: String) -> Option<SemanticLegend>` — `capabilities_json`은 `lsp.status`의 `LspServer.capabilities` 원문. JSON이 아니면 `None`
  - `pub fn decode_semantic(legend: SemanticLegend, data: Vec<u32>) -> Vec<LineSpans>` — 비동기
  - `#[frb(sync)] pub fn lang_of(path: String) -> Option<String>`

`new`·`for_path`·`spans`·`run_targets`·`decode_semantic`는 큰 문서에서 수 ms를 넘을 수 있어 비동기(기본)로 둔다. `edit`·`release`는 동기여야 호출 순서가 지켜진다(비동기 호출은 스레드 풀에서 순서가 바뀔 수 있다). `edit`이 `&self`라 frb opaque의 쓰기 잠금을 잡지 않으므로 진행 중인 `spans` 뒤에서 UI 스레드가 막히지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/editor.rs`, `cfg(unix)` 없이)

```rust
#[test]
fn highlighter_round_trip_through_bridge() {
    let h = Highlighter::new("rust".into(), "fn a() {}".into()).unwrap();
    h.edit(vec![Change { range: Some(range(0, 3, 0, 4)), text: "bb".into() }], 1);
    let got = h.spans(1, 0, 0);
    assert_eq!((got.seq, got.version), (1, 1));
    assert!(got.lines[0].spans.iter().any(|s| s.start == 3 && s.end == 5 && s.kind == "function"));
}

#[test]
fn unknown_lang_is_error_and_unknown_path_is_none() {
    assert!(Highlighter::new("cobol".into(), "x".into()).unwrap_err().to_string().starts_with("lang:"));
    assert!(Highlighter::for_path("/a/Makefile".into(), "x".into()).is_none());
}

#[test]
fn for_path_uses_tsx_grammar() { /* "const a = <div/>;" in x.tsx → some span kind "type" on "div" */ }

#[test]
fn older_seq_gets_empty_lines() { /* spans(5, ..) then spans(4, ..) → lines empty, seq 4 */ }

#[test]
fn release_then_spans_is_empty() {}

#[test]
fn lang_of_returns_contract_ids() { /* "/a/b.kt" → Some("kotlin"), "/a/b" → None */ }

#[test]
fn run_targets_with_cwd_and_template() {
    // run_targets("go", "/r/m/pkg/a_test.go", "/r", "/r/m", text, vec![]) →
    // command "go test -run '^TestA$' ./pkg", cwd "/r/m"; with RunTemplate { lang: "go", test: Some("gotestsum {dir}"), main: None } → "gotestsum ./pkg"
}

#[test]
fn semantic_legend_and_decode() {
    // capabilities_json from an lsp.status entry → Some(legend); decode_semantic(legend, [0,4,4,0,0]) → line 0 span kind "variable"
    // "not json" → None
}
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-bridge --test editor` → 컴파일 실패
- [ ] **Step 3: 의존 확인** — `python3 -I scripts/check-architecture.py`가 통과하는지 먼저 확인한다(frontend `krill-bridge` → client `krill-editor`는 허용된 의존이다). 실패하면 멈추고 보고한다.
- [ ] **Step 4: 구현과 코드 생성** — `api/editor.rs`를 쓰고 `app/tool/codegen.sh`로 생성물을 만든다(이 스크립트가 생성 모듈의 lint 머리말을 정리한다). `lib.rs`의 `#[expect(...)]` 목록에 새로 필요한 lint가 생기면 그 lint만 더한다. 오류는 `anyhow`로 `lang:<id>`·`json:<message>` 문자열이 되게 한다(기존 `rpc:<code>:<message>` 형식과 같은 모양).
- [ ] **Step 5: 통과 확인** — `cargo test -p krill-bridge --test editor` → PASS, `scripts/check-rust.sh` → OK, `cd app && flutter analyze` → `No issues found!`
- [ ] **Step 6: 바이너리 크기** — Task 2 직전 커밋과 지금에서 각각 `cargo build --release --locked -p krill-bridge` 후 `stat -f %z target/release/libkrill_bridge.dylib`를 재고, 이 태스크의 커밋 본문에 두 값과 차이를 적는다(Task 5 예상치 약 +20 MiB와 비교).
- [ ] **Step 7: 커밋** — `feat(bridge): 편집기 강조·실행 대상·의미 토큰·언어 판별 API 추가`

### Task 13: 브리지 — LSP 도우미와 진단 저장소

**Files:**
- Create: `crates/krill-bridge/src/api/editor/lsp.rs`
- Modify: `crates/krill-bridge/src/api/editor.rs` (`pub mod lsp;`), `src/frb_generated.rs`, `app/lib/src/rust/api/editor/lsp.dart`·`frb_generated*.dart`(생성)
- Test: `crates/krill-bridge/tests/editor.rs`

**Interfaces:**
- Consumes: Task 8–11 공개 API, Task 12의 `Position`·`Range`·`Change`
- Produces:
  - Task 8의 params 함수를 같은 이름·인자로 낸다(`&str` → `String`, `&[String]` → `Vec<String>`, `Option<&str>` → `Option<String>`). 모두 `#[frb(sync)]`(작은 JSON 조립).
  - Task 9·10·11의 구조체를 같은 필드 이름으로 frb 구조체로 내고(`Kind`·`Severity`·kind 류는 `String`), `EditStep`·`Base`는 frb enum으로 낸다: `EditStep { Text { path, base: Base, changes: Vec<Change> }, Create { path, overwrite, ignore_if_exists }, Rename { from, to, overwrite, ignore_if_exists }, Delete { path, recursive, ignore_if_not_exists } }`, `Base { Version(i64), Hash(String) }`, `PathBase { path: String, base: Base }`.
  - 해석 함수(입력은 `Session::call("lsp.request", …)`이 돌려준 응답 문자열 `{"result": …}` 그대로, 비동기 기본): Task 9·10의 `parse_*` 전부, `workspace_edit_needs_base`, `workspace_edit_to_steps(edit_json: String, bases: Vec<PathBase>) -> Result<Vec<EditStep>>`, `text_edits_to_changes(edits: Vec<TextEdit>) -> Result<Vec<Change>>`.
  - `#[frb(opaque)] pub struct Diagnostics` — 안쪽은 `Mutex<krill_editor::lsp::diagnostics::Diagnostics>`. 메서드는 모두 `#[frb(sync)]`(파일당 1,000개 상한이라 짧다): `new()`, `apply_publish(&self, params_json: String) -> Result<Option<String>>`, `apply_pull(&self, path: String, response: String) -> Result<bool>`, `result_id(&self, path: String) -> Option<String>`, `for_path(&self, path: String) -> Vec<Diagnostic>`, `counts(&self) -> DiagnosticCounts`, `summary(&self) -> Vec<PathSummary>`, `shift(&self, path: String, changes: Vec<Change>)`, `remove(&self, path: String)`, `clear(&self)`.
  - 오류는 `anyhow`로 `lsp:<code>:<message>` 또는 `json:<message>` 문자열이 되게 한다.

- [ ] **Step 1: 실패하는 테스트 작성** — `completion_params_through_bridge`, `parse_completion_from_rpc_response`(`{"result":[{"label":"a"}]}` → 항목 1개), `workspace_edit_to_steps_with_file_ops`(Create·Text·Rename·Delete 각 1개, frb enum 값 일치), `missing_base_error_string`(`lsp:missing_base:` 접두사), `overlapping_edits_error_string`(`lsp:overlapping_edits:` 접두사), `diagnostics_publish_shift_counts`(publish 2개 → `for_path` 2개·`counts.errors` 2 → 앞 줄 삽입 `shift` → 줄이 1 늘어남 → 빈 publish → 0개, `summary` 비어 있음), `semantic_tokens_delta_through_bridge`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-bridge --test editor` → 컴파일 실패
- [ ] **Step 3: 구현과 코드 생성** — `app/tool/codegen.sh`
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-bridge --test editor` → PASS, `scripts/check-rust.sh` → OK, `cd app && flutter analyze` → `No issues found!`
- [ ] **Step 5: 이름 표 대조** — 아래 표의 Rust 이름이 `crates/krill-bridge/src/api/editor/lsp.rs`에 모두 있고, Dart 이름이 생성된 `app/lib/src/rust/api/editor/lsp.dart`에 모두 있는지 `grep`으로 확인한다. 하나라도 다르면 코드를 표에 맞춘다(표가 계획 5·7과의 계약이다).
- [ ] **Step 6: 커밋** — `feat(bridge): LSP params 조립·응답 해석·EditStep 변환과 진단 저장소 API 추가`

**계획 5·7이 쓰는 frb LSP API(정확한 이름):** Dart 쪽은 `import 'package:krill/src/rust/api/editor/lsp.dart';`로 쓴다. 함수의 Dart 이름은 frb 규칙대로 camelCase이고, 구조체 필드도 camelCase다(`new_text` → `newText`).

| Rust 이름 (`krill_bridge::api::editor::lsp`) | Dart 이름 | 호출 | 입력 → 출력 |
| --- | --- | --- | --- |
| `position_params` | `positionParams` | sync | `(path, Position)` → params `String` |
| `completion_params` | `completionParams` | sync | `(path, Position, trigger: String?)` → `String` |
| `references_params` | `referencesParams` | sync | `(path, Position, includeDeclaration)` → `String` |
| `rename_params` | `renameParams` | sync | `(path, Position, newName)` → `String` |
| `code_action_params` | `codeActionParams` | sync | `(path, Range, diagnostics: List<Diagnostic>, only: List<String>)` → `String` (오류 `json:`) |
| `execute_command_params` | `executeCommandParams` | sync | `(command, argumentsJson)` → `String` (오류 `json:`) |
| `document_params` | `documentParams` | sync | `(path)` → `String` |
| `semantic_tokens_delta_params` | `semanticTokensDeltaParams` | sync | `(path, previousResultId)` → `String` |
| `range_params` | `rangeParams` | sync | `(path, Range)` → `String` |
| `workspace_symbol_params` | `workspaceSymbolParams` | sync | `(query)` → `String` |
| `formatting_params` | `formattingParams` | sync | `(path, tabSize, insertSpaces)` → `String` |
| `range_formatting_params` | `rangeFormattingParams` | sync | `(path, Range, tabSize, insertSpaces)` → `String` |
| `hierarchy_item_params` | `hierarchyItemParams` | sync | `(itemJson)` → `String` (오류 `json:`) |
| `document_diagnostic_params` | `documentDiagnosticParams` | sync | `(path, previousResultId: String?)` → `String` |
| `parse_completion` | `parseCompletion` | async | 응답 → `CompletionList` |
| `parse_completion_item` | `parseCompletionItem` | async | 응답 → `CompletionItem` |
| `parse_hover` | `parseHover` | async | 응답 → `Hover?` |
| `parse_signature_help` | `parseSignatureHelp` | async | 응답 → `SignatureHelp?` |
| `parse_locations` | `parseLocations` | async | 응답 → `List<Location>` |
| `parse_symbols` | `parseSymbols` | async | 응답 → `List<Symbol>` |
| `parse_inlay_hints` | `parseInlayHints` | async | 응답 → `List<InlayHint>` |
| `parse_prepare_rename` | `parsePrepareRename` | async | 응답 → `PrepareRename?` |
| `parse_text_edits` | `parseTextEdits` | async | 응답 → `List<TextEdit>` |
| `parse_hierarchy_items` | `parseHierarchyItems` | async | 응답 → `List<HierarchyItem>` |
| `parse_calls` | `parseCalls` | async | `(응답, incoming)` → `List<CallSite>` |
| `parse_code_lenses` | `parseCodeLenses` | async | 응답 → `List<CodeLens>` |
| `parse_code_lens` | `parseCodeLens` | async | 응답 → `CodeLens` |
| `parse_semantic_tokens` | `parseSemanticTokens` | async | `(응답, previous: Uint32List)` → `SemanticTokens?` |
| `parse_rename` | `parseRename` | async | 응답 → edit JSON `String?` |
| `parse_apply_edit_request` | `parseApplyEditRequest` | async | `Lsp` 이벤트 params → `ApplyEditRequest { label, editJson }` |
| `parse_code_actions` | `parseCodeActions` | async | 응답 → `List<CodeAction>` (`editJson`, `command`, `needsResolve`, `rawJson`) |
| `parse_code_action` | `parseCodeAction` | async | resolve 응답 → `CodeAction` |
| `workspace_edit_needs_base` | `workspaceEditNeedsBase` | async | `editJson` → `List<String>` 경로 |
| `workspace_edit_to_steps` | `workspaceEditToSteps` | async | `(editJson, bases: List<PathBase>)` → `List<EditStep>` (오류 `lsp:missing_base:`·`lsp:edit_order:`·`lsp:unsupported_uri:`·`lsp:overlapping_edits:`) |
| `text_edits_to_changes` | `textEditsToChanges` | async | `List<TextEdit>` → `List<Change>` (오류 `lsp:overlapping_edits:`) |
| `Diagnostics::new` | `Diagnostics()`(동기 `new`는 frb가 Dart 생성자로 낸다) | sync | → 저장소 |
| `Diagnostics::apply_publish` | `applyPublish` | sync | `Lsp` 이벤트 params JSON → 바뀐 경로 `String?` |
| `Diagnostics::apply_pull` | `applyPull` | sync | `(path, 응답)` → `bool` |
| `Diagnostics::result_id` | `resultId` | sync | `(path)` → `String?` |
| `Diagnostics::for_path` | `forPath` | sync | `(path)` → `List<Diagnostic>` |
| `Diagnostics::counts` | `counts` | sync | → `DiagnosticCounts { errors, warnings, information, hints }` |
| `Diagnostics::summary` | `summary` | sync | → `List<PathSummary>` |
| `Diagnostics::shift` | `shift` | sync | `(path, List<Change>)` |
| `Diagnostics::remove` | `remove` | sync | `(path)` |
| `Diagnostics::clear` | `clear` | sync | — |

강조·실행·의미 토큰·언어 API(`app/lib/src/rust/api/editor.dart`, Task 12): `Highlighter.newInstance`(비동기 `new`는 생성자가 될 수 없어 frb가 정적 메서드로 낸다. 생성물의 실제 이름이 다르면 Step 5에서 이 줄을 생성물에 맞춘다)·`Highlighter.forPath`·`edit`·`spans`·`release`, Dart 정리는 `HighlighterLifecycle.close()`, `runTargets`, `semanticLegend`, `decodeSemantic`, `langOf`, 그리고 Task 14의 `expandReplacement`.

### Task 14: 정규식 치환 문자열 전개

전체 바꾸기에서 앱은 데몬 `search.text`가 돌려준 일치 범위의 텍스트(`matched`)에 같은 질의를 다시 적용해 치환 결과를 얻는다. Dart `RegExp`로 다시 찾지 않는다(계약 2 `SearchHits`).

**Files:**
- Create: `crates/krill-editor/src/search.rs`, `crates/krill-editor/tests/search.rs`
- Modify: `crates/krill-editor/src/lib.rs`, `crates/krill-editor/Cargo.toml`(`regex = "=1.13.2"`), `Cargo.lock`, `crates/krill-bridge/src/api/editor.rs`, `src/frb_generated.rs`, `app/lib/src/rust/api/editor.dart`·`frb_generated*.dart`(생성), `crates/krill-bridge/tests/editor.rs`

**Interfaces:**
- Consumes: Task 2 `EditorError`
- Produces:
  - `pub fn expand_replacement(pattern: &str, case: bool, matched: &str, replacement: &str) -> Result<String, EditorError>` (`krill_editor::search`)
  - 브리지: `#[frb(sync)] pub fn expand_replacement(pattern: String, case: bool, matched: String, replacement: String) -> Result<String>`, 오류 문자열 `search:<code>:<message>`

결정:
- `pattern`은 `search.text`에 `regex: true`로 보낸 `query` 그대로다. `case == false`면 `RegexBuilder::case_insensitive(true)`(데몬 검색의 `case`와 같은 뜻). `regex: false` 검색의 바꾸기는 앱이 `replacement`를 그대로 쓰고 이 함수를 부르지 않는다.
- `^(?:{pattern})$`로 감싸 `matched` 전체와 맞춘다(일치 범위 전체가 다시 일치해야 같은 캡처가 나온다). 크기 상한은 `RegexBuilder::size_limit(1 << 20)`.
- 치환 문법은 Rust `regex::Captures::expand` 그대로다: `$1`, `${1}`, `$name`, `${name}`, `$$`. `$1a`는 이름 `1a`인 그룹으로 읽혀 빈 문자열이 되므로 앱의 바꾸기 입력 도움말은 `${1}a`를 안내한다(계획 5).
- 오류: 패턴이 컴파일되지 않으면 `EditorError::Search { code: "invalid_pattern", .. }`, `matched` 전체가 일치하지 않으면(여러 줄 일치가 줄 끝에서 잘린 경우 등) `EditorError::Search { code: "no_match", .. }`.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/search.rs`)

```rust
#[test]
fn numbered_and_named_groups() {
    assert_eq!(expand_replacement(r"(\w+)@(\w+)", true, "a@b", "$2@$1").unwrap(), "b@a");
    assert_eq!(expand_replacement(r"(?P<user>\w+)@\w+", true, "kim@x", "${user}!").unwrap(), "kim!");
    assert_eq!(expand_replacement(r"(\d)", true, "7", "$$${1}0").unwrap(), "$70");
}

#[test]
fn case_flag_matches_search() {
    assert_eq!(expand_replacement(r"foo(\d)", false, "FOO1", "bar$1").unwrap(), "bar1");
    assert!(matches!(expand_replacement(r"foo(\d)", true, "FOO1", "bar$1"), Err(EditorError::Search { code: "no_match", .. })));
}

#[test]
fn korean_and_emoji_round_trip() {
    assert_eq!(expand_replacement(r"(한)(😀)", true, "한😀", "$2$1").unwrap(), "😀한");
}

#[test]
fn ambiguous_group_name_follows_rust_regex() {
    assert_eq!(expand_replacement(r"(a)", true, "a", "$1b").unwrap(), "");
    assert_eq!(expand_replacement(r"(a)", true, "a", "${1}b").unwrap(), "ab");
}

#[test]
fn partial_match_is_no_match() { /* pattern "ab", matched "abc" → no_match */ }

#[test]
fn invalid_pattern_is_error() { /* "(" → Search { code: "invalid_pattern" } */ }
```

  브리지 테스트: `expand_replacement_through_bridge`(정상 값, `search:invalid_pattern:` 접두사 오류).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-editor --test search` → 컴파일 실패
- [ ] **Step 3: 구현과 코드 생성** — 위 결정대로. 브리지 함수를 더하고 `app/tool/codegen.sh`를 돌린다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-editor --test search` → PASS, `cargo test -p krill-bridge --test editor` → PASS, `cargo deny --all-features check` → OK, `scripts/check-rust.sh` → OK, `cd app && flutter analyze` → `No issues found!`
- [ ] **Step 5: 커밋** — `feat(editor): 정규식 바꾸기 치환 문자열 전개 추가`

---

## 개요 반영 결과

개요의 "(3-N)" 결정을 이 계획에 반영한 결과와, 반영하면서 정한 것·남은 것이다.

1. **계층(3-1):** `krill-editor`는 client 계층이다(사용자 결정 2026-12-10). Task 2의 결정 대기 관문을 없앴고, Step 1이 `architecture.toml [layers.client] description`에 "프런트엔드가 공유하는 편집기 도우미"를 영어로 덧붙이는 커밋을 따로 두며, Step 4가 `[crates]`에 `krill-editor = "client"`를 등록한다. `may_use`는 바뀌지 않는다.
2. **kind(3-2):** 열두 개로 닫힌 집합을 그대로 쓴다.
3. **실행 대상(3-3, 5-7):** 경로 없는 옛 `run_targets(lang, text)`를 없애고 계약 4의 `run_targets(lang, path, root, cwd, text, templates)` 하나로 합쳤다. `cwd`는 앱이 데몬 `fs.project_dir`(계획 1 Task 6)로 받아 넘기므로 이 크레이트는 표지를 찾지 않는다(`MarkerProbe`·`project_dir`·`tempfile` 제거). `RunTemplate`은 계획 1 Task 1이 `krill_protocol::editor`에 두고 `run`이 재수출한다. `{file}`·`{dir}`은 `cwd` 기준으로 바꿨다(명령이 `cwd`에서 돌기 때문).
4. **`edit`(3-4, 6-2):** `#[frb(sync)] edit(&self, changes: Vec<Change>, new_version)`. 파싱하지 않고 텍스트 반영과 `InputEdit` 쌓기만 한다. 같거나 작은 버전은 무시하고, 그 뒤로는 전체 교체가 올 때까지 범위 변경도 무시한다(내용이 섞이지 않게).
5. **`spans`(3-5, 4-4):** `spans(&self, seq, first, last) -> Spans { seq, version, lines }`. 더 큰 `seq`가 먼저 왔으면 빈 `lines`.
6. **`.tsx`(3-6):** `Highlighter::for_path`가 `.tsx`·`.jsx`를 구분한다. 확장자 표는 `krill-protocol::lsp::lang_of`에 위임한다.
7. **공유 텍스트·URI(3-7, 3-8, 1-11):** 옛 Task 1을 계획 1 Task 2로 옮겼다(번호는 비워 둠). `krill-editor::text`는 재수출만 한다. 강조 쪽에는 tree-sitter `Point`용 줄 시작 색인만 두고, 그 색인이 프로토콜과 같은 줄을 세는지 테스트한다.
8. **capabilities(3-9):** `semantic_legend(capabilities_json, lang)`은 `lsp.status`의 `LspServer.capabilities`를 받는다.
9. **처음 버전(3-10):** 0.
10. **LSP 도우미(5-3, 7-3):** Task 8–11·13은 유지했다. params 조립은 계약 4의 `*_params(...) -> String` 모양으로 바꿨고, `WorkspaceEdit`와 코드 액션의 `edit`는 `EditStep`(Text/Create/Rename/Delete, `Base`)으로 바꾸며 파일 연산을 지원한다. 진단 저장소 이름은 `Diagnostics`이고 `apply_publish`·`for_path`·`counts`·`shift`를 갖는다. 정확한 frb 이름은 Task 13 끝의 표에 있다.
11. **치환 전개(5-5):** Task 14가 `search::expand_replacement`를 더한다. 번호는 개요가 가리키는 Task 5·12·13을 지키려고 끝에 붙였다.
12. **dispose(7-7):** Rust 코어의 `Highlighter::dispose`를 브리지에서 `release`로 노출했다. Dart에서는 `HighlighterLifecycle.close()`로 문서 자원과 frb 핸들을 해제한다. 문법 크레이트 크기는 Task 5(예제)와 Task 12 Step 6(브리지 dylib)이 잰다.

계약과 다르거나 이 계획이 가정한 것(개요 담당 확인 필요):

- **`semantic_legend`의 `lang`:** 계약에 용도가 적혀 있지 않아, 서버 고유 토큰 타입(rust-analyzer·Dart analysis server)을 kind로 바꾸는 언어별 표에 쓰도록 정했다. 그래서 `SemanticLegend`에 `lang` 필드가 있다.
- **`Highlighter::new`의 `Result`:** 오류는 계약 id가 아닌 언어일 때만이다. 5 MiB·5만 줄 초과나 쿼리 실패는 오류가 아니라 plain 강조다.

