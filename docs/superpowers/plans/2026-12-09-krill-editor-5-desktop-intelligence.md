# krill 편집기 계획 5 — 데스크톱 코드 분석 화면·검색·실행 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데스크톱 편집기 탭에 언어 서버 화면(완성·시그니처·hover·진단·이동·사용처·이름 바꾸기·코드 액션·심볼·계층·서식·인레이 힌트·의미 강조), 여러 파일 편집 미리보기, 언어 서버 상태줄, 저장소 전체 검색·바꾸기, 빠른 열기(⌘P), 테스트·`main` 옆 ▶ 실행을 붙인다.

**Architecture:**
- **경계:** 모든 언어 서버 기능은 계약 2의 `lsp.request`·`lsp.notify`·`lsp.reply`·`lsp.status`·`lsp.stop`과 `Lsp` 이벤트만 쓴다. 메시지 본문은 LSP 형식 그대로이고, 조립·해석은 Dart에서 한다(계약 4의 `lsp` 모듈 frb 표면이 고정되지 않았기 때문, 아래 "개요 계약에 대한 메모" 3).
- **얇은 어댑터:** 이 계획의 코드는 계획 4의 `EditorDocument`와 re_editor 사본을 직접 만지지 않고 두 어댑터를 거친다.
  - `IntelDocument`: 경로·언어·버전·텍스트·캐럿·임대 여부·로컬 편집 적용
  - `EditorGeometry`: 위치↔좌표 변환과 보이는 줄 범위
  - 테스트는 두 어댑터의 가짜로 돈다. 실제 연결은 각 Task의 "연결" 단계에서 계획 4 위젯에 한 번씩 붙인다.
- **편집 적용 규칙:** 현재 문서 하나만 바꾸고 이 기기가 임대를 가졌으면 re_editor 컨트롤러에 한 번의 되돌리기 단위로 적용한다(계획 4가 `doc.change`로 보냄). 그 밖(여러 파일, 열지 않은 파일)은 미리보기 뒤 `edit.apply` 한 번으로 적용한다(전부 아니면 전무).
- **비동기 팝업:** re_editor의 완성 API는 동기라 쓰지 않는다(시험 RESULTS §4a). 캐럿 좌표에 직접 Overlay를 띄우고, 요청마다 세대 번호를 붙여 늦게 온 응답을 버린다. 팝업 위치는 편집기 영역 기준으로 화면 안에 둔다(§4a에서 `MediaQuery` 기준이 문제였음).
- **장식:** 진단 물결 밑줄과 의미 강조는 계획 4의 `spanBuilder` 연결점에서 tree-sitter 스팬 위에 문자 경계로 덧씌운다(§4b). hover 위치는 문단 위치 계산(§4c), 진단·▶ 표시는 거터 `Listener`(§4d)를 쓴다.

**Tech Stack:** Flutter stable 3.50.x / Dart 3.14.x, `app/third_party/re_editor/`(계획 4 고정 사본), flutter_rust_bridge 2.13.0(`krill-bridge`의 `api/editor.rs`: `run_targets`, `lang_of`), 새 pub 패키지 없음.

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) — §3 "IntelliJ급 기능과 LSP" 표와 다중화·여러 파일 수정 규칙, §4 열기·검색·테스트·실행, 목표 2·3. 계약은 [개요](2026-12-09-krill-editor-0-overview.md)의 계약 1·2·4·5. 시각 기준 [DESIGN.md](../../../DESIGN.md). 시험 근거는 브랜치 `spike/editor-re-editor`의 `spikes/flutter-editor/RESULTS.md` §4.

## Global Constraints

- **선행:** 계획 2(LSP 데몬)와 계획 4(데스크톱 편집기 기본)가 합쳐진 뒤 시작한다. GUI 계획 5의 Task 6(`app/lib/desktop/fuzzy.dart`, `palette.dart`)과 Task 7(`app/lib/desktop/side_panel.dart`)을 재사용한다.
- **상한(개요 공통 제약 그대로):** 검색 결과 1만 개, 언어 서버 동시 3개, 유휴 10분, 열린 문서 200개, 편집 상한 5만 줄 또는 5 MB(넘으면 읽기 전용).
- **메모리:** 편집기 탭이 하나도 보이지 않으면 이 계획의 타이머·폴링·캐시는 모두 멈추거나 비운다. 캐시는 열린 문서 단위(진단·의미 토큰·인레이 힌트·▶ 위치)와 빠른 열기 경로 목록 1개(루트 하나, 30초)뿐이다.
- **언어 id:** `rust|typescript|javascript|dart|java|kotlin|csharp|c|python|go` 열 개만 쓴다(계약 4).
- **위치:** 모든 위치는 `{line, character}` UTF-16 코드 단위다. Dart 문자열 offset을 그대로 쓰고 변환하지 않는다(계약 1).
- **시각:** DESIGN.md 토큰만 쓴다. 팝업·메뉴 바탕 `color.surface.popover`, 경계 `color.border.default`, 행 `size.row.menu`(32, 팔레트형 선택 창) 또는 24(편집기 안 완성 목록, 데스크톱 포인터 최소 24). 오류는 `color.feedback.error` + ✕ 원 아이콘, 경고는 `color.feedback.warning` + 삼각형 아이콘, 색만으로 구분하지 않는다. `color.status.*`와 `brand.coral`은 쓰지 않는다. 애니메이션 없음.
- **단축키:** 편집기에 포커스가 있을 때만 받는다. 터미널 포커스에서는 지금처럼 ⌘⇧P만 앱이 받는다(DESIGN.md "앱 단축키는 하나"). 모든 동작은 명령 팔레트 명령으로도 닿는다. 키 표는 Task 20.
- **문구:** 한국어는 ~해요체, 탓하지 않고 다음 행동을 말한다. 새 키는 `app/lib/l10n/app_ko.arb`·`app_en.arb`에 `editor_` 접두어로 같이 넣는다(`ko_and_en_have_same_keys`가 지킨다).
- **서버가 지원하지 않는 기능은 숨긴다:** 메뉴·팔레트·거터·단축키 모두 `CapabilityRegistry.supports`로 거른다(Task 1).
- **규칙:** `flutter analyze` 경고 0, `flutter test` 통과, Dart 주석은 영어. 커밋은 `feat(app): 한국어 요약` + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **답하지 않은 서버발 요청:** `workspace/applyEdit`·`window/showMessageRequest` 미리보기를 띄운 채 탭을 닫거나 연결이 끊기면, 서버가 영원히 기다리지 않도록 `lsp.reply`로 `applied:false`(또는 `null`)를 꼭 보내야 한다. 모르는 메서드라도 토큰이 있으면 `null`로 답한다. Task 2 `unknown_server_request_with_token_replies_null`, Task 13 `apply_edit_preview_closed_replies_not_applied`가 고정한다.
2. **빨리 치거나 문서를 바꾼 뒤 늦게 온 응답:** 이전 문서·이전 버전의 완성·hover·심볼 결과가 화면에 뜨면 안 된다. Task 5 `stale_completion_for_previous_generation_dropped`, Task 7 `hover_response_after_pointer_moved_is_dropped`가 고정한다.
3. **한글·이모지가 섞인 줄의 열:** 진단 밑줄·의미 강조·참조 강조가 UTF-16 열로 정확히 잘리고, 서로게이트 쌍 가운데서 자르지 않아야 한다. Task 3 `underline_with_hangul_and_emoji_uses_utf16_columns`가 고정한다.
4. **프로젝트 밖·지워진 파일을 가리키는 결과:** 정의·사용처가 표준 라이브러리 등 등록 폴더 밖이면 `fs_forbidden`이 온다. 앱이 멈추지 않고 "프로젝트 밖 파일이라 열 수 없어요"를 보이며, 이름 바꾸기가 그런 파일을 건드리면 전체를 적용하지 않아야 한다. Task 9 `location_outside_project_shows_message`, Task 11 `forbidden_file_in_preview_blocks_apply`가 고정한다.
5. **검색 뒤 바뀐 파일의 바꾸기:** 에이전트가 검색과 바꾸기 사이에 파일을 고쳤으면 엉뚱한 자리를 바꾸면 안 된다. 그 파일은 빼고 "검색 뒤 바뀌어 뺐어요"를 보인다. Task 17 `file_changed_since_search_is_excluded`가 고정한다.

---

### Task 1: LSP 클라이언트, 기능 표, 설치 안내, 어댑터

**Files:**
- Create:
  - `app/lib/editor/lsp/lsp_types.dart`
  - `app/lib/editor/lsp/lsp_client.dart`
  - `app/lib/editor/lsp/capabilities.dart`
  - `app/lib/editor/lsp/install_hints.dart`
  - `app/lib/editor/intel/intel_document.dart`
  - `app/lib/editor/intel/editor_events.dart`
  - `app/test/editor/fakes.dart`(가짜 `JsonRpc`·이벤트 스트림·`IntelDocument`·`EditorGeometry`, 이후 모든 Task가 씀)
  - `app/test/editor/lsp/lsp_client_test.dart`, `app/test/editor/lsp/capabilities_test.dart`
- Modify: `app/lib/model/machine_state.dart`(원시 이벤트 스트림), `app/lib/l10n/app_ko.arb`, `app/lib/l10n/app_en.arb`

