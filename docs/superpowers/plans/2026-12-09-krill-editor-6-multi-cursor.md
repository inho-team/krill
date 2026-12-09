# krill 편집기 계획 6 — 여러 커서·여러 선택 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 저장소 안 re_editor 사본의 선택 모델을 "정렬되고 겹치지 않는 선택 목록 + 주 선택"으로 바꾸고, 모든 편집 연산·입력기·그리기·제스처·단축키를 여러 커서에 맞추며, 한 번의 편집을 `doc.change` 한 번(변경 여러 개)과 `Highlighter.edit` 한 번으로 보낸다.

**Architecture:** 단일 선택 경로는 상류 코드와 계획 4 패치 그대로 두고, 선택이 둘 이상일 때만 새 part 파일의 "커서별 편집 생성기 + 일괄 적용 엔진"으로 보낸다. 엔진은 커서마다 `(바꿀 범위, 넣을 글, 커서 위치)`를 만들고, 겹침을 자른 뒤 한 번의 오름차순 패스로 새 `CodeLines`를 만들어 `value`를 한 번만 바꾼다. 그래서 되돌리기 기록은 한 노드가 된다. 결과는 계획 4가 단일 커서용으로 만든 `lastEditBatch`(문서 줄 기준, 시작 위치 내림차순)를 여러 편집으로 넓혀 낸다. 계약 1에 따라 묶음의 변경은 순차 적용되고, 내림차순이라 "모두 원본 기준"으로 읽어도 결과가 같다. 앱은 계획 4의 송신 경로를 그대로 써서 묶음을 `doc.change` 한 번과 `Highlighter.edit(changes, newVersion)` 한 번으로 보낸다. 화면 줄↔문서 줄 변환은 계획 4의 것(`EditorDocument.docLineOf`/`displayLineOf`와 그 아래 re_editor 변환)을 쓰고 따로 만들지 않는다. 기존 파일은 분기 한 줄과 표시 주석 `// KRILL(multi-cursor)`만 고쳐 상류 변경을 체리픽하기 쉽게 둔다.

**Tech Stack:** Flutter 3.50.1 / Dart 3.14.0, 저장소 안 re_editor 사본(`app/third_party/re_editor/`, 0.10.0 이후 고정 커밋), `flutter_test`, `integration_test`·`flutter_driver`(SDK, profile 측정).

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) (§4 기본 편집, §7 re_editor 의존 방식). 계획 사이 계약은 [2026-12-09-krill-editor-0-overview.md](2026-12-09-krill-editor-0-overview.md). 근거 소스: re_editor 0.10.0(`code_line.dart`, `_code_line.dart`, `_code_field.dart`, `_code_input.dart`, `_code_selection.dart`, `code_shortcuts.dart`, `_code_shortcuts.dart`, `_code_editable.dart`), 시험 구현 `spike/editor-re-editor`의 `spikes/flutter-editor/RESULTS.md` §5와 `lib/src/ime.dart`(`MacImeSimulator`).

## Global Constraints

- 선행: 계획 4가 끝나 `app/third_party/re_editor/`와 `PATCHES.md`, `EditorDocument`(`app/lib/editor/document.dart`), 단일 커서용 `lastEditBatch`, `docLineOf`/`displayLineOf`, ⌘D→⌘⇧K 줄 삭제 이동 패치, 줄 복제 연산이 있다. 계획 4 Task 1의 디자인 토큰이 합쳐진 뒤 시작한다(계약 5). 여러 커서 패치는 계획 4·5의 다른 re_editor 패치보다 **나중에** 넣는다(설계 §7).
- 계획 4에 기대는 이름은 계획 4의 실제 이름이 기준이다. 이 계획에 적은 이름(끝 절 "개요 반영 결과" 목록)과 다르면 이 계획 쪽을 계획 4에 맞춰 읽는다.
- 이 패치 뒤에는 상류를 따라가지 않고 우리 사본을 유지한다. 상류 수정은 체리픽으로만 가져온다(설계 §7).
- 위치는 `{ line, character }`, `character`는 UTF-16 코드 단위다. Dart 문자열 offset을 그대로 쓴다(계약 1).
- 변경은 `{ range: Option<Range>, text }` 모양이고, 한 요청 안의 변경 목록은 **순차 적용**한다(계약 1). 여러 커서 편집은 시작 위치 내림차순으로 낸다. 한 번의 편집은 `doc.change { key, path, version, changes: Vec<Change> }` 한 번과 `Highlighter.edit(changes, new_version)` 한 번이다(계약 2·4·5).
- 프로토콜에 쓰는 줄은 문서 줄이다. re_editor 선택 줄(화면 줄)은 계획 4의 변환으로 바꾼다(계약 1·5).
- 단축키는 개요 계약 5 표를 따른다(macOS 기준, Windows는 ⌘→Ctrl, ⌥→Alt).
- 편집 상한: 5만 줄 또는 5 MB를 넘으면 읽기 전용(계획 공통 상한). 읽기 전용이면 여러 선택은 만들 수 있지만 편집은 막는다.
- 프레임 예산: 120 Hz 기준 8.33 ms(설계 시험 결과와 같은 기준).
- 실패 조건: 한글 조합 중 글자가 자모로 들어가거나 Backspace 취소가 남으면 실패다(설계 "실패 조건").
- 커서 수 상한 `kCodeMaxSelections = 10000`(VS Code `editor.multiCursorLimit` 기본값과 같음, 내 판단).
- 각 태스크 커밋 전에 `cd app/third_party/re_editor && flutter analyze && flutter test`와 `cd app && flutter analyze && flutter test`를 통과시킨다.
- 커밋 메시지는 `영역(범위): 한국어 요약`이고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.
- 상류 파일에는 `dart format`을 돌리지 않는다(다시 맞추기 쉽게). 새 파일만 포맷한다.
- 패키지 테스트는 처음부터 macOS 대상으로 돈다. `kIsAndroid`가 처음 읽힐 때 고정되는 전역이라서다(시험 결과 §6).
- 문서에 `/Users/` 절대 경로를 쓰지 않는다.

## Review Focus

1. **접힌 영역 근처의 여러 커서:** 커서가 접힌 줄(`chunkParent`) 바로 아래·위에서 Backspace·Delete를 하면, 그 접힘만 펼쳐 편집하고 `CodeEditBatch`의 줄 번호는 화면 줄이 아닌 문서 줄이어야 한다. → Task 3 `fold_touch_expands_only_touched_chunk`
2. **이모지·결합 문자:** 커서 여러 개가 `👍🏽` 뒤에서 Backspace하면 각자 문자 하나(UTF-16 4단위)를 지우고 다른 줄 커서 offset이 어긋나지 않아야 한다. → Task 3 `backspace_after_emoji_at_each_cursor`
3. **같은 줄에서 겹치는 삭제:** 한 줄의 두 커서가 들여쓰기 단위 삭제와 글자 삭제로 범위가 겹쳐도 예외·음수 offset 없이 한 번만 지워져야 한다. → Task 3 `overlapping_deletes_on_same_line_clip`
4. **CRLF 클립보드:** 다른 앱에서 `a\r\nb\r\nc\r\n`을 복사해 커서 3개에 붙이면 커서마다 한 줄씩 들어가야 한다. → Task 5 `paste_crlf_with_trailing_break_per_cursor`
5. **읽기 전용 문서:** 다른 기기가 임대를 가졌거나 5만 줄을 넘는 문서에서 ⌘D·Alt-클릭은 동작하고, 입력·붙여넣기는 문서를 바꾸지 않으며 `doc.change`를 보내지 않아야 한다. → Task 11 `read_only_allows_selection_blocks_edit`

---

## 파일 구조

re_editor 사본(`app/third_party/re_editor/lib/src/`, 모두 `part of re_editor`):

| 파일 | 새로/수정 | 맡는 일 |
| --- | --- | --- |
| `code_multi_selection.dart` | 새로 | 공개 `CodeLineSelections`(목록·주 선택·정규화), `kCodeMaxSelections` |
| `code_text_edit.dart` | 수정(계획 4 파일) | 계획 4의 `CodeTextEdit`, `CodeEditBatch`에 여러 편집 묶음을 싣는다 |
| `_code_multi_edit.dart` | 새로 | `_CursorEdit`, 일괄 적용 엔진, 위치 사상, 접힘 펼치기(문서 줄 변환은 계획 4 것을 부름) |
| `_code_multi_ops.dart` | 새로 | 연산별 커서 편집 생성기(삭제·줄바꿈·들여쓰기·주석·줄 이동·복제·클립보드) |
| `_code_multi_input.dart` | 새로 | 여러 커서일 때 `edit()`(입력기) 경로: 줄 차이 계산, 조합은 주 커서만, 확정 시 복제 |
| `_code_multi_occurrence.dart` | 새로 | ⌘D·⌘⇧L 일치 찾기 |
| `_code_multi_gesture.dart` | 새로 | Alt-클릭, Alt-끌기 세로 선택 |
| `code_line.dart` | 수정 | `CodeLineEditingValue.selections`, 컨트롤러 추상 API 추가 |
| `_code_line.dart` | 수정 | 공개 연산 앞 분기, scratch 값, 되돌리기 노드의 편집 기록, 위임자 전달 |
| `_code_editable.dart`, `_code_field.dart` | 수정 | 선택 목록 전달, 캐럿 여러 개, 보이는 범위만 그리기, 테스트 훅 |
| `_code_selection.dart` | 수정 | 탭·끌기에서 Alt 분기 |
| `code_shortcuts.dart`, `_code_shortcuts.dart` | 수정 | ⌘D·⌘⇧L 단축키 종류·의도·동작, Esc, 주석 동작 분기(⌘D→⌘⇧K 이동은 계획 4 패치) |
| `re_editor.dart` | 수정 | 새 `part` 줄 |

테스트(`app/third_party/re_editor/test/multi_cursor/`): `support.dart`, `selection_model_test.dart`, `edit_engine_test.dart`, `line_ops_test.dart`, `clipboard_test.dart`, `movement_test.dart`, `ime_multi_test.dart`, `render_test.dart`, `occurrence_test.dart`, `gesture_shortcut_test.dart`.

