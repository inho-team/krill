# krill 편집기 계획 5 — 데스크톱 코드 분석 화면·검색·실행 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데스크톱 편집기 탭에 언어 서버 화면(완성·시그니처·hover·진단·이동·사용처·이름 바꾸기·코드 액션·심볼·계층·서식·인레이 힌트·의미 강조), 여러 파일 편집 미리보기(파일 만들기·이름 바꾸기·지우기 포함), 언어 서버 상태줄, 저장소 전체 검색·바꾸기, 빠른 열기(⌘P), 테스트·`main` 옆 ▶ 실행을 붙인다.

**Architecture:**
- **경계:** 데몬과는 계약 2의 `lsp.request`·`lsp.cancel`·`lsp.reply`·`lsp.status`·`lsp.stop`과 `Lsp` 이벤트(태그 `"lsp"`)로만 이야기한다. **LSP JSON은 Dart에서 조립하거나 해석하지 않는다.** params는 계획 3 Task 13 표의 `*Params` 함수로 만들고, 응답은 `lsp.request` 응답 전체(`{"result": …}`)를 `parse*` 함수에 넘긴다. 진단 저장은 계획 3의 Rust `Diagnostics`가 하고, 이 계획은 그것을 감싸 화면에 알리는 Dart 래퍼 `app/lib/editor/diagnostics.dart`를 만든다(계획 7이 재사용). 설계 §1 "LSP 메시지 조립·해석, 진단·심볼 캐시는 `krill-editor`"를 따른다.
- **브리지 한 곳:** frb 생성물(`app/lib/src/rust/api/editor.dart`, `…/editor/lsp.dart`)은 `app/lib/editor/intel/intel_bridge.dart`의 `RustIntelBridge`만 import한다. 나머지 코드는 `IntelBridge` 인터페이스를 쓰고, 테스트는 frb 구조체를 직접 만들어 돌려주는 가짜로 돈다(Rust 라이브러리 없이 `flutter test`가 돈다).
- **여러 파일 편집:** `WorkspaceEdit` 원문 → `workspaceEditNeedsBase` → 기준 채우기(이 앱에 열린 문서면 `Base.version(문서 버전)`, 아니면 `fs.read`의 `hash`로 `Base.hash`) → `workspaceEditToSteps` → `edit.apply { key, steps }`. 단계는 `Text`·`Create`·`Rename`·`Delete`이고 하나라도 기준이 안 맞으면 데몬이 아무것도 적용하지 않는다(계약 2). 현재 문서 하나의 `Text` 단계만 있고 이 기기가 임대를 가졌으면 편집기에 한 번의 되돌리기 단위로 바로 적용한다.
- **취소:** 모든 LSP 요청은 앱이 정한 `request_id`를 싣는다. 뒤 요청이 앞 요청을 대신하면(완성·hover·심볼·서식 등) 앞 요청에 `lsp.cancel { request_id }`를 보내고, `lsp_cancelled`로 끝난 응답은 조용히 버린다. 취소와 응답이 엇갈릴 수 있어 세대 번호 검사는 그대로 둔다.
- **계획 4와 맞물리는 곳(계획 4 "다른 계획에 내는 이름" 표 그대로):** 강조 합성은 `editorSpanBuilder(extra:)`에 `List<RangeStyle>`을 낸다. 거터는 `GutterModel.columns`에 `GutterColumn`을 더한다. 좌표는 `EditorView.editorKey`로 닿는 P6 `positionAt`·`caretRect`·`rangeRects`·`visibleLines`·`visibleLinesListenable`(화면 줄, `docLineOf`/`displayLineOf`로 변환)을 쓴다. 파일 열기는 `openEditor`, 이벤트는 `MachineState.rawEvents`, 편집 미리보기 diff는 `lineDiff`, 요청 키는 `EditorDocument.requestKey()`다. 이 계획은 `MachineState`를 고치지 않는다.
- **얇은 어댑터:** `IntelDocument`(문서), `EditorGeometry`(좌표), `EditorNavigator`(열기) 세 어댑터가 계획 4 이름을 한 파일씩에 가둔다. 테스트는 어댑터 가짜로 돈다.
- **비동기 팝업:** re_editor의 완성 API는 동기라 쓰지 않는다(시험 RESULTS §4a). 캐럿 좌표에 직접 Overlay를 띄우고, 팝업 위치는 편집기 영역 기준으로 화면 안에 둔다.

**Tech Stack:** Flutter stable 3.50.x / Dart 3.14.x, `app/third_party/re_editor/`(계획 4 고정 사본), flutter_rust_bridge 2.13.0(계획 3 `krill-bridge`의 `api/editor.rs`·`api/editor/lsp.rs`), 새 pub 패키지 없음. Task 1만 `crates/krill-bridge`의 Rust 한 함수를 고친다.

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) — §1 구성 요소, §3 "IntelliJ급 기능과 LSP" 표와 다중화·여러 파일 수정 규칙, §4 열기·검색·테스트·실행, 목표 2·3. 계약은 [개요](2026-12-09-krill-editor-0-overview.md)의 계약 1·2·4·5. 이름은 [계획 3](2026-12-09-krill-editor-3-core-crate.md) Task 12·13 끝 이름 표와 Task 14, [계획 4](2026-12-09-krill-editor-4-desktop-editor.md) "다른 계획에 내는 이름" 표, [계획 2](2026-12-09-krill-editor-2-lsp.md) Task 1·8·10, [계획 1](2026-12-09-krill-editor-1-daemon-files.md) Task 1. 시각 기준 [DESIGN.md](../../../DESIGN.md). 시험 근거는 브랜치 `spike/editor-re-editor`의 `spikes/flutter-editor/RESULTS.md` §4.

## Global Constraints

- **선행:** 계획 1·2·3(Task 12–14 포함)·4가 합쳐진 뒤 시작한다. GUI 계획 5의 Task 6(`app/lib/desktop/fuzzy.dart`, `palette.dart`)과 Task 7(`app/lib/desktop/side_panel.dart`, `toasts.dart`)을 재사용한다.
- **상한(개요 공통 제약 그대로):** 검색 결과 1만 개, 언어 서버 동시 3개, 유휴 10분, 열린 문서 200개, 편집 상한 5만 줄 또는 5 MB(넘으면 읽기 전용).
- **메모리:** 편집기 탭이 하나도 보이지 않으면 이 계획의 타이머·조회·캐시는 모두 멈추거나 비운다. 캐시는 열린 문서 단위(의미 토큰·인레이 힌트·▶ 위치), 언어별 capabilities와 legend, 빠른 열기 경로 목록 1개(루트 하나, 30초)뿐이다. 진단은 Rust `Diagnostics`의 상한(파일당 1,000개, 파일 2,000개, 전체 2만 개)을 따른다.
- **LSP JSON 금지:** `lsp.request`의 `params`는 `IntelBridge.*Params`가 만든 문자열을 `jsonDecode`해 싣는다. resolve 계열(`completionItem/resolve`, `codeAction/resolve`)의 params는 해석 결과의 `rawJson` 그대로다(계획 3 Task 8). 응답은 `jsonEncode(응답 객체)`(= `{"result": …}`)를 `parse*`에 넘긴다. Dart가 직접 읽는 LSP JSON은 두 가지뿐이다: capabilities의 제공자 플래그·트리거 문자(계획 3에 해석 함수가 없음, Task 2)와 `Lsp` 이벤트의 `method`·`params.kind`(진행률 끝 판별, Task 3).
- **언어 id:** `rust|typescript|javascript|dart|java|kotlin|csharp|c|python|go` 열 개만 쓴다. 경로 → 언어는 `IntelBridge.langOf`(계약 4)다. `javascript` 문서의 서버는 `lang: "typescript"`로 `lsp.status`에 나온다(계약 2).
- **위치:** 프로토콜 위치는 계획 4 `Pos`·`DocRange`(문서 줄, UTF-16)다. frb `Position`·`Range`·`Change`와는 `intel_bridge.dart`의 변환 함수로만 바꾼다. re_editor 줄은 화면 줄이므로 `EditorDocument.docLineOf`/`displayLineOf`를 거친다(계약 1). 서로게이트 쌍 가운데를 가리키는 위치는 쌍 앞으로 내린다(계약 1).
- **요청 키:** 변경 요청의 `key`와 LSP `request_id`는 모두 `EditorDocument.requestKey()`가 만든 `EditKey`에서 나온다(Task 2가 생성 코드를 같은 파일의 최상위 함수로 옮겨 문서 없이도 부를 수 있게 한다. 생성은 여전히 한 곳).
- **시각:** DESIGN.md 토큰만 쓴다. 팝업·메뉴 바탕 `color.surface.popover`, 경계 `color.border.default`, 행 `size.row.menu`(32, 팔레트형 선택 창) 또는 24(편집기 안 완성 목록, 데스크톱 포인터 최소 24). 오류는 `color.feedback.error` + ✕ 원 아이콘, 경고는 `color.feedback.warning` + 삼각형 아이콘, 색만으로 구분하지 않는다. 문법·의미 색은 `KrillEditorColors.syntax[kind]`(계획 4 Task 1). `color.status.*`와 `brand.coral`은 쓰지 않는다. 애니메이션 없음.
- **단축키:** 편집기에 포커스가 있을 때만 받는다. 터미널 포커스에서는 지금처럼 ⌘⇧P만 앱이 받는다(DESIGN.md "앱 단축키는 하나"). 모든 동작은 명령 팔레트 명령으로도 닿는다. 키 표는 Task 21.
- **문구:** 한국어는 ~해요체, 탓하지 않고 다음 행동을 말한다. 새 키는 `app/lib/l10n/app_ko.arb`·`app_en.arb`에 `editor_` 접두어로 같이 넣는다(`ko_and_en_have_same_keys`가 지킨다).
- **서버가 지원하지 않는 기능은 숨긴다:** 메뉴·팔레트·거터·단축키 모두 `CapabilityRegistry.supports`로 거른다(Task 2).
- **규칙:** `flutter analyze` 경고 0, `flutter test` 통과, Dart 주석은 영어. 앱 커밋은 `feat(app): 한국어 요약`, Task 1의 브리지 커밋은 `fix(bridge): 한국어 요약`이고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Rust를 고친 커밋은 `scripts/check-rust.sh`를 통과시킨다.

## Review Focus

1. **답하지 않은 서버발 요청:** `workspace/applyEdit` 미리보기를 띄운 채 탭을 닫거나 연결이 끊기면 `lsp.reply`로 `applied:false`를 꼭 보내야 한다(데몬도 60초 뒤 닫지만 서버를 그만큼 세우면 안 된다). 모르는 메서드라도 토큰이 있으면 `null`로 답한다. Task 3 `unknown_server_request_with_token_replies_null`, Task 14 `apply_edit_preview_closed_replies_not_applied`가 고정한다.
2. **빨리 치거나 문서를 바꾼 뒤 늦게 온 응답:** 이전 문서·이전 버전의 완성·hover·심볼 결과가 화면에 뜨면 안 되고, 대신된 요청은 `lsp.cancel`로 끝내야 한다. Task 6 `stale_completion_for_previous_generation_dropped`·`new_request_cancels_previous`, Task 8 `hover_response_after_pointer_moved_is_dropped`가 고정한다.
3. **한글·이모지가 섞인 줄의 열:** 진단 밑줄·의미 강조가 UTF-16 열로 정확히 잘리고, 서로게이트 쌍 가운데서 자르지 않아야 한다. Task 4 `underline_with_hangul_and_emoji_uses_utf16_columns`가 고정한다.
4. **프로젝트 밖·지워진 파일을 가리키는 결과:** 정의·사용처가 표준 라이브러리 등 등록 폴더 밖이면 `fs_forbidden`이 온다. 앱이 멈추지 않고 "프로젝트 밖 파일이라 열 수 없어요"를 보이며, 이름 바꾸기가 그런 파일을 건드리면 전체를 적용하지 않아야 한다. Task 10 `location_outside_project_shows_message`, Task 12 `forbidden_file_in_preview_blocks_apply`가 고정한다.
5. **검색 뒤 바뀐 파일의 바꾸기:** 에이전트가 검색과 바꾸기 사이에 파일을 고쳤으면 엉뚱한 자리를 바꾸면 안 된다. 그 파일은 빼고 "검색 뒤 바뀌어 뺐어요"를 보인다. Task 18 `file_changed_since_search_is_excluded`가 고정한다.

---

### Task 1: RPC 오류의 `data`를 앱까지 전달

`lsp_not_installed`의 `data.install`(계약 2)과 `lsp_error`의 `data.lsp.code`(계획 2 Task 7), `lsp_unavailable`의 `data.reason`을 앱이 읽어야 한다. 지금 브리지는 `rpc:<code>:<message>`만 넘겨 `data`를 버린다.

**Files:**
- Modify: `crates/krill-bridge/src/api/session.rs`(`rpc_error`), `app/lib/model/protocol.dart`(`RpcFailure`)
- Test: `crates/krill-bridge/src/api/session.rs` `mod tests`, `app/test/model/rpc_failure_test.dart`