**Interfaces:**
- Consumes: `JsonRpc`, `RpcFailure`(`app/lib/model/protocol.dart`), 계약 2 `lsp.*`.
- Produces:
  - `lsp_types.dart`:
    - `class LspPosition { final int line; final int character; }`
    - `class LspRange { final LspPosition start, end; }`
    - `class LspLocation { final String path; final LspRange range; }`
    - `class TextEdit { final LspRange range; final String newText; }`
    - 모두 `fromJson`/`toJson`
    - `String pathFromUri(String uri)`, `String uriFromPath(String path)`(퍼센트 인코딩, `file://`만)
  - `lsp_client.dart`:
    - `typedef RequestKeyFactory = JsonObject Function();`
    - `class LspClient { LspClient({required JsonRpc call, required RequestKeyFactory key}); }`
    - `Future<Object?> request(String path, String method, Object? params)`: `lsp.request { key, path, method, params }`의 `result`를 돌려준다.
    - `Future<void> notify(String path, String method, Object? params)`
    - `Future<void> reply(String token, Object? result)`
    - `Future<List<LspServerStatus>> status()`
    - `Future<void> stop(String lang, String root)`
  - 예외: `LspUnavailable`, `LspNotInstalled(String lang, String? install)`, `LspFailure(int code, String message)`, `LspMethodNotSupported(String method)`
    - 오류 이름은 `RpcFailure.message`가 `lsp_unavailable`·`lsp_not_installed`·`lsp_error`로 시작하는지로 가린다.
    - `lsp_error` 안의 LSP 코드 `-32601`이면 `LspMethodNotSupported`다.
  - `class LspServerStatus { lang, root, pid, footprintBytes, state, lastUsed, ServerCapabilities? capabilities }`
  - `capabilities.dart`:
    - `enum LspFeature { completion, completionResolve, signatureHelp, hover, definition, implementation, typeDefinition, references, prepareRename, rename, codeAction, codeActionResolve, executeCommand, documentSymbol, workspaceSymbol, callHierarchy, typeHierarchy, formatting, rangeFormatting, inlayHint, semanticTokensFull, semanticTokensDelta, pullDiagnostics }`
    - `class ServerCapabilities`:
      - `factory ServerCapabilities.fromJson(JsonObject json)`
      - `bool supports(LspFeature f)`
      - `List<String> completionTriggers`, `signatureTriggers`, `signatureRetriggers`
      - `SemanticLegend? semanticLegend`(`tokenTypes`, `tokenModifiers`)
    - `class CapabilityRegistry extends ChangeNotifier`:
      - `void updateFrom(List<LspServerStatus> servers)`
      - `void markUnsupported(String lang, LspFeature f)`
      - `bool supports(String lang, LspFeature f)`
      - `ServerCapabilities? of(String lang)`
      - 규칙: capability를 받은 언어는 그대로 따른다. 못 받은 언어는 `semanticTokens*`만 거짓이고(legend가 없으면 해석할 수 없음) 나머지는 `LspMethodNotSupported`를 한 번 만날 때까지 참이다.
  - `install_hints.dart`: `String installHint(String lang)`. 명령(rust-analyzer는 rustup, vtsls는 npm, jdtls는 brew 등)은 Step 3에서 언어별로 정해 넣는다. `LspNotInstalled.install`이 있으면 그것이 우선이다.
  - `intel_document.dart`:
    - `abstract interface class IntelDocument`
      - 게터: `String path`, `String lang`, `int version`, `String text`, `bool editable`(임대 보유이고 읽기 전용이 아님), `LspPosition caret`, `LspRange? selection`
      - `String lineText(int line)`
      - `void applyLocalEdits(List<TextEdit> edits, {LspPosition? caretAfter})`: 한 번의 되돌리기 단위
      - `Listenable get changes`
    - `class EditorDocumentIntel implements IntelDocument`: 계획 4 `EditorDocument`를 감싼다.
  - `editor_events.dart`: `Stream<JsonObject> editorEvents(MachineState s)`. `type`이 `lsp`·`searchhits`인 원시 이벤트를 낸다.
  - `MachineState`에 `Stream<JsonObject> get rawEvents`(broadcast)를 더한다. 계획 4가 같은 스트림을 이미 냈으면 그것을 쓰고 이 수정은 뺀다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `request_sends_key_path_method_params`: 가짜 RPC가 받은 `lsp.request` 인자가 `{key:{...}, path:'/p/a.rs', method:'textDocument/hover', params:{...}}`이고, 응답 `{result: X}`에서 `X`를 돌려준다.
  - `not_installed_error_maps_with_lang`: `RpcFailure(code, 'lsp_not_installed: rust')` → `LspNotInstalled(lang:'rust')`
  - `method_not_found_maps_to_not_supported`
  - `capabilities_bool_or_options_both_supported`: `hoverProvider: true`, `{}`는 참, `false`·없음은 거짓
  - `capabilities_read_triggers_and_legend`
  - `unknown_caps_default_supported_until_method_not_found`: legend 없으면 `semanticTokensFull`은 거짓이다.
  - `uri_with_space_and_hangul_roundtrips`: `/Users/a/내 폴더/b c.rs` ↔ URI 왕복이 같다.
  - `install_hint_exists_for_all_ten_langs`