앱(`app/`): `lib/editor/document.dart`(계획 4 파일, 수정. 원격 변경 적용은 그 안의 `applyEvent` → 컨트롤러 `applyExternalEdits`), `test/editor/multi_cursor_document_test.dart`, `integration_test/editor_multi_cursor_perf_test.dart`, `test_driver/perf_driver.dart`. 묶음→`Change` 변환과 송신 경로는 계획 4 것을 그대로 쓰고 새 파일을 만들지 않는다.

---

### Task 1: 포크 전환 전 마지막 상류 동기화와 패치 기록 틀

**Files:**
- Modify: `app/third_party/re_editor/**`(상류 커밋 반영, 있을 때만)
- Modify: `app/third_party/re_editor/PATCHES.md`

**Interfaces:**
- Consumes: 계획 4의 `PATCHES.md`(고정 커밋, 패치 목록, 재적용 절차)
- Produces: `PATCHES.md`의 `P-MC 여러 커서` 절(규칙·접점 표·표시 주석 개수). 이후 태스크가 접점 표에 줄을 더한다.

- [ ] **Step 1: 상류 최신 커밋 확인**

Run: `git ls-remote https://github.com/reqable/re-editor HEAD`
Expected: 커밋 해시. `PATCHES.md`의 고정 커밋과 같으면 Step 2를 건너뛴다.

- [ ] **Step 2: 다르면 계획 4가 `PATCHES.md`에 적은 재적용 절차로 고정 커밋을 올리고 계획 4·5 패치를 다시 적용한다**

- [ ] **Step 3: 기존 테스트 확인**

Run: `cd app/third_party/re_editor && flutter test && cd ../.. && flutter test`
Expected: 모두 PASS(계획 4의 한글 입력 회귀 테스트 포함)

- [ ] **Step 4: `PATCHES.md`에 `P-MC 여러 커서` 절을 더한다**

담을 것: (1) 이 패치부터 상류 추적을 멈추고 상류 수정은 체리픽만 한다, (2) 새 코드는 `_code_multi_*.dart`·`code_multi_selection.dart`·`code_text_edit.dart`에만 두고 상류 파일은 분기·필드 추가만 한다, (3) 상류 파일의 고친 덩어리마다 바로 앞에 `// KRILL(multi-cursor): <이유>` 한 줄을 단다, (4) 상류 파일에 `dart format` 금지, (5) 접점 표(파일 · 고친 곳 · 이유), (6) 표시 주석 개수와 확인 명령 `grep -rc "KRILL(multi-cursor)" lib/src | grep -v ':0'`.

- [ ] **Step 5: Commit**

```bash
git add app/third_party/re_editor
git commit -m "chore(editor): 여러 커서 패치 전 re_editor 상류 마지막 동기화" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: 선택 목록 모델

**Files:**
- Create: `app/third_party/re_editor/lib/src/code_multi_selection.dart`
- Modify: `app/third_party/re_editor/lib/src/code_line.dart`(`CodeLineEditingValue` 502–590행 부근, 컨트롤러 추상 클래스 41–380행 부근), `lib/src/_code_line.dart`(구현 13–200행 부근, 위임자 2088행 이후), `lib/src/re_editor.dart`
- Test: `app/third_party/re_editor/test/multi_cursor/support.dart`, `test/multi_cursor/selection_model_test.dart`

**Interfaces:**
- Produces:
  - `const int kCodeMaxSelections = 10000;`
  - `class CodeLineSelections { final List<CodeLineSelection> items; final int primaryIndex; CodeLineSelection get primary; bool get isMultiple; const CodeLineSelections.single(CodeLineSelection s); static CodeLineSelections normalize(List<CodeLineSelection> items, int primaryIndex); }` — `==`·`hashCode`는 `items`와 `primaryIndex`로.
  - `CodeLineEditingValue`: 생성자 named 인자 `CodeLineSelections? selections`, 필드 `final CodeLineSelections selections`(없으면 `CodeLineSelections.single(selection)`), 불변식 `selections.primary == selection`. `copyWith({..., CodeLineSelections? selections})`: `selections`를 주면 `selection = selections.primary`; `selection`만 주면 **단일 선택으로 접힌다**. `==`·`hashCode`에 `selections` 포함.
  - `CodeLineEditingController`에 추가: `CodeLineSelections get selections`, `bool get hasMultipleSelections`, `void setSelections(List<CodeLineSelection> items, {int primaryIndex = 0})`(정규화, 상한 초과분은 버림), `void addSelection(CodeLineSelection selection)`(새 주 선택), `bool toggleCaretAt(CodeLinePosition position)`(여러 선택이고 그 위치에 접힌 캐럿이 있으면 지우고 `false`, 아니면 더하고 `true`), `void collapseToPrimary()`.
  - 테스트 도우미(`support.dart`): `CodeLineEditingController mc(String marked)`, `String marked(CodeLineEditingController c)`, `String applySequential(String text, List<CodeTextEdit> edits)`(Task 3에서 채움), `final macOS = TargetPlatformVariant.only(TargetPlatform.macOS)`. 표기: `|` 캐럿, `¦` 주 캐럿, `«…»` 선택(base가 `«`), `⟪…⟫` 주 선택. 주 표기가 없으면 마지막 표기가 주 선택.

정규화 규칙: `start` 기준 정렬 → 이웃 `a`, `b`는 `a.end > b.start`이거나 `a.end == b.start`이고 둘 중 하나가 접힌 캐럿이면 합친다. 합친 선택은 `start=min`, `end=max`, 방향은 주 선택이 섞였으면 그 방향, 아니면 앞 선택 방향. 합친 조각 중 하나라도 주 선택이면 결과가 주 선택이다. 맞닿은 두 비접힘 선택(`aa|aa`의 ⌘D 결과)은 합치지 않는다.

- [ ] **Step 1: Write the failing tests**

```dart
test('normalize_sorts_and_merges_overlaps', () {
  final s = CodeLineSelections.normalize([
    sel(0, 5, 0, 8), sel(0, 1, 0, 1), sel(0, 6, 0, 9)], 2);
  expect(s.items, [sel(0, 1, 0, 1), sel(0, 5, 0, 9)]);
  expect(s.primaryIndex, 1);
});
test('normalize_keeps_touching_ranges_apart', () {
  final s = CodeLineSelections.normalize([sel(0, 0, 0, 2), sel(0, 2, 0, 4)], 1);
  expect(s.items.length, 2);
});
test('normalize_merges_caret_touching_range', () {
  expect(CodeLineSelections.normalize([sel(0, 0, 0, 2), sel(0, 2, 0, 2)], 0).items,
      [sel(0, 0, 0, 2)]);
});
test('copyWith_selection_only_collapses_to_single', () {
  final c = mc('a|b¦c');
  c.value = c.value.copyWith(selection: const CodeLineSelection.collapsed(index: 0, offset: 0));
  expect(c.hasMultipleSelections, isFalse);
});
test('marked_roundtrip', () {
  expect(marked(mc('ab|c\n«de»f¦')), 'ab|c\n«de»f¦');
});
test('toggleCaretAt_adds_then_removes', () {
  final c = mc('ab¦c\ndef');
  expect(c.toggleCaretAt(const CodeLinePosition(index: 1, offset: 1)), isTrue);
  expect(marked(c), 'abc|\nd¦ef'.replaceFirst('c|', '¦c').replaceFirst('d¦', 'd¦')); // 주: 새 캐럿
  expect(c.toggleCaretAt(const CodeLinePosition(index: 1, offset: 1)), isFalse);
  expect(marked(c), 'ab¦c\ndef');
});
test('setSelections_caps_at_limit', () {
  final c = mc('x\n' * 20000);
  c.setSelections([for (var i = 0; i < 20000; i++) CodeLineSelection.collapsed(index: i, offset: 0)]);
  expect(c.selections.items.length, kCodeMaxSelections);
});
test('undo_restores_all_selections', () { /* setSelections 3개 → replaceSelection('x') → undo → marked가 원래 문자열 */ });
```

`toggleCaretAt_adds_then_removes`의 두 번째 기대값은 `'ab|c\nd¦ef'`로 쓴다(새 캐럿이 주 선택). `sel(bi, bo, ei, eo)`는 `support.dart`의 `CodeLineSelection` 생성 도우미다.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/selection_model_test.dart`
Expected: FAIL(`CodeLineSelections` 정의 없음)

- [ ] **Step 3: 모델과 컨트롤러 API를 구현한다**