**Interfaces:**
- Consumes: `krill_protocol::rpc::RpcError { code, message, data: Option<Value> }`
- Produces:
  - 브리지 오류 문자열: `data`가 없으면 지금과 같은 `rpc:<code>:<message>`, 있으면 `rpc:<code>:<message>\ndata:<한 줄 JSON>`
  - `class RpcFailure { final int code; final String message; final Object? data; }`(`data`는 위치 인자 뒤 이름 인자, 기본 `null`). `RpcFailure.parse`는 `^rpc:(-?\d+):(.*?)(?:\ndata:(.*))?$`(dotAll)로 읽고, `data:` 뒤가 JSON이 아니면 `data`를 `null`로 둔다. `toString()`은 `data`가 있으면 같은 두 줄 모양을 돌려준다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - Rust `rpc_error_appends_data_line`: `RpcError { code: -32003, message: "lsp_not_installed", data: Some(json!({"install": "rustup component add rust-analyzer"})) }` → `rpc:-32003:lsp_not_installed\ndata:{"install":"rustup component add rust-analyzer"}`; `data: None` → 줄 없음
  - Dart `parse_without_data_is_unchanged`: `rpc:-32602:invalid_params` → `data == null`
  - Dart `parse_reads_data_json`: 위 Rust 출력 → `data['install']`
  - Dart `multiline_message_without_data_keeps_message`: `rpc:-1:a\nb` → `message == 'a\nb'`
  - Dart `bad_data_json_is_null`
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-bridge session` → FAIL, `cd app && flutter test test/model/rpc_failure_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `scripts/check-rust.sh` → OK, `cd app && flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `fix(bridge): RPC 오류의 data를 앱에 전달`

---

### Task 2: 브리지 어댑터, LSP 클라이언트, 기능 표, 상태 조회, 문서 어댑터

**Files:**
- Create:
  - `app/lib/editor/intel/intel_bridge.dart`
  - `app/lib/editor/lsp/lsp_client.dart`
  - `app/lib/editor/lsp/capabilities.dart`
  - `app/lib/editor/lsp/lsp_status_model.dart`
  - `app/lib/editor/intel/intel_document.dart`
  - `app/test/editor/fakes.dart`(가짜 `JsonRpc`·이벤트 스트림·`IntelBridge`·`DiagnosticsBackend`·`IntelDocument`·`EditorGeometry`·`EditorNavigator`, 이후 모든 Task가 씀)
  - `app/test/editor/lsp/lsp_client_test.dart`, `capabilities_test.dart`, `lsp_status_model_test.dart`, `app/test/editor/intel/intel_document_test.dart`, `app/test/editor/intel/intel_bridge_real_test.dart`
- Modify: `app/lib/editor/document.dart`(계획 4 `EditorDocument` 넓히기, 아래), `app/lib/l10n/app_ko.arb`, `app/lib/l10n/app_en.arb`

**Interfaces:**
- Consumes: Task 1 `RpcFailure.data`, `JsonRpc`(`app/lib/model/protocol.dart`), 계약 2 `lsp.*`, 계획 4 `EditorDocument`·`Pos`·`DocRange`·`Change`·`EditKey`·`EditorErrors`·`editsFromChanges`·컨트롤러 `applyLocalEdits`(Task 3 P10), 계획 3 frb API(Task 12·13 이름 표, Task 14 `expandReplacement`)
- Produces:
  - `intel_bridge.dart`:
    - `abstract interface class IntelBridge`: 계획 3 표의 Dart 이름과 같은 이름·인자를 그대로 낸다.
      - params(동기): `positionParams`, `completionParams`, `referencesParams`, `renameParams`, `codeActionParams`, `executeCommandParams`, `documentParams`, `semanticTokensDeltaParams`, `rangeParams`, `workspaceSymbolParams`, `formattingParams`, `rangeFormattingParams`, `hierarchyItemParams`, `documentDiagnosticParams`
      - 해석(비동기): `parseCompletion`, `parseCompletionItem`, `parseHover`, `parseSignatureHelp`, `parseLocations`, `parseSymbols`, `parseInlayHints`, `parsePrepareRename`, `parseTextEdits`, `parseHierarchyItems`, `parseCalls`, `parseSemanticTokens`, `parseRename`, `parseApplyEditRequest`, `parseCodeActions`, `parseCodeAction`, `workspaceEditNeedsBase`, `workspaceEditToSteps`, `textEditsToChanges`
      - 그 밖: `DiagnosticsBackend newDiagnostics()`, `semanticLegend(capabilitiesJson, lang)`(동기), `decodeSemantic(legend, data)`, `runTargets(lang, path, root, cwd, text, templates)`, `expandReplacement(pattern, caseSensitive, matched, replacement)`(동기), `langOf(path)`(동기)
      - 구조체는 frb 생성 타입(`CompletionList`, `CompletionItem`, `TextEdit`, `Command`, `Hover`, `SignatureHelp`, `Signature`, `ParamRange`, `Location`, `Symbol`, `InlayHint`, `PrepareRename`, `HierarchyItem`, `CallSite`, `SemanticTokens`, `SemanticLegend`, `LineSpans`, `ApplyEditRequest`, `CodeAction`, `EditStep`, `Base`, `PathBase`, `Diagnostic`, `DiagnosticCounts`, `PathSummary`, `RunTarget`, `RunTemplate`, `Position`, `Range`, `Change`)를 그대로 쓴다. 계획 4의 `Change`와 이름이 겹치므로 frb 파일은 `as fx`로 import한다.
    - `abstract interface class DiagnosticsBackend`: frb `Diagnostics`의 메서드 그대로(`applyPublish`, `applyPull`, `resultId`, `forPath`, `counts`, `summary`, `shift`, `remove`, `clear`).
    - `class RustIntelBridge implements IntelBridge`: frb 함수에 그대로 위임한다. frb 오류 문자열 `lsp:<code>:<message>`·`json:<message>`·`search:<code>:<message>`·`lang:<id>`를 `IntelBridgeError(String domain, String code, String message)`로 바꿔 던진다.
    - 변환: `fx.Position toFxPos(Pos)`, `Pos fromFxPos(fx.Position)`, `fx.Range toFxRange(DocRange)`, `DocRange fromFxRange(fx.Range)`, `fx.Change toFxChange(Change)`, `Change fromFxChange(fx.Change)`
    - `JsonObject editStepToJson(fx.EditStep step)`: 계획 1 와이어 모양 `{"kind":"text","path","base":{"version":n}|{"hash":h},"changes":[…]}`, `{"kind":"create","path","overwrite","ignore_if_exists"}`, `{"kind":"rename","from","to","overwrite","ignore_if_exists"}`, `{"kind":"delete","path","recursive","ignore_if_not_exists"}`
  - `lsp_client.dart`:
    - `sealed class LspTarget`: `LspTarget.path(String path)` → `{"path"}`, `LspTarget.workspace(String lang, String root)` → `{"lang","root"}`(계획 2 untagged 모양)
    - `class LspCall { final String requestId; final Future<String> response; Future<void> cancel(); }` — `response`는 `jsonEncode(lsp.request 응답)`. `cancel()`은 아직 끝나지 않았을 때만 `lsp.cancel { request_id }`를 보낸다.
    - `class LspClient { LspClient({required JsonRpc call, required EditKey Function() newKey}); }`
      - `LspCall request(LspTarget target, String method, String paramsJson)`: `lsp.request { request_id: newKey().requestId, target, method, params: jsonDecode(paramsJson) }`
      - `Future<void> reply(String token, {Object? result, ({int code, String message})? error})`
      - `Future<List<LspServerStatus>> status()`
      - `Future<void> stop(String lang, String root)`: `lsp.stop { key: newKey().toJson(), lang, root }`
    - 예외(`RpcFailure.message` 앞부분과 `data`로 가린다): `LspCancelled`(`lsp_cancelled`), `LspUnavailable(String? reason)`(`data.reason`), `LspNotInstalled(String? install)`(`data.install`), `LspMethodNotSupported`(`lsp_error`이고 `data.lsp.code == -32601`), `LspFailure(int? lspCode, String? reason, String message)`(그 밖 `lsp_error`), `LspDocNotOpen`(`doc_not_open`)
    - `class LspServerStatus { lang, root, server, int? pid, int footprintBytes, LspServerState state, DateTime lastUsed, String? capabilitiesJson }`, `enum LspServerState { starting, running, restarting, failed, stopping }`(계약이 닫은 다섯 값만 받고, 모르는 값이 온 항목은 건너뛴다)
  - `capabilities.dart`:
    - `enum LspFeature { completion, completionResolve, signatureHelp, hover, definition, implementation, typeDefinition, references, prepareRename, rename, codeAction, codeActionResolve, executeCommand, documentSymbol, workspaceSymbol, callHierarchy, typeHierarchy, formatting, rangeFormatting, inlayHint, semanticTokensFull, semanticTokensDelta, pullDiagnostics }`
    - `class ServerCapabilities`: `factory ServerCapabilities.parse(String capabilitiesJson)`, `bool supports(LspFeature f)`, `List<String> completionTriggers`, `signatureTriggers`, `signatureRetriggers`. 제공자 값이 `true`나 객체면 지원, `false`·없음이면 미지원. `prepareRename`은 `renameProvider.prepareProvider`, `completionResolve`는 `completionProvider.resolveProvider`, `codeActionResolve`는 `codeActionProvider.resolveProvider`, `semanticTokensDelta`는 `semanticTokensProvider.full.delta`.
    - `class CapabilityRegistry extends ChangeNotifier`:
      - `void updateFrom(List<LspServerStatus> servers, IntelBridge bridge)`: `running`이고 `capabilitiesJson`이 있는 항목마다 `ServerCapabilities.parse`와 `bridge.semanticLegend(capabilitiesJson, lang)`을 언어별로 기억한다. 서버 `lang`이 `typescript`면 `javascript`에도 같은 값을 둔다.
      - `bool supports(String lang, LspFeature f)`, `ServerCapabilities? of(String lang)`, `fx.SemanticLegend? legendOf(String lang)`, `void markUnsupported(String lang, LspFeature f)`
      - 규칙: capabilities를 받은 언어는 그대로 따른다. 아직 못 받은 언어(서버 `starting`·없음)는 `semanticTokens*`·`pullDiagnostics`만 거짓이고 나머지는 참이다(요청은 데몬이 `initialize` 뒤로 미룬다, 계획 2 Task 7). `LspMethodNotSupported`를 만나면 그 기능만 끈다.
  - `lsp_status_model.dart` — `class LspStatusModel extends ChangeNotifier`(상태 변화 이벤트가 없으므로 조회 시점을 여기서 정한다, 계획 2 메모 3):
    - `LspStatusModel({required LspClient client, required CapabilityRegistry caps, required IntelBridge bridge, Clock? clock})`
    - `List<LspServerStatus> servers`, `Map<String, String?> notInstalled`(lang → `data.install`), `Map<String, String> progress`(`lang|root` → 진행 문구)
    - `void refresh()`: 마지막 조회 1초 안이면 1초가 되는 때로 한 번만 미룬다. 응답으로 `servers`를 바꾸고 `caps.updateFrom`을 부른다.
    - 조회 시점:
      1. 편집기 문서를 열 때와 편집기 탭이 활성화될 때
      2. 보이는 문서 언어의 서버가 `starting`·`restarting`이면 2초마다(그 상태가 사라지면 멈춘다)
      3. 어느 기능이든 요청이 `LspUnavailable`·`LspNotInstalled`·`LspFailure(reason: "timeout")`로 끝났을 때(`reportFailure(lang, error)`)
      4. capabilities를 모르는 언어의 요청이 처음 성공했을 때(`reportSuccess(lang)`)
      5. `$/progress`의 `params.value.kind == "end"`(Task 3 콜백)
      6. 상태줄의 서버 목록 팝업을 열 때와 "끄기" 뒤
      7. 상태줄이 보이는 동안 30초마다(메모리 표시 갱신)
    - `void setVisible(bool anyEditorVisible)`: 거짓이면 2·7번 타이머를 멈춘다.
    - `void reportNotInstalled(String lang, String? install)`, `Future<void> stop(LspServerStatus s)`(`lsp.stop` 뒤 `refresh`)
  - `intel_document.dart`:
    - `abstract interface class IntelDocument`
      - 게터: `String path`, `String? lang`, `int version`, `String text`, `bool editable`(`leasedByMe && !readOnly`), `Pos caret`, `DocRange? selection`, `LspTarget target`
      - `String lineText(int docLine)`
      - `Future<void> applyLocalEdits(List<Change> changes, {Pos? caretAfter})`: 한 번의 되돌리기 단위
      - `Stream<DocChangeBatch> get changes`
    - `class EditorDocumentIntel implements IntelDocument`: 계획 4 `EditorDocument`를 감싼다. `caret`·`selection`은 `controller.selection`을 `docLineOf`로 바꾼 것이다. `lang`은 `IntelBridge.langOf(path)`.
  - `document.dart`(계획 4 `EditorDocument`를 넓힘, 개요 계약 5 "계획 5·6·7은 이 클래스를 넓혀 쓴다"):
    - `EditKey nextEditKey()`(최상위): `requestKey()`의 생성 코드를 옮긴 것. `requestKey()`는 이것을 부른다.
    - `class DocChangeBatch { final List<Change> changes; final int version; final bool local; }`, `Stream<DocChangeBatch> get changeBatches`(broadcast): `highlighter.edit`를 부르는 두 자리(자기 편집 묶음, `applyEvent`의 `changed`)와 재동기화 전체 교체(`Change(range: null, text)`)에서 같은 묶음을 낸다.
    - `Future<void> applyLocalEdits(List<Change> changes, {Pos? caretAfter})`: `leasedByMe`가 아니면 `StateError`. 변경은 시작 위치 내림차순(계획 3 `textEditsToChanges`의 출력 순서)이라 앞에서부터 원래 좌표로 적용해도 맞는다. 계획 4 컨트롤러 `applyLocalEdits(editsFromChanges(changes), caretAfter: caretAfter == null ? null : (line: caretAfter.line, character: caretAfter.character))`(Task 3 P10)에 넘기기만 한다. 접힘 펴기, 되돌리기 한 단위, `lastEditBatch` 설정은 그 컨트롤러 메서드가 하고, 송신은 계획 4 경로(`lastEditBatch` → `doc.change`, 응답 대기 중 묶음 잇기)를 그대로 탄다. 이 클래스는 re_editor 상류 연산(`runRevocableOp`·`replaceSelection`)을 직접 부르지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `request_sends_request_id_target_method_params`: 가짜 RPC가 받은 `lsp.request` 인자가 `{request_id:'k1', target:{path:'/p/a.rs'}, method:'textDocument/hover', params:{…}}`이고 `response`가 `{"result":…}` 문자열이다.
  - `workspace_target_wire_shape`: `LspTarget.workspace('go','/r')` → `{lang:'go', root:'/r'}`
  - `cancel_sends_lsp_cancel_only_while_pending`: 응답 전 `cancel()` → `lsp.cancel {request_id:'k1'}` 1회, 응답 뒤 `cancel()` → 0회
  - `cancelled_error_maps_to_lsp_cancelled`
  - `not_installed_reads_install_from_data`: `RpcFailure(-32003, 'lsp_not_installed', data: {install: 'pipx install basedpyright'})` → `LspNotInstalled(install: 'pipx install basedpyright')`
  - `method_not_found_maps_to_not_supported`: `lsp_error`, `data.lsp.code == -32601`
  - `status_parses_server_state_and_capabilities`: 다섯 상태 값, `server`, `pid: null`, `capabilities` 원문
  - `capabilities_bool_or_options_both_supported`, `capabilities_read_triggers_and_resolve_flags`
  - `registry_uses_legend_from_bridge_and_shares_typescript_with_javascript`
  - `unknown_caps_default_supported_except_semantic_and_pull`
  - `status_refresh_coalesced_within_1s`(가짜 시계)
  - `status_polls_every_2s_while_starting_then_stops`
  - `status_refreshes_after_unavailable_and_first_success`
  - `status_timers_stop_when_not_visible`
  - `bridge_error_string_maps_to_domain_and_code`: `lsp:missing_base:/a.rs` → `('lsp','missing_base','/a.rs')`
  - `edit_step_to_json_matches_plan1_wire`: 네 variant 각각
  - `apply_local_edits_is_one_undo_and_sequential_doc_change`(계획 4 가짜 RPC·`EditorDocument`): `"abc def"`에 `[(0,4)-(0,7) "y", (0,0)-(0,3) "x"]` → 텍스트 `"x y"`, `undo()` 한 번에 `"abc def"`, 보낸 `doc.change`의 변경을 차례로 적용하면 `"x y"`
  - `change_batches_emitted_for_local_and_remote`
  - `next_edit_key_and_request_key_share_counter`: 섞어 1,000번 불러도 `request_id`가 모두 다르다.
  - `real_bridge_completion_params_round_trip`(`intel_bridge_real_test.dart`): 브리지 dylib가 있는 macOS에서만 돌고 없으면 skip. `RustIntelBridge().completionParams('/r/a b.rs', Position(3,4), '.')`가 `context.triggerKind == 2`인 JSON이다.
- [ ] **Step 2: 실패 확인** — `cd app && flutter test test/editor/lsp test/editor/intel` → FAIL
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다. `intel_bridge.dart` 밖에서 `src/rust/api/editor*.dart`를 import하지 않는다(계획 4 `syntax.dart`의 `Highlighter`는 예외).
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 LSP 클라이언트·브리지 어댑터·서버 기능 표 추가`