- [ ] **Step 2: 실패 확인** — `cd app && flutter test test/editor/lsp` → FAIL
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다. 설치 명령 열 개는 각 서버의 공식 설치 문서에서 확인해 넣는다(Dart는 SDK에 포함, C#은 csharp-ls dotnet tool, C는 clangd).
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 LSP 클라이언트와 서버 기능 표 추가`

---

### Task 2: LSP 이벤트 처리와 진단 저장소

**Files:**
- Create:
  - `app/lib/editor/lsp/diagnostics.dart`
  - `app/lib/editor/lsp/lsp_events.dart`
  - `app/test/editor/lsp/diagnostics_test.dart`, `app/test/editor/lsp/lsp_events_test.dart`

**Interfaces:**
- Consumes: Task 1 `LspClient`, `editorEvents`, `pathFromUri`.
- Produces:
  - `class Diagnostic { LspRange range; DiagnosticSeverity severity; String message; String? source; String? code; }`
    - `enum DiagnosticSeverity { error, warning, information, hint }`
    - 값이 없으면 `error`로 본다.
  - `class DiagnosticStore extends ChangeNotifier`:
    - `void publish(String path, List<Diagnostic> items)`
    - `List<Diagnostic> of(String path)`: 시작 위치순
    - `void shift(String path, LspRange? changed, String newText)`: 바뀐 범위 뒤 진단의 줄·열을 옮긴다. 범위가 겹치면 시작은 두고 끝을 바뀐 범위 끝으로 줄인다.
    - `({int errors, int warnings}) counts(String path)`
    - `void forget(String path)`
  - `class LspEventRouter`:
    - 생성자 인자: `{required Stream<JsonObject> events, required LspClient client, required DiagnosticStore diagnostics, required ServerRequestHandler requests, void Function(String lang, String message, int type)? onShowMessage, void Function(String lang, String root, JsonObject progress)? onProgress}`
    - 처리:
      - `textDocument/publishDiagnostics` → 저장소
      - `window/showMessage` → 콜백
      - `$/progress` → 콜백
      - 토큰이 있는 요청 → `requests.handle(method, params, token)`
  - `abstract interface class ServerRequestHandler { Future<Object?> handle(String method, Object? params); }`
    - 라우터가 `client.reply(token, 결과)`를 보낸다. 핸들러가 던지거나 모르는 메서드면 `null`로 답한다.
    - 실제 핸들러는 Task 13이 만든다. 그 전에는 모든 요청에 `null`로 답하는 `NullServerRequests`를 둔다.
  - 계획 4의 문서 변경 알림에서 `DiagnosticStore.shift`를 부르도록 `EditorDocumentIntel`에 연결한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `publish_diagnostics_updates_store_by_path`: URI가 `file:///p/a%20b.rs`이면 `of('/p/a b.rs')`다.
  - `missing_severity_is_error`
  - `diagnostics_shift_on_insert_line_above`: 줄 3 위에 `"x\n"`을 넣으면 줄 4가 된다.
  - `edit_inside_diagnostic_range_keeps_start`
  - `delete_covering_diagnostic_collapses_to_change_start`
  - `unknown_server_request_with_token_replies_null`: `{method:'foo/bar', token:'t1'}` → `lsp.reply {token:'t1', result:null}`
  - `handler_throw_still_replies_null`
  - `counts_errors_and_warnings`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/lsp` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): LSP 이벤트 처리와 진단 저장소 추가`

---

### Task 3: 줄 스팬 합성 — 문법 강조 + 의미 토큰 + 진단 밑줄

**Files:**
- Create:
  - `app/lib/editor/intel/line_spans.dart`
  - `app/lib/editor/lsp/semantic_tokens.dart`
  - `app/test/editor/intel/line_spans_test.dart`, `app/test/editor/lsp/semantic_tokens_test.dart`
- Modify: 계획 4의 `spanBuilder` 연결 파일(편집기 위젯이 `Highlighter.spans`로 `TextSpan`을 만드는 곳)

**Interfaces:**
- Consumes: 계약 4 `LineSpans { line, spans: [{start, end, kind}] }`, Task 2 `DiagnosticStore`, Task 1 `SemanticLegend`.
- Produces:
  - `class KindSpan { final int start, end; final String kind; }`(UTF-16 열)
  - `class UnderlineRange { final int start, end; final DiagnosticSeverity severity; }`
  - `TextSpan buildLineSpan({required String text, required List<KindSpan> syntax, required List<KindSpan> semantic, required List<UnderlineRange> underlines, required TextStyle base, required Map<String, TextStyle> kinds})`
    - 의미 스팬은 그 범위에서만 문법 kind를 덮는다.
    - 밑줄은 임의 열에서 스팬을 다시 자르고, 아래 글자색은 유지한다.
    - 밑줄 모양: `error` 물결 `feedback.error`, `warning` 물결 `feedback.warning`, `information` 물결 `text.muted`, `hint` 점선 `text.muted`
    - 경계가 서로게이트 쌍 가운데면 쌍 뒤로 민다.
  - `List<UnderlineRange> underlinesForLine(List<Diagnostic> all, int line, int lineLength)`: 여러 줄 진단을 줄별로 나눈다.
  - `semantic_tokens.dart`:
    - `List<SemanticSpan> decodeSemanticTokens(List<int> data, SemanticLegend legend)`: `SemanticSpan { line, start, length, kind }`, 상대 인코딩
    - `List<int> applySemanticDelta(List<int> data, List<SemanticEdit> edits)`
    - `String? semanticKind(String tokenType)`
  - `semanticKind` 표(내 판단):
    - `namespace|type|class|enum|interface|struct|typeParameter` → `type`
    - `parameter|variable|property|enumMember` → `variable`
    - `function|method|macro` → `function`
    - `keyword|modifier` → `keyword`
    - `comment` → `comment`
    - `string|regexp` → `string`
    - `number` → `number`
    - `operator` → `operator`
    - 그 밖은 `null`(문법 강조 유지)

- [ ] **Step 1: 실패하는 테스트 작성**
  - `semantic_overrides_syntax_only_inside_range`
  - `underline_splits_tokens_at_arbitrary_columns_and_keeps_color`: 시험 §4b처럼 6–19열이 공백과 두 토큰에 걸쳐도 색은 유지되고 밑줄 스팬 수가 맞다.
  - `multi_line_diagnostic_split_per_line`: 2:5–4:3이면 줄 2는 5–끝, 줄 3은 전체, 줄 4는 0–3이다.
  - `underline_with_hangul_and_emoji_uses_utf16_columns`: `let 한 = "😀x";`에서 `😀` 범위(UTF-16 2칸)만 밑줄이고, 서로게이트 가운데 경계는 뒤로 밀린다.
  - `decode_semantic_tokens_relative_encoding`: `[0,4,3,0,0, 1,2,5,1,0]` + legend `[function, variable]` → `(0,4,3,function)`, `(1,2,5,variable)`
  - `semantic_delta_edit_applies`
  - `unknown_semantic_type_keeps_syntax`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor` → FAIL
- [ ] **Step 3: 구현** — 함수들을 쓰고 계획 4의 `spanBuilder`가 `buildLineSpan`을 부르게 바꾼다. 진단이 바뀌고 텍스트는 그대로일 때 `forceRepaint()`를 부른다(§4b).
- [ ] **Step 4: 통과 확인** — `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 줄 스팬에 의미 강조와 진단 밑줄 합성`

---

### Task 4: 편집기 좌표 어댑터와 팝업 배치

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/editor_geometry.dart`
  - `app/lib/editor/desktop/intel/popup_layer.dart`
  - `app/test/editor/intel/popup_layer_test.dart`

**Interfaces:**
- Consumes: 계획 4가 re_editor 패치로 연 위치↔좌표 API(시험 §4c의 `CodeLineRenderParagraph` 방식).
- Produces:
  - `abstract interface class EditorGeometry`:
    - `LspPosition? positionAt(Offset local)`
    - `Rect? caretRect()`
    - `Rect? rangeRect(LspRange r)`(첫 줄 사각형)
    - `double? lineEndX(int line)`
    - `Rect get bounds`(편집기 위젯 영역, 전역 좌표)
    - `({int first, int last}) get visibleLines`
    - `Listenable get scroll`
  - `class ReEditorGeometry implements EditorGeometry`: 계획 4 API를 감싼다.
  - `Offset placePopup({required Rect anchor, required Size size, required Rect bounds, double gap = 4})`:
    - 아래 → 넘치면 위로 뒤집고 → 가로는 오른쪽 끝을 넘으면 왼쪽으로 민다.
    - `bounds`보다 크면 왼쪽 위에 붙인다.
  - `class PopupLayer`: 편집기 하나에 하나다. `show(String slot, Rect anchor, Widget child)`, `hide(String slot)`, `hideAll()`
    - 슬롯: `completion`, `signature`, `hover`, `menu`, `rename`
    - 스크롤하거나 편집기가 포커스를 잃으면 `hover`·`menu`를 닫는다. `completion`·`signature`는 Task 5·6 규칙을 따른다.

- [ ] **Step 1: 실패하는 테스트 작성**(시험 §4a 수치 사용)
  - `popup_below_anchor_when_room`
  - `popup_flips_above_at_bottom_edge`: 경계 1280×768, 캐럿 y=761이면 팝업 아래 끝 ≤ 캐럿 위 − 4
  - `popup_shifts_left_at_right_edge`: 캐럿 x=1233, 폭 420이면 오른쪽 끝 ≤ 1280
  - `popup_larger_than_bounds_clamps_to_top_left`
  - `scroll_hides_hover_and_menu_slots`(위젯 테스트)
- [ ] **Step 2: 실패 확인** — FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 좌표 어댑터와 화면 안 팝업 배치 추가`

---

### Task 5: 비동기 자동 완성

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/completion_controller.dart`
  - `app/lib/editor/desktop/intel/completion_overlay.dart`
  - `app/lib/editor/intel/snippet.dart`
  - `app/test/editor/intel/completion_controller_test.dart`, `app/test/editor/intel/completion_overlay_test.dart`, `app/test/editor/intel/snippet_test.dart`

**Interfaces:**
- Consumes: Task 1 `LspClient`·`CapabilityRegistry`·`IntelDocument`, Task 4 `PopupLayer`·`EditorGeometry`, GUI 계획 5 `score(query, text)`(`app/lib/desktop/fuzzy.dart`).
- Produces:
  - 상수: `completionDebounce = Duration(milliseconds: 120)`, `completionResolveDelay = Duration(milliseconds: 80)`, `completionMaxItems = 200`, `completionVisibleRows = 10`
  - `class CompletionController`:
    - 생성자: `CompletionController({required LspClient client, required CapabilityRegistry caps, required IntelDocument doc})`
    - `void onUserInput(String inserted)`, `void triggerManually()`, `void move(int delta)`, `Future<void> accept({required bool replace})`, `void dismiss()`
    - `ValueListenable<CompletionState?> state`
    - `CompletionState { List<CompletionEntry> items; int selected; LspRange wordRange; String? documentation; }`
  - 규칙:
    - 시작: 트리거 문자(capability)면 즉시, 식별자 글자면 120 ms 디바운스, 수동은 즉시
    - `editable == false`면 요청하지 않는다.
    - 요청마다 세대 번호를 올린다. 응답 때 세대 번호나 `doc.version` 범위(요청 버전 이후 같은 단어 안의 입력만 허용)가 맞지 않으면 버린다. 취소 RPC가 없으므로 버리기만 한다(메모 2).
    - `isIncomplete == false`면 같은 단어 안의 다음 입력은 받은 목록을 `filterText ?? label`로 퍼지 거른다. 참이면 다시 요청한다.
    - 정렬은 퍼지 점수 → `sortText ?? label`. 최대 200개다.
    - 닫기: 캐럿이 단어 밖으로 나가거나, Esc, 결과 0개, 문서 버전이 다른 경로로 바뀜
    - 선택이 바뀌면 80 ms 뒤 `completionItem/resolve`(지원 시)로 `documentation`·`detail`·`additionalTextEdits`를 채운다.
    - 받아들이기: Enter는 `insert` 범위, Tab은 `replace` 범위(`InsertReplaceEdit`, 없으면 `textEdit.range`, 없으면 단어 범위). `additionalTextEdits`와 함께 `applyLocalEdits` 한 번으로 적용한다.
    - `commitCharacters`는 쓰지 않는다(내 판단, 최소).
  - `snippet.dart`: `({String text, int caret}) expandSnippet(String snippet)`
    - `$n`·`${n:기본}`·`${n|a,b|}`는 기본값 또는 첫 선택지로 바꾼다.
    - `$0`·변수는 지운다. `\$`·`\}`·`\\`는 이스케이프로 푼다.
    - 캐럿은 `$1` → `$0` → 끝 순서로 둔다. 탭 이동은 하지 않는다(내 판단).
  - `CompletionOverlay`:
    - 폭 420, 행 24, 10행이 보이고 스크롤한다. 행은 종류 글자 아이콘 · label · detail(muted)이다.
    - 문서 칸은 폭 360으로 오른쪽, 자리가 없으면 왼쪽에 둔다. 일치 글자는 `accent.base`로 칠한다.
- 연결: 계획 4 편집기 위젯의 키 처리에서 열린 동안 ↑/↓/Enter/Tab/Esc를 가로챈다. 수동 호출은 Task 20 키표대로다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `trigger_char_requests_immediately`: `.` 입력 → 0 ms 안에 `textDocument/completion` 1회, `context.triggerKind == 2`
  - `identifier_typing_debounced_120ms`: 50 ms 간격 3글자 → 요청 1회
  - `stale_completion_for_previous_generation_dropped`: 첫 응답이 두 번째 요청 뒤에 오면 무시된다.
  - `response_after_document_switch_dropped`
  - `complete_list_filters_locally_without_new_request`
  - `incomplete_list_requests_again_on_typing`
  - `caret_leaving_word_dismisses`
  - `no_request_when_not_editable_or_unsupported`
  - `enter_uses_insert_range_tab_uses_replace_range`
  - `additional_text_edits_applied_in_one_local_edit`: `applyLocalEdits` 1회, 편집 2개
  - `resolve_fills_documentation_after_80ms`
  - `snippet_placeholders_and_caret`: `foo(${1:a}, $2)$0` → `foo(a, )`, 캐럿 4
  - `snippet_choice_and_escapes`: `${1|x,y|}\$` → `x$`
  - `overlay_shows_10_rows_and_stays_inside_bounds`(위젯)
- [ ] **Step 2: 실패 확인** — FAIL
- [ ] **Step 3: 구현과 연결**
- [ ] **Step 4: 통과 확인** — PASS. 앱을 띄워 rust-analyzer가 있는 저장소에서 `std::` 입력 후 목록이 뜨고, 문서 칸과 Enter가 동작하는지 손으로 확인한다.
- [ ] **Step 5: 커밋** — `feat(app): 편집기 비동기 자동 완성 팝업 추가`

---

### Task 6: 시그니처 도움말

**Files:**
- Create: `app/lib/editor/desktop/intel/signature_help.dart`, `app/test/editor/intel/signature_help_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 4, Task 5와 같은 세대 번호 규칙.
- Produces:
  - `class SignatureHelpController`:
    - `void onUserInput(String inserted)`, `void triggerManually()`, `void dismiss()`
    - `ValueListenable<SignatureState?> state`
  - 동작:
    - 트리거 문자면 열고, 열린 동안 재트리거 문자나 캐럿 이동이 있으면 `context.isRetrigger: true`, `activeSignatureHelp`를 함께 다시 요청한다.
    - 결과가 `null`이거나 시그니처가 0개면 닫는다.
  - `SignaturePopup`: 캐럿 위에 둔다(완성 팝업과 겹치지 않게 반대쪽). 활성 인자는 굵게 `accent.base`로 칠하고, 여러 시그니처면 `1/3`과 ↑/↓로 넘긴다(완성 목록이 닫혀 있을 때만).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `paren_opens_signature_help`
  - `comma_retriggers_with_active_signature_help`
  - `null_result_closes`
  - `active_parameter_label_offsets_highlighted`: `parameters[i].label`이 `[start,end]` 형식이어도 같은 글자가 칠해진다.
  - `arrow_keys_cycle_signatures_only_when_completion_closed`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/editor/intel/signature_help_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 시그니처 도움말 팝업 추가`

---

### Task 7: hover 말풍선

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/hover_controller.dart`
  - `app/lib/editor/intel/markup_view.dart`
  - `app/test/editor/intel/hover_test.dart`, `app/test/editor/intel/markup_view_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 2 `DiagnosticStore`, Task 4 `EditorGeometry.positionAt`·`rangeRect`·`PopupLayer`.
- Produces:
  - 상수: `hoverDelay = Duration(milliseconds: 500)`, `hoverHideGrace = Duration(milliseconds: 300)`
  - `class HoverController`:
    - `void pointerMoved(Offset local)`, `void pointerExited()`, `void showAtCaret()`
    - `ValueListenable<HoverState?> state`(`range`, `blocks`, `diagnostics`)
  - 동작:
    - 포인터가 500 ms 머무르면 `textDocument/hover`를 보낸다.
    - 응답이 왔을 때 포인터가 다른 단어로 갔으면 버린다.
    - 팝업은 `range`(없으면 단어) 사각형 바로 아래에 붙인다.
    - 그 위치의 진단 메시지를 hover 내용 위에 아이콘과 함께 보인다. hover를 지원하지 않아도 진단만으로 띄운다.
    - 포인터가 팝업 안으로 들어가면 유지하고, 둘 다 벗어나면 300 ms 뒤 닫는다.
  - `markup_view.dart`:
    - `List<MarkupBlock> parseMarkup(Object? contents)`: `MarkupContent`(plaintext·markdown), `MarkedString`, 그 배열을 받는다.
    - `MarkupBlock = Paragraph(String, inline code 구간) | CodeBlock(String lang, String code)`
    - 펜스 코드 블록은 JetBrains Mono로 그리고, 언어가 10개 중 하나면 `Highlighter`로 칠한다. 문단은 `**`·`` ` ``만 해석하고 나머지 마크다운 기호는 글자 그대로 둔다(내 판단, 패키지 추가 없음).
    - `MarkupView`: 최대 480×320에서 스크롤하고 글자는 선택할 수 있다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `pointer_rest_500ms_requests_hover_at_position`: 가짜 geometry가 (149.4, 49.9) → 56:11을 주면 그 위치로 요청한다.
  - `hover_response_after_pointer_moved_is_dropped`
  - `popup_anchored_below_word_rect`
  - `diagnostic_shown_even_without_hover_support`
  - `moving_into_popup_keeps_it_open`
  - `parse_markup_fenced_code_and_inline`
  - `marked_string_array_parses`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 편집기 hover 말풍선 추가`

---

### Task 8: 진단 거터·문제 목록·pull 진단

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/diagnostic_gutter.dart`
  - `app/lib/editor/desktop/intel/problems_view.dart`
  - `app/lib/editor/intel/pull_diagnostics.dart`
  - `app/test/editor/intel/problems_test.dart`, `app/test/editor/intel/pull_diagnostics_test.dart`
- Modify: 계획 4의 거터 `indicatorBuilder`, `app/lib/desktop/side_panel.dart`(보기 추가)

**Interfaces:**
- Consumes: Task 2 `DiagnosticStore`, Task 1 `LspFeature.pullDiagnostics`, Task 9 `EditorNavigator`(같은 문서 안 이동만 쓰므로 Task 9보다 먼저 만들 수 있게 `IntelDocument` 캐럿 이동만 쓴다).
- Produces:
  - `DiagnosticGutterMark`: 줄마다 가장 높은 심각도 아이콘 하나다(오류 ✕ 원, 경고 삼각형, 정보·힌트는 표시 없음). 시험 §4d처럼 `Listener`로 받는다. 포인터를 올리면 그 줄 메시지 목록 팝업, 누르면 캐럿을 진단 시작으로 옮긴다.
  - `ProblemsView`: side-panel의 새 보기 "문제"다.
    - 현재 편집기 파일의 진단을 심각도 → 줄 순서로 보인다. 행은 아이콘 · 메시지 · `source` · `줄:열`(muted)이다.
    - 누르면 그 위치로 간다. 빈 상태 문구는 "이 파일에 문제가 없어요"다.
  - side-panel 보기 순서: 파일 · 변경 사항 · 검색 · 문제 · 사용처 · 계층(내 판단). 마지막 보기는 space별로 기억한다(GUI 계획 5의 열림 기억과 같은 저장소).
  - `class PullDiagnostics`:
    - 지원하는 서버면 문서를 열 때와 마지막 변경 400 ms 뒤에 `textDocument/diagnostic`을 보낸다.
    - `kind: full`이면 교체하고, `unchanged`이면 유지한다. `resultId`를 다음 요청의 `previousResultId`로 보낸다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `gutter_shows_highest_severity_per_line`
  - `problems_sorted_by_severity_then_line_and_click_moves_caret`
  - `problems_empty_state_text`
  - `pull_requests_after_400ms_and_sends_previous_result_id`
  - `pull_unchanged_keeps_existing`
  - `no_pull_when_unsupported`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 진단 거터와 파일별 문제 목록 추가`

---

### Task 9: 정의·구현·타입 정의 이동과 사용처 보기

**Files:**
- Create:
  - `app/lib/editor/intel/navigation.dart`
  - `app/lib/editor/desktop/intel/locations_view.dart`
  - `app/test/editor/intel/navigation_test.dart`

**Interfaces:**
- Consumes: Task 1, 계약 2 `fs.read`(미리보기 줄), 계획 4의 파일 열기 함수.
- Produces:
  - `abstract interface class EditorNavigator { Future<void> open(String path, {LspPosition? at}); }`: 계획 4의 "편집기 탭으로 열기"를 감싼다. 이미 열린 탭이면 그 탭으로 간다.
  - `List<LspLocation> parseLocations(Object? result)`: `Location`, `Location[]`, `LocationLink[]`(`targetSelectionRange` 사용), `null`을 받는다.
  - `class NavigationActions`:
    - `Future<void> goTo(LspFeature kind)`(`definition|implementation|typeDefinition`)
    - `Future<void> findReferences()`
    - 결과 0개면 "찾지 못했어요" 토스트, 1개면 바로 열고, 여러 개면 "사용처" 보기에 띄운다.
    - `references`는 `context.includeDeclaration: false`로 보낸다.
    - 여는 중 `fs_forbidden`이면 "프로젝트 밖 파일이라 열 수 없어요" 토스트를 띄운다.
  - `LocationsView`(side-panel "사용처"):
    - 파일별로 묶고 개수를 보인다. 행은 `줄` · 그 줄 미리보기이고 범위를 accent로 칠한다.
    - 미리보기는 파일마다 `fs.read` 한 번이다. 처음 50개 파일만 즉시 읽고 나머지는 펼칠 때 읽는다.
    - 제목은 "`name` 사용처 N개"다.
  - ⌘-클릭: 포인터 위치(`EditorGeometry.positionAt`)에서 정의로 간다. ⌘를 누른 채 올리면 그 단어에 밑줄을 긋는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `parse_location_link_uses_target_selection_range`
  - `single_definition_opens_directly`
  - `multiple_results_populate_locations_view_grouped_by_file`
  - `empty_result_shows_not_found_toast`
  - `location_outside_project_shows_message`: 가짜 `open`이 `fs_forbidden`을 던지면 토스트 문구가 뜨고 예외가 새지 않는다.
  - `references_exclude_declaration`
  - `preview_reads_first_50_files_only`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 정의 이동과 사용처 보기 추가`

---

### Task 10: 호출·타입 계층

**Files:**
- Create: `app/lib/editor/desktop/intel/hierarchy_view.dart`, `app/lib/editor/intel/hierarchy.dart`, `app/test/editor/intel/hierarchy_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 9 `EditorNavigator`.
- Produces:
  - `class HierarchyModel extends ChangeNotifier`:
    - `Future<void> start(HierarchyKind kind)`: `prepareCallHierarchy` / `prepareTypeHierarchy`
    - `Future<void> expand(HierarchyNode n)`
    - `void flip()`
  - `enum HierarchyKind { calls, types }`. 방향은 호출에서 `incoming|outgoing`, 타입에서 `supertypes|subtypes`다.
  - 동작:
    - 노드는 펼칠 때만 요청하고 결과를 기억한다.
    - 깊이 상한은 없고, 순환하면 같은 항목에 "(재귀)" 표시를 붙여 더 펼치지 않는다.
    - 루트가 0개면 "여기서는 계층을 볼 수 없어요"다.
  - `HierarchyView`(side-panel "계층"): 트리 행 30이다. 머리에 방향 전환 버튼을 두고, 행을 누르면 `selectionRange`로 연다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `prepare_then_incoming_calls_lazy`
  - `flip_to_outgoing_requests_outgoing`
  - `type_hierarchy_supertypes_and_subtypes`
  - `recursive_item_marked_and_not_expandable`
  - `hidden_when_unsupported`: 메뉴 항목이 없다.
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 호출·타입 계층 보기 추가`

---

### Task 11: WorkspaceEdit 해석, 여러 파일 미리보기, 적용

**Files:**
- Create:
  - `app/lib/editor/intel/workspace_edit.dart`
  - `app/lib/editor/intel/edit_applier.dart`
  - `app/lib/editor/desktop/intel/edit_preview.dart`
  - `app/test/editor/intel/workspace_edit_test.dart`, `app/test/editor/intel/edit_applier_test.dart`, `app/test/editor/intel/edit_preview_test.dart`

**Interfaces:**
- Consumes: 계약 2 `edit.apply { key, edits: [{ path, base: {Version: i64} | {Hash: String}, changes }] } → { applied, conflicts }`, `fs.read`, Task 1 `IntelDocument`.
- Produces:
  - `sealed class WorkspaceEditPlan`:
    - `TextOnlyPlan(List<FileEdits> files)`. `FileEdits { String path; int? version; List<TextEdit> edits; }`
    - `UnsupportedPlan(String reason)`
  - `WorkspaceEditPlan parseWorkspaceEdit(Object? json)`:
    - `changes`와 `documentChanges`의 `TextDocumentEdit`를 읽는다.
    - `create|rename|delete`가 하나라도 있으면 `UnsupportedPlan("resource_ops")`(내 판단, `edit.apply`가 텍스트 변경만 받음).
    - 한 파일 안의 편집이 겹치면 `UnsupportedPlan("overlap")`
    - `AnnotatedTextEdit`는 일반 편집으로 본다. `changeAnnotations.needsConfirmation`이 하나라도 있으면 미리보기를 강제한다.
  - `class EditApplier`:
    - 생성자: `EditApplier({required JsonRpc call, required RequestKeyFactory key, required IntelDocument? Function(String path) openDoc})`
    - `Future<ApplyOutcome> apply(TextOnlyPlan plan, {required bool preview, required BuildContext? context})`
    - 경로 선택:
      - 바꿀 파일이 하나이고 그 파일이 이 기기가 임대한 열린 문서면 `applyLocalEdits`로 적용한다.
      - 아니면 `edit.apply`로 보낸다. 열린 문서는 `{Version: doc.version}`, 나머지는 미리보기 때 읽은 `fs.read` 해시로 `{Hash}`를 쓴다.
      - 변경 목록은 끝에서 앞 순서로 보낸다.
    - `ApplyOutcome = applied | cancelled | conflicts(List<({String path, String reason})>) | unsupported(String reason)`
  - `EditPreview`(대화 상자, 폭 760):
    - 왼쪽은 파일 목록(체크 상자 기본 켬 · 경로 · 바뀌는 곳 수), 오른쪽은 고른 파일의 바뀌는 곳마다 앞뒤 3줄 문맥과 지운 줄·더한 줄이다(편집기 diff 배경색 토큰 재사용).
    - 버튼은 "적용"(primary-button)과 "취소"다.
    - 파일 읽기가 `fs_forbidden`·`not_found`이면 그 행에 오류 아이콘과 이유를 보이고 "적용"을 끈다.
  - `ConflictsDialog`: "다른 곳에서 바뀐 파일이 있어 아무것도 바꾸지 않았어요" + `path · reason` 목록, 버튼은 "닫기"다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `changes_and_document_changes_both_parse`
  - `resource_operations_rejected`
  - `overlapping_edits_rejected`
  - `current_doc_only_applies_locally_as_one_undo`: `edit.apply` 호출 0회, `applyLocalEdits` 1회
  - `multi_file_calls_edit_apply_with_version_for_open_and_hash_for_others`
  - `changes_sent_in_reverse_order`
  - `conflict_result_shows_list_and_nothing_changed`
  - `unchecked_file_excluded_from_edit_apply`
  - `forbidden_file_in_preview_blocks_apply`
  - `needs_confirmation_forces_preview`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 여러 파일 편집 미리보기와 원자 적용 추가`

---

### Task 12: 이름 바꾸기

**Files:**
- Create: `app/lib/editor/desktop/intel/rename.dart`, `app/test/editor/intel/rename_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 4 `PopupLayer` 슬롯 `rename`, Task 11 `parseWorkspaceEdit`·`EditApplier`.
- Produces:
  - `class RenameFlow { Future<void> start(); }`
  - 흐름:
    1. `prepareRename`을 지원하면 먼저 보낸다. `null`이거나 오류면 "여기서는 이름을 바꿀 수 없어요" 토스트를 띄운다. 결과의 `placeholder`(또는 범위 글자)로 입력칸을 채운다. 지원하지 않으면 캐럿 단어를 쓴다.
    2. 입력칸은 그 단어 사각형 위에 붙는 팝업(폭은 단어 + 120, 최소 200)이다. Enter는 확인, Esc는 취소이고, 빈 이름이나 같은 이름이면 확인을 끈다.
    3. `textDocument/rename`을 보내고 `parseWorkspaceEdit`로 해석한다. `UnsupportedPlan`이면 이유별 문구를 띄운다.
    4. 파일이 2개 이상이면 미리보기를 띄우고, 현재 파일 하나면 바로 적용한다.
    5. 충돌이면 `ConflictsDialog` 뒤 "다시 계산" 버튼이 3단계부터 다시 한다.
  - 임대가 없으면(`editable == false`) 메뉴에서 숨긴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `prepare_null_shows_cannot_rename`
  - `placeholder_prefills_input`
  - `single_file_applies_without_preview`
  - `multi_file_opens_preview`
  - `conflict_offers_recompute_which_requests_rename_again`
  - `resource_op_rename_shows_unsupported_message`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 이름 바꾸기와 여러 파일 미리보기 연결`

---

### Task 13: 코드 액션·빠른 수정과 서버발 편집 요청

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/code_actions.dart`
  - `app/lib/editor/desktop/intel/server_requests.dart`
  - `app/test/editor/intel/code_actions_test.dart`, `app/test/editor/intel/server_requests_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 2 `ServerRequestHandler`·`DiagnosticStore`, Task 4 `PopupLayer` 슬롯 `menu`, Task 11.
- Produces:
  - `class CodeActionsController`:
    - `Future<void> openMenu()`: 캐럿 또는 선택 범위에 `textDocument/codeAction`을 보낸다. `context.diagnostics`는 그 범위와 겹치는 진단이고 `triggerKind`는 1이다.
    - `ValueListenable<bool> bulbVisible`: 캐럿 줄에 진단이 있을 때만 캐럿 이동 300 ms 뒤 조용히 요청해, 결과가 있으면 거터에 전구 표시를 켠다. 진단 없는 줄에서는 요청하지 않는다(내 판단, 요청 수 억제).
  - 메뉴:
    - 순서는 `isPreferred` → `quickfix` → `refactor*` → `source*` → 그 밖이다. 묶음 사이에 구분선을 둔다.
    - `disabled`는 흐리게 보이고 이유를 붙인다.
    - 결과 0개면 "할 수 있는 동작이 없어요"다.
  - 실행:
    - `edit`과 `command`가 둘 다 없고 `codeActionResolve`를 지원하면 먼저 `codeAction/resolve`를 보낸다.
    - `edit`은 Task 11 규칙으로 적용한다(현재 파일 하나면 바로, 아니면 미리보기).
    - 그 뒤 `command`가 있으면 `workspace/executeCommand`를 보낸다. 옛 `Command` 모양 항목은 바로 executeCommand다.
  - `class DesktopServerRequests implements ServerRequestHandler`:
    - `workspace/applyEdit`: 해석 → 적용 규칙(현재 파일 하나면 미리보기 없이) → `{applied: true}` 또는 `{applied: false, failureReason}`(사용자 취소 `"cancelled"`, 충돌 `"conflict: <path>"`, 지원 안 함 `"unsupported: <reason>"`)
    - `window/showMessageRequest`: 토스트에 동작 버튼을 붙여 보이고, 누른 항목(`{title}`)으로 답한다. 닫히거나 토스트 시간이 지나면 `null`로 답한다.
    - 미리보기가 떠 있는 동안 편집기 탭이 닫히거나 연결이 끊기면 대화 상자를 닫고 `applied: false, "cancelled"`로 답한다.
    - 그 밖의 메서드는 Task 2 규칙대로 `null`이다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `menu_orders_preferred_quickfix_refactor_source`
  - `disabled_action_shown_with_reason_not_executable`
  - `resolve_called_when_no_edit_and_no_command`
  - `edit_then_command_executes_in_order`
  - `bulb_requests_only_on_lines_with_diagnostics`
  - `server_apply_edit_single_current_file_applies_and_replies_true`
  - `server_apply_edit_multi_file_preview_cancel_replies_false`
  - `apply_edit_preview_closed_replies_not_applied`: 미리보기 중 탭을 닫으면 `lsp.reply {applied:false, failureReason:'cancelled'}` 1회
  - `show_message_request_replies_selected_action`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 코드 액션 메뉴와 서버발 편집 요청 처리 추가`

---

### Task 14: 문서 심볼(⌘⇧O)과 작업 공간 심볼(⌘T)

**Files:**
- Create: `app/lib/editor/desktop/intel/symbol_picker.dart`, `app/lib/editor/intel/symbols.dart`, `app/test/editor/intel/symbols_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 9 `EditorNavigator`, GUI 계획 5의 팔레트 겉모습(`size.palette` 620, 위 60, 행 32, `surface.popover`)과 `score`.
- Produces:
  - `List<SymbolEntry> flattenDocumentSymbols(Object? result)`
    - `DocumentSymbol[]`(계층, `container` = 부모 이름 경로)과 `SymbolInformation[]`를 받는다.
    - `SymbolEntry { name, kind (LSP SymbolKind int), container, LspLocation location }`
  - `SymbolPicker`:
    - 모드 `document`(⌘⇧O): 한 번 받아 앱에서 퍼지로 거른다. 빈 입력이면 문서 순서다.
    - 모드 `workspace`(⌘T): 입력 150 ms 디바운스로 `workspace/symbol {query}`를 보내고 세대 번호로 늦은 응답을 버린다. 결과는 200개까지다. `WorkspaceSymbol`에 `range`가 없으면 `workspaceSymbol/resolve`는 쓰지 않고 파일 처음으로 연다(내 판단).
    - 행은 종류 글자 · 이름(일치 글자 accent) · container(muted) · 파일 이름이다. Enter로 열고 Esc로 닫으면 연 곳으로 포커스가 돌아간다.
  - 작업 공간 심볼은 경로로 서버를 고르므로 열린 편집기 문서가 필요하다. 없으면 "파일을 하나 열면 심볼을 찾을 수 있어요"를 보이고 입력을 끈다(메모 6).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `flatten_hierarchical_symbols_with_container_path`
  - `symbol_information_array_parses`
  - `document_mode_filters_locally_without_new_request`
  - `workspace_mode_debounces_150ms_and_drops_stale`
  - `workspace_mode_without_open_document_shows_hint`
  - `escape_returns_focus_to_editor`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 문서·작업 공간 심볼 이동 추가`

---

### Task 15: 서식, 인레이 힌트, 의미 강조 요청

**Files:**
- Create:
  - `app/lib/editor/intel/formatting.dart`
  - `app/lib/editor/intel/inlay_hints.dart`
  - `app/lib/editor/desktop/intel/inlay_painter.dart`
  - `app/lib/editor/intel/semantic_controller.dart`
  - `app/test/editor/intel/formatting_test.dart`, `app/test/editor/intel/inlay_hints_test.dart`, `app/test/editor/intel/semantic_controller_test.dart`

**Interfaces:**
- Consumes: Task 1, Task 3 `decodeSemanticTokens`·`applySemanticDelta`·`buildLineSpan`, Task 4 `EditorGeometry.visibleLines`·`lineEndX`, Task 11 적용 규칙.
- Produces:
  - `Future<void> formatDocument(IntelDocument doc, LspClient c, CapabilityRegistry caps)`:
    - 선택이 있고 `rangeFormatting`을 지원하면 그 범위만, 아니면 전체 `formatting`을 보낸다.
    - `options`는 `{tabSize, insertSpaces}`다. 값은 계획 4의 `.editorconfig` 결과를 쓰고, 없으면 4와 `true`다.
    - 결과는 `applyLocalEdits` 한 번이다. 응답 전에 문서 버전이 바뀌었으면 버리고 "서식 중에 문서가 바뀌어 취소했어요"를 띄운다.
    - 저장할 때 서식은 하지 않는다(내 판단, 에이전트 변경과 충돌 줄이기).
  - `class InlayHintsController`:
    - 보이는 줄 ± 20줄을 범위로, 스크롤·변경 300 ms 뒤 `textDocument/inlayHint`를 보낸다. 문서별 결과는 줄 번호 키로 둔다.
    - 켜고 끄기는 앱 로컬 설정이고 기본은 켬이다.
  - `InlayPainter`: re_editor 본문에 가짜 글자를 끼우지 않고, 각 줄의 힌트 label을 **줄 끝 뒤**(`lineEndX + 16`)에 `text.muted` 기울임 없이 `  `로 이어 그린다(내 판단: 줄 안에 끼우면 문단 offset과 캐럿 계산이 깨지므로, 줄 안 표시는 re_editor 패치가 필요한 다음 단계로 둔다).
  - `class SemanticTokensController`:
    - 열 때 `semanticTokens/full`을 보낸다. 변경 500 ms 뒤 `full/delta`(지원 시, `previousResultId`)를, 아니면 `full`을 보낸다.
    - 변경 즉시 바뀐 줄의 의미 스팬을 지우고 아래 줄을 옮겨, 오래된 색이 엉뚱한 글자에 남지 않게 한다.
    - 결과를 Task 3 `semantic` 인자로 넘긴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `range_formatting_used_for_selection_when_supported`
  - `format_result_applied_as_one_local_edit`
  - `format_dropped_when_version_changed`
  - `inlay_requests_visible_range_plus_20_lines_debounced`
  - `inlay_labels_joined_per_line_from_label_parts`: `InlayHintLabelPart[]`도 이어 붙인다.
  - `semantic_full_then_delta_with_previous_result_id`
  - `semantic_spans_on_edited_line_cleared_immediately`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 서식·인레이 힌트·의미 강조 연결`

---

### Task 16: 언어 서버 상태줄과 설치 안내

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/lsp_status_bar.dart`
  - `app/lib/editor/intel/lsp_status_model.dart`
  - `app/test/editor/intel/lsp_status_test.dart`
- Modify: 계획 4의 편집기 탭 위젯(아래쪽에 상태줄 자리)

**Interfaces:**
- Consumes: Task 1 `LspClient.status/stop`·`CapabilityRegistry.updateFrom`·`installHint`·`LspNotInstalled`, Task 2 progress 콜백·`DiagnosticStore.counts`.
- Produces:
  - `class LspStatusModel extends ChangeNotifier`:
    - `void setVisible(bool anyEditorVisible)`: 보일 때만 5초마다 `lsp.status`를 부르고, 안 보이면 멈춘다.
    - `List<LspServerStatus> servers`, `Map<String, String> notInstalled`(lang → 안내 명령), `Map<String, String> progress`(`lang|root` → 진행 문구)
    - `Future<void> stop(LspServerStatus s)`: `lsp.stop` 뒤 즉시 새로 고친다.
    - `void reportNotInstalled(String lang, String? install)`: 어느 기능이든 `LspNotInstalled`를 만나면 부른다.
  - 상태줄(높이 24, `surface.chrome`, 위 경계 `border.default`). 왼쪽부터:
    - `✕ 3  △ 2`(현재 파일 진단 수, 누르면 "문제" 보기)
    - `줄:열`
    - 현재 문서 언어의 서버: `rust-analyzer · 412 MB · 실행 중` + "끄기" icon-button
      - 이름은 언어별 기본 서버 이름이고, 메모리는 `footprintBytes`를 MB(10⁶, 정수)로 보인다.
      - `state`는 `starting`→"켜는 중", `running`→"실행 중", `stopping`→"끄는 중"이고 그 밖은 원문 그대로다(메모 4).
    - 진행 중이면 그 문구(예: "indexing 42%")
    - 인레이 힌트 토글
  - 서버 항목을 누르면 모든 서버 목록 팝업을 연다(언어 · 루트 이름 · 메모리 · 상태 · 끄기).
  - 설치 안내: 현재 문서 언어가 `notInstalled`에 있으면 편집기 위쪽 띠를 띄운다.
    - 문구: "rust-analyzer가 설치돼 있지 않아 코드 분석을 쓸 수 없어요"
    - 명령 글자와 "복사" 버튼, "닫기"를 둔다. 닫으면 그 언어는 앱을 다시 켤 때까지 띠를 띄우지 않는다.
    - 이때 언어 서버 메뉴 항목은 모두 숨긴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `polls_every_5s_only_while_visible`(가짜 시계)
  - `memory_shown_in_mb_and_state_localized`
  - `stop_calls_lsp_stop_then_refreshes`
  - `not_installed_shows_banner_with_install_command_and_copy`
  - `banner_dismissed_stays_hidden_for_lang`
  - `diagnostic_counts_click_opens_problems_view`
  - `status_updates_capability_registry`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 언어 서버 상태줄과 설치 안내 추가`

---

### Task 17: 저장소 전체 검색·바꾸기

**Files:**
- Create:
  - `app/lib/editor/search/search_model.dart`
  - `app/lib/editor/search/replace_planner.dart`
  - `app/lib/editor/desktop/search_view.dart`
  - `app/test/editor/search/search_model_test.dart`, `app/test/editor/search/replace_planner_test.dart`, `app/test/editor/search/search_view_test.dart`
- Modify: `app/lib/desktop/side_panel.dart`(보기 "검색")

**Interfaces:**
- Consumes: 계약 2 `search.text { key, root, query, regex, case, word, include, exclude } → { id }`, `search.cancel { id }`, 이벤트 `{type:'searchhits', id, hits:[{path,line,character,preview}], done, truncated}`, `fs.read`, Task 11 `EditApplier`·`EditPreview`.
- Produces:
  - `class SearchQuery { String text; bool regex, caseSensitive, word; List<String> include, exclude; }`
    - include·exclude 입력칸은 쉼표로 나눈 glob이다.
  - `class SearchModel extends ChangeNotifier`:
    - `void update(SearchQuery q)`: 300 ms 디바운스. 앞 검색이 진행 중이면 `search.cancel`을 보낸 뒤 시작한다.
    - `void cancel()`
    - `Map<String, List<SearchHit>> byFile`(도착 순서 유지), `bool running`, `bool truncated`, `String? error`
    - 다른 `id`의 이벤트는 버린다. 패널을 닫거나 space를 바꾸면 `cancel()`이다.
    - `search_too_many`면 `truncated`, 정규식 오류는 `error`에 "정규식을 해석하지 못했어요"를 넣는다.
  - `replace_planner.dart`: `Future<ReplacePlan> planReplace({required SearchQuery q, required String replacement, required Map<String, List<SearchHit>> hits, required Future<({String text, String hash})> Function(String path) read})`
    - 파일마다 읽은 글자에 Dart `RegExp`(regex 아니면 `RegExp.escape`, word면 `\b…\b`, case 아니면 `caseSensitive:false`, `unicode:true`)로 일치를 다시 찾는다.
    - 일치 시작 `(line, character)` 집합이 그 파일의 hit 집합과 다르면 그 파일을 `skipped(path, "changed_since_search")`로 뺀다.
    - 정규식이면 바꿀 글자의 `$n`·`${name}`을 그룹으로 펼친다. `$$`는 `$`다.
    - Dart `RegExp`가 패턴을 못 읽으면 `ReplacePlan.unsupported`(메모 5)
    - 결과: `TextOnlyPlan` + 각 파일 hash + `skipped` 목록
  - `SearchView`:
    - 입력: 검색어, 바꿀 글자(펼침 토글), 토글 3개(`.*`, `Aa`, `ab`), 포함·제외
    - 결과는 파일별 트리(경로 · 개수)이고, 행은 `줄` · 미리보기다. 일치 글자 accent 칠하기도 Dart 일치로 한다.
    - 진행 중이면 "찾는 중… N개"와 "멈추기"를 보인다.
    - 잘렸으면 "결과가 1만 개를 넘어 앞부분만 보여요"를 보인다.
    - 행을 누르면 그 위치로 연다(Task 9 `EditorNavigator`).
    - "모두 바꾸기"는 `planReplace` → 미리보기(빠진 파일은 경고 행으로) → `edit.apply`다. 파일 행의 "이 파일 바꾸기"는 그 파일만이다.
  - ⌘⇧F로 열고, 편집기 선택이 있으면 검색어를 채운다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `typing_debounced_300ms_and_previous_search_cancelled`
  - `hits_from_other_id_ignored`
  - `hits_grouped_by_file_in_arrival_order`
  - `truncated_shows_cap_message`
  - `closing_panel_cancels_running_search`
  - `literal_query_escaped_and_word_boundary`
  - `regex_group_replacement_expands`: `(\w+)_id` → `${1}Id`
  - `file_changed_since_search_is_excluded`: hit은 3:4인데 읽은 글자의 일치가 4:4이면 그 파일이 `skipped`이고 편집에 없다.
  - `edit_apply_uses_hash_from_read`
  - `unsupported_dart_regex_disables_replace`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 저장소 전체 검색·바꾸기 화면 추가`

---

### Task 18: 빠른 열기 ⌘P

**Files:**
- Create: `app/lib/editor/desktop/quick_open.dart`, `app/lib/editor/search/path_fuzzy.dart`, `app/test/editor/search/quick_open_test.dart`

**Interfaces:**
- Consumes: 계약 2 `search.files { root } → { paths, truncated }`, GUI 계획 5 `score`, Task 9 `EditorNavigator`.
- Produces:
  - `int? scorePath(String query, String relPath)`
    - 파일 이름 부분이 맞으면 `score(query, basename) * 2`를 쓴다.
    - 아니면 `score(query, relPath)`이고, `/` 바로 뒤 글자 일치에 가산점을 준다.
    - 질의에 `/`가 있으면 경로 전체로만 본다.
  - `({String query, int? line, int? column}) parseQuickOpenInput(String s)`: `foo.rs:42`, `foo.rs:42:7`
  - `class QuickOpenModel`:
    - 루트(현재 space 경로)별 경로 목록을 30초 동안 하나만 기억한다. 열 때 기억이 30초를 넘었으면 기억한 목록을 바로 보이고 새로 받아 바꾼다.
    - 최근 연 파일은 20개까지 앱 로컬에 두고, 빈 입력에서 먼저 보인다.
    - 결과는 50개다.
    - `truncated`면 목록 끝에 "파일이 많아 일부만 찾았어요"를 붙인다.
  - `QuickOpen`: 팔레트 겉모습(620, 위 60, 행 32)이다. 행은 파일 이름(일치 accent) · 상위 경로(muted)이고, Enter로 열고 줄이 있으면 그 줄로 간다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `basename_match_ranks_above_path_match`
  - `segment_start_bonus`: `ecd` → `editor/core/doc.rs`가 `bedcode.rs`보다 위
  - `path_with_line_and_column_parsed`
  - `cache_reused_within_30s_and_refreshed_after`
  - `recent_files_first_on_empty_query`
  - `truncated_hint_shown`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 빠른 열기 추가`

---

### Task 19: 테스트·`main` 옆 ▶ 실행

**Files:**
- Create:
  - `app/lib/editor/run/run_targets_model.dart`
  - `app/lib/editor/run/run_launcher.dart`
  - `app/lib/editor/desktop/run_gutter.dart`
  - `app/test/editor/run/run_test.dart`
- Modify: 계획 4의 거터 `indicatorBuilder`(▶ 열)

**Interfaces:**
- Consumes:
  - 계약 4 `run_targets(lang, text) -> Vec<RunTarget { line, kind, name, command }>`(frb)
  - 기존 RPC `run { argv, cwd, env, label, cols, rows } → { id }`(`crates/krill-protocol/src/api.rs` `RunParams`)
  - `LayoutEditor.apply(addTab(spaceId, term: id, title: …))`(`app/lib/model/layout_editor.dart`)
  - 현재 space(`Space.id`, `Space.path`)
- Produces:
  - `class RunTargetsModel`:
    - 열 때와 마지막 변경 500 ms 뒤 `run_targets`를 부른다. 읽기 전용 큰 문서(5만 줄 초과)에서는 부르지 않는다.
    - `Map<int, List<RunTarget>> byLine`
  - `Future<int> launchRunTarget({required RunTarget t, required Space space, required JsonRpc call, required LayoutEditor layout})`:
    - `run` 인자:
      - `argv: ['/bin/sh', '-c', '${t.command}; exec "\${SHELL:-/bin/sh}" -l']`: 명령이 끝나도 결과를 읽을 수 있게 셸로 남긴다(내 판단).
      - `cwd: space.path`(메모 7), `env: []`, `label: '▶ ${t.name}'`, `cols: 120`, `rows: 32`(붙을 때 페인이 다시 맞춘다)
    - 그 뒤 `addTab(space.id, term: id, title: '▶ ${t.name}')`로 탭을 열고 그 탭을 활성으로 만든다.
    - `LayoutConflict`면 터미널은 그대로 두고 "탭을 열지 못했어요. 이동…에서 찾을 수 있어요" 토스트를 띄운다.
  - 거터 ▶:
    - 줄에 대상이 하나면 누르는 즉시 실행하고, 둘 이상이면 이름 메뉴를 연다.
    - `kind == test`면 "테스트 실행: name", `main`이면 "실행: name"을 툴팁으로 보인다.
    - `command`가 빈 문자열이면(C처럼 설정 명령이 없음) ▶를 흐리게 두고 "config.toml [editor.run.c]에 명령을 적으면 실행할 수 있어요"를 툴팁으로 보인다.
  - 읽기 전용이어도 ▶는 보인다(실행은 문서를 바꾸지 않음).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `targets_recomputed_500ms_after_change`
  - `launch_calls_run_with_shell_wrapped_command_and_space_cwd`: argv·cwd·label이 위 값과 같다.
  - `launch_adds_tab_with_term_and_title`
  - `layout_conflict_keeps_terminal_and_shows_toast`
  - `two_targets_on_line_open_menu`
  - `empty_command_disabled_with_config_hint`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 손 확인** — 이 저장소(Rust)에서 `#[test]` 옆 ▶ → 새 탭에서 `cargo test … -- --exact`가 돌고 끝난 뒤 셸이 남는지 본다.
- [ ] **Step 6: 커밋** — `feat(app): 테스트·main 옆 실행 버튼 추가`

---

### Task 20: 단축키·팔레트 명령·문맥 메뉴와 언어별 손 확인

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/editor_shortcuts.dart`
  - `app/lib/editor/desktop/intel/intel_commands.dart`
  - `app/lib/editor/desktop/intel/context_menu.dart`
  - `app/test/editor/intel/shortcuts_test.dart`
  - `app/tool/editor_servers.sh`(언어 서버 설치 여부 출력)
- Modify: `app/lib/desktop/palette.dart`(명령 공급자 등록), 계획 4 편집기 위젯(Shortcuts·오른쪽 클릭)

**Interfaces:**
- Consumes: Task 5–19의 동작, Task 1 `CapabilityRegistry.supports`.
- Produces:
  - `List<IntelCommand> intelCommands(IntelContext ctx)`: `IntelCommand { String id; String label; SingleActivator? key; LspFeature? needs; bool needsEditable; VoidCallback run; }`
    - `needs`를 지원하지 않거나, `needsEditable`인데 임대가 없거나, 서버가 설치돼 있지 않으면 목록에서 뺀다.
    - 같은 목록이 단축키, 팔레트 "편집기" 묶음, 오른쪽 클릭 메뉴를 만든다.
  - 키표(편집기 포커스에서만, macOS. Windows는 ⌘ → Ctrl, 내 판단: IntelliJ macOS 키를 따르되 spec이 정한 ⌘P·⌘⇧O·⌘T는 그대로):

    | 동작 | 키 |
    | --- | --- |
    | 자동 완성 열기 | ⌃Space, ⌘I(⌃Space를 OS 입력 전환이 가져가는 경우) |
    | 시그니처 도움말 | ⌥⌘P(IntelliJ의 ⌘P는 빠른 열기에 씀) |
    | 설명 보기(캐럿) | ⌘J |
    | 정의로 | ⌘B, ⌘-클릭 |
    | 구현으로 | ⌥⌘B |
    | 타입 정의로 | ⇧⌘B |
    | 사용처 | ⌥F7 |
    | 이름 바꾸기 | ⇧F6 |
    | 코드 액션 | ⌥Enter |
    | 서식 | ⌥⌘L |
    | 문서 심볼 | ⌘⇧O |
    | 작업 공간 심볼 | ⌘T |
    | 호출 계층 | ⌃⌥H |
    | 타입 계층 | ⌃H |
    | 빠른 열기 | ⌘P |
    | 전체 검색 | ⌘⇧F |
    | 다음·이전 문제 | F2 / ⇧F2 |

  - 터미널 페인에 포커스가 있으면 위 키는 모두 터미널로 간다(`shortcuts_test`가 지킨다).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `unsupported_feature_hidden_from_palette_menu_and_shortcut`: `rename` 미지원 → ⇧F6 무반응, 팔레트·메뉴에 없음
  - `editable_required_commands_hidden_when_read_only`
  - `not_installed_hides_all_lsp_commands_but_keeps_search_and_quick_open`
  - `shortcuts_only_when_editor_focused_terminal_gets_keys`
  - `palette_lists_editor_group_commands_with_key_hints`
  - `f2_moves_to_next_problem_wrapping`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter analyze && flutter test`)