`_CodeLineEditingControllerDelegate`에도 새 멤버를 모두 전달한다. `toggleCaretAt`·`setSelections`·`collapseToPrimary`는 `value = value.copyWith(selections: ...)`로 바꾸고 텍스트는 건드리지 않는다. 고친 상류 덩어리마다 `// KRILL(multi-cursor):` 한 줄.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/selection_model_test.dart && flutter test`
Expected: PASS, 기존 테스트도 PASS

- [ ] **Step 5: `PATCHES.md` 접점 표 갱신 후 Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): re_editor에 정렬·비겹침 선택 목록과 주 선택 모델 추가" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: 일괄 편집 엔진과 `lastEditBatch` 여러 커서 확장

**Files:**
- Create: `lib/src/_code_multi_edit.dart`, `lib/src/_code_multi_ops.dart`(이 태스크는 문자 단위 연산만)
- Modify: `app/third_party/re_editor/lib/src/code_text_edit.dart`(계획 4 파일), `lib/src/_code_line.dart`(공개 연산 `deleteSelection`·`deleteBackward`·`deleteForward`·`deleteWordBackward`·`deleteWordForward`·`transposeCharacters`·`replaceSelection` 앞 분기, `_CodeLineEditingCache`·`_CodeLineEditingCacheNode` 1971–2060행, 계획 4의 `lastEditBatch` 설정 지점), `lib/src/code_line.dart`
- Test: `test/multi_cursor/edit_engine_test.dart`

**Interfaces:**
- Consumes:
  - Task 2의 `CodeLineSelections`, `mc`, `marked`
  - 계획 4의 `class CodeTextEdit { final int startLine, startCharacter, endLine, endCharacter; final String text; }`(문서 줄, UTF-16), `class CodeEditBatch { final List<CodeTextEdit> edits; }`, 컨트롤러 `CodeEditBatch? get lastEditBatch`(단일 커서 편집에서 편집 하나짜리 묶음), `void applyExternalEdits(List<CodeTextEdit> edits)`(단일 선택만 옮김), `void applyLocalEdits(List<CodeTextEdit> edits, {({int line, int character})? caretAfter})`(되돌리기 한 단위, `lastEditBatch = CodeEditBatch(edits)`, 단일 선택만 옮김)
  - 계획 4의 화면 줄↔문서 줄 변환(`EditorDocument.docLineOf`/`displayLineOf`가 기대는 re_editor 쪽 변환). 엔진은 이것만 부르고 접힌 줄 누적표를 따로 만들지 않는다.
- Produces(확장):
  - `CodeEditBatch.edits`가 편집 여러 개를 싣는다. 순서는 **적용 순서**이고 계약 1에 따라 순차 적용한다. 여러 커서 연산은 시작 위치 내림차순으로 내므로 "모두 원본 기준"으로 읽어도 결과가 같다.
  - `lastEditBatch`는 이번 `value` 변경과 함께 원자적으로 설정된다. 여러 커서 연산은 엔진이 만든 묶음을, 단일 선택은 계획 4 경로가 만든 묶음을 둔다.
  - 계획 4 컨트롤러 `applyExternalEdits(List<CodeTextEdit> edits)`를 넓힌다: 원격 편집을 순차 적용하고 **모든 선택**을 사상한다(되돌리기 기록에 넣지 않는다, `lastEditBatch`는 `null`). 이름과 서명은 그대로다.
  - 계획 4 컨트롤러 `applyLocalEdits(edits, {caretAfter})`를 넓힌다: 선택이 둘 이상이면 편집을 엔진으로 한 번에 적용하고 보조 선택은 `_mapPosition`으로 사상만 한다. `caretAfter`가 있으면 주 선택만 그 위치로 옮긴다. 되돌리기 노드 하나, `lastEditBatch = CodeEditBatch(edits)`는 계획 4와 같다. 완성 수락·LSP 편집(계획 5 `EditorDocument.applyLocalEdits`가 위임)은 이 경로로 주 커서 자리에만 들어간다.
  - 줄 복제의 여러 커서 분기는 Task 4가 더한다.
  - 내부: `class _CursorEdit { final CodeLineSelection range; final String text; final int? caret; final bool keepSelection; }`(caret은 `text` 안 offset, 없으면 `text` 끝), `_MultiEditResult _applyCursorEdits(CodeLineEditingValue value, List<List<_CursorEdit>> perCursor)` → `{ CodeLineEditingValue value; CodeEditBatch batch; CodeEditBatch inverse; }`, `CodeLinePosition _mapPosition(CodeLinePosition p, List<_AppliedEdit> edits)`.
  - 되돌리기 노드: `_CodeLineEditingCacheNode`에 `List<CodeTextEdit>? edits`, `List<CodeTextEdit>? inverse`. 같은 노드로 합쳐지는 연속 입력은 `edits`를 뒤에 잇고 `inverse`를 앞에 잇는다. `undo()`는 노드의 `inverse`를, `redo()`는 다음 노드의 `edits`를 `lastEditBatch`로 낸다. 기록이 없는 노드(단일 커서 노드)는 계획 4의 되돌리기 묶음 방식을 그대로 쓴다.

엔진 규칙(서명과 테스트가 정하지 않는 부분):

1. **분기:** 공개 연산은 `hasMultipleSelections`일 때만 엔진으로 간다. 단일 선택은 상류 코드와 계획 4 패치 그대로.
2. **접힘:** 편집 범위가 닿는 줄(범위 시작 줄 −1부터 끝 줄 +1)에 `chunkParent`가 있으면 그 접힘만 같은 연산 안에서 먼저 펼친다.
3. **겹침:** 모든 편집을 시작 위치 오름차순으로 놓고, 앞 편집의 끝이 다음 편집 시작보다 뒤면 앞 편집의 끝을 다음 시작으로 자른다. 잘린 결과가 빈 범위·빈 글이면 버린다.
4. **적용:** 오름차순 한 패스로 새 `CodeLines`를 만든다. 손대지 않은 구간은 `addFrom(codeLines, start, end)`로 복사한다(커서마다 전체 복사 금지).
5. **새 선택:** 편집을 가진 커서는 `편집 시작 + caret`(새 좌표)으로 접힌 캐럿. `keepSelection`이면 원래 선택을 `_mapPosition`으로 옮긴다. 편집이 없는 커서도 사상한다. `_mapPosition`: 편집 시작보다 앞은 그대로, 바뀐 범위 안은 넣은 글 끝, 뒤는 줄 차이와(같은 줄이면) 글자 차이만큼 민다. 끝나면 정규화.
6. **묶음:** `batch`는 원본 좌표를 문서 줄로 바꾼 편집을 내림차순으로. `inverse`는 새 좌표의 넣은 범위를 지운 원문으로 바꾸는 편집을 내림차순으로. 문서 줄 변환은 계획 4의 변환을 부른다. 변환이 호출마다 줄을 처음부터 훑는 모양이면, 커서 수만큼 부르지 않도록 연산마다 한 번 받은 변환 결과(또는 계획 4가 내는 일괄 변환)를 재사용한다.
7. `value`는 연산마다 한 번만 바꾸고 `runRevocableOp`로 감싸 되돌리기 노드 하나가 된다. 화면 이동은 주 선택만(`makeCursorCenterIfInvisible`).

연산 규칙(커서마다, 상류 단일 연산과 같은 결과):

| 연산 | 접힌 캐럿 | 선택 있음 |
| --- | --- | --- |
| `replaceSelection(text)`(range 없음) | 캐럿에 `text` 삽입 | 선택을 `text`로 |
| `replaceSelection(text, range)` | **range 하나만** 바꾸고 나머지 커서는 사상 | 같음 |
| `applyLocalEdits(edits, {caretAfter})` | 넘긴 편집만 적용하고 모든 커서를 사상, `caretAfter`면 주 선택을 그 위치로(완성 수락·LSP 편집용) | 같음 |
| `deleteBackward` | 괄호 쌍 사이면 양쪽, 앞이 들여쓰기 배수면 한 단위, 아니면 앞 문자 하나(`characters` 기준), 줄 처음이면 앞 줄과 합침, 문서 처음이면 편집 없음 | 선택 삭제 |
| `deleteForward` | 다음 문자 하나, 줄 끝이면 다음 줄과 합침 | 선택 삭제 |
| `deleteWordBackward/Forward` | 상류 단어 경계(`_isAlphanumeric`)까지 | 선택 삭제 |
| `transposeCharacters` | 상류 규칙 | 편집 없음 |

- [ ] **Step 1: Write the failing tests**

```dart
test('insert_at_three_carets_same_and_other_lines', () {
  final c = mc('a|b|c\nd¦e');
  c.replaceSelection('X');
  expect(marked(c), 'aX|bX|c\ndX¦e');
  expect(c.lastEditBatch!.edits.map((e) => (e.startLine, e.startCharacter)).toList(),
      [(1, 1), (0, 2), (0, 1)]);
});
test('batch_applies_sequentially_to_old_text', () {
  final c = mc('ab|c\n«de»f\n¦g');
  final before = c.text;
  c.replaceSelection('한\n');
  expect(applySequential(before, c.lastEditBatch!.edits), c.text);
});
test('one_undo_node_and_inverse_batch', () {
  final c = mc('a|b\nc¦d');
  c.replaceSelection('Z');
  c.undo();
  expect(marked(c), 'a|b\nc¦d');
  expect(applySequential('aZb\ncZd', c.lastEditBatch!.edits), 'ab\ncd');
  c.redo();
  expect(marked(c), 'aZ|b\ncZ¦d');
});
test('backspace_merges_carets_that_meet', () {
  final c = mc('ab|¦c');  // 정규화로 이미 하나면 'a|b¦c'로 시작
  final d = mc('a|b¦c');
  d.deleteBackward();
  expect(marked(d), '¦c'.padLeft(2, '|')); // 기대: 'b'와 'a'가 지워져 캐럿 둘이 0에서 만나 하나
  expect(d.hasMultipleSelections, isFalse);
});
test('parity_with_upstream_single_cursor', () {
  for (final (input, op) in parityCases) {      // support.dart의 표: 15개 이상
    final single = mc(input), multiAsOne = mc(input);
    op(single);                                   // 상류 경로
    runThroughEngine(multiAsOne, op);             // 엔진에 선택 하나로 강제 진입(@visibleForTesting)
    expect(marked(multiAsOne), marked(single));
  }
});
test('single_cursor_keeps_plan4_batch', () {
  final c = mc('a¦b');
  c.replaceSelection('X');
  expect(c.lastEditBatch!.edits.length, 1);
  expect(applySequential('ab', c.lastEditBatch!.edits), 'aXb');
});
test('fold_touch_expands_only_touched_chunk', () { /* 줄 2–5와 8–10 접힘, 커서 둘이 6행 처음·12행 → Backspace → 2–5 펼쳐짐, 8–10 접힘 유지, batch 줄 번호가 문서 줄이고 계획 4 변환(docLineOf와 같은 값)과 같음 */ });
test('backspace_after_emoji_at_each_cursor', () {
  final c = mc('x👍🏽|\ny👍🏽¦');
  c.deleteBackward();
  expect(marked(c), 'x|\ny¦');
  expect(c.lastEditBatch!.edits.first.endCharacter - c.lastEditBatch!.edits.first.startCharacter, 4);
});
test('overlapping_deletes_on_same_line_clip', () {
  final c = mc('  |  ¦x');   // indent 2: 두 번째 캐럿은 들여쓰기 단위 [2,4]가 아닌 [0,4]를 지우려 함
  c.deleteBackward();
  expect(c.text, 'x');
  expect(c.selections.items.every((s) => s.baseOffset >= 0), isTrue);
});
test('local_edits_keep_secondary_carets', () {
  final c = mc('ab|\ncd¦');
  c.applyLocalEdits([CodeTextEdit(1, 0, 1, 2, 'xyz')], caretAfter: (line: 1, character: 3));
  expect(marked(c), 'ab|\nxyz¦');
  expect(c.lastEditBatch!.edits.length, 1);
  c.undo();
  expect(c.text, 'ab\ncd');
});
test('external_edits_map_all_selections', () {
  final c = mc('a|b\nc¦d');
  c.applyExternalEdits([CodeTextEdit(0, 0, 0, 0, 'xx')]);
  expect(marked(c), 'xxa|b\nc¦d');
  expect(c.lastEditBatch, isNull);
});
test('engine_1000_carets_10k_lines_under_50ms', () { /* 10,000줄, 10줄마다 캐럿 → replaceSelection('x') Stopwatch ≤ 50 ms(디버그 JIT, O(커서×줄) 회귀 감지용) */ });
```

`backspace_merges_carets_that_meet`는 `mc('a|b¦c')` → `deleteBackward()` → `marked == '¦c'`로 쓴다(첫 캐럿은 `a`, 둘째는 `b`를 지우고 둘 다 offset 0에서 합쳐져 주 선택이 남는다). 위 블록의 `padLeft` 줄은 그 기대값으로 바꿔 적는다.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/edit_engine_test.dart`
Expected: FAIL(여러 커서 연산이 엔진 없이 처리돼 묶음에 편집이 하나뿐이거나, 계획 4의 `applyExternalEdits`·`applyLocalEdits`가 선택을 하나로 접음). `single_cursor_keeps_plan4_batch`는 계획 4 경로라 이미 PASS다.