---

### Task 3: 진단 래퍼와 LSP 이벤트 처리

**Files:**
- Create:
  - `app/lib/editor/diagnostics.dart`(계획 7이 재사용)
  - `app/lib/editor/lsp/lsp_events.dart`
  - `app/test/editor/diagnostics_test.dart`, `app/test/editor/lsp/lsp_events_test.dart`

**Interfaces:**
- Consumes: Task 2 `IntelBridge.newDiagnostics`·`DiagnosticsBackend`·`LspClient`·`LspStatusModel`·`IntelDocument.changes`, 계획 4 `MachineState.rawEvents`·`Change`, frb `Diagnostic { range, severity: String, message, source, code, tags, rawJson }`·`DiagnosticCounts`·`PathSummary`
- Produces:
  - `diagnostics.dart`:
    - `class EditorDiagnostics extends ChangeNotifier`:
      - `EditorDiagnostics(DiagnosticsBackend backend)`
      - `void onLspEvent(JsonObject event)`: `method == "textDocument/publishDiagnostics"`이고 `token`이 없을 때만 `backend.applyPublish(jsonEncode(event['params']))`. 바뀐 경로가 오면 `lastChangedPath`를 두고 알린다.
      - `bool applyPull(String path, String response)`, `String? resultId(String path)`
      - `List<fx.Diagnostic> forPath(String path)`
      - `({int errors, int warnings}) countsFor(String path)`: `summary()`에서 찾고 없으면 0
      - `fx.DiagnosticCounts get totals`, `List<fx.PathSummary> summary()`
      - `void shift(String path, List<Change> changes)`: 계획 4 `Change`를 바꿔 `backend.shift`
      - `void remove(String path)`(문서를 닫을 때), `void clear()`(머신 연결이 바뀔 때)
      - `void attach(IntelDocument doc)`: `doc.changes`의 묶음마다 `shift`. 반환하는 `VoidCallback`으로 떼고 `remove`한다.
    - `class UnderlineRange { final int start, end; final String severity; }`
    - `List<UnderlineRange> underlinesForLine(List<fx.Diagnostic> all, int line, String lineText)`: 여러 줄 진단을 줄별로 나눈다(시작 줄은 시작 열–끝, 가운데 줄은 전체, 끝 줄은 0–끝 열). 열은 `[0, lineText.length]`로 자르고, 서로게이트 쌍 가운데를 가리키면 쌍 앞으로 내린다(계약 1). 빈 범위는 한 글자로 넓힌다(줄 끝이면 앞 글자).
  - `lsp_events.dart` — `class LspEventRouter`:
    - 생성자 인자: `{required Stream<JsonObject> events, required LspClient client, required EditorDiagnostics diagnostics, required ServerRequestHandler requests, required LspStatusModel status, void Function(String lang, String root, String message, int type)? onShowMessage, void Function(String lang, String root, String method)? onRefresh}`
    - `events`는 `MachineState.rawEvents`에서 `type == "lsp"`만 거른 것이다.
    - 처리(토큰 없음): `textDocument/publishDiagnostics` → `diagnostics.onLspEvent`, `window/showMessage` → 콜백, `$/progress` → `status.progress` 갱신(`begin`·`report`의 `title`·`message`·`percentage`로 문구, `end`면 지우고 `status.refresh()`), `workspace/{semanticTokens,inlayHint,codeLens,diagnostic}/refresh` → `onRefresh`
    - 토큰이 있는 이벤트 → `requests.handle(method, params)`의 결과로 `client.reply(token, result: …)`. 핸들러가 던지거나 모르는 메서드면 `result: null`.
  - `abstract interface class ServerRequestHandler { Future<Object?> handle(String method, Object? params); }`. 데몬은 `window/showMessageRequest`·`workspace/configuration` 등을 스스로 답하고 `workspace/applyEdit`만 앱에 보낸다(계획 2 Task 8). 실제 핸들러는 Task 14가 만든다. 그 전에는 모든 요청에 `null`로 답하는 `NullServerRequests`를 둔다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `publish_event_forwards_params_json_to_backend`: 가짜 백엔드가 받은 문자열이 이벤트 `params`의 JSON이고, 돌려준 경로로 `lastChangedPath`가 바뀌며 알림이 1회 간다.
  - `event_with_token_is_not_treated_as_diagnostics`
  - `attach_shifts_on_change_batches_and_detach_removes`
  - `counts_for_path_from_summary`
  - `multi_line_diagnostic_split_per_line`: 2:5–4:3이면 줄 2는 5–끝, 줄 3은 전체, 줄 4는 0–3이다.
  - `underline_range_clamps_to_line_and_pulls_surrogate_to_pair_start`: 줄 `"a😀b"`에서 2–99 → 1–4
  - `empty_range_widens_to_one_char`
  - `unknown_server_request_with_token_replies_null`: `{type:'lsp', method:'foo/bar', token:'t1'}` → `lsp.reply {token:'t1', result:null}`
  - `handler_throw_still_replies_null`
  - `progress_end_clears_text_and_refreshes_status`
  - `refresh_events_call_on_refresh`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/diagnostics_test.dart test/editor/lsp` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): Rust 진단 저장소 래퍼와 LSP 이벤트 처리 추가`

---

### Task 4: 줄 장식 — 의미 강조와 진단 밑줄을 `extra`로

**Files:**
- Create: `app/lib/editor/intel/line_decorations.dart`, `app/test/editor/intel/line_decorations_test.dart`
- Modify: 계획 4 `EditorView`에서 `editorSpanBuilder`를 부르는 곳(`app/lib/editor/desktop/editor_view.dart`)에 `extra:` 인자 연결

**Interfaces:**
- Consumes: 계획 4 `editorSpanBuilder({doc, cache, styles, List<RangeStyle> Function(int docLine)? extra})`·`RangeStyle(start, end, style)`·`applyRangeStyles`(겹치는 경계에서 자르고 아래 문법 색 위에 합친다)·`KrillEditorColors.syntax[kind]`, Task 3 `EditorDiagnostics.forPath`·`underlinesForLine`, frb `LineSpans { line, spans: [Span { start, end, kind }] }`(Task 16이 `decodeSemantic`으로 채움)
- Produces:
  - `class IntelDecorations extends ChangeNotifier`:
    - `IntelDecorations({required IntelDocument doc, required EditorDiagnostics diagnostics, required Map<String, TextStyle> syntax, required IntelTheme theme})`
    - `void setSemantic(Map<int, List<fx.Span>> byLine)`(Task 16이 부름), `void clearSemanticLines(int from, int to, int lineDelta)`(편집 직후, Task 16)
    - `List<RangeStyle> extraFor(int docLine)`: `editorSpanBuilder`의 `extra`. 의미 스팬은 `syntax[kind]`의 색만 덮고, 그 뒤 밑줄 스타일을 더한다(`applyRangeStyles`가 같은 범위에서 뒤 스타일을 합치므로 순서가 곧 우선순위).
    - 밑줄 모양: `error` 물결 `feedback.error`, `warning` 물결 `feedback.warning`, `information` 물결 `text.muted`, `hint` 점선 `text.muted`. `tags`에 `unnecessary`가 있으면 글자를 `text.muted`로, `deprecated`면 취소선을 더한다.
    - 진단이나 의미 스팬이 바뀌고 텍스트는 그대로면 알리고, 편집기는 `controller.forceRepaint()`를 부른다(§4b).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `semantic_overrides_syntax_color_only_inside_range`: `applyRangeStyles`를 거친 `TextSpan`에서 확인
  - `underline_splits_tokens_at_arbitrary_columns_and_keeps_color`: 시험 §4b처럼 6–19열이 공백과 두 토큰에 걸쳐도 색은 유지되고 밑줄 스팬 수가 맞다.
  - `underline_with_hangul_and_emoji_uses_utf16_columns`: `let 한 = "😀x";`에서 `😀` 범위(UTF-16 2칸)만 밑줄이고, 서로게이트 가운데를 가리키는 끝은 쌍 앞으로 내려간다.
  - `unnecessary_and_deprecated_tags_styled`
  - `diagnostics_change_notifies_without_text_change`
  - `extra_uses_doc_lines_under_fold`: 2–5번 줄이 접혔을 때 화면 3번 줄의 `extra`가 문서 6번 줄의 진단이다(`editorSpanBuilder`가 문서 줄로 부르는지 확인).
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/intel/line_decorations_test.dart` → FAIL
- [ ] **Step 3: 구현** — 함수를 쓰고 `EditorView`의 `editorSpanBuilder` 호출에 `extra: decorations.extraFor`를 넘긴다.
- [ ] **Step 4: 통과 확인** — `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 줄에 의미 강조와 진단 밑줄 합성`

---

### Task 5: 편집기 좌표 어댑터와 팝업 배치

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/editor_geometry.dart`
  - `app/lib/editor/desktop/intel/popup_layer.dart`
  - `app/test/editor/intel/popup_layer_test.dart`, `app/test/editor/intel/editor_geometry_test.dart`