- [ ] **Step 5: `app/tool/editor_servers.sh` 작성** — 열 개 언어의 서버 명령(`rust-analyzer`, `vtsls`|`typescript-language-server`, `dart`, `jdtls`, `kotlin-lsp`, `Microsoft.CodeAnalysis.LanguageServer`|`csharp-ls`, `clangd`, `basedpyright-langserver`|`pyright-langserver`, `gopls`)이 PATH에 있는지 `lang ok|missing` 줄로 출력한다.
- [ ] **Step 6: 언어별 손 확인** — 아래 표의 언어 중 `editor_servers.sh`가 `ok`인 것만 한다. 빠진 언어는 설치 안내 띠가 뜨는지만 본다. 결과(언어 × 항목 통과·실패·건너뜀)를 보고에 넣는다.
  - 공통 항목 12개(각 언어 예제에서):
    1. 완성 팝업과 문서 칸
    2. 시그니처 도움말
    3. hover
    4. 일부러 만든 타입 오류의 밑줄·거터·문제 목록
    5. 정의 이동
    6. 사용처 2곳 이상
    7. 두 파일에 걸친 이름 바꾸기 미리보기와 적용
    8. 빠른 수정 1개(예: import 추가)
    9. ⌘⇧O / ⌘T
    10. 서식
    11. 인레이 힌트(지원 서버만)
    12. ▶ 실행
  - 계층·의미 강조는 지원 서버에서만 본다.

    | 언어 | 예제 만들기 | ▶ 대상 |
    | --- | --- | --- |
    | Rust | `cargo new krill-smoke` + `#[test]` 하나 | `cargo test` 템플릿 |
    | TypeScript | `npm init -y && npm i -D typescript vitest` | `npx vitest -t` |
    | JavaScript | 같은 폴더 `.js` + jest 또는 vitest | `npx vitest -t` |
    | Dart | `dart create smoke` | `dart test --plain-name` |
    | Java | Gradle `init --type java-application` | `./gradlew test --tests` |
    | Kotlin | Gradle `init --type kotlin-application` | `./gradlew test --tests` |
    | C# | `dotnet new xunit` | `dotnet test --filter` |
    | C | `main.c` + `compile_commands.json` | 설정 명령(없으면 흐린 ▶ 확인) |
    | Python | `pytest` 파일 하나 | `pytest <file>::<name>` |
    | Go | `go mod init smoke` + `_test.go` | `go test -run` |

  - 추가로 한 번씩 확인한다:
    - 언어 서버 3개를 켠 뒤 4번째 언어 파일을 열면 상태줄에서 가장 오래된 서버가 사라진다.
    - 상태줄 "끄기"로 서버가 꺼진다.
    - 편집기 탭을 모두 닫으면 상태줄 폴링이 멈춘다(앱 로그로 확인).