- [ ] **Step 3: `_code_multi_edit.dart`, `_code_multi_ops.dart`(위 표의 연산)와 분기·되돌리기 기록을 구현하고, 계획 4의 `lastEditBatch` 설정 지점이 엔진 묶음도 싣도록 넓힌다**

`runThroughEngine`용으로 `@visibleForTesting void debugRunMultiEngine(void Function() op)`를 컨트롤러 구현에 둔다(선택 하나여도 엔진으로 보냄).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test`
Expected: PASS

- [ ] **Step 5: `PATCHES.md` 접점 표 갱신 후 Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): 여러 커서 일괄 편집 엔진 추가와 변경 묶음을 여러 편집으로 확장" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: 줄 단위 연산(줄바꿈·들여쓰기·주석·줄 이동·복제·줄 삭제)

**Files:**
- Modify: `lib/src/_code_multi_ops.dart`, `lib/src/_code_line.dart`(`applyNewLine`·`applyIndent`·`applyOutdent`·`moveSelectionLinesUp/Down`·`deleteSelectionLines`·`deleteLineForward/Backward`·계획 4 줄 복제 연산 앞 분기), `lib/src/_code_shortcuts.dart`(주석 동작 164행 부근), `lib/src/code_line.dart`
- Test: `test/multi_cursor/line_ops_test.dart`

**Interfaces:**
- Consumes: Task 3의 `_CursorEdit`, `_applyCursorEdits`. 계획 4 P11의 줄 복제 연산 컨트롤러 `void duplicateSelectionLines({bool down = true})`와 그 단축키(⌥⇧↓/⌥⇧↑, `ShortcutLineDuplicateIntent(bool down)`), ⌘⇧K 줄 삭제 바인딩(상류 `lineDelete`를 ⌘D에서 옮긴 패치). 계획 4는 이것을 re_editor 기본 단축키 표에 달았으므로(`shortcutOverrideActions`를 쓰지 않음) 앱 파일은 고치지 않는다.
- Produces: 계획 4 줄 복제 연산의 여러 커서 분기, `void toggleComment(CodeCommentFormatter formatter, bool single)`(컨트롤러, 여러 선택 경로; 단일은 상류 동작 그대로). 새 단축키 종류는 만들지 않는다(줄 이동·복제·삭제·주석 바인딩은 상류와 계획 4 것).

규칙:

- **줄 블록:** 줄 단위 연산은 모든 선택이 덮는 줄을 모아 겹치거나 맞닿은 줄을 하나의 블록으로 합친다. 같은 줄은 한 번만 처리한다. 비접힘 선택이 다음 줄 offset 0에서 끝나면 그 줄은 넣지 않는다.
- **줄바꿈:** 커서마다 `"\n" + 앞 줄 들여쓰기`. 괄호 안(`_selectionInClosure`와 같은 판정)이면 `"\n" + 들여쓰기 + indent + "\n" + 들여쓰기`이고 캐럿은 가운데 줄 끝.
- **Tab:** 커서가 모두 한 줄 안이고 줄 전체 선택이 아니면 커서마다 다음 탭 위치까지 공백. 그렇지 않으면 블록의 각 줄 앞에 indent, 선택 유지(`keepSelection`).
- **Shift-Tab:** 블록의 각 줄에서 앞 공백을 최대 indent 길이만큼 제거, 선택 유지.
- **주석 토글:** 블록마다 그 블록을 덮는 선택 하나로 `formatter.format(value, indent, single)`을 부르고, 블록 줄의 옛·새 텍스트를 블록 전체 교체 편집 하나로 만든다. 캐럿은 줄마다 옛·새 줄의 공통 접두 길이 `p`보다 뒤면 길이 차이만큼 민다. 방향(주석/해제)은 블록마다 formatter가 정한다(상류와 같음).
- **줄 이동:** 블록마다 위(아래) 줄과 자리 바꿈 편집 하나. 한 블록이라도 문서 처음(끝)에 닿으면 연산 전체를 하지 않는다. 선택은 줄 번호만 ±1.
- **복제(⌥⇧↓/⌥⇧↑):** 블록마다 블록 바로 아래에 블록 사본을 넣는다. `down: true`(↓)는 선택을 아래 블록(사본)으로 옮기고, `down: false`(↑)는 선택을 같은 문서 위치, 곧 위 블록에 둔다(계획 4 P11 `p11_alt_shift_down_duplicates_lines`와 같은 규칙). 단일 선택 결과는 계획 4 연산과 같아야 한다.
- **줄 삭제(⌘⇧K):** 블록을 통째로 지우고 캐럿은 그 자리에 올라온 줄의 같은 offset(줄 길이로 자름).

- [ ] **Step 1: Write the failing tests**

```dart
test('newline_keeps_indent_at_each_caret', () {
  final c = mc('  a|b\n  c¦d');
  c.applyNewLine();
  expect(marked(c), '  a\n  |b\n  c\n  ¦d');
});
test('newline_inside_closure_at_each_caret', () {
  final c = mc('f(|)\ng(¦)');
  c.applyNewLine();
  expect(c.text, 'f(\n  \n)\ng(\n  \n)');
});
test('tab_inserts_to_next_stop_per_caret', () { expect(run(mc('a|\nabc¦'), (c) => c.applyIndent()), 'a |\nabc ¦'); });
test('indent_two_carets_on_same_line_once', () {
  expect(run(mc('«ab\nc|d»\ne¦f'), (c) => c.applyIndent()).split('\n').map((l) => l.startsWith('  ')).toList(),
      [true, true, true]);
});
test('outdent_removes_up_to_one_unit', () { expect(run(mc('   «a»\n ¦b'), (c) => c.applyOutdent()), ' «a»\n¦b'); });
test('comment_toggle_per_block', () {
  final c = mc('a|\nb\nc¦');
  c.toggleComment(DefaultCodeCommentFormatter(singleLinePrefix: '//'), true);
  expect(c.text, '// a\nb\n// c');
  expect(c.lastEditBatch!.edits.length, 2);
});
test('move_lines_down_moves_blocks_and_selections', () { expect(run(mc('a|\nb\nc¦\nd'), (c) => c.moveSelectionLinesDown()), 'b\na|\nd\nc¦'); });
test('move_lines_up_noop_when_block_at_top', () {
  final c = mc('a|\nb\nc¦');
  c.moveSelectionLinesUp();
  expect(marked(c), 'a|\nb\nc¦');
  expect(c.canUndo, isFalse);
});
test('duplicate_lines_moves_carets_to_copy', () { expect(run(mc('a|\nx\nb¦'), (c) => c.duplicateSelectionLines()), 'a\na|\nx\nb\nb¦'); });
test('duplicate_lines_up_keeps_carets_on_upper_block', () { expect(run(mc('a|\nx\nb¦'), (c) => c.duplicateSelectionLines(down: false)), 'a|\na\nx\nb¦\nb'); });
test('delete_lines_union_of_blocks', () { expect(run(mc('a|\nb\nc¦\nd'), (c) => c.deleteSelectionLines()), 'b\n¦d'.replaceFirst('b', '|b')); });
test('line_ops_one_undo_node_each', () { /* 위 연산마다 undo 한 번이면 원래 marked */ });
```

`delete_lines_union_of_blocks` 기대값은 `'|b\n¦d'`로 쓴다. `run(c, op)`는 `op(c); return marked(c);`인 도우미다.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/line_ops_test.dart`
Expected: FAIL

- [ ] **Step 3: 위 규칙으로 생성기와 분기를 구현한다**