**Interfaces:**
- Consumes: 계획 4 `EditorView.editorKey`(`GlobalKey<CodeEditorState>`)와 P6 `CodeLinePosition? positionAt(Offset global)`, `Rect? caretRect(CodeLinePosition)`, `List<Rect> rangeRects(int line, TextRange range)`, `(int, int)? visibleLines`, `ValueListenable<(int, int)?> visibleLinesListenable`(모두 화면 줄·전역 좌표), `EditorDocument.docLineOf`/`displayLineOf`
- Produces:
  - `abstract interface class EditorGeometry`(문서 줄·전역 좌표):
    - `Pos? positionAt(Offset global)`
    - `Rect? caretRect()`
    - `Rect? rangeRect(DocRange r)`(첫 줄 사각형)
    - `double? lineEndX(int docLine)`
    - `Rect get bounds`(편집기 위젯 영역)
    - `({int first, int last})? get visibleLines`
    - `Listenable get scroll`
  - `class ReEditorGeometry implements EditorGeometry`: `ReEditorGeometry(GlobalKey<CodeEditorState> key, EditorDocument doc)`.
    - `positionAt`는 P6 결과 `CodeLinePosition(index, offset)`의 `index`를 `doc.docLineOf`로 바꾼다.
    - `rangeRect`·`lineEndX`는 `doc.displayLineOf`로 화면 줄을 구해 `rangeRects`를 부른다. `lineEndX`는 `TextRange.collapsed(줄 길이)` 사각형의 `left`다. 접힌 구간 안의 줄이면 `null`이다.
    - `visibleLines`는 양 끝을 `docLineOf`로 바꾼다. `scroll`은 `visibleLinesListenable`이다.
  - `Offset placePopup({required Rect anchor, required Size size, required Rect bounds, double gap = 4})`:
    - 아래 → 넘치면 위로 뒤집고 → 가로는 오른쪽 끝을 넘으면 왼쪽으로 민다.
    - `bounds`보다 크면 왼쪽 위에 붙인다.
  - `class PopupLayer`: 편집기 하나에 하나다. `show(String slot, Rect anchor, Widget child)`, `hide(String slot)`, `hideAll()`
    - 슬롯: `completion`, `signature`, `hover`, `menu`, `rename`
    - 스크롤하거나 편집기가 포커스를 잃으면 `hover`·`menu`를 닫는다. `completion`·`signature`는 Task 6·7 규칙을 따른다.

- [ ] **Step 1: 실패하는 테스트 작성**(시험 §4a 수치 사용)
  - `popup_below_anchor_when_room`
  - `popup_flips_above_at_bottom_edge`: 경계 1280×768, 캐럿 y=761이면 팝업 아래 끝 ≤ 캐럿 위 − 4
  - `popup_shifts_left_at_right_edge`: 캐럿 x=1233, 폭 420이면 오른쪽 끝 ≤ 1280
  - `popup_larger_than_bounds_clamps_to_top_left`
  - `scroll_hides_hover_and_menu_slots`(위젯 테스트)
  - `geometry_maps_display_lines_to_doc_lines_under_fold`(위젯 테스트, 실제 `EditorView`): 2–5번 줄이 접혔을 때 화면 3번 줄 위치의 `positionAt` → 문서 줄 6, `rangeRect` 문서 줄 6 → 화면 3번 줄 사각형, 문서 줄 4 → `null`
- [ ] **Step 2: 실패 확인** — FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 좌표 어댑터와 화면 안 팝업 배치 추가`

---

### Task 6: 비동기 자동 완성

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/completion_controller.dart`
  - `app/lib/editor/desktop/intel/completion_overlay.dart`
  - `app/lib/editor/intel/snippet.dart`
  - `app/test/editor/intel/completion_controller_test.dart`, `completion_overlay_test.dart`, `snippet_test.dart`

**Interfaces:**
- Consumes: Task 2 `LspClient`·`IntelBridge.completionParams`·`parseCompletion`·`parseCompletionItem`·`textEditsToChanges`·`CapabilityRegistry`·`IntelDocument`, Task 5 `PopupLayer`·`EditorGeometry`, GUI 계획 5 `score(query, text)`(`app/lib/desktop/fuzzy.dart`), frb `CompletionItem { label, detail, kind, documentation, insertText, isSnippet, edit, additionalEdits, sortText, filterText, preselect, rawJson }`
- Produces:
  - 상수: `completionDebounce = Duration(milliseconds: 120)`, `completionResolveDelay = Duration(milliseconds: 80)`, `completionMaxItems = 200`, `completionVisibleRows = 10`
  - `class CompletionController`:
    - 생성자: `CompletionController({required LspClient client, required IntelBridge bridge, required CapabilityRegistry caps, required LspStatusModel status, required IntelDocument doc})`
    - `void onUserInput(String inserted)`, `void triggerManually()`, `void move(int delta)`, `Future<void> accept({required bool replace})`, `void dismiss()`
    - `ValueListenable<CompletionState?> state`
    - `CompletionState { List<fx.CompletionItem> items; int selected; DocRange wordRange; String? documentation; }`
  - 규칙:
    - 시작: 트리거 문자(`caps.of(lang).completionTriggers`)면 즉시 `completionParams(path, 캐럿, 문자)`, 식별자 글자면 120 ms 디바운스, 수동은 즉시 `completionParams(path, 캐럿, null)`
    - `editable == false`거나 `completion`을 지원하지 않으면 요청하지 않는다.
    - 요청마다 세대 번호를 올리고, 진행 중인 앞 요청은 `LspCall.cancel()`로 끝낸다. 응답 때 세대 번호나 `doc.version` 범위(요청 버전 이후 같은 단어 안의 입력만 허용)가 맞지 않으면 버린다. `LspCancelled`는 조용히 버린다.
    - `incomplete == false`면 같은 단어 안의 다음 입력은 받은 목록을 `filterText`로 퍼지 거른다. 참이면 다시 요청한다(앞 요청 취소).
    - 정렬은 퍼지 점수 → `sortText`(Rust가 이미 `sortText`로 정렬하고 1,000개에서 자름). 최대 200개다. `preselect`가 참인 첫 항목을 처음 선택으로 둔다.
    - 닫기: 캐럿이 단어 밖으로 나가거나, Esc, 결과 0개, 문서 버전이 다른 경로로 바뀜
    - 선택이 바뀌면 80 ms 뒤 `completionResolve`를 지원할 때 `completionItem/resolve`(params는 그 항목의 `rawJson`)를 보내고 `parseCompletionItem`으로 그 항목을 바꾼다. 선택이 또 바뀌면 앞 resolve는 취소한다.
    - 받아들이기:
      - 범위: `edit`가 있으면 그 범위(InsertReplaceEdit면 Rust가 `insert` 범위를 줌), 없으면 단어 범위. Tab(`replace: true`)이면 범위 끝을 캐럿 뒤 식별자 끝까지 늘린다(`lineText`로 계산).
      - 글자: `isSnippet`이면 `expandSnippet(edit?.newText ?? insertText)`, 아니면 그대로.
      - 주 편집과 `additionalEdits`를 `fx.TextEdit` 목록으로 묶어 `textEditsToChanges` → `applyLocalEdits(changes, caretAfter: 스니펫 캐럿)` 한 번으로 적용한다(`lsp:overlapping_edits:`면 주 편집만 적용).
    - `commitCharacters`는 쓰지 않는다(내 판단, 최소).
  - `snippet.dart`: `({String text, int caret}) expandSnippet(String snippet)` — LSP 스니펫 문법 전개이고 응답 해석이 아니다(계획 3에 없음).
    - `$n`·`${n:기본}`·`${n|a,b|}`는 기본값 또는 첫 선택지로 바꾼다.
    - `$0`·변수는 지운다. `\$`·`\}`·`\\`는 이스케이프로 푼다.
    - 캐럿은 `$1` → `$0` → 끝 순서로 둔다. 탭 이동은 하지 않는다(내 판단).
  - `CompletionOverlay`:
    - 폭 420, 행 24, 10행이 보이고 스크롤한다. 행은 종류 글자 아이콘(`kind`) · label · detail(muted)이다.
    - 문서 칸은 폭 360으로 오른쪽, 자리가 없으면 왼쪽에 둔다(`documentation`은 Task 8 `MarkupView`). 일치 글자는 `accent.base`로 칠한다.
- 연결: 계획 4 `EditorView`의 키 처리에서 열린 동안 ↑/↓/Enter/Tab/Esc를 가로챈다. 수동 호출은 Task 21 키표대로다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `trigger_char_requests_immediately`: `.` 입력 → 0 ms 안에 `textDocument/completion` 1회, 가짜 브리지의 `completionParams` 인자 trigger가 `'.'`
  - `identifier_typing_debounced_120ms`: 50 ms 간격 3글자 → 요청 1회
  - `new_request_cancels_previous`: 첫 응답 전에 두 번째 요청 → `lsp.cancel {request_id: 첫 id}` 1회
  - `stale_completion_for_previous_generation_dropped`: 첫 응답이 두 번째 요청 뒤에 오면 무시된다.
  - `cancelled_response_is_silent`
  - `response_after_document_switch_dropped`
  - `complete_list_filters_locally_without_new_request`
  - `incomplete_list_requests_again_on_typing`
  - `caret_leaving_word_dismisses`
  - `no_request_when_not_editable_or_unsupported`
  - `tab_extends_range_to_identifier_end`
  - `additional_edits_applied_in_one_local_edit`: `textEditsToChanges`에 편집 2개, `applyLocalEdits` 1회
  - `resolve_after_80ms_uses_raw_json_params`
  - `snippet_placeholders_and_caret`: `foo(${1:a}, $2)$0` → `foo(a, )`, 캐럿 4
  - `snippet_choice_and_escapes`: `${1|x,y|}\$` → `x$`
  - `overlay_shows_10_rows_and_stays_inside_bounds`(위젯)
- [ ] **Step 2: 실패 확인** — FAIL
- [ ] **Step 3: 구현과 연결**
- [ ] **Step 4: 통과 확인** — PASS. 앱을 띄워 rust-analyzer가 있는 저장소에서 `std::` 입력 후 목록이 뜨고, 문서 칸과 Enter가 동작하는지 손으로 확인한다.
- [ ] **Step 5: 커밋** — `feat(app): 편집기 비동기 자동 완성 팝업 추가`

---

### Task 7: 시그니처 도움말

**Files:**
- Create: `app/lib/editor/desktop/intel/signature_help.dart`, `app/test/editor/intel/signature_help_test.dart`

**Interfaces:**
- Consumes: Task 2 `positionParams`·`parseSignatureHelp`, Task 5, Task 6과 같은 세대 번호·취소 규칙, frb `SignatureHelp { signatures: [Signature { label, documentation, parameters: [ParamRange { start, end }] }], activeSignature, activeParameter }`
- Produces:
  - `class SignatureHelpController`:
    - `void onUserInput(String inserted)`, `void triggerManually()`, `void dismiss()`
    - `ValueListenable<SignatureState?> state`
  - 동작:
    - 트리거 문자면 열고, 열린 동안 재트리거 문자나 캐럿 이동이 있으면 `textDocument/signatureHelp`를 다시 보낸다(앞 요청 취소). params는 `positionParams`라 `context`가 없다(계획 3 Task 8). 이전 결과의 활성 시그니처는 앱이 기억해, 새 결과의 시그니처 수가 같으면 그 번호를 유지한다.
    - 결과가 `null`이거나 시그니처가 0개면 닫는다.
  - `SignaturePopup`: 캐럿 위에 둔다(완성 팝업과 겹치지 않게 반대쪽). 활성 인자(`parameters[activeParameter]`의 UTF-16 `start..end`)는 굵게 `accent.base`로 칠하고, 여러 시그니처면 `1/3`과 ↑/↓로 넘긴다(완성 목록이 닫혀 있을 때만).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `paren_opens_signature_help`
  - `comma_rerequests_and_cancels_previous`
  - `null_result_closes`
  - `active_parameter_range_highlighted`: `ParamRange(4, 9)`의 글자가 칠해진다.
  - `user_selected_signature_kept_when_count_same`
  - `arrow_keys_cycle_signatures_only_when_completion_closed`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/editor/intel/signature_help_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 시그니처 도움말 팝업 추가`

---

### Task 8: hover 말풍선

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/hover_controller.dart`
  - `app/lib/editor/intel/markup_view.dart`
  - `app/test/editor/intel/hover_test.dart`, `app/test/editor/intel/markup_view_test.dart`

**Interfaces:**
- Consumes: Task 2 `positionParams`·`parseHover`, Task 3 `EditorDiagnostics.forPath`, Task 5 `EditorGeometry.positionAt`·`rangeRect`·`PopupLayer`, frb `Hover { markdown, range }`
- Produces:
  - 상수: `hoverDelay = Duration(milliseconds: 500)`, `hoverHideGrace = Duration(milliseconds: 300)`
  - `class HoverController`:
    - `void pointerMoved(Offset global)`, `void pointerExited()`, `void showAtCaret()`
    - `ValueListenable<HoverState?> state`(`range`, `blocks`, `diagnostics`)
  - 동작:
    - 포인터가 500 ms 머무르면 `textDocument/hover`를 보낸다. 포인터가 다른 단어로 가면 진행 중 요청을 취소한다.
    - 응답이 왔을 때 포인터가 다른 단어로 갔으면 버린다.
    - 팝업은 `range`(없으면 단어) 사각형 바로 아래에 붙인다.
    - 그 위치의 진단 메시지를 hover 내용 위에 아이콘과 함께 보인다. hover를 지원하지 않아도 진단만으로 띄운다.
    - 포인터가 팝업 안으로 들어가면 유지하고, 둘 다 벗어나면 300 ms 뒤 닫는다.
  - `markup_view.dart`(마크다운 그리기이고 LSP 해석이 아니다. Rust가 모든 hover 모양을 마크다운 한 문자열로 바꿔 준다, 계획 3 Task 9):
    - `List<MarkupBlock> parseMarkdown(String markdown)`
    - `MarkupBlock = Paragraph(String, inline code 구간) | CodeBlock(String lang, String code)`
    - 펜스 코드 블록은 JetBrains Mono로 그리고, 언어가 10개 중 하나면 계획 4 `SyntaxHighlighter`(`rustSyntaxHighlighter`)로 칠한 뒤 바로 `dispose`한다. `text` 울타리는 칠하지 않는다. 문단은 `**`·`` ` ``만 해석하고 나머지 마크다운 기호는 글자 그대로 둔다(내 판단, 패키지 추가 없음).
    - `MarkupView`: 최대 480×320에서 스크롤하고 글자는 선택할 수 있다. 완성 문서 칸(Task 6)도 이것을 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `pointer_rest_500ms_requests_hover_at_position`: 가짜 geometry가 (149.4, 49.9) → 56:11을 주면 `positionParams`가 그 위치로 불린다.
  - `hover_response_after_pointer_moved_is_dropped`
  - `moving_to_other_word_cancels_pending_hover`
  - `popup_anchored_below_word_rect`
  - `diagnostic_shown_even_without_hover_support`
  - `moving_into_popup_keeps_it_open`
  - `parse_markdown_fenced_code_and_inline`
  - `text_fence_rendered_as_plain_code`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 편집기 hover 말풍선 추가`