- [ ] **Step 7: 커밋** — `feat(app): 편집기 코드 분석 단축키·팔레트 명령과 언어별 확인 도구 추가`

---

## 개요 계약에 대한 메모

계약은 바꾸지 않았다. 아래는 이 계획이 임시 처리로 넘어간 빈틈이다. 개요를 고칠 때 함께 정해 주면 임시 처리를 걷어낸다.

1. **서버 capability가 앱에 오지 않는다.** `lsp.status`에 capability가 없다. "지원하지 않는 기능 숨기기"와 의미 토큰 해석(legend 필요)이 막힌다.
   - 제안: `lsp.status` 서버 항목에 `capabilities: Value`(서버 `initialize` 결과의 `capabilities` 원문)를 더한다.
   - 임시 처리(Task 1): 있으면 읽고, 없으면 `-32601`을 만날 때까지 지원으로 본다. 의미 강조는 끈다.
2. **진행 중인 `lsp.request`를 취소할 방법이 없다.** 앱은 데몬이 바꾼 요청 id를 모르므로 `$/cancelRequest`를 보낼 수 없다.
   - 제안: `lsp.request`에 앱이 정한 `client_id`를 받고 `lsp.cancel { client_id }`를 더한다.
   - 임시 처리(Task 5·7·14): 늦은 응답을 버리기만 한다.