`_CodeShortcutActions`의 주석 동작은 `hasMultipleSelections`이면 `toggleComment`로, 아니면 상류 경로로 간다. 줄 복제·삭제·이동 단축키는 계획 4 바인딩을 그대로 두고 연산 안의 분기만 더한다.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test && cd ../.. && flutter test`
Expected: PASS(계획 4의 `move_and_duplicate_lines` 포함)

- [ ] **Step 5: `PATCHES.md` 갱신 후 Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): 줄바꿈·들여쓰기·주석·줄 이동·복제·삭제를 여러 커서로 확장" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 복사·잘라내기·붙여넣기

**Files:**
- Modify: `lib/src/_code_multi_ops.dart`, `lib/src/_code_line.dart`(`copy`·`cut`·`paste` 933–962행 앞 분기)
- Test: `test/multi_cursor/clipboard_test.dart`

**Interfaces:**
- Consumes: Task 3·4의 엔진과 줄 삭제
- Produces: 동작만(새 공개 API 없음)

규칙:

- **복사:** 선택을 문서 순서로, 비접힘은 선택 텍스트, 접힌 캐럿은 그 줄 전체를 `lineBreak`로 잇는다. 끝 줄바꿈은 붙이지 않는다.
- **잘라내기:** 복사 후, 비접힘 선택은 삭제하고 접힌 캐럿의 줄은 Task 4의 줄 삭제 규칙으로 지운다. 한 번의 엔진 호출, 되돌리기 노드 하나.
- **붙여넣기:** 클립보드를 `\r\n|\r|\n`으로 나누고, 끝이 줄바꿈이면 마지막 빈 조각 하나를 버린다. 선택이 둘 이상이고 조각 수가 선택 수와 같으면 i번째 조각을 문서 순서 i번째 선택에 넣는다. 아니면 원문 전체(줄바꿈은 `lineBreak`로 바꿈)를 모든 선택에 넣는다.

- [ ] **Step 1: Write the failing tests**

```dart
testWidgets('copy_joins_in_document_order', (t) async {
  final c = mc('«ab»c\nd«ef»¦');
  await c.copy();
  expect((await Clipboard.getData('text/plain'))!.text, 'ab\nef');
}, variant: macOS);
testWidgets('paste_per_cursor_when_counts_match', (t) async {
  final c = mc('|\n|\n¦');
  await Clipboard.setData(const ClipboardData(text: '1\n2\n3'));
  c.paste(); await t.pump();
  expect(c.text, '1\n2\n3');
}, variant: macOS);
testWidgets('paste_whole_text_when_counts_differ', (t) async {
  final c = mc('|\n¦');
  await Clipboard.setData(const ClipboardData(text: '1\n2\n3'));
  c.paste(); await t.pump();
  expect(c.text, '1\n2\n3\n1\n2\n3');
}, variant: macOS);
testWidgets('paste_crlf_with_trailing_break_per_cursor', (t) async {
  final c = mc('x|\ny|\nz¦');
  await Clipboard.setData(const ClipboardData(text: 'a\r\nb\r\nc\r\n'));
  c.paste(); await t.pump();
  expect(c.text, 'xa\nyb\nzc');
  expect(c.lastEditBatch!.edits.length, 3);
}, variant: macOS);
testWidgets('cut_mixed_carets_and_ranges_one_undo', (t) async {
  final c = mc('a«bc»\nline|\nz¦z');
  c.cut(); await t.pump();
  expect(c.text, 'a');   // 'bc' 삭제, 'line'·'zz' 줄 삭제
  c.undo();
  expect(marked(c), 'a«bc»\nline|\nz¦z');
}, variant: macOS);
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/clipboard_test.dart`
Expected: FAIL

- [ ] **Step 3: 위 규칙을 구현한다**

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): 여러 커서 복사·잘라내기와 커서별 붙여넣기" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 커서 이동과 선택 확장

**Files:**
- Modify: `lib/src/_code_line.dart`(`moveCursor*`·`extendSelection*` 330–850행 앞 분기, `value` getter/setter의 scratch 처리, `makeCursor*Visible`)
- Test: `test/multi_cursor/movement_test.dart`

**Interfaces:**
- Consumes: Task 2의 정규화
- Produces: 내부 `CodeLineSelection _replayForSelection(CodeLineSelection s, VoidCallback upstreamOp)`

규칙: 이동·확장은 상류 연산을 선택마다 **scratch 값**으로 다시 돌려 결과 선택만 모은다. scratch 중에는 `value` getter가 scratch를 돌려주고 setter는 scratch만 바꾸며 알림·되돌리기 기록·화면 이동을 하지 않는다. 모은 선택을 정규화해 `value`를 한 번 바꾸고 주 선택만 화면에 보이게 한다. 페이지 위·아래, 문서 처음·끝 이동·확장은 먼저 `collapseToPrimary()`하고 상류 연산을 한 번 돈다(화면 크기에 기대는 연산이라서, 내 판단).

- [ ] **Step 1: Write the failing tests**

```dart
test('move_right_each_caret', () { expect(run(mc('a|bc\nd¦ef'), (c) => c.moveCursor(AxisDirection.right)), 'ab|c\nde¦f'); });
test('move_down_each_caret_clamps', () { expect(run(mc('abc|\nx¦\nyy'), (c) => c.moveCursor(AxisDirection.down)), 'abc\nx|\nyy¦'); });
test('extend_word_forward_each', () { expect(run(mc('|ab cd\n¦ef gh'), (c) => c.extendSelectionToWordBoundaryForward()), '«ab» cd\n⟪ef⟫ gh'); });
test('line_start_merges_carets_on_same_line', () {
  final c = mc('a|b¦c');
  c.moveCursorToLineStart();
  expect(marked(c), '¦abc');
});
test('page_down_collapses_to_primary_first', () { final c = mc('a|\nb¦'); c.moveCursorToPageEnd(); expect(c.hasMultipleSelections, isFalse); });
test('movement_adds_no_undo_node', () { final c = mc('a|b\nc¦d'); c.moveCursor(AxisDirection.left); expect(c.canUndo, isFalse); });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/movement_test.dart`
Expected: FAIL

- [ ] **Step 3: scratch 재실행과 분기를 구현한다**

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): 여러 커서 이동과 선택 확장" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: 입력기(한글 조합 포함)

**Files:**
- Create: `lib/src/_code_multi_input.dart`
- Modify: `lib/src/_code_line.dart`(`edit()` 202행 앞 분기 한 줄). `_code_input.dart`는 고치지 않는다(입력기에는 계속 주 커서 줄만 보낸다).
- Test: `test/multi_cursor/ime_multi_test.dart`, `test/multi_cursor/mac_ime_simulator.dart`. 시뮬레이터는 계획 4가 앱 테스트로 옮긴 `app/test/editor/support/mac_ime_simulator.dart`(`CapturingInputControl`·`MacImeSimulator`)를 사본 패키지 테스트로 복사한 것이다. 사본 패키지는 앱 테스트를 import할 수 없어서다. 계획 4가 이미 사본 `test/`에 두었으면 그 파일을 쓰고 복사하지 않는다.

**Interfaces:**
- Consumes: Task 3의 엔진, Task 2의 선택 목록
- Produces: 내부 `void _multiEdit(TextEditingValue newValue)`, 필드 `CodeLinePosition? _imeComposeAnchor`

규칙(설계 결정: 조합은 주 커서에서만, 확정 글은 나머지 커서에 복제):

1. 주 커서 줄의 옛 글 `L`과 입력기가 보낸 새 글 `N`의 공통 접두 `p`(주 선택 시작을 넘지 않음)와 공통 접미 `q`(주 선택 끝 뒤를 넘지 않음)로 `deleteBefore = 시작 - p`, `deleteAfter = (L.length - q) - 끝`, `insert = N[p, N.length - q)`, `caretInInsert = N의 선택 offset - p`를 구한다.
2. `newValue.composing`이 유효하고 비어 있지 않으면(조합 중): 주 커서에만 편집을 적용하고 나머지 선택은 사상만 한다. 처음 조합이 시작될 때 `_imeComposeAnchor = 주 커서의 조합 시작 위치`. `composing`은 상류와 같이 둔다.
3. 조합이 없는 편집이고 `_imeComposeAnchor != null`이면(방금 확정): 주 커서 편집을 적용한 뒤, 주 커서 줄의 `[anchor.offset, 주 캐럿 offset)` 글을 확정 글로 보고 나머지 선택마다(비접힘이면 선택을 바꿔서) 넣는다. 확정 글이 비면(Backspace로 조합 취소) 나머지는 바꾸지 않는다. 앵커를 지운다. 주 커서 편집과 복제는 한 번의 `value` 변경이다.
4. 조합이 없고 앵커도 없으면(영문 입력, 괄호 자동 짝): 1의 (`deleteBefore`, `deleteAfter`, `insert`, `caretInInsert`)를 모든 커서에 같은 모양으로 적용한다. 비접힘 선택은 선택을 `insert`로 바꾼다. `deleteBefore`·`deleteAfter`는 그 커서 줄 안으로 자른다.
5. 되돌리기 묶음은 상류처럼 주 커서 줄이 바뀔 때 새 노드를 연다.
6. 조합 중 Alt-클릭·⌘D 등 선택 변경은 무시한다(상류의 조합 중 탭 무시와 같음).

- [ ] **Step 1: Write the failing tests**

```dart
testWidgets('korean_composition_primary_only_then_replicated', (t) async {
  await start(t, 'a\nb');                       // 커서: 0행 끝(보조), 1행 끝(주)
  c.setSelections([caret(0, 1), caret(1, 1)], primaryIndex: 1);
  ime.setMarkedText('ㅎ'); ime.setMarkedText('하'); ime.setMarkedText('한');
  expect(c.text, 'a\nb한');                      // 조합 중 보조 줄 그대로
  ime.insertText('한');
  expect(c.text, 'a한\nb한');
  for (final s in ['ㄱ', '그', '글']) { ime.setMarkedText(s); }
  ime.insertText('글');
  expect(c.text, 'a한글\nb한글');
  expect(marked(c), 'a한글|\nb한글¦');
}, variant: macOS);
testWidgets('korean_backspace_cancel_leaves_no_jamo_anywhere', (t) async {
  await start(t, 'x\ny'); c.setSelections([caret(0, 1), caret(1, 1)], primaryIndex: 1);
  ime.setMarkedText('가'); ime.setMarkedText('ㄱ'); ime.setMarkedText(''); ime.unmarkText();
  expect(c.text, 'x\ny');
}, variant: macOS);
testWidgets('korean_batchim_moves_to_next_syllable', (t) async { /* '텟'→'테'+'스' 흐름에서 두 줄 모두 '테스' */ }, variant: macOS);
testWidgets('ascii_typing_replicates_and_autopairs', (t) async {
  await start(t, 'f\ng'); c.setSelections([caret(0, 1), caret(1, 1)], primaryIndex: 1);
  ime.insertText('(');
  expect(marked(c), 'f(|)\ng(¦)');
}, variant: macOS);
testWidgets('composition_replaces_secondary_selection_on_commit', (t) async { /* 보조 선택 «xy» → '한' 확정 후 'xy'가 '한'으로 */ }, variant: macOS);
testWidgets('single_cursor_ime_regressions_still_pass', (t) async { /* 계획 4의 한글 입력 5개 시나리오를 단일 커서로 다시 돌려 같은 결과 */ }, variant: macOS);
```

`start`·`caret(line, offset)`·`ime`는 `support.dart`와 시뮬레이터 도우미다(`start`는 `CodeEditor`를 띄우고 `TextInput.setInputControl`을 거는 시험 구현 `ime_test.dart`의 함수와 같다).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/ime_multi_test.dart`
Expected: FAIL(조합 중 보조 줄이 바뀌거나 확정 글이 복제되지 않음)