---

### Task 9: 진단 거터·문제 목록·pull 진단

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/diagnostic_gutter.dart`
  - `app/lib/editor/desktop/intel/problems_view.dart`
  - `app/lib/editor/intel/pull_diagnostics.dart`
  - `app/test/editor/intel/problems_test.dart`, `app/test/editor/intel/pull_diagnostics_test.dart`
- Modify: `app/lib/desktop/side_panel.dart`(보기 추가), 편집기 탭에서 `GutterModel`을 만드는 곳(`app/lib/editor/desktop/editor_tab_view.dart`)에 열 등록

**Interfaces:**
- Consumes: Task 3 `EditorDiagnostics`, Task 2 `LspFeature.pullDiagnostics`·`documentDiagnosticParams`, Task 3 `onRefresh`(`workspace/diagnostic/refresh`), 계획 4 `GutterModel.columns`·`GutterColumn { id, width, build(context, docLine) }`, `IntelDocument` 캐럿 이동
- Produces:
  - `GutterColumn diagnosticGutterColumn(EditorDiagnostics d, IntelDocument doc, PopupLayer popups)`: `id: 'diagnostics'`, `width: 16`. 줄마다 가장 높은 심각도 아이콘 하나다(오류 ✕ 원, 경고 삼각형, 정보·힌트는 표시 없음). 포인터를 올리면 그 줄 메시지 목록 팝업(`menu` 슬롯), 누르면 캐럿을 진단 시작으로 옮긴다.
  - `ProblemsView`: side-panel의 새 보기 "문제"다.
    - 현재 편집기 파일의 진단을 심각도 → 줄 순서로 보인다. 행은 아이콘 · 메시지 · `source` · `줄:열`(muted)이다.
    - 누르면 그 위치로 간다. 빈 상태 문구는 "이 파일에 문제가 없어요"다.
  - side-panel 보기 순서: 파일 · 변경 사항 · 검색 · 문제 · 사용처 · 계층(내 판단). 마지막 보기는 space별로 기억한다(GUI 계획 5의 열림 기억과 같은 저장소).
  - `class PullDiagnostics`:
    - `pullDiagnostics`를 지원하는 서버면 문서를 열 때, 마지막 변경 400 ms 뒤, `workspace/diagnostic/refresh` 이벤트 때 `textDocument/diagnostic`(`documentDiagnosticParams(path, diagnostics.resultId(path))`)을 보낸다. 앞 요청은 취소한다.
    - 응답은 `EditorDiagnostics.applyPull(path, response)`에 그대로 넘긴다(`full`/`unchanged`·`resultId` 저장은 Rust가 한다).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `gutter_shows_highest_severity_per_line`
  - `problems_sorted_by_severity_then_line_and_click_moves_caret`
  - `problems_empty_state_text`
  - `pull_requests_after_400ms_with_stored_result_id`
  - `pull_response_passed_to_apply_pull`
  - `pull_on_refresh_event`
  - `no_pull_when_unsupported`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 진단 거터와 파일별 문제 목록 추가`

---

### Task 10: 정의·구현·타입 정의 이동과 사용처 보기

**Files:**
- Create:
  - `app/lib/editor/intel/navigation.dart`
  - `app/lib/editor/desktop/intel/locations_view.dart`
  - `app/test/editor/intel/navigation_test.dart`

**Interfaces:**
- Consumes: Task 2 `positionParams`·`referencesParams`·`parseLocations`, 계약 2 `fs.read`(미리보기 줄), 계획 4 `openEditor(BuildContext, String path, {int? line, int? character})`, frb `Location { path, range }`
- Produces:
  - `abstract interface class EditorNavigator { Future<void> open(String path, {Pos? at}); }`
  - `class DesktopNavigator implements EditorNavigator`: `openEditor(context, path, line: at?.line, character: at?.character)`를 부른다. 이미 열린 탭이면 계획 4가 그 탭으로 간다.
  - `class NavigationActions`:
    - `Future<void> goTo(LspFeature kind)`(`definition|implementation|typeDefinition`, 메서드 `textDocument/definition` 등, params `positionParams`)
    - `Future<void> findReferences()`(`referencesParams(path, 캐럿, false)`)
    - 결과 0개면 "찾지 못했어요" 토스트, 1개면 바로 열고, 여러 개면 "사용처" 보기에 띄운다.
    - 여는 중 `fs_forbidden`이면 "프로젝트 밖 파일이라 열 수 없어요" 토스트를 띄운다.
  - `LocationsView`(side-panel "사용처"):
    - 파일별로 묶고 개수를 보인다. 행은 `줄` · 그 줄 미리보기이고 범위를 accent로 칠한다.
    - 미리보기는 파일마다 `fs.read` 한 번이다. 처음 50개 파일만 즉시 읽고 나머지는 펼칠 때 읽는다.
    - 제목은 "`name` 사용처 N개"다.
  - ⌘-클릭: 포인터 위치(`EditorGeometry.positionAt`)에서 정의로 간다. ⌘를 누른 채 올리면 그 단어에 밑줄을 긋는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `single_definition_opens_directly_at_range_start`
  - `multiple_results_populate_locations_view_grouped_by_file`
  - `empty_result_shows_not_found_toast`
  - `location_outside_project_shows_message`: 가짜 `open`이 `fs_forbidden`을 던지면 토스트 문구가 뜨고 예외가 새지 않는다.
  - `references_exclude_declaration`: `referencesParams`의 세 번째 인자가 `false`
  - `preview_reads_first_50_files_only`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 정의 이동과 사용처 보기 추가`

---

### Task 11: 호출·타입 계층

**Files:**
- Create: `app/lib/editor/desktop/intel/hierarchy_view.dart`, `app/lib/editor/intel/hierarchy.dart`, `app/test/editor/intel/hierarchy_test.dart`

**Interfaces:**
- Consumes: Task 2 `positionParams`·`hierarchyItemParams`·`parseHierarchyItems`·`parseCalls`, Task 10 `EditorNavigator`, frb `HierarchyItem { name, kind, detail, path, range, selectionRange, rawJson }`·`CallSite { item, ranges }`
- Produces:
  - `class HierarchyModel extends ChangeNotifier`:
    - `Future<void> start(HierarchyKind kind)`: `textDocument/prepareCallHierarchy` / `textDocument/prepareTypeHierarchy`(params `positionParams`) → `parseHierarchyItems`
    - `Future<void> expand(HierarchyNode n)`: 호출은 `callHierarchy/incomingCalls`·`outgoingCalls`(`hierarchyItemParams(n.item.rawJson)`) → `parseCalls(response, incoming)`, 타입은 `typeHierarchy/supertypes`·`subtypes` → `parseHierarchyItems`
    - `void flip()`
  - `enum HierarchyKind { calls, types }`. 방향은 호출에서 `incoming|outgoing`, 타입에서 `supertypes|subtypes`다.
  - 동작:
    - 노드는 펼칠 때만 요청하고 결과를 기억한다.
    - 깊이 상한은 없고, 순환하면(조상에 같은 `path`·`selectionRange`가 있으면) "(재귀)" 표시를 붙여 더 펼치지 않는다.
    - 루트가 0개면 "여기서는 계층을 볼 수 없어요"다.
  - `HierarchyView`(side-panel "계층"): 트리 행 30이다. 머리에 방향 전환 버튼을 두고, 행을 누르면 `selectionRange.start`로 연다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `prepare_then_incoming_calls_lazy`
  - `flip_to_outgoing_requests_outgoing`
  - `expand_sends_raw_item_json`
  - `type_hierarchy_supertypes_and_subtypes`
  - `recursive_item_marked_and_not_expandable`
  - `hidden_when_unsupported`: 메뉴 항목이 없다.
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 호출·타입 계층 보기 추가`

---

### Task 12: `WorkspaceEdit` 적용과 여러 파일 미리보기

**Files:**
- Create:
  - `app/lib/editor/intel/edit_applier.dart`
  - `app/lib/editor/desktop/intel/edit_preview.dart`
  - `app/test/editor/intel/edit_applier_test.dart`, `app/test/editor/intel/edit_preview_test.dart`

**Interfaces:**
- Consumes: Task 2 `IntelBridge.workspaceEditNeedsBase`·`workspaceEditToSteps`·`editStepToJson`·`IntelBridgeError`, 계약 2 `edit.apply { key, steps } → { applied, conflicts: [{ path, reason }] }`·`fs.read { path } → { text, binary, hash, read_only }`, 계획 4 `DocRegistry`(이 앱에 열린 문서 찾기)·`lineDiff`·`KrillEditorColors.diffAdded`·`diffRemoved`, frb `EditStep`(`Text { path, base, changes }`, `Create`, `Rename`, `Delete`)·`Base`·`PathBase`
- Produces:
  - `class EditApplier`:
    - 생성자: `EditApplier({required JsonRpc call, required IntelBridge bridge, required EditKey Function() newKey, required IntelDocument? Function(String path) openDoc, required PreviewPresenter preview})`
    - `Future<ApplyOutcome> apply(String editJson, {String? label, bool forcePreview = false})`:
      1. `needs = workspaceEditNeedsBase(editJson)`
      2. 각 경로의 기준: `openDoc(path)`가 있으면 `Base.version(doc.version)`, 없으면 `fs.read`의 `hash`로 `Base.hash`. 읽은 `text`는 미리보기에 쓴다. `fs_forbidden`·`not_found`·`fs_binary`면 그 경로를 `blocked(path, reason)`으로 둔다.
      3. `steps = workspaceEditToSteps(editJson, bases)`. `IntelBridgeError('lsp', code)`면 `ApplyOutcome.invalid(code)`(`unsupported_uri` "프로젝트 밖 문서를 바꾸는 편집이라 적용하지 않았어요", `edit_order`·`overlapping_edits`·`missing_base` "서버가 보낸 편집을 해석하지 못했어요").
      4. 바로 적용: `forcePreview`가 아니고, 막힌 경로가 없고, 단계가 하나뿐인 `Text`이며, 그 경로가 `editable`한 열린 문서이고, 기준이 그 문서의 현재 버전이면 `applyLocalEdits(changes)`로 적용한다(되돌리기 한 번).
      5. 그 밖은 미리보기를 띄우고, 확인하면 `edit.apply { key: newKey(), steps: 체크된 단계.map(editStepToJson) }` 한 번이다. 체크를 끈 파일의 `Text` 단계는 빼고, 파일 연산 단계는 끌 수 없다(뒤 단계가 그 결과에 기대므로).
      6. `applied: false`면 `ApplyOutcome.conflicts(list)`. 열린 문서의 `Rename`은 데몬의 `Doc{kind:"renamed"}`를 계획 4가 받아 탭 경로를 바꾼다.
    - `ApplyOutcome = applied | cancelled | conflicts(List<({String path, String reason})>) | blocked(List<({String path, String reason})>) | invalid(String code)`
  - `EditPreview`(대화 상자, 폭 760, `PreviewPresenter`의 데스크톱 구현):
    - 머리: `label`이 있으면 그것.
    - 왼쪽은 단계 목록이다. `Text`는 체크 상자(기본 켬) · 경로 · 바뀌는 곳 수, `Create`는 "새 파일" 표시 · 경로, `Rename`은 "이름 바꿈" · `from → to`, `Delete`는 경고 아이콘 · "지움" · 경로.
    - 오른쪽은 고른 `Text` 단계의 바뀌는 곳마다 앞뒤 3줄 문맥이다. 변경은 시작 위치 내림차순이라 모두 원래 좌표이므로, 변경마다 원래 줄 조각과 "시작 줄 앞부분 + 새 글자 + 끝 줄 뒷부분"을 만들어 `lineDiff`로 지운 줄·더한 줄을 칠한다(`KrillEditorColors.diffRemoved`·`diffAdded`). 원래 글자는 열린 문서면 그 문서, 아니면 2단계의 `fs.read` 결과다.
    - 막힌 경로는 그 행에 오류 아이콘과 이유("프로젝트 밖 파일이에요", "파일이 없어요", "바이너리 파일이에요")를 보이고 "적용"을 끈다.
    - 버튼은 "적용"(primary-button)과 "취소"다.
  - `ConflictsDialog`: "다른 곳에서 바뀐 파일이 있어 아무것도 바꾸지 않았어요" + `path · reason` 목록, 버튼은 "닫기"와(호출부가 주면) "다시 계산"이다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `needs_base_filled_with_version_for_open_and_hash_for_others`: 가짜 브리지가 받은 `bases`가 열린 `/a.rs` `Base.version(7)`, 닫힌 `/b.rs` `Base.hash(fs.read hash)`
  - `current_doc_only_applies_locally_as_one_undo`: `edit.apply` 0회, `applyLocalEdits` 1회
  - `multi_file_sends_steps_in_wire_shape`: `edit.apply`의 `steps`가 `editStepToJson` 결과와 같고 순서가 그대로다.
  - `file_operations_shown_and_sent`: `Create`·`Rename`·`Delete`가 미리보기에 보이고 체크를 끌 수 없으며 `edit.apply`에 들어간다.
  - `conflict_result_shows_list_and_nothing_changed`
  - `unchecked_file_excluded_from_edit_apply`
  - `forbidden_file_in_preview_blocks_apply`
  - `bridge_error_maps_to_invalid_outcome`: `lsp:unsupported_uri:` → `invalid('unsupported_uri')`와 문구
  - `preview_snippet_uses_line_diff_colors`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 여러 파일 편집 미리보기와 원자 적용 추가`

---

### Task 13: 이름 바꾸기

**Files:**
- Create: `app/lib/editor/desktop/intel/rename.dart`, `app/test/editor/intel/rename_test.dart`

**Interfaces:**
- Consumes: Task 2 `positionParams`·`renameParams`·`parsePrepareRename`·`parseRename`, Task 5 `PopupLayer` 슬롯 `rename`, Task 12 `EditApplier`, frb `PrepareRename { range, placeholder }`
- Produces:
  - `class RenameFlow { Future<void> start(); }`
  - 흐름:
    1. `prepareRename`을 지원하면 `textDocument/prepareRename`을 먼저 보낸다. `None`이거나 오류면 "여기서는 이름을 바꿀 수 없어요" 토스트를 띄운다. `placeholder`가 있으면 그것, `range`만 있으면 그 범위 글자, 둘 다 없으면(`defaultBehavior`) 캐럿 단어로 입력칸을 채운다. 지원하지 않으면 캐럿 단어를 쓴다.
    2. 입력칸은 그 단어 사각형 위에 붙는 팝업(폭은 단어 + 120, 최소 200)이다. Enter는 확인, Esc는 취소이고, 빈 이름이나 같은 이름이면 확인을 끈다.
    3. `textDocument/rename`(`renameParams`)을 보내고 `parseRename`으로 `WorkspaceEdit` 원문을 받는다. `None`이면 "바꿀 곳을 찾지 못했어요".
    4. `EditApplier.apply(editJson)`: 현재 파일 하나의 텍스트 편집이면 바로, 파일이 둘 이상이거나 파일 이름까지 바뀌면 미리보기다.
    5. 충돌이면 `ConflictsDialog`의 "다시 계산" 버튼이 3단계부터 다시 한다.
  - 임대가 없으면(`editable == false`) 메뉴에서 숨긴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `prepare_none_shows_cannot_rename`
  - `placeholder_prefills_input`
  - `default_behavior_uses_caret_word`
  - `single_file_applies_without_preview`
  - `multi_file_opens_preview`
  - `file_rename_in_edit_opens_preview_with_rename_row`
  - `conflict_offers_recompute_which_requests_rename_again`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 이름 바꾸기와 여러 파일 미리보기 연결`