3. **계약 4의 `lsp` 모듈(요청 조립·진단 저장)에 frb API가 정해지지 않았다.** 이 계획은 LSP JSON 조립·해석을 Dart에서 한다. 계획 3이 같은 일을 Rust로 만들면 중복이므로, 모바일(계획 7)이 쓸 진단 해석만 남기거나 이 계획을 Rust 쪽으로 옮길지 정해야 한다.
4. **`lsp.status`의 `state` 값과 서버 이름이 고정되지 않았다.**
   - 이 계획은 `starting|running|stopping`을 가정하고, 모르는 값은 원문으로 보인다.
   - 서버 이름(rust-analyzer 등)이 없어 언어별 기본 이름을 앱이 붙인다. 사용자 설정 명령을 쓰면 이름이 틀린다. `server: String` 필드를 제안한다.
5. **`SearchHits`에 일치 끝 위치가 없다.** 바꾸기는 Dart `RegExp`로 다시 찾는다. Rust `regex`와 Dart `RegExp` 문법이 달라(예: 앞보기는 Dart만 지원), 둘이 다르게 일치할 수 있다.
   - 제안: hit에 `end_character`를 더하거나 데몬 쪽 `search.replace`를 둔다.
   - 임시 처리(Task 17): 다시 찾은 일치가 hit 집합과 다르면 그 파일을 뺀다.