- [ ] **Step 3: `_code_multi_input.dart`와 `edit()` 분기를 구현한다**

- [ ] **Step 4: Run tests to verify they pass(계획 4 한글 회귀 포함)**

Run: `cd app/third_party/re_editor && flutter test && cd ../.. && flutter test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): 여러 커서 입력기 처리, 조합은 주 커서에서 하고 확정 글 복제" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: 캐럿·선택 여러 개 그리기

**Files:**
- Modify: `lib/src/_code_editable.dart`(289행 `selection:` 옆에 `selections:`), `lib/src/_code_field.dart`(`_CodeField`·`_CodeFieldRender`의 `selections` 필드·setter, 211–230행 painter 생성, `_CodeFieldSelectionsPainter.paint` 1480행, `_CodeFieldCursorPainter` 1565행)
- Test: `test/multi_cursor/render_test.dart`

**Interfaces:**
- Consumes: Task 2의 `CodeLineSelections`
- Produces: `@visibleForTesting List<Rect> debugCodeFieldCaretRects(RenderObject render)`, `@visibleForTesting List<Rect> debugCodeFieldSelectionRects(RenderObject render)`, `@visibleForTesting int debugCodeFieldLastPaintedSelectionCount(RenderObject render)`

규칙:

- 선택 painter는 목록 전체를 받는다. 캐럿 painter는 `List<CodeLinePosition>`을 받는다.
- 선택이 하나면 상류 동작 그대로(선택이 있으면 캐럿을 숨김). 둘 이상이면 모든 선택의 `extent`에 캐럿을 그린다. 색은 같다.
- 현재 줄 강조(`_CodeCursorLinePainter`)는 주 선택 줄만.
- 두 painter 모두 화면에 보이는 첫·끝 문단 줄 번호로 정렬된 목록을 이진 탐색해 그 범위 선택만 그린다.
- 깜빡임은 모든 캐럿이 함께(기존 `_showCursorNotifier`). 입력기 조합 영역·캐럿 사각형은 주 커서만(`_code_input.dart` 그대로).

- [ ] **Step 1: Write the failing tests**

```dart
testWidgets('three_carets_painted', (t) async {
  final c = mc('ab|c\nd¦ef\n|g');
  await pumpEditor(t, c);
  final rects = debugCodeFieldCaretRects(fieldRender(t));
  expect(rects.length, 3);
  expect(rects.map((r) => r.top).toSet().length, 3);
}, variant: macOS);
testWidgets('carets_drawn_with_selections_when_multiple', (t) async {
  await pumpEditor(t, mc('«ab»\n⟪cd⟫'));
  expect(debugCodeFieldCaretRects(fieldRender(t)).length, 2);
  expect(debugCodeFieldSelectionRects(fieldRender(t)).length, 2);
}, variant: macOS);
testWidgets('single_selection_hides_caret_like_upstream', (t) async {
  await pumpEditor(t, mc('⟪ab⟫'));
  expect(debugCodeFieldCaretRects(fieldRender(t)), isEmpty);
}, variant: macOS);
testWidgets('paints_only_visible_selections', (t) async {
  final c = mc(List.filled(10000, 'xx').join('\n'));
  c.setSelections([for (var i = 0; i < 10000; i += 10) CodeLineSelection.collapsed(index: i, offset: 1)]);
  await pumpEditor(t, c, size: const Size(800, 600));
  expect(debugCodeFieldLastPaintedSelectionCount(fieldRender(t)), lessThanOrEqualTo(10));
}, variant: macOS);
```

`fieldRender(t)`는 `find.byWidgetPredicate((w) => w.runtimeType.toString() == '_CodeField')`의 render object를 돌려주는 도우미다.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/render_test.dart`
Expected: FAIL

- [ ] **Step 3: 위 규칙으로 그리기를 구현한다**

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): 캐럿과 선택 여러 개를 보이는 범위만 그리기" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: 일치 항목 추가(⌘D, ⌘⇧L)와 Esc

**Files:**
- Create: `lib/src/_code_multi_occurrence.dart`
- Modify: `lib/src/code_line.dart`, `lib/src/_code_line.dart`, `lib/src/code_shortcuts.dart`(enum 끝에 값 추가, 의도 클래스, 활성키 표 275행·443행), `lib/src/_code_shortcuts.dart`(동작 표, `_EscCallbackAction.isEnabled` 334행 부근, Esc 동작 265행)
- Test: `test/multi_cursor/occurrence_test.dart`

**Interfaces:**
- Consumes: 계획 4의 ⌘D→⌘⇧K 이동 패치(상류 `lineDelete`가 ⌘⇧K·Ctrl+Shift+K에 있고 ⌘D·Ctrl+D는 비어 있다)
- Produces: 컨트롤러 `bool addNextOccurrence()`, `int selectAllOccurrences()`. `CodeShortcutType.addNextOccurrence`, `CodeShortcutType.selectAllOccurrences`(enum 끝에 추가), `CodeShortcutAddNextOccurrenceIntent`, `CodeShortcutSelectAllOccurrencesIntent`.

규칙:

- **⌘D:** 모든 선택이 접힌 캐럿이면 각 캐럿에서 단어(더블클릭과 같은 경계)를 선택하고 `true`. 아니면 주 선택의 텍스트를 대소문자 구분·부분 문자열로, 주 선택 끝 뒤부터 찾고 끝에 닿으면 처음부터 다시 찾는다. 기존 선택과 겹치는 일치는 건너뛴다. 찾으면 주 선택으로 더하고 화면에 보이게 한 뒤 `true`. 없거나 상한이면 `false`. 접힌 영역 안 일치는 그 접힘을 펼친다. 여러 줄 텍스트도 찾는다(전체 글에서 찾고 줄 시작 offset 표로 위치를 바꾼다).
- **⌘⇧L:** 주 선택 텍스트(접힌 캐럿이면 그 단어)의 모든 일치를 상한까지 선택한다. 주 선택은 원래 주 선택 자리의 일치. 선택 수를 돌려준다.
- **단축키(계약 5 표):** macOS `addNextOccurrence` = ⌘D, `selectAllOccurrences` = ⌘⇧L, 그 밖은 Ctrl+D, Ctrl+Shift+L. 계획 4가 비워 둔 ⌘D 자리에 넣는다. 둘 다 `CodeShortcutEditableIntent`가 아닌 `Intent`(읽기 전용에서도 동작).
- **Esc:** 찾기 창이 열려 있으면 상류처럼 닫는다. 아니면 여러 선택이면 `collapseToPrimary()`. 아니면 상류 `cancelSelection()`. `isEnabled`는 조합 중이 아니고 (찾기 열림 || 여러 선택 || 비접힘 선택).

- [ ] **Step 1: Write the failing tests**

```dart
test('cmd_d_on_caret_selects_word', () { final c = mc('foo b¦ar foo'); expect(c.addNextOccurrence(), isTrue); expect(marked(c), 'foo ⟪bar⟫ foo'); });
test('cmd_d_adds_next_and_wraps', () {
  final c = mc('ab x ⟪ab⟫ ab');
  c.addNextOccurrence(); expect(marked(c), 'ab x «ab» ⟪ab⟫');
  c.addNextOccurrence(); expect(marked(c), '⟪ab⟫ x «ab» «ab»');
  expect(c.addNextOccurrence(), isFalse);
});
test('cmd_d_touching_matches_stay_separate', () { final c = mc('⟪aa⟫aa'); c.addNextOccurrence(); expect(c.selections.items.length, 2); });
test('cmd_d_case_sensitive', () { final c = mc('⟪Ab⟫ ab Ab'); c.addNextOccurrence(); expect(marked(c), '«Ab» ab ⟪Ab⟫'); });
test('cmd_d_multiline_text', () { final c = mc('⟪a\nb⟫\na\nb'); c.addNextOccurrence(); expect(c.selections.items.length, 2); });
test('select_all_occurrences_keeps_primary_place', () {
  final c = mc('ab ab ⟪ab⟫ ab');
  expect(c.selectAllOccurrences(), 4);
  expect(c.selections.primaryIndex, 2);
});
testWidgets('shortcuts_cmd_d_cmd_shift_l_esc', (t) async {
  final c = mc('x y¦ x x'.replaceFirst('y¦', '¦x')); // '¦x y x x'로 시작
  await pumpEditor(t, c);
  await t.sendKeyDownEvent(LogicalKeyboardKey.metaLeft); await t.sendKeyEvent(LogicalKeyboardKey.keyD); await t.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
  expect(c.selectedText, 'x');
  await sendChord(t, [LogicalKeyboardKey.metaLeft, LogicalKeyboardKey.shiftLeft], LogicalKeyboardKey.keyL);
  expect(c.selections.items.length, 3);
  await t.sendKeyEvent(LogicalKeyboardKey.escape);
  expect(c.hasMultipleSelections, isFalse);
}, variant: macOS);
testWidgets('cmd_d_does_not_delete_line_and_cmd_shift_k_deletes_all_blocks', (t) async { /* ⌘D는 줄을 지우지 않음(계획 4 이동 패치 회귀), 캐럿 둘에서 ⌘⇧K → 두 줄 삭제, undo 한 번에 복원 */ }, variant: macOS);
```