---

### Task 14: 코드 액션·빠른 수정과 서버발 `workspace/applyEdit`

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/code_actions.dart`
  - `app/lib/editor/desktop/intel/server_requests.dart`
  - `app/test/editor/intel/code_actions_test.dart`, `app/test/editor/intel/server_requests_test.dart`

**Interfaces:**
- Consumes: Task 2 `codeActionParams`·`executeCommandParams`·`parseCodeActions`·`parseCodeAction`·`parseApplyEditRequest`, Task 3 `ServerRequestHandler`·`EditorDiagnostics`, Task 5 `PopupLayer` 슬롯 `menu`, Task 12 `EditApplier`, frb `CodeAction { title, kind, preferred, disabledReason, editJson, command, needsResolve, rawJson }`·`Command { title, command, argumentsJson }`·`ApplyEditRequest { label, editJson }`
- Produces:
  - `class CodeActionsController`:
    - `Future<void> openMenu()`: 캐럿 또는 선택 범위에 `textDocument/codeAction`을 보낸다. params는 `codeActionParams(path, 범위, 겹치는 진단 목록, [])`.
    - `ValueListenable<bool> bulbVisible`: 캐럿 줄에 진단이 있을 때만 캐럿 이동 300 ms 뒤 조용히 요청(앞 요청 취소)해, 결과가 있으면 거터에 전구 표시를 켠다. 진단 없는 줄에서는 요청하지 않는다(내 판단, 요청 수 억제).
  - 메뉴:
    - 순서는 `preferred` → `kind`가 `quickfix`로 시작 → `refactor` → `source` → 그 밖(`kind == null`인 Command 포함)이다. 묶음 사이에 구분선을 둔다.
    - `disabledReason`이 있으면 흐리게 보이고 이유를 붙인다.
    - 결과 0개면 "할 수 있는 동작이 없어요"다.
  - 실행:
    - `needsResolve`이고 `codeActionResolve`를 지원하면 `codeAction/resolve`(params `rawJson`) → `parseCodeAction`으로 바꾼다.
    - `editJson`이 있으면 `EditApplier.apply(editJson)`(현재 파일 하나면 바로, 아니면 미리보기). 취소·충돌이면 `command`를 실행하지 않는다.
    - 그 뒤 `command`가 있으면 `workspace/executeCommand`(`executeCommandParams(command.command, command.argumentsJson)`)를 보낸다. 실행 중 서버가 `workspace/applyEdit`를 보내면 아래 핸들러가 받는다(계획 2가 원인 요청 연결로 보낸다).
  - `class DesktopServerRequests implements ServerRequestHandler`:
    - `workspace/applyEdit`: `parseApplyEditRequest(jsonEncode(params))` → `EditApplier.apply(editJson, label: label)` → `{applied: true}` 또는 `{applied: false, failureReason}`(사용자 취소 `"cancelled"`, 충돌 `"conflict: <path>"`, 막힘 `"blocked: <path>"`, 해석 실패 `"invalid: <code>"`)
    - 미리보기가 떠 있는 동안 편집기 탭이 닫히거나 연결이 끊기면 대화 상자를 닫고 `applied: false, "cancelled"`로 답한다.
    - 그 밖의 메서드는 Task 3 규칙대로 `null`이다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `params_carry_overlapping_diagnostics_raw_json`
  - `menu_orders_preferred_quickfix_refactor_source`
  - `disabled_action_shown_with_reason_not_executable`
  - `resolve_called_when_needs_resolve_with_raw_json`
  - `edit_then_command_executes_in_order`
  - `cancelled_edit_skips_command`
  - `bulb_requests_only_on_lines_with_diagnostics`
  - `server_apply_edit_single_current_file_applies_and_replies_true`
  - `server_apply_edit_multi_file_preview_cancel_replies_false`
  - `apply_edit_preview_closed_replies_not_applied`: 미리보기 중 탭을 닫으면 `lsp.reply {result: {applied:false, failureReason:'cancelled'}}` 1회
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 코드 액션 메뉴와 서버발 편집 요청 처리 추가`

---

### Task 15: 문서 심볼(⌘⇧O)과 작업 공간 심볼(⌘T)

**Files:**
- Create: `app/lib/editor/desktop/intel/symbol_picker.dart`, `app/lib/editor/intel/symbols.dart`, `app/test/editor/intel/symbols_test.dart`

**Interfaces:**
- Consumes: Task 2 `documentParams`·`workspaceSymbolParams`·`parseSymbols`·`LspTarget.workspace`·`LspStatusModel.servers`·`LspDocNotOpen`, Task 10 `EditorNavigator`, GUI 계획 5의 팔레트 겉모습(`size.palette` 620, 위 60, 행 32, `surface.popover`)과 `score`, frb `Symbol { name, detail, kind, path, range, selectionRange, depth }`
- Produces:
  - `List<SymbolEntry> documentSymbolEntries(List<fx.Symbol> flat)`: Rust가 전위 순회로 편 목록(`depth`)에서 부모 이름 경로를 `container`로 붙인다. `SymbolEntry { fx.Symbol symbol; String container; }`
  - `List<LspTarget> workspaceTargets(List<LspServerStatus> servers, String spacePath)`: `running`이고 루트가 현재 space 경로 안(또는 space 경로가 루트 안)인 서버마다 `LspTarget.workspace(lang, root)` 하나. 최대 3개(동시 서버 상한).
  - `SymbolPicker`:
    - 모드 `document`(⌘⇧O): `textDocument/documentSymbol`(`documentParams`) 한 번을 받아 앱에서 퍼지로 거른다. 빈 입력이면 문서 순서다.
    - 모드 `workspace`(⌘T): 입력 150 ms 디바운스로 대상마다 `workspace/symbol`(`workspaceSymbolParams(query)`)을 보내고, 새 입력이 오면 앞 요청들을 모두 취소한다. 결과를 합쳐 이름 퍼지 점수순으로 200개까지 보인다. 범위가 (0,0)–(0,0)인 항목(range 없는 `WorkspaceSymbol`)은 파일 처음으로 연다(내 판단, resolve 안 씀).
    - 대상이 하나도 없거나 모든 대상이 `LspDocNotOpen`이면(계획 2: 그 저장소의 문서를 이 연결이 열어야 함) "이 저장소의 파일을 하나 열면 심볼을 찾을 수 있어요"를 보이고 입력을 끈다. 일부만 그러면 나머지 결과만 보인다.
    - 행은 종류 글자 · 이름(일치 글자 accent) · container 또는 `detail`(muted) · 파일 이름이다. Enter로 열고 Esc로 닫으면 연 곳으로 포커스가 돌아간다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `document_entries_get_container_path_from_depth`
  - `document_mode_filters_locally_without_new_request`
  - `workspace_targets_only_running_servers_under_space`
  - `workspace_mode_debounces_150ms_and_cancels_previous`
  - `workspace_results_merged_across_servers`
  - `doc_not_open_target_skipped_and_all_fail_shows_hint`
  - `escape_returns_focus_to_editor`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 문서·작업 공간 심볼 이동 추가`

---

### Task 16: 서식, 인레이 힌트, 의미 강조 요청

**Files:**
- Create:
  - `app/lib/editor/intel/formatting.dart`
  - `app/lib/editor/intel/inlay_hints.dart`
  - `app/lib/editor/desktop/intel/inlay_painter.dart`
  - `app/lib/editor/intel/semantic_controller.dart`
  - `app/test/editor/intel/formatting_test.dart`, `inlay_hints_test.dart`, `semantic_controller_test.dart`

**Interfaces:**
- Consumes: Task 2 `formattingParams`·`rangeFormattingParams`·`parseTextEdits`·`textEditsToChanges`·`rangeParams`·`parseInlayHints`·`documentParams`·`semanticTokensDeltaParams`·`parseSemanticTokens`·`decodeSemantic`·`CapabilityRegistry.legendOf`, Task 3 `onRefresh`, Task 4 `IntelDecorations.setSemantic`·`clearSemanticLines`, Task 5 `EditorGeometry.visibleLines`·`lineEndX`, 계획 4 `resolveEditorConfig`(`EditorConfig { useTabs, indentSize }`), frb `InlayHint { position, label, kind, paddingLeft, paddingRight }`·`SemanticTokens { resultId, data }`
- Produces:
  - `Future<void> formatDocument(IntelDocument doc, LspClient c, IntelBridge b, CapabilityRegistry caps, EditorConfig config)`:
    - 선택이 있고 `rangeFormatting`을 지원하면 `rangeFormattingParams`, 아니면 `formattingParams`. `tabSize = config.indentSize`, `insertSpaces = !config.useTabs`.
    - 결과는 `parseTextEdits` → `textEditsToChanges` → `applyLocalEdits` 한 번이다. 응답 전에 문서 버전이 바뀌었으면 버리고 "서식 중에 문서가 바뀌어 취소했어요"를 띄운다.
    - 저장할 때 서식은 하지 않는다(내 판단, 에이전트 변경과 충돌 줄이기).
  - `class InlayHintsController`:
    - 보이는 줄 ± 20줄을 범위로, 스크롤·변경 300 ms 뒤 `textDocument/inlayHint`(`rangeParams`)를 보낸다(앞 요청 취소). `workspace/inlayHint/refresh` 이벤트 때도 다시 보낸다. 문서별 결과는 줄 번호 키로 둔다.
    - 켜고 끄기는 앱 로컬 설정이고 기본은 켬이다.
  - `InlayPainter`: re_editor 본문에 가짜 글자를 끼우지 않고, 각 줄의 힌트 `label`(Rust가 조각을 이어 줌)을 **줄 끝 뒤**(`lineEndX + 16`)에 `text.muted` 기울임 없이 `  `로 이어 그린다(내 판단: 줄 안에 끼우면 문단 offset과 캐럿 계산이 깨지므로, 줄 안 표시는 re_editor 패치가 필요한 다음 단계로 둔다).
  - `class SemanticTokensController`:
    - legend가 있는 언어만 동작한다(`caps.legendOf(lang)`).
    - 열 때와 `workspace/semanticTokens/refresh` 때 `textDocument/semanticTokens/full`(`documentParams`). 변경 500 ms 뒤 `semanticTokensDelta`를 지원하고 이전 `resultId`가 있으면 `textDocument/semanticTokens/full/delta`(`semanticTokensDeltaParams`), 아니면 `full`. 앞 요청은 취소한다.
    - 응답은 `parseSemanticTokens(response, 이전 data)`. `lsp:bad_semantic_delta:` 오류면 `full`로 한 번 다시 요청한다. `None`이면 의미 스팬을 비운다.
    - `decodeSemantic(legend, data)`의 `LineSpans`를 줄 맵으로 바꿔 `IntelDecorations.setSemantic`에 넘긴다.
    - 변경 즉시 바뀐 줄의 의미 스팬을 지우고 아래 줄을 줄 수 차이만큼 옮긴다(`clearSemanticLines`). 오래된 색이 엉뚱한 글자에 남지 않게 한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `range_formatting_used_for_selection_when_supported`
  - `format_options_from_editorconfig`
  - `format_result_applied_as_one_local_edit`
  - `format_dropped_when_version_changed`
  - `inlay_requests_visible_range_plus_20_lines_debounced_and_cancels_previous`
  - `inlay_refresh_event_rerequests`
  - `semantic_full_then_delta_with_previous_result_id`
  - `bad_semantic_delta_falls_back_to_full_once`
  - `semantic_spans_on_edited_line_cleared_immediately`
  - `no_semantic_without_legend`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 서식·인레이 힌트·의미 강조 연결`