6. **작업 공간 요청의 서버 선택이 `path`에만 기댄다.** `workspace/symbol`은 문서가 없어도 쓰는 기능인데, `lsp.request`가 `path`로만 서버를 고른다. 편집기를 열지 않으면 ⌘T를 쓸 수 없다. `{lang, root}`로도 고를 수 있게 하는 것을 제안한다.
7. **`RunTarget`에 작업 폴더가 없다.** `cargo test`·`go test ./pkg`·`./gradlew`는 크레이트·모듈·Gradle 루트에서 돌아야 한다. 이 계획은 space 경로를 쓴다. 하위 폴더 프로젝트에서는 틀린다. `RunTarget { cwd: Option<String> }`(가장 가까운 `Cargo.toml`·`go.mod`·`build.gradle*`·`package.json`·`pubspec.yaml`·`*.csproj` 폴더)을 제안한다. 다만 `run_targets(lang, text)`는 경로를 받지 않아 계획 3만으로는 계산할 수 없다(`path` 인자도 필요).
8. **변경 요청의 `key: RequestKey` 모양이 앱 호출자에게 맞지 않는다.** 지금 `RequestKey`(`krill-protocol/src/orch.rs`)는 `caller.terminal`을 요구한다. 앱에는 터미널이 없다. 이 계획은 `RequestKeyFactory`를 주입받아 계획 1·4가 정한 모양을 그대로 쓴다. 개요에 앱용 키 모양을 적어 주면 좋다.
9. **오류 코드 번호가 없다.** 계약은 `lsp_not_installed` 같은 이름만 정했다. 앱 `RpcFailure`는 정수 코드다. 이 계획은 `message`가 오류 이름으로 시작한다고 보고 가린다. `lsp_not_installed`에 설치 안내 명령을 담는 `data.install`도 제안한다(spec §3 "설치 명령을 안내").
10. **이벤트 태그 이름:** 기존 `api::Event`는 `#[serde(tag = "type", rename_all = "lowercase")]`라 `SearchHits`가 `"searchhits"`로 나간다. 이 계획은 그 값을 쓴다. 계획 1이 다르게 정하면 `editor_events.dart` 한 곳만 고친다.
11. **`workspace/applyEdit`의 파일 만들기·이름 바꾸기·지우기:** `edit.apply`는 텍스트 변경만 받는다. 그래서 Rust·Java의 "파일로 옮기기" 같은 리팩터링과 파일 이름까지 바꾸는 rename은 거절된다(Task 11 `UnsupportedPlan`). IntelliJ급 범위에 넣으려면 `edit.apply`에 리소스 작업을 더해야 한다.
12. **계획 4와 맞물리는 지점의 이름이 고정되지 않았다.** 계약 5는 `EditorDocument` 필드만 정했다. 이 계획이 넓혀 쓰는 연결점의 이름은 정하지 않았다.
    - `spanBuilder` 합성 지점
    - 거터 `indicatorBuilder`
    - 위치↔좌표 API
    - 로컬 편집 적용(되돌리기 단위)
    - 파일 열기 함수
    - `MachineState` 원시 이벤트 스트림

    이 계획은 `IntelDocument`·`EditorGeometry`·`EditorNavigator` 어댑터로 감싸 의존을 한 파일씩으로 줄였다. 실행 전에 계획 4의 실제 이름을 확인해 어댑터만 맞춘다.