`shortcuts_cmd_d_cmd_shift_l_esc`의 시작 문서는 `mc('¦x y x x')`로 쓴다.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/occurrence_test.dart`
Expected: FAIL

- [ ] **Step 3: 일치 찾기, 단축키 종류·의도·동작·활성키, Esc를 구현한다**

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test`
Expected: PASS

- [ ] **Step 5: `PATCHES.md` 접점 표에 ⌘D·⌘⇧L·Esc 바인딩을 적고 Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): ⌘D 다음 일치 추가, ⌘⇧L 모든 일치 선택, Esc로 주 커서만 남기기" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Alt-클릭과 Alt-끌기 세로 선택

**Files:**
- Create: `lib/src/_code_multi_gesture.dart`
- Modify: `lib/src/_code_selection.dart`(`_onDesktopTapDown` 212행, `_onDesktopTapUp` 233행, `_onDrag` 273행에 Alt 분기 한 줄씩)
- Test: `test/multi_cursor/gesture_shortcut_test.dart`

**Interfaces:**
- Consumes: Task 2의 `toggleCaretAt`·`setSelections`, `_CodeFieldRender`의 위치 계산(라이브러리 안 비공개 `calculateTextPosition`. 계획 4 P6 `CodeEditorState.positionAt`이 이것을 감싸므로 같은 결과다)
- Produces: 내부 `bool get _isAltPressed`, `void _onAltTapDown(Offset)`, `void _onAltDrag(Offset)`

규칙:

- 데스크톱만. 모바일 경로(`_isMobile`)는 고치지 않는다. 수정 키는 계약 5대로 macOS ⌥, Windows Alt다.
- **Alt-클릭:** Alt(⌥)를 누르고 Shift는 누르지 않은 채 탭하면 그 위치에 `toggleCaretAt`. 더블클릭 판정·끌기 앵커를 만들지 않는다. 조합 중이면 무시.
- **Alt-끌기:** 탭 위치(앵커)의 x·줄과 현재 포인터의 x·줄 사이 모든 화면 줄에 선택을 하나씩 둔다. base는 그 줄에서 앵커 x 위치, extent는 현재 x 위치(글자 너비가 다른 한글도 픽셀 기준). 줄이 두 x보다 짧으면 줄 끝 접힌 캐럿. 주 선택은 포인터가 있는 줄. 끌 때마다 기존 선택을 이 목록으로 바꾼다. 줄 수는 `kCodeMaxSelections`까지. 줄 바꿈을 켠 경우 각 줄의 첫 시각 행 기준.
- Alt 없는 클릭은 상류 동작(단일 선택으로 접힘).

- [ ] **Step 1: Write the failing tests**

```dart
testWidgets('alt_click_adds_and_removes_caret', (t) async {
  final c = mc('¦abc\ndef');
  await pumpEditor(t, c);
  await altTapAt(t, c, line: 1, offset: 2);
  expect(marked(c), '|abc\nde¦f');
  await altTapAt(t, c, line: 1, offset: 2);
  expect(marked(c), '¦abc\ndef');
}, variant: macOS);
testWidgets('plain_click_collapses_to_single', (t) async { /* 여러 선택 상태에서 Alt 없이 클릭 → hasMultipleSelections false */ }, variant: macOS);
testWidgets('alt_drag_column_selection_with_short_lines', (t) async {
  final c = mc('¦abcd\nab\nabcd');
  await pumpEditor(t, c);
  await altDrag(t, c, from: (0, 1), to: (2, 3));
  expect(marked(c), 'a«bc»d\nab|\na⟪bc⟫d');
}, variant: macOS);
testWidgets('alt_click_ignored_while_composing', (t) async { /* 조합 중 Alt-클릭 → 선택 수 그대로 */ }, variant: macOS);
```

`altTapAt`·`altDrag`는 문단 좌표(`debugCodeFieldCaretRects`와 같은 계산)로 포인터 위치를 구하고 `altLeft`를 누른 채 `tester.tapAt`·`timedDragFrom`을 보내는 도우미다.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app/third_party/re_editor && flutter test test/multi_cursor/gesture_shortcut_test.dart`
Expected: FAIL

- [ ] **Step 3: 제스처 분기를 구현한다**

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app/third_party/re_editor && flutter test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/third_party/re_editor
git commit -m "feat(editor): Alt-클릭 커서 추가·제거와 Alt-끌기 세로 선택" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: 앱 연결 — 한 편집에 `doc.change` 한 번과 `Highlighter.edit` 한 번, LSP는 주 커서

**Files:**
- Modify: `app/lib/editor/document.dart`(계획 4의 `EditorDocument`: 송신 경로가 여러 편집 묶음을 그대로 싣는지 확인하고, `applyEvent`의 range 없는 전체 교체 뒤 `collapseToPrimary()`), 필요할 때만 `app/lib/editor/edit_batch.dart`(계획 4 `changesFromBatch`가 편집 하나만 가정한 곳이 있으면)
- Test: `app/test/editor/multi_cursor_document_test.dart`

**Interfaces:**
- Consumes:
  - Task 3의 여러 편집 `lastEditBatch`, 넓힌 `applyExternalEdits`·`applyLocalEdits`
  - 계획 4의 단일 커서 송신 경로: `lastEditBatch` → `Change` 목록 변환, `doc.change` 한 번, `SyntaxHighlighter.edit` 한 번(계약 4 `Highlighter.edit(changes: Vec<Change>, new_version)` `#[frb(sync)]`를 감싼 것), 응답 대기 중 쌓인 변경을 다음 요청에 순서대로 잇는 규칙
  - 계획 4의 `EditorDocument`(`controller`, `readOnly`, `docLineOf`/`displayLineOf`, `applyEvent(DocEvent)`), `changesFromBatch`·`editsFromChanges`(`app/lib/editor/edit_batch.dart`), 가짜 RPC `app/test/editor/support/fake_editor_rpc.dart`와 가짜 `SyntaxHighlighter`
  - 계획 4 컨트롤러 `applyLocalEdits`(Task 3이 넓힘). 계획 5의 `EditorDocument.applyLocalEdits`(완성 수락이 부름)는 이 메서드에 위임만 하므로, 이 태스크는 계획 5 없이 컨트롤러 메서드로 시험한다(선행은 개요 표대로 계획 4뿐).
- Produces: 새 공개 이름 없음. 여러 선택에서의 동작만 테스트로 고정한다.

규칙:

- 송신은 계획 4 경로 그대로다. 컨트롤러 값이 바뀌고 `lastEditBatch != null`이면 묶음 전체를 `doc.change { version, changes }` **한 번**과 `highlighter.edit(changes, newVersion)` **한 번**으로 보낸다(계약 5). 이 태스크는 묶음이 편집 여러 개일 때도 이 경로가 변경을 나누거나 다시 계산하지 않음을 테스트로 고정한다. 계획 4 경로가 편집 하나만 가정해 `edits.first`만 쓰는 곳이 있으면 목록 전체를 쓰도록 고친다.
- 응답을 기다리는 동안 쌓인 묶음은 다음 요청의 `changes`에 묶음 순서대로 잇는다. 계약 1의 순차 적용이라 이어 붙여도 데몬 결과가 컨트롤러 텍스트와 같다.
- 원격 `Doc { kind: "changed", changes }`(읽기 전용으로 보는 기기)는 계획 4 `EditorDocument.applyEvent`가 `editsFromChanges`로 바꿔 컨트롤러 `applyExternalEdits`로 적용한다. Task 3이 그 메서드를 넓혔으므로 여러 선택이 유지된다. range 없는 전체 교체는 `controller.text`를 바꾼 뒤 `collapseToPrimary()`한다.
- LSP 요청 위치(완성·signatureHelp·hover·정의·prepareRename·rename·codeAction)는 모두 `controller.selection`(주 선택)을 `docLineOf`로 바꾼 것이다. 완성 수락은 계획 5 `EditorDocument.applyLocalEdits` → 컨트롤러 `applyLocalEdits`로 넘긴 편집(주 커서 자리)만 적용하고 보조 커서는 사상만 한다(Task 3).
- 읽기 전용(임대 없음, 상한 초과)에서는 선택 변경은 되고 편집 연산은 계획 4의 읽기 전용 처리로 막힌다.

- [ ] **Step 1: Write the failing tests**

`openFakeDocument(t, text, {Holder? leaseHolder})`는 이 테스트 파일의 도우미로, 계획 4의 가짜 RPC와 호출 횟수를 세는 가짜 `SyntaxHighlighter`로 `EditorDocument`를 열고 `(doc, fake)`를 돌려준다. `fake.calls`는 RPC 호출 기록, `fake.highlightEdits`는 `edit` 호출 기록이다.