---

### Task 17: 언어 서버 상태줄과 설치 안내

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/lsp_status_bar.dart`
  - `app/test/editor/intel/lsp_status_bar_test.dart`
- Modify: 계획 4의 편집기 탭 위젯(`app/lib/editor/desktop/editor_tab_view.dart`, 아래쪽에 상태줄 자리)

**Interfaces:**
- Consumes: Task 2 `LspStatusModel`(`servers`·`notInstalled`·`progress`·`stop`·`refresh`·`setVisible`), Task 3 `EditorDiagnostics.countsFor`, Task 16 인레이 토글
- Produces:
  - 상태줄(높이 24, `surface.chrome`, 위 경계 `border.default`). 왼쪽부터:
    - `✕ 3  △ 2`(현재 파일 진단 수, 누르면 "문제" 보기)
    - `줄:열`
    - 현재 문서 언어의 서버(`javascript`면 `typescript` 항목): `rust-analyzer · 412 MB · 실행 중` + "끄기" icon-button
      - 이름은 `LspServerStatus.server`, 메모리는 `footprintBytes`를 MB(10⁶, 정수)로 보인다.
      - `state`: `starting` "켜는 중", `running` "실행 중", `restarting` "다시 켜는 중", `failed` "멈췄어요", `stopping` "끄는 중". `failed`면 툴팁 "언어 서버가 계속 꺼져 멈췄어요. 파일을 다시 열면 다시 켜요"(계획 2: 문서를 새로 열면 `failed`가 풀림).
      - 그 언어 서버가 목록에 없으면 "언어 서버 꺼짐"이다(파일을 열면 켜짐).
    - 진행 중이면 그 문구(예: "indexing 42%")
    - 인레이 힌트 토글
  - 서버 항목을 누르면 `refresh()` 뒤 모든 서버 목록 팝업을 연다(서버 이름 · 언어 · 루트 이름 · 메모리 · 상태 · 끄기).
  - 설치 안내: 현재 문서 언어가 `notInstalled`에 있으면 편집기 위쪽 띠를 띄운다.
    - 문구: "{언어} 언어 서버가 설치돼 있지 않아 코드 분석을 쓸 수 없어요"
    - `install`(데몬이 준 `data.install`)이 있으면 명령 글자와 "복사" 버튼을 둔다. 없으면 문구만 둔다. 앱은 설치 명령 표를 따로 두지 않는다(데몬 표가 원본, 계획 2 Task 3).
    - "닫기"로 닫으면 그 언어는 앱을 다시 켤 때까지 띠를 띄우지 않는다.
    - 이때 언어 서버 메뉴 항목은 모두 숨긴다.
  - 상태줄이 보이는지(`setVisible`)는 편집기 탭 위젯의 표시 여부로 정한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `server_name_from_status_and_memory_in_mb`
  - `five_states_localized`
  - `javascript_doc_shows_typescript_server`
  - `stop_calls_lsp_stop_then_refreshes`
  - `server_list_popup_refreshes_on_open`
  - `not_installed_shows_banner_with_install_command_and_copy`
  - `not_installed_without_command_shows_text_only`
  - `banner_dismissed_stays_hidden_for_lang`
  - `diagnostic_counts_click_opens_problems_view`
  - `hidden_status_bar_stops_timers`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 언어 서버 상태줄과 설치 안내 추가`

---

### Task 18: 저장소 전체 검색·바꾸기

**Files:**
- Create:
  - `app/lib/editor/search/search_model.dart`
  - `app/lib/editor/search/replace_planner.dart`
  - `app/lib/editor/desktop/search_view.dart`
  - `app/test/editor/search/search_model_test.dart`, `replace_planner_test.dart`, `search_view_test.dart`
- Modify: `app/lib/desktop/side_panel.dart`(보기 "검색")

**Interfaces:**
- Consumes: 계약 2 `search.text { key, root, query, regex, case, word, include, exclude } → { id }`, `search.cancel { id }`, 이벤트 `{type:'search_hits', id, hits:[{path, line, character, end_character, preview}], done, truncated}`(계획 4 `MachineState.rawEvents`에서 거름), `fs.read`, Task 2 `IntelBridge.expandReplacement`·`IntelBridgeError`, Task 12 `EditApplier`의 미리보기·`edit.apply` 경로, 계획 4 `DocRegistry`
- Produces:
  - `class SearchQuery { String text; bool regex, caseSensitive, word; List<String> include, exclude; }`
    - include·exclude 입력칸은 쉼표로 나눈 glob이다.
  - `class SearchHit { String path; int line, character, endCharacter; String preview; }`
  - `class SearchModel extends ChangeNotifier`:
    - `void update(SearchQuery q)`: 300 ms 디바운스. 앞 검색이 진행 중이면 `search.cancel`을 보낸 뒤 시작한다.
    - `void cancel()`
    - `Map<String, List<SearchHit>> byFile`(도착 순서 유지), `bool running`, `bool truncated`, `String? error`, `SearchQuery? lastQuery`(바꾸기는 이 질의만 쓴다)
    - 다른 `id`의 이벤트는 버린다. 패널을 닫거나 space를 바꾸면 `cancel()`이다.
    - `search_too_many`면 "다른 검색이 끝난 뒤 다시 찾아 주세요", `invalid_params`면 정규식일 때 "정규식을 해석하지 못했어요. 식을 고쳐 다시 찾아 보세요"를 `error`에 넣는다.
  - `replace_planner.dart`: `Future<ReplacePlan> planReplace({required SearchQuery q, required String replacement, required Map<String, List<SearchHit>> hits, required IntelBridge bridge, required Future<({String text, String hash})> Function(String path) read, required IntelDocument? Function(String path) openDoc})`
    - 파일마다 글자와 기준을 얻는다: 이 앱에 열린 문서면 그 문서의 `text`와 `Base.version(doc.version)`, 아니면 `read`의 `text`·`Base.hash(hash)`.
    - hit마다 그 줄의 `character..endCharacter`를 `matched`로 꺼낸다. 다음 중 하나면 그 파일 전체를 `skipped(path, reason)`으로 뺀다(Dart `RegExp`로 다시 찾지 않는다, 계약 2):
      - 그 줄이 `preview`를 포함하지 않는다 → `"changed_since_search"`
      - 정규식이 아니면 `matched`가 질의와 같지 않다(`caseSensitive`가 아니면 대소문자 무시) → `"changed_since_search"`
      - 정규식이면 `expandReplacement(q.text, q.caseSensitive, matched, replacement)`가 `search:no_match:`를 던진다 → `"cannot_replace"`(검색 뒤 바뀌었거나 줄 끝에서 잘린 여러 줄 일치)
    - 치환 글자: 정규식이면 `expandReplacement` 결과, 아니면 `replacement` 그대로.
    - 파일마다 `fx.EditStep.text(path, base, changes)`를 만든다. `changes`는 hit을 시작 위치 내림차순으로 정렬한 `Change(range: (line, character)–(line, endCharacter), text: 치환)` 목록이다(계약 1).
    - 결과: `ReplacePlan { List<fx.EditStep> steps; List<({String path, String reason})> skipped; }`. `search:invalid_pattern:`이면 `ReplacePlan.invalid`.
  - `SearchView`:
    - 입력: 검색어, 바꿀 글자(펼침 토글), 토글 3개(`.*`, `Aa`, `ab`), 포함·제외. 정규식이 켜져 있으면 바꿀 글자 칸 아래 도움말 "그룹은 `${1}`처럼 중괄호로 써요"(Rust `$1a`는 이름 `1a`로 읽힘, 계획 3 Task 14).
    - 결과는 파일별 트리(경로 · 개수)이고, 행은 `줄` · 미리보기다. 일치 글자는 미리보기 안의 일치 위치(`character - 미리보기 시작`)로 칠한다. 미리보기 시작은 `preview`를 그 줄에서 찾을 수 없으면 칠하지 않는다.
    - 진행 중이면 "찾는 중… N개"와 "멈추기"를 보인다.
    - 잘렸으면 "결과가 1만 개를 넘어 앞부분만 보여요"를 보인다.
    - 행을 누르면 그 위치로 연다(Task 10 `EditorNavigator`).
    - "모두 바꾸기"는 `planReplace` → Task 12 미리보기(빠진 파일은 경고 행 "검색 뒤 바뀌어 뺐어요" 또는 "이 일치는 바꿀 수 없어 뺐어요") → `edit.apply { key, steps }` 한 번이다. 파일 행의 "이 파일 바꾸기"는 그 파일만이다. 충돌이면 `ConflictsDialog`, 적용 뒤 같은 질의로 다시 찾는다.
  - ⌘⇧F로 열고, 편집기 선택이 있으면 검색어를 채운다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `typing_debounced_300ms_and_previous_search_cancelled`
  - `hits_from_other_id_ignored`
  - `event_tag_is_search_hits_with_end_character`
  - `hits_grouped_by_file_in_arrival_order`
  - `truncated_shows_cap_message`
  - `closing_panel_cancels_running_search`
  - `literal_replace_uses_hit_range`: hit (3, 4–7) → `Change((3,4)–(3,7), 치환)`, 기준 `Base.hash`
  - `regex_replacement_uses_expand_replacement`: `(\w+)_id` → `${1}Id`, 가짜 브리지가 받은 인자가 질의·대소문자·`matched`·바꿀 글자
  - `file_changed_since_search_is_excluded`: 읽은 줄에 `preview`가 없으면 그 파일이 `skipped`이고 단계에 없다.
  - `no_match_from_bridge_skips_file_as_cannot_replace`
  - `open_document_uses_version_base_and_buffer_text`
  - `changes_sorted_descending_per_file`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 저장소 전체 검색·바꾸기 화면 추가`

---

### Task 19: 빠른 열기 ⌘P

**Files:**
- Create: `app/lib/editor/desktop/quick_open.dart`, `app/lib/editor/search/path_fuzzy.dart`, `app/test/editor/search/quick_open_test.dart`

**Interfaces:**
- Consumes: 계약 2 `search.files { root } → { paths, truncated }`(`root` 상대 경로), GUI 계획 5 `score`, Task 10 `EditorNavigator`
- Produces:
  - `int? scorePath(String query, String relPath)`
    - 파일 이름 부분이 맞으면 `score(query, basename) * 2`를 쓴다.
    - 아니면 `score(query, relPath)`이고, `/` 바로 뒤 글자 일치에 가산점을 준다.
    - 질의에 `/`가 있으면 경로 전체로만 본다.
  - `({String query, int? line, int? column}) parseQuickOpenInput(String s)`: `foo.rs:42`, `foo.rs:42:7`(1-based 입력, 열 때 0-based로 바꿈)
  - `class QuickOpenModel`:
    - 루트(현재 space 경로)별 경로 목록을 30초 동안 하나만 기억한다. 열 때 기억이 30초를 넘었으면 기억한 목록을 바로 보이고 새로 받아 바꾼다.
    - 최근 연 파일은 20개까지 앱 로컬에 두고, 빈 입력에서 먼저 보인다.
    - 결과는 50개다.
    - `truncated`면 목록 끝에 "파일이 많아 일부만 찾았어요"를 붙인다.
  - `QuickOpen`: 팔레트 겉모습(620, 위 60, 행 32)이다. 행은 파일 이름(일치 accent) · 상위 경로(muted)이고, Enter로 `root`와 이은 절대 경로를 열고 줄이 있으면 그 줄로 간다.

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

### Task 20: 테스트·`main` 옆 ▶ 실행

**Files:**
- Create:
  - `app/lib/editor/run/run_targets_model.dart`
  - `app/lib/editor/run/run_launcher.dart`
  - `app/lib/editor/desktop/run_gutter.dart`
  - `app/test/editor/run/run_test.dart`
- Modify: 편집기 탭에서 `GutterModel`을 만드는 곳(`app/lib/editor/desktop/editor_tab_view.dart`, ▶ 열 등록)

**Interfaces:**
- Consumes:
  - 계약 2 `fs.project_dir { path } → { dir }`, `editor.settings { lang } → { run_templates: Vec<RunTemplate> }`(계획 1 Task 6)
  - 계약 4 `runTargets(lang, path, root, cwd, text, templates) -> List<RunTarget { line, kind, name, command, cwd }>`(Task 2 `IntelBridge.runTargets`)
  - 기존 RPC `run { argv, cwd, env, label, cols, rows } → { id }`(`crates/krill-protocol/src/api.rs` `RunParams`)
  - `addTab(spaceId, term: id, title: …)`(`app/lib/model/layout_editor.dart`)와 `LayoutEditor.apply`
  - 현재 space(`Space.id`, `Space.path`), 계획 4 `GutterColumn`
- Produces:
  - `class RunTargetsModel`:
    - 문서를 열 때 `fs.project_dir { path }`를 한 번 불러 `cwd`를 기억한다(문서가 `renamed`되면 다시 부름). 실패하면 `cwd = space.path`다.
    - 문서를 열 때 `editor.settings { lang }`도 한 번 불러 `run_templates`를 기억한다(데몬 머신 `config.toml [editor.run.<lang>]`, 없으면 빈 목록). 실패하면 빈 목록이다.
    - 열 때와 마지막 변경 500 ms 뒤 `runTargets(lang, path, space.path, cwd, text, templates)`를 부른다(`templates`는 위 `run_templates`). 읽기 전용 큰 문서(5만 줄 초과)에서는 부르지 않는다.
    - `Map<int, List<fx.RunTarget>> byLine`
  - `Future<int> launchRunTarget({required fx.RunTarget t, required Space space, required JsonRpc call, required LayoutEditor layout})`:
    - `run` 인자:
      - `argv: ['/bin/sh', '-c', '${t.command}; exec "\${SHELL:-/bin/sh}" -l']`: 명령이 끝나도 결과를 읽을 수 있게 셸로 남긴다(내 판단).
      - `cwd: t.cwd`(데몬의 `fs.project_dir`로 구한 폴더, 계약 4), `env: []`, `label: '▶ ${t.name}'`, `cols: 120`, `rows: 32`(붙을 때 페인이 다시 맞춘다)
    - 그 뒤 `addTab(space.id, term: id, title: '▶ ${t.name}')`로 탭을 열고 그 탭을 활성으로 만든다.
    - `LayoutConflict`면 터미널은 그대로 두고 "탭을 열지 못했어요. 이동…에서 찾을 수 있어요" 토스트를 띄운다.
  - `GutterColumn runGutterColumn(RunTargetsModel m, …)`(`id: 'run'`, `width: 16`):
    - 줄에 대상이 하나면 누르는 즉시 실행하고, 둘 이상이면 이름 메뉴를 연다.
    - `kind == test`면 "테스트 실행: name", `main`이면 "실행: name"을 툴팁으로 보인다.
    - `command`가 빈 문자열이면(C처럼 기본 템플릿이 없고 `config.toml [editor.run.<lang>]`도 없음) ▶를 흐리게 두고 "이 언어는 실행 명령을 정하는 설정이 아직 없어요"를 툴팁으로 보인다.
  - 읽기 전용이어도 ▶는 보인다(실행은 문서를 바꾸지 않음).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `project_dir_and_settings_requested_once_and_passed`: `fs.project_dir`·`editor.settings`가 각각 1회이고, 가짜 브리지가 받은 `runTargets` 인자가 `(lang, path, space.path, dir, text, run_templates)`
  - `project_dir_failure_falls_back_to_space_path`
  - `settings_failure_passes_empty_templates`
  - `targets_recomputed_500ms_after_change`
  - `launch_calls_run_with_shell_wrapped_command_and_target_cwd`: argv·cwd(`t.cwd`)·label이 위 값과 같다.
  - `launch_adds_tab_with_term_and_title`
  - `layout_conflict_keeps_terminal_and_shows_toast`
  - `two_targets_on_line_open_menu`
  - `empty_command_disabled_with_hint`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 손 확인** — 이 저장소(Rust)의 `crates/krill-editor` 파일에서 `#[test]` 옆 ▶ → 새 탭이 `crates/krill-editor`에서 `cargo test … -- --exact`를 돌리고 끝난 뒤 셸이 남는지 본다.
- [ ] **Step 6: 커밋** — `feat(app): 테스트·main 옆 실행 버튼 추가`

---

### Task 21: 단축키·팔레트 명령·문맥 메뉴와 언어별 손 확인

**Files:**
- Create:
  - `app/lib/editor/desktop/intel/editor_shortcuts.dart`
  - `app/lib/editor/desktop/intel/intel_commands.dart`
  - `app/lib/editor/desktop/intel/context_menu.dart`
  - `app/test/editor/intel/shortcuts_test.dart`
  - `app/tool/editor_servers.sh`(언어 서버 설치 여부 출력)
- Modify: `app/lib/desktop/palette.dart`(명령 공급자 등록), 계획 4 `EditorView`(Shortcuts·오른쪽 클릭)

**Interfaces:**
- Consumes: Task 6–20의 동작, Task 2 `CapabilityRegistry.supports`·`LspStatusModel.notInstalled`, 계획 4 `EditorShortcuts`(계약 5의 편집 단축키와 겹치지 않게 확인)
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
  - `no_conflict_with_plan4_editor_shortcuts`: 위 키 중 `EditorShortcuts`와 같은 것이 없다.
  - `f2_moves_to_next_problem_wrapping`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter analyze && flutter test`)
- [ ] **Step 5: `app/tool/editor_servers.sh` 작성** — 열 개 언어의 서버 명령(`rust-analyzer`, `vtsls`|`typescript-language-server`, `dart`, `jdtls`, `kotlin-lsp`, `Microsoft.CodeAnalysis.LanguageServer`|`csharp-ls`, `clangd`, `basedpyright-langserver`|`pyright-langserver`, `gopls`)이 PATH에 있는지 `lang ok|missing` 줄로 출력한다.
- [ ] **Step 6: 언어별 손 확인** — 아래 표의 언어 중 `editor_servers.sh`가 `ok`인 것만 한다. 빠진 언어는 설치 안내 띠와 데몬이 준 설치 명령이 뜨는지만 본다. 결과(언어 × 항목 통과·실패·건너뜀)를 보고에 넣는다.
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
    | C | `main.c` + `compile_commands.json` | 흐린 ▶ 확인 |
    | Python | `pytest` 파일 하나 | `pytest <file>::<name>` |
    | Go | `go mod init smoke` + `_test.go` | `go test -run` |

  - 추가로 한 번씩 확인한다:
    - 언어 서버 3개를 켠 뒤 4번째 언어 파일을 열면 상태줄에서 가장 오래된 서버가 사라진다.
    - 상태줄 "끄기"로 서버가 꺼진다.
    - 코드 액션 중 파일을 옮기는 리팩터링(예: Rust "move module to file")이 미리보기에 "새 파일"·"이름 바꿈" 행으로 보이고 적용된다(서버가 제공하는 경우).
    - 긴 `references` 도중 다른 위치에서 다시 요청하면 앞 요청이 취소된다(데몬 로그의 `$/cancelRequest`).
    - 편집기 탭을 모두 닫으면 상태줄 조회가 멈춘다(앱 로그로 확인).
- [ ] **Step 7: 커밋** — `feat(app): 편집기 코드 분석 단축키·팔레트 명령과 언어별 확인 도구 추가`

---

## 개요 반영 결과

개요의 "(5-N)" 결정을 이 계획에 반영한 결과다. 번호는 초안 끝 메모 번호와 같다.

1. **capabilities(5-1):** `lsp.status`의 `LspServer.capabilities` 원문으로 `ServerCapabilities`(제공자 플래그·트리거)와 `semanticLegend`를 만든다(Task 2). 못 받은 언어는 의미 강조·pull 진단만 끈다.
2. **취소(5-2):** `lsp.request { request_id, target, method, params }`, `lsp.cancel { request_id }`, `lsp_cancelled`를 `LspCall`로 감쌌다. 늦은 응답을 버리기만 하던 임시 처리를 "앞 요청 취소 + 세대 번호 검사"로 바꿨다(Task 2, 6–9, 11, 14–16).
3. **LSP JSON은 Rust(5-3):** Dart의 `lsp_types.dart`·`parseLocations`·`flattenDocumentSymbols`·`parseMarkup`(JSON 부분)·`decodeSemanticTokens`·`applySemanticDelta`·`semanticKind`·`parseWorkspaceEdit`·`UnsupportedPlan`·`DiagnosticStore`를 걷어냈다. params는 `*Params`, 응답은 `parse*`(응답 전체), 편집은 `workspaceEditNeedsBase` → 기준 채우기 → `workspaceEditToSteps` → `edit.apply`다. 진단은 Rust `Diagnostics`를 감싼 `app/lib/editor/diagnostics.dart`의 `EditorDiagnostics`(계획 7 재사용)다.
4. **상태 값·서버 이름(5-4):** `server` 필드를 그대로 보이고, 다섯 상태를 모두 옮긴다(Task 17). 상태 변화 이벤트가 없으므로 조회 시점 일곱 가지를 `LspStatusModel`에 정했다(Task 2).
5. **검색 바꾸기(5-5):** `SearchHits.end_character`로 범위를 만들고, 정규식 치환은 `expandReplacement`로 한다. Dart `RegExp` 재검색을 없앴고, 바뀐 파일은 `preview`·일치 글자 재확인으로 뺀다. 이벤트 태그는 `"search_hits"`다(Task 18).
6. **작업 공간 대상(5-6):** ⌘T는 `LspTarget.workspace(lang, root)`로 실행 중인 서버마다 보낸다. 계획 2의 "그 `(root, lang)`에 이 연결이 연 문서가 있어야 함" 제한 때문에 `doc_not_open`인 대상은 건너뛰고, 모두 그러면 안내를 보인다(Task 15).
7. **실행 작업 폴더(5-7):** `fs.project_dir`로 받은 `dir`을 `runTargets(lang, path, root, cwd, text, templates)`의 `cwd`로, `editor.settings`로 받은 `run_templates`를 `templates`로 넘기고, 터미널은 `RunTarget.cwd`에서 연다(Task 20).
8. **요청 키·오류(5-8, 5-9):** 변경 요청 키와 LSP `request_id`는 `EditorDocument.requestKey()`(생성 코드를 최상위 `nextEditKey()`로 옮김)에서 나온다. `data.install`을 읽으려고 Task 1이 브리지 오류 문자열에 `data`를 싣고 `RpcFailure.data`를 더한다. 앱의 설치 명령 표(`install_hints.dart`)는 없앴다.
9. **이벤트 태그(5-10):** `"lsp"`, `"search_hits"`를 `MachineState.rawEvents`에서 거른다. `MachineState` 수정은 뺐다(계획 4 Task 4가 함).
10. **파일 연산(5-11):** `Create`·`Rename`·`Delete`를 미리보기에 보이고 적용한다. "리소스 작업 거절" 테스트를 지우고 보이고·보내는 테스트로 바꿨다(Task 12, 13).
11. **계획 4 이름(5-12):** `editorSpanBuilder(extra:)`·`RangeStyle`·`applyRangeStyles`, `GutterModel.columns`·`GutterColumn`, `EditorView.editorKey`와 P6 `positionAt`·`caretRect`·`rangeRects`·`visibleLines`·`visibleLinesListenable`, `docLineOf`/`displayLineOf`, `openEditor`, `MachineState.rawEvents`, `lineDiff`, `DocRegistry`, `KrillEditorColors`, `resolveEditorConfig`, `EditorShortcuts`에 어댑터를 맞췄다.

계획 3·4에 없어 이 계획이 정하거나 가정한 것(개요 담당 확인 필요):

- **브리지 오류의 `data`:** 계획 1–4 어디에도 RPC 오류 `data`를 앱에 넘기는 길이 없어 Task 1이 `crates/krill-bridge/src/api/session.rs`의 `rpc_error`를 고친다(`rpc:<code>:<message>\ndata:<JSON>`). 계약 2 "앱은 `message` 앞부분으로 가린다"는 그대로다.
- **`EditorDocument` 넓히기:** `EditorDocument.applyLocalEdits`(`Change` 목록을 받는 얇은 위임)와 `changeBatches`는 계획 4 이름 표에 없어 Task 2가 더한다. 실제 적용은 계획 4 P10의 컨트롤러 `applyLocalEdits`가 하고, 계획 6 Task 11이 여러 커서로 넓히는 것도 그 컨트롤러 메서드다.
- **frb enum의 Dart 모양:** `EditStep`·`Base`를 frb가 내는 variant 클래스(`EditStep_Text` 등, 튜플 variant 필드 `field0`)로 읽는다고 가정했다. `editStepToJson`(Task 2)이 이 모양에 의존하는 유일한 곳이다.
- **시그니처 도움말 `context`:** 계획 3의 `positionParams`에 `context`가 없어 재트리거 정보(`isRetrigger`, `activeSignatureHelp`)를 보내지 않고, 활성 시그니처는 앱이 기억한다(Task 7).
- **완성 Tab 바꾸기 범위:** 계획 3이 `InsertReplaceEdit`의 `insert` 범위만 넘기므로 Tab의 바꾸기 범위는 앱이 캐럿 뒤 식별자 끝까지로 넓혀 만든다(Task 6).
- **`changeAnnotations`:** 계획 3이 무시하므로 "확인 필요" 표시로 미리보기를 강제하던 규칙을 없앴다. 현재 문서 하나의 텍스트 편집만 바로 적용하고 나머지는 늘 미리보기다(Task 12).
- **`window/showMessageRequest`:** 계획 2의 데몬이 `null`로 직접 답하므로 앱의 동작 버튼 토스트를 없앴다. `window/showMessage` 알림은 토스트로 보인다(Task 3).
- **codeLens:** 계획 3이 `parseCodeLenses`를 내지만 이 계획 범위(개요 계획 목록)에 없어 쓰지 않는다.