```dart
testWidgets('multi_cursor_edit_sends_one_doc_change', (t) async {
  final (doc, fake) = await openFakeDocument(t, 'a\nb\nc');
  doc.controller.setSelections([caret(0, 1), caret(1, 1), caret(2, 1)], primaryIndex: 2);
  doc.controller.replaceSelection('!');
  await t.pump();
  expect(fake.calls.where((c) => c.method == 'doc.change').length, 1);
  final changes = fake.lastDocChange.changes;
  expect(changes.map((c) => (c.range!.start.line, c.range!.start.character)).toList(), [(2, 1), (1, 1), (0, 1)]);
  expect(applyChangesSequentially('a\nb\nc', changes), doc.controller.text);
});
testWidgets('multi_cursor_edit_calls_highlighter_edit_once', (t) async {
  final (doc, fake) = await openFakeDocument(t, 'a\nb\nc');
  doc.controller.setSelections([caret(0, 1), caret(1, 1), caret(2, 1)], primaryIndex: 2);
  doc.controller.replaceSelection('!');
  await t.pump();
  expect(fake.highlightEdits.length, 1);
  expect(fake.highlightEdits.single.changes.length, 3);
});
testWidgets('batches_coalesce_sequentially_while_in_flight', (t) async { /* 첫 doc.change 응답을 늦춘 채 캐럿 2개로 'x', 'y' 입력 → 두 번째 요청 changes 4개가 묶음 순서대로, applyChangesSequentially(첫 요청 뒤 텍스트, 두 번째 changes) == controller.text */ });
testWidgets('undo_sends_inverse_as_one_doc_change', (t) async { /* 첫 테스트 다음 undo → doc.change 1회, changes 3개, highlighter.edit 1회, 텍스트 'a\nb\nc' */ });
testWidgets('remote_changes_keep_secondary_carets', (t) async { /* 읽기 전용 문서에 원격 changed(0행 앞 'xx') → 보조 캐럿 offset +2(같은 줄) 유지, 선택 수 그대로 */ });
testWidgets('completion_accept_applies_to_primary_only', (t) async { /* 캐럿 3개, 완성 수락처럼 doc.controller.applyLocalEdits([주 캐럿 자리 편집 하나], caretAfter: …) → 주 줄만 바뀜, doc.change 1회 changes 1개, 선택 3개 유지 */ });
testWidgets('read_only_allows_selection_blocks_edit', (t) async {
  final (doc, fake) = await openFakeDocument(t, 'ab ab', leaseHolder: otherDevice);
  doc.controller.selectAllOccurrences(); // 초기 주 캐럿은 0행 0열
  expect(doc.controller.selections.items.length, 2);
  await typeText(t, 'z');
  expect(doc.controller.text, 'ab ab');
  expect(fake.calls.where((c) => c.method == 'doc.change'), isEmpty);
  expect(fake.highlightEdits, isEmpty);
});
```

`applyChangesSequentially(String text, List<Change> changes)`는 같은 파일의 도우미로, 변경을 앞에서부터 차례로 적용한다(계약 1).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd app && flutter test test/editor/multi_cursor_document_test.dart`
Expected: Task 3이 컨트롤러를 넓혔으므로 `remote_changes_keep_secondary_carets`·`completion_accept_applies_to_primary_only`는 PASS일 수 있다. FAIL이면 `EditorDocument` 쪽 원인(전체 교체 뒤 선택 처리, 묶음의 `edits.first`만 쓰는 곳)이다. 송신 테스트가 이미 PASS면 계획 4 경로가 묶음을 그대로 싣는 것이므로 송신 코드는 고치지 않는다.

- [ ] **Step 3: 실패한 테스트의 원인만 `document.dart`·`edit_batch.dart`에서 고친다**

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd app && flutter analyze && flutter test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/lib/editor app/test/editor
git commit -m "feat(editor): 여러 커서 편집을 doc.change·강조 갱신 한 번씩으로 보내고 LSP는 주 커서 기준" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: 성능 확인과 패치 기록 마무리

**Files:**
- Create: `app/integration_test/editor_multi_cursor_perf_test.dart`, `app/test_driver/perf_driver.dart`(계획 4가 만든 것이 있으면 재사용)
- Modify: `app/pubspec.yaml`(dev_dependencies에 `integration_test: { sdk: flutter }`, `flutter_driver: { sdk: flutter }`가 없으면 추가), `app/third_party/re_editor/PATCHES.md`
- 픽스처: 계획 4 Task 13이 옮긴 `app/tool/gen_fixture.py`(시드 고정)로 만든 10,000줄 Rust 형태 파일

**Interfaces:**
- Consumes: Task 2–10 전부, 계획 4의 편집기 위젯
- Produces: `build/editor_multi_cursor_perf.json`(`perf_driver.dart`가 `responseDataCallback`으로 씀)

시나리오(모두 10,000줄 픽스처, 창 1280×800, Menlo 13px, 줄 바꿈 없음, tree-sitter 강조 켬):

| 시나리오 | 준비 | 동작 | 합격선 |
| --- | --- | --- | --- |
| A 흩어진 100개 | 50, 150, …, 9950행 4열에 캐럿 | 200자를 한 글자씩 입력(`replaceSelection`), 이어서 Backspace 50번 | 프레임 build p95 ≤ 8.33 ms, raster p95 ≤ 8.33 ms, 연산 Stopwatch p95 ≤ 4 ms |
| B 모인 100개 | 5000–5099행 4열(Alt-끌기와 같은 모양), 화면 안 | 위와 같음 | 위와 같음 |
| C ⌘⇧L | 시험이 100개 줄에 `krill_mc_probe`를 넣은 뒤 하나 선택 | `selectAllOccurrences()` 1회, 이어서 `'x'` 입력 | 각각 연산 ≤ 16.7 ms, 결과 100개 |
| D 되돌리기 | A 직후 | undo 1회, redo 1회 | 각각 연산 ≤ 16.7 ms, 텍스트가 A 전/후와 같음 |

- [ ] **Step 1: 측정 테스트와 드라이버를 쓴다**

`IntegrationTestWidgetsFlutterBinding.ensureInitialized()`의 `watchPerformance`로 `FrameTiming`을 모으고, 연산마다 Stopwatch로 잰 값을 `reportData`에 넣는다. 합격선 비교는 테스트 안에서 `expect`로 한다.

- [ ] **Step 2: profile로 돌린다**

Run: `cd app && flutter drive --profile -d macos --driver=test_driver/perf_driver.dart --target=integration_test/editor_multi_cursor_perf_test.dart`
Expected: `All tests passed.`, `build/editor_multi_cursor_perf.json`에 네 시나리오 수치

- [ ] **Step 3: 합격선을 넘으면 원인을 고친다**

먼저 볼 곳: 엔진이 커서마다 `CodeLines` 전체를 복사하는지(Task 3 규칙 4), painter가 화면 밖 선택을 훑는지(Task 8), 강조에 `Highlighter.edit`를 편집마다 한 번이 아니라 변경마다 부르는지(계약 4·5, Task 11 `multi_cursor_edit_calls_highlighter_edit_once`).

- [ ] **Step 4: `PATCHES.md`의 `P-MC` 절을 마무리한다**

접점 표가 실제 diff와 맞는지, 표시 주석 개수가 `grep -rc "KRILL(multi-cursor)" app/third_party/re_editor/lib/src | grep -v ':0'` 결과와 같은지 확인하고, 테스트 파일 목록과 성능 수치(시나리오별 p95)를 적는다.

- [ ] **Step 5: 전체 확인**

Run: `cd app/third_party/re_editor && flutter analyze && flutter test && cd ../.. && flutter analyze && flutter test`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/integration_test app/test_driver app/pubspec.yaml app/pubspec.lock app/third_party/re_editor/PATCHES.md
git commit -m "test(editor): 1만 줄 문서에서 커서 100개 편집 프레임 예산 측정" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## 개요 반영 결과

초안의 메모 1–6은 개요에 결정 (6-1)–(6-6)으로 들어갔고, 이 계획은 그 결정에 맞췄다.

1. **(6-1) 순차 적용:** 한 요청 안의 변경 목록은 순차 적용한다(계약 1). 이 계획은 여러 커서 편집을 시작 위치 내림차순으로 계속 낸다(Global Constraints, Task 3 `CodeEditBatch`·엔진 규칙 6, Task 11 이어 붙이기 규칙).
2. **(6-2) `Highlighter.edit(changes, new_version)`:** 한 편집은 `doc.change` 한 번과 `Highlighter.edit` 한 번이다. Task 11이 `multi_cursor_edit_calls_highlighter_edit_once`로 고정하고, Task 12가 성능 원인 후보로 본다.
3. **(6-3) `lastEditBatch`:** 계획 4가 단일 커서용으로 만들고, 이 계획 Task 3은 그것을 여러 편집으로 넓힌다. Task 11은 계획 4의 송신 경로를 그대로 쓰고 새 변환 파일(`edit_batch.dart`)을 만들지 않는다.
4. **(6-4) 줄 변환:** 문서 줄 변환은 계획 4의 `EditorDocument.docLineOf`/`displayLineOf`와 그 아래 re_editor 변환을 쓴다. 엔진의 자체 누적표는 뺐다(Task 3 규칙 6, Task 11 LSP 위치).
5. **(6-5) 단축키:** 계약 5 표를 따른다. ⌘D→⌘⇧K 이동은 계획 4 패치이고, 이 계획 Task 9는 비워진 ⌘D에 다음 일치 추가를 단다. 줄 복제는 계획 4 연산을 여러 커서로 넓힌다(Task 4).
6. **(6-6) 범위:** 개요 표의 계획 6 범위(⌘⇧L·Esc·커서별 붙여넣기·입력기·성능)를 그대로 둔다(Task 5·7·9·12).

계획 4에 기대는 이름(계획 4의 실제 이름이 기준이며, 다르면 이 계획을 그 이름으로 읽는다):

- re_editor 사본: `app/third_party/re_editor/`, `PATCHES.md`(재적용 절차 포함), P6 `CodeEditorState.positionAt`
- `code_text_edit.dart`의 `CodeTextEdit { startLine, startCharacter, endLine, endCharacter, text }`, `CodeEditBatch { edits }`, 컨트롤러 `CodeEditBatch? get lastEditBatch`, `applyExternalEdits(edits)`, `applyLocalEdits(edits, {caretAfter})`
- 화면 줄↔문서 줄 변환: `EditorDocument.docLineOf(int)`, `displayLineOf(int)`와 그것이 기대는 re_editor 쪽 변환
- 줄 복제 연산: `duplicateSelectionLines({bool down = true})`(⌥⇧↓/⌥⇧↑), ⌘⇧K로 옮긴 상류 `lineDelete`
- 앱: `app/lib/editor/document.dart`의 `EditorDocument`(`controller`, `readOnly`, 송신 경로, `applyEvent`), `app/lib/editor/edit_batch.dart`의 `changesFromBatch`·`editsFromChanges`, `SyntaxHighlighter.edit`, 테스트 지원 `app/test/editor/support/fake_editor_rpc.dart`·`mac_ime_simulator.dart`, `app/tool/gen_fixture.py`

가정한 것:

- 단일 커서 되돌리기 묶음은 계획 4 방식을 그대로 쓰고, 여러 커서 노드만 노드에 기록한 `edits`/`inverse`를 쓴다고 가정했다.
