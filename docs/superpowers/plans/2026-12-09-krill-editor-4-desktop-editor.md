# krill 편집기 계획 4 — 데스크톱 편집기 기본 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS 앱에서 파일을 편집기 탭으로 열어 고치고 저장하며, Changes에서 에이전트 변경을 diff로 검토·수정하고 줄 메모를 에이전트 터미널로 보내고, git gutter·blame·파일 이력을 본다.

**Architecture:**
- **re_editor 사본:** 상류 `reqable/re-editor` 커밋을 고정해 `app/third_party/re_editor/`에 두고, 시험에서 찾은 공백을 패치 P1–P9로 메운다. 패치마다 `PATCHES.md`에 한 줄씩 적는다.
- **문서 동기화:** 문서의 진실은 데몬 버퍼(계획 1의 `doc.*`)다. 앱의 `EditorDocument`가 탭 수명에 맞춰 `doc.open`·`doc.close`를 부른다. 편집은 줄 단위 앞뒤 공통부를 잘라 만든 `Change`로 `doc.change`에 보내고, 남이 고친 내용은 `Doc` 이벤트로 받는다.
- **강조:** 계획 3의 `Highlighter`(tree-sitter)에 화면 근처 줄의 span만 묻는다. 요청은 최신 것 하나만 남기고, 결과는 `spanBuilder`로 입힌다.
- **diff·git:** 줄 diff(Myers)는 Dart에서 계산한다. 맞춤 줄은 문서 텍스트가 아니라 패치 P8의 높이만 있는 가상 줄이다. hunk 되돌리기는 편집기 버퍼 편집으로 하고, 스테이징은 `git.stage_hunk`로 한다.

**Tech Stack:**
- Flutter stable 3.50.x / Dart 3.14.x, `material_ui` 1.12.0
- re_editor 상류 커밋 `7426377f685778e7e9711f71e3a3077d64e44a31`(2026-11-27, PR #119 병합, 0.10.0 이후 16개 커밋 포함)
- flutter_rust_bridge 2.13.0(계획 3의 `krill-bridge/src/api/editor.rs`)

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) — §2(파일 읽기와 저장), §4(편집기 화면, 여러 커서 제외), §6(강조 연결), §7(re_editor 의존 방식), 목표 1·4·6·7, 실패 조건. 계약은 [개요](2026-12-09-krill-editor-0-overview.md)의 계약 1·2·4·5를 따른다. 선행 화면은 [GUI 계획 5](2026-12-09-krill-gui-5-desktop.md) Task 5(D1 셸·탭 행)와 Task 7(D3 Files·Changes)이다. 시험 코드는 `.claude/worktrees/editor-spike/spikes/flutter-editor/`(브랜치 `spike/editor-re-editor`)에 있다: `lib/src/ime.dart`, `decorations.dart`, `blocks.dart`, `diff.dart`, `test/`, `tool/measure.py`, `tool/gen_fixture.py`.

## Global Constraints

- **선행 조건:** GUI 계획 5의 Task 5·7이 `main`에 합쳐진 뒤 시작한다(`app/lib/desktop/shell.dart`, `tab_row.dart`, `side_panel.dart`, `toasts.dart`가 있어야 한다). 계획 1(`doc.*`, `fs.*`, `git.*` 확장, `Doc` 이벤트)과 계획 3(`Highlighter`, `lang_of`)도 합쳐져 있어야 한다.
- **계약:** 메서드 이름·필드·오류 코드는 개요 계약 2를 그대로 쓴다. 위치는 `{line, character}`(UTF-16)이고, Dart 문자열 offset과 같은 단위라 변환하지 않는다.
- **상한:** 5만 줄 또는 5 MB를 넘으면 읽기 전용이고(`read_only`), 바이너리는 열지 않는다. 줄 메모 한 번 보내기는 UTF-8 16 KiB(`MAX_TEXT`) 이하다.
- **자동 저장 없음:** 저장은 ⌘S와 명시 버튼으로만 한다. 저장이 디스크를 조용히 덮어쓰면 실패다.
- **메모리:** 편집기를 열지 않은 앱 footprint는 이 계획 전과 같아야 한다(측정 잡음 ±3 MiB, 내 판단). 1만 줄 나란히 diff를 연 상태는 +100 MiB 이하여야 한다. 편집기 코드(re_editor 위젯, `Highlighter`)는 첫 탭을 열 때 만든다.
- **시각:** DESIGN.md 토큰만 쓴다. 편집기용 새 토큰은 Task 1 체크포인트에서 사용자 승인을 받은 뒤 추가한다("새 토큰은 체크포인트를 거쳐 추가한다"). 장식 애니메이션은 쓰지 않는다. 오류·경고는 `color.feedback.*`에 아이콘과 문구를 함께 쓴다.
- **단축키:** 앱 전역 단축키는 ⌘⇧P 하나다(DESIGN.md). 편집기 단축키는 편집기에 포커스가 있을 때만 받는 위젯 단축키다. 목록은 Task 1에서 승인받는다. ⌘D는 계획 6(다음 일치 추가)에 남겨 둔다.
- **여러 커서:** 이 계획에 넣지 않는다(계획 6).
- **re_editor 사본:** 상류 커밋을 고정하고, 사본을 고친 곳은 모두 `PATCHES.md`에 적는다. 일반적인 수정(P3, P4, P6)은 상류 PR 후보로 표시한다. 앱 `flutter analyze`는 `third_party/**`를 제외하고, 사본은 자기 테스트(`app/third_party/re_editor/test/`)로 검사한다.
- **Dart 규칙:** `flutter analyze` 경고 0, `flutter test` 통과. 주석은 영어로 쓴다. 위젯 테스트는 시험 결과(§6 `kIsAndroid` 고정)대로 `debugDefaultTargetPlatformOverride = TargetPlatform.macOS`를 첫 줄에서 건다.
- **문구:** ko·en arb에 같은 키로 넣는다. 한국어는 해요체로 쓰고 탓하지 않는다.
- **커밋:** `feat(app): …` / `chore(app): …` 형식이고, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다. 커밋 전 `cd app && flutter analyze && flutter test`를 통과시킨다.

## Review Focus

1. **끊김 중 미전송 편집과 다른 기기의 편집:** 다시 붙었을 때 데몬 버전이 내 마지막 확인 버전과 같으면 보류한 편집을 다시 보내고, 다르면 데몬 내용을 받고 토스트로 알려야 한다. 두 기기 내용이 섞이면 안 된다. Task 4 `reconnect_resends_pending_only_if_version_unchanged`가 고정한다.
2. **조합 중 임대를 잃거나 원격 변경이 옴:** 조합 중 글자(자모)가 데몬에 가거나 남으면 안 된다. 조합을 지우고 읽기 전용으로 바꿔야 한다. Task 4 `lease_lost_while_composing_drops_marked_text`가 고정한다.
3. **저장하지 않은 수정이 있는데 디스크가 바뀜:** 버퍼를 그대로 두고 배너로 알리며, 저장하면 `fs_conflict` 비교 화면으로 가야 한다. Task 9 `disk_change_when_dirty_shows_banner_keeps_text`가 고정한다.
4. **diff 오른쪽 편집과 맞춤 줄:** 커서가 가상 줄에 들어가지 않고, 저장한 텍스트에 맞춤 줄이 섞이지 않아야 한다. Task 3 `gaps_are_not_text_and_not_caret_targets`와 Task 8 `editing_right_side_keeps_alignment_and_text`가 고정한다.
5. **메모 보내기 실패:** 받는 터미널이 끝났거나, 질문 대기 중(`prompt_pending`)이거나, 16 KiB를 넘으면 메모 초안을 지우지 않고 이유를 보여야 한다. Task 10 `failed_send_keeps_drafts`가 고정한다.

---

### Task 1: 편집기 토큰·문구·단축키 체크포인트

**Files:**
- Modify: `DESIGN.md`와 OmD graph(`omd:apply` 스킬의 컴파일러 경로로 함께 바꾼다), `app/lib/theme/tokens.dart`, `app/lib/l10n/app_ko.arb`, `app/lib/l10n/app_en.arb`
- Test: `app/test/editor/editor_tokens_test.dart`

**Interfaces:**
- Produces:
  - `abstract final class KrillEditorColors`: `diffAdded`, `diffRemoved`, `diffModified`, `diffGap`, `gitAdded`, `gitModified`, `gitDeleted`, `composingUnderline`, `lineNumber`, `lineNumberActive`, `syntax`(`Map<String, Color>`, 키는 계약 4의 `kind` 값)
  - `KrillType.editor`: JetBrains Mono 13 / 500 / 줄 높이 1.4, 한글 대체 Pretendard
  - `abstract final class EditorShortcuts`: 아래 표의 `SingleActivator` 상수
- 제안값(사용자 승인 전에는 확정이 아니다). 기존 graphite 계열 토큰에서 끌어낸다.

  | 토큰 | 제안 |
  | --- | --- |
  | `color.editor.diff.added` / `removed` / `modified` | 초록 `#a8c49a`·`feedback.error #dc8c95`·`accent.base #96b2d7` 각각 알파 0.14 |
  | `color.editor.diff.gap` | 흰색 알파 0.035(빗금 없음) |
  | `color.editor.git.added` / `modified` / `deleted` | 위 세 색 불투명, 폭 3px 막대(삭제는 6px 삼각형) |
  | `color.editor.composing` | `text.terminal #d2d4d9`, 2px 밑줄 |
  | `color.editor.line-number` / `-active` | `text.muted` / `text.primary` |
  | 문법 `keyword·string·comment·type·function·variable·number·operator·punctuation` | graphite ANSI 계열. 모두 `surface.sheet` 위 4.5:1 이상 |

  | 단축키 | 동작 |
  | --- | --- |
  | ⌘S | 저장 |
  | ⌘F / ⌘⌥F | 찾기 / 바꾸기 |
  | ⌘Z / ⌘⇧Z | 실행 취소 / 다시 실행 |
  | ⌘/ | 주석 토글 |
  | ⌥↑ / ⌥↓ | 줄 이동 |
  | ⇧⌥↑ / ⇧⌥↓ | 줄 복제 |
  | ⌘⌥[ / ⌘⌥] | 접기 / 펴기 |
  | ⌘W | 편집기 탭 닫기 |

- 문구 키(ko 기준, en은 같은 뜻): `editor_readonly_large` "파일이 커서 읽기 전용으로 열었어요", `editor_binary` "바이너리 파일은 열 수 없어요", `editor_leased_by` "{device}에서 편집 중이에요", `editor_take_lease` "여기서 편집", `editor_disk_changed` "디스크의 파일이 바뀌었어요", `editor_compare_disk` "디스크 버전과 비교", `editor_use_disk` "디스크 버전 쓰기", `editor_keep_mine` "내 버전으로 저장", `editor_unsaved_close` "저장하지 않은 변경이 있어요", `editor_save`, `editor_discard`, `editor_cancel`, `editor_reloaded_remote` "연결이 끊긴 동안 다른 기기가 고쳐서 그 내용을 불러왔어요", `editor_lease_lost` "다른 기기가 편집을 가져갔어요", `diff_side_by_side` "나란히", `diff_inline` "한 줄", `comment_add` "메모", `comment_send` "메모 {count}개 보내기", `comment_target` "받을 에이전트", `comment_prompt_pending` "에이전트가 질문에 대한 답을 기다리고 있어요", `comment_too_long` "메모가 너무 길어요(16 KiB까지)", `comment_target_gone` "받을 터미널이 끝났어요", `hunk_revert` "되돌리기", `hunk_stage` "스테이징", `hunk_stage_needs_save` "저장한 뒤 스테이징할 수 있어요", `blame_toggle` "blame", `history_title` "파일 이력"

- [ ] **Step 1: 제안 정리와 승인 요청** — 위 두 표와 문구를 `omd:apply`로 DESIGN.md·graph 변경 초안으로 만들고 대비 수치를 계산해 사용자에게 보인다. **사용자 승인 전에는 다음 단계로 가지 않는다.** 바뀐 값은 승인된 값으로 아래 테스트에 넣는다.
- [ ] **Step 2: 실패하는 테스트 작성**
  - `syntax_colors_meet_contrast_on_sheet`: `KrillEditorColors.syntax`의 모든 값이 `KrillColors.surfaceSheet` 위에서 4.5:1 이상이다.
  - `syntax_has_every_highlighter_kind`: 키 집합이 `{keyword, string, comment, type, function, variable, number, operator, punctuation}`을 포함한다.
  - `editor_type_is_jetbrains_mono_13`
  - `ko_and_en_have_same_keys`(기존 테스트가 새 키도 덮는지 확인)
- [ ] **Step 3: 실패 확인** — `cd app && flutter test test/editor/editor_tokens_test.dart` → FAIL
- [ ] **Step 4: 구현** — 승인된 값으로 tokens·arb를 고친다.
- [ ] **Step 5: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 6: 커밋** — `feat(app): 편집기 색·글꼴 토큰과 문구 추가`

---

### Task 2: re_editor 저장소 안 사본과 기본 패치(P1–P5)

**Files:**
- Create: `app/third_party/re_editor/`(커밋 `7426377f…`의 `lib/`, `LICENSE`, `pubspec.yaml`), `app/third_party/re_editor/PATCHES.md`, `app/third_party/re_editor/test/krill_patches_test.dart`
- Modify: `app/pubspec.yaml`(`re_editor: { path: third_party/re_editor }`), `app/pubspec.lock`, `app/analysis_options.yaml`(`analyzer.exclude: [third_party/**]`), `THIRD_PARTY.md`(re_editor MIT, 상류 URL과 커밋)

**Interfaces:**
- `PATCHES.md` 형식: 표 `| id | 파일 | 바꾼 것 | 이유 | 상류 PR 후보 |`, 맨 위에 상류 URL·커밋·가져온 날짜를 적는다.
- 패치:
  - **P1 내장 강조 제거:** `_code_highlight.dart`, `_isolate.dart`, `code_theme.dart`의 re_highlight 경로를 지우고 `pubspec.yaml`에서 `re_highlight`·`isolate_manager`를 뺀다. 강조는 `spanBuilder`로만 한다. `CodeEditorStyle.codeTheme`도 지운다.
  - **P2 `material_ui`:** `package:flutter/material.dart` import를 `package:material_ui/material_ui.dart`로 바꾸고 `material_ui: 1.12.0`을 의존성에 넣는다. 앱의 `Theme`이 편집기에 닿게 하려는 것이다.
  - **P3 줄 번호 제약:** `DefaultCodeLineNumber`가 부모의 tight 너비를 따르고 숫자를 오른쪽 정렬한다.
  - **P4 거터 제스처:** 선택 제스처 감지기가 `indicatorBuilder` 영역을 덮지 않게 한다. 거터 위의 `GestureDetector` 탭이 이긴다.
  - **P5 조합 밑줄:** 조합 범위에 기본 밑줄을 그린다. 새 인자 `CodeEditorStyle.composingUnderlineColor`(기본 `null`이면 글자색), 굵기 2.
- 상류 버전 사이 사본 갱신은 이 계획 범위 밖이다. `PATCHES.md`에 "갱신 절차: 새 커밋을 받고 P1–P9를 다시 적용, 이 파일의 테스트 통과"만 적는다.

- [ ] **Step 1: 사본 가져오기** — `git clone https://github.com/reqable/re-editor`, `git checkout 7426377f685778e7e9711f71e3a3077d64e44a31`. `lib/`·`LICENSE`·`pubspec.yaml`만 복사하고, 패치 없는 상태로 한 번 커밋한다(`chore(app): re_editor 상류 7426377 사본 추가`). 패치 diff를 따로 보이게 하려는 것이다.
- [ ] **Step 2: 실패하는 테스트 작성**(`krill_patches_test.dart`, macOS 대상)
  - `p1_no_isolate_dependency`: `pubspec.yaml`에 `re_highlight`·`isolate_manager`가 없다. `CodeEditor`가 `spanBuilder` 없이도 단색으로 그려진다.
  - `p2_editor_sees_material_ui_theme`: `material_ui` `Theme(data: …)` 아래에서 편집기 선택 색이 그 테마 값을 쓴다.
  - `p3_line_number_respects_tight_width`: 너비 52의 tight 제약에서 `DefaultCodeLineNumber` 크기가 52이고 debug 제약 오류가 없다.
  - `p4_gutter_tap_wins_over_selection`: 거터의 `GestureDetector.onTap`이 불리고 편집기 선택은 바뀌지 않는다.
  - `p5_composing_has_underline`: 시험의 `MacImeSimulator`로 `ㅎ`를 조합하면 그 범위에 밑줄 장식이 그려진다(`spanBuilder` 없이).
- [ ] **Step 3: 실패 확인** — `cd app/third_party/re_editor && flutter test` → P1–P5 FAIL
- [ ] **Step 4: 패치 P1–P5 구현과 `PATCHES.md` 기록**
- [ ] **Step 5: 통과 확인** — 사본 `flutter test` PASS, `cd app && flutter pub get && flutter analyze && flutter test` PASS
- [ ] **Step 6: 커밋** — `feat(app): re_editor 사본에 강조 제거·material_ui·거터 수정 패치 적용`

---

### Task 3: re_editor 그리기 API 패치(P6–P9)

**Files:**
- Modify: `app/third_party/re_editor/lib/src/`(`code_editor.dart`, `_code_editable.dart`, `_code_field.dart`, `code_line.dart`, `_code_line.dart`, `_code_formatter.dart`), `PATCHES.md`, `test/krill_patches_test.dart`

**Interfaces:**
- Produces(패치가 공개하는 API):
  - **P6 위치↔좌표:** `CodeEditorState`를 공개하고 `GlobalKey<CodeEditorState>`로 닿는다.
    - `CodeLinePosition? positionAt(Offset global)`
    - `Rect? caretRect(CodeLinePosition position)`(전역 좌표)
    - `List<Rect> rangeRects(int line, TextRange range)`(전역 좌표)
    - `(int first, int last)? get visibleLines`
    - `ValueListenable<(int, int)?> get visibleLinesListenable`
    - 기존 비공개 `calculateTextPosition`을 감싼다.
  - **P7 줄 배경:** `CodeEditor.lineBackground: Color? Function(int line)?`. 글자 아래에 가로 전체를 칠한다. 줄 번호 영역은 칠하지 않는다.
  - **P8 가상 줄:** `class CodeLineGaps extends ChangeNotifier`
    - `Map<int, int> rowsBefore`: 키는 줄 index이고, 키가 줄 수와 같으면 문서 끝이다.
    - `void Function(Canvas canvas, Rect rect, int line, int row)? paint`
    - `CodeEditor.gaps: CodeLineGaps?`
  - P8 가상 줄의 성질:
    - 텍스트가 아니다. 높이만 차지하고, 선택·캐럿·복사·입력기 대상이 아니다.
    - 거터에서는 번호 없이 빈칸이다.
    - 스크롤 높이와 `visibleLines`에 반영된다.
    - `paint`가 있으면 그 사각형에 그림을 그린다(한 줄 diff의 삭제 줄 표시).
  - **P9 탭 들여쓰기:** `CodeLineOptions(indentSize, useTabs: bool = false)`. `useTabs`면 `indent`가 `'\t'`이고, `applyIndent`·`applyOutdent`·주석 포매터가 탭을 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `p6_position_roundtrip`: 7번 줄 4열의 `caretRect` 중심을 `positionAt`에 넣으면 `(7, 4)`가 나온다. 시험의 호버 사례(단어 `item_7`)와 같다.
  - `p6_visible_lines_follow_scroll`: 18.2 px 줄 높이에서 1,820 px 스크롤하면 `visibleLines.first == 100`이다.
  - `p7_line_background_painted_full_width`: 3번 줄 배경색이 편집기 오른쪽 끝 픽셀에서 읽힌다.
  - `gaps_are_not_text_and_not_caret_targets`: 2번 줄 앞에 가상 줄 3개를 두면 다음이 성립한다.
    - `controller.text`는 그대로다.
    - 가상 줄 영역을 탭하면 캐럿이 1번 줄 끝이나 2번 줄 처음으로 간다.
    - 전체 선택 복사에 빈 줄이 없다.
    - 스크롤 높이가 3줄만큼 늘어난다.
  - `p8_gap_paint_called_per_row`: `paint`가 `row` 0·1·2로 한 번씩 불린다.
  - `p9_tab_indent`: `useTabs: true`에서 `applyIndent`가 `\t`를 넣고 `applyOutdent`가 지운다.
- [ ] **Step 2: 실패 확인** — 사본 `flutter test` → FAIL
- [ ] **Step 3: 구현과 `PATCHES.md` 기록** — P8은 렌더러의 줄 offset 계산(`_code_field.dart`)에 가상 행을 더하는 방식으로 한다. 편집 연산(`_code_line.dart`)은 가상 줄을 모른다.
- [ ] **Step 4: 통과 확인** — 사본 `flutter test`, 앱 `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): re_editor 사본에 좌표 API·줄 배경·가상 줄·탭 들여쓰기 패치 적용`

---

### Task 4: 편집기 프로토콜과 `EditorDocument`(열기·변경·임대·재연결)

**Files:**
- Create: `app/lib/editor/protocol.dart`, `app/lib/editor/rpc.dart`, `app/lib/editor/change_tracker.dart`, `app/lib/editor/document.dart`, `app/lib/editor/registry.dart`
- Modify: `app/lib/model/protocol.dart`(`EventKind.doc`, 원시 JSON 보존), `app/lib/model/machine_state.dart`(`Stream<DocEvent> docEvents`)
- Test: `app/test/editor/change_tracker_test.dart`, `app/test/editor/document_test.dart`, `app/test/editor/support/fake_editor_rpc.dart`, `app/test/editor/support/mac_ime_simulator.dart`(시험 `lib/src/ime.dart`의 `CapturingInputControl`·`MacImeSimulator`·`koreanSentenceScript`를 옮김)

**Interfaces:**
- Consumes: 계약 2의 `doc.open/close/change/lease/save/revert`, `Doc` 이벤트. 계약 4의 `Highlighter`는 Task 5에서 붙인다(여기서는 `SyntaxHighlighter?` 자리만 둔다).
- Produces:
  - `protocol.dart`
    - `class Pos { final int line, character; }`
    - `class DocRange { final Pos start, end; }`
    - `class Change { final DocRange? range; final String text; }`
    - `class Holder { final String conn, device; }`
    - `class DocOpenResult { int version; String text; String diskHash; bool dirty; Holder? lease; bool readOnly; }`
    - `enum DocEventKind { changed, lease, disk, saved }`
    - `class DocEvent { String path; DocEventKind kind; int version; List<Change>? changes; Holder? holder; String? diskHash; }`
    - `abstract final class EditorErrors`: 계약 2 오류 코드 문자열 상수 전부
    - 모두 `fromJson`/`toJson`을 가진다.
  - `rpc.dart`
    - `abstract interface class EditorRpc { Future<JsonObject> call(String method, JsonObject params); Stream<DocEvent> get docEvents; Stream<void> get reconnected; }`
    - `class MachineEditorRpc implements EditorRpc`: `MachineState`를 감싼다. `reconnected`는 phase가 `reconnecting → live`로 바뀔 때 낸다.
    - `JsonObject requestKey()`: 변경 요청의 `key`를 만든다(메모 1).
  - `change_tracker.dart`
    - `Change? diffCodeLines(CodeLines before, CodeLines after)`
      - 앞쪽 공통 줄을 `identical` 또는 `==`로 건너뛰고, 뒤쪽 공통 줄도 건너뛴다.
      - 남은 구간에서 앞뒤 공통 글자를 다시 잘라 range 하나짜리 변경을 만든다.
      - 같으면 `null`이다.
    - `void applyRemoteChanges(CodeLineEditingController c, List<Change> changes)`: 순서대로 적용하고 선택은 변경 뒤 위치로 옮긴다. 실행 취소 기록에는 넣지 않는다.
  - `document.dart` — `class EditorDocument extends ChangeNotifier`
    - 생성자: `EditorDocument({required String path, required EditorRpc rpc, SyntaxHighlighterFactory? syntax})`
    - 계약 5 필드: `path`, `version`, `leaseHolder`(`Holder?`), `dirty`, `diskHash`, `readOnly`, `controller`(`CodeLineEditingController`), `highlighter`(`SyntaxHighlighter?`)
    - 추가 필드:
      - `bool holdsLease`
      - `ReadOnlyReason? readOnlyReason`(`enum ReadOnlyReason { tooLarge, leasedElsewhere }`)
      - `DiskState diskState`(`enum DiskState { inSync, changedOnDisk }`)
      - `OpenFailure? failure`(`binary | forbidden | notFound | other`)
    - `Future<void> open()`
      1. `doc.open`을 부른다. `fs_binary`이면 `failure = binary`로 둔다.
      2. `lease == null && !read_only`이면 바로 `doc.lease`를 불러 임대를 가져온다.
      3. `lease != null`이면 다른 연결의 것으로 본다. 이 연결의 열기는 레지스트리가 경로당 한 번만 하기 때문이다. 그러면 `readOnlyReason = leasedElsewhere`다.
    - `Future<void> close()`: `doc.close`
    - `Future<void> takeLease()`: `doc.lease` → 받은 `text`·`version`으로 컨트롤러를 바꾸고 `holdsLease = true`
    - `Future<void> revert()`: `doc.revert` → 텍스트·버전 교체
    - 보내기 규칙:
      - 컨트롤러 값이 바뀌면 `diffCodeLines`로 변경을 만들어 보류 목록에 넣는다.
      - `controller.isComposing`인 동안은 보내지 않는다. 조합이 끝날 때 조합 전 값과 비교한 순변경 하나만 넣는다.
      - `doc.change`는 한 번에 하나만 보낸다. 응답을 기다리는 동안 쌓인 변경은 다음 요청의 `changes`에 순서대로 담는다.
      - 응답의 `version`이 새 확인 버전이다.
    - 오류 처리:
      - `doc_version_mismatch`: `doc.open`을 다시 불러 텍스트를 바꾼다. 커서는 같은 줄·열(범위 안으로 자름)에 둔다. 보류 편집은 버린다.
      - `doc_not_leased`: `holdsLease = false`로 두고 보류 편집을 버린다. `editor_lease_lost` 토스트를 띄운다.
    - 이벤트 처리:
      - `changed`(남의 변경): `applyRemoteChanges`
      - `lease`: `holder == null`이면 `holdsLease = false`. `holder != null`이고 `holdsLease`가 참이거나 `doc.lease` 요청 중이면, 빈 `changes`로 `doc.change`를 보내 소유를 확인한다. 성공하면 내 것, `doc_not_leased`면 남의 것이다(메모 2). 그 밖에는 남의 것이다. 남의 것이 되면 조합 중 글자를 `clearComposing`으로 지우고 읽기 전용으로 바꾼다.
      - `disk`, `saved`: Task 9에서 처리한다.
    - 재연결(`reconnected`):
      1. `doc.open`을 다시 부른다.
      2. 받은 `version`이 마지막 확인 버전과 같고 보류 편집이 있으면, `doc.lease` 뒤 보류 편집을 보낸다.
      3. 다르면 받은 텍스트로 바꾸고 `editor_reloaded_remote` 토스트를 띄운다.
  - `registry.dart` — `class DocRegistry`
    - `Future<EditorDocument> acquire(String path)`, `Future<void> release(EditorDocument doc)`
    - 같은 경로는 참조 수를 센다. 처음 `acquire`할 때 `open`, 마지막 `release`에서 `close`를 부른다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `change_tracker_test.dart`
    - `diff_single_char_insert`: `"ab\ncd"` → `"ab\ncXd"`이면 `range (1,1)-(1,1)`, `text "X"`
    - `diff_line_join`: `"a\nb"` → `"ab"`이면 `range (0,1)-(1,0)`, `text ""`
    - `diff_utf16_surrogate`: 이모지 뒤 삽입의 `character`가 UTF-16 단위(2 증가)다.
    - `apply_remote_keeps_caret_after_change`
  - `document_test.dart`(가짜 RPC)
    - `open_free_doc_takes_lease`: `lease: null` → `doc.lease`가 호출되고 `holdsLease`가 참이다.
    - `open_leased_doc_is_read_only`: `lease: {conn:"c2", device:"iPhone"}` → `readOnly`이고 `readOnlyReason == leasedElsewhere`
    - `binary_open_sets_failure`: `fs_binary` 오류 → `failure == binary`
    - `edits_coalesce_while_in_flight`: 첫 `doc.change` 응답 전에 세 번 입력하면 두 번째 요청 하나에 변경 3개가 순서대로 간다.
    - `composing_changes_are_not_sent_until_commit`: `MacImeSimulator`로 `ㅎ→하→한`을 조합하면 `doc.change`가 0회다. `insertText(한)` 뒤 1회 가고, 그 `text`는 `"한"`이다.
    - `cancelled_composition_sends_nothing`: `가 → ㄱ → ""` 뒤 `doc.change`가 0회다.
    - `version_mismatch_reopens`
    - `lease_lost_while_composing_drops_marked_text`: 조합 중 남의 `lease` 이벤트가 오면 다음이 성립한다.
      - 컨트롤러 텍스트에 자모가 없다.
      - `readOnly`가 참이다.
      - 보낸 `doc.change`에 자모가 없다.
    - `remote_changed_event_applies`
    - `reconnect_resends_pending_only_if_version_unchanged`: 두 경우를 본다. 같은 버전이면 보류 편집이 다시 간다. 다른 버전이면 데몬 텍스트로 바뀌고 토스트가 뜬다.
    - `registry_opens_once_per_path`: 같은 경로 `acquire` 두 번 → `doc.open` 1회. `release` 두 번 → `doc.close` 1회.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/change_tracker_test.dart test/editor/document_test.dart` → FAIL
- [ ] **Step 3: 구현** — `MachineState._handle`에서 `type == "doc"` 이벤트를 `DocEvent.fromJson`으로 바꿔 broadcast 스트림에 넣는다(메모 3). 나머지는 위 인터페이스대로 쓴다.
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 문서 동기화와 편집 임대 모델 추가`

---

### Task 5: 강조 연결 — `Highlighter`와 화면 근처 span

**Files:**
- Create: `app/lib/editor/syntax.dart`, `app/lib/editor/decorations.dart`(시험 `decorations.dart`의 `RangeStyle`·`applyRangeStyles`를 옮긴다. 진단·조합 부분은 옮기지 않는다)
- Modify: `app/lib/editor/document.dart`(변경 때 `highlighter.edit`)
- Test: `app/test/editor/syntax_test.dart`, `app/test/editor/decorations_test.dart`

**Interfaces:**
- Consumes: 계약 4의 `Highlighter::new(lang, text)`, `edit(change, new_version)`, `spans(first_line, last_line) -> Vec<LineSpans>`, `lang_of(path)`(frb 생성 `app/lib/src/rust/api/editor.dart`)
- Produces:
  - `syntax.dart`
    - `class SyntaxSpan { final int start, end; final String kind; }`
    - `class LineSpans { final int line; final List<SyntaxSpan> spans; }`
    - `abstract interface class SyntaxHighlighter { Future<void> edit(Change change, int version); Future<List<LineSpans>> spans(int first, int last); void dispose(); }`
    - `typedef SyntaxHighlighterFactory = Future<SyntaxHighlighter?> Function(String path, String text)`
    - `Future<SyntaxHighlighter?> rustSyntaxHighlighter(String path, String text)`: `langOf`가 `null`이면 `null`. frb 호출은 이 함수 안에만 둔다(메모 4).
  - `class SpanCache extends ChangeNotifier`
    - `SpanCache(SyntaxHighlighter h)`
    - `void onChange(Change c)`: 바뀐 줄 범위의 캐시를 지운다. 그 아래 줄은 줄 수 차이만큼 옮긴다.
    - `void request(int first, int last)`: 위아래 50줄씩 넓힌다. 요청 중이면 마지막 범위만 남긴다.
    - `List<SyntaxSpan>? line(int index)`
    - 결과가 오면 `notifyListeners`를 부르고, 편집기는 `controller.forceRepaint()`를 부른다.
  - `decorations.dart`
    - `CodeLineSpanBuilder editorSpanBuilder({required SpanCache? cache, required Map<String, TextStyle> styles, List<RangeStyle> Function(int line)? extra})`
    - `extra`는 계획 5의 진단 밑줄 자리다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `syntax_test.dart`(가짜 `SyntaxHighlighter`, 응답을 손으로 늦춤)
    - `only_latest_request_runs`: 요청 중에 `request` 세 번 → 끝난 뒤 `spans`가 한 번 더(마지막 범위로)만 불린다.
    - `request_widens_by_50`: `request(100, 140)` → `spans(50, 190)`
    - `edit_shifts_cached_lines`: 10번 줄 아래 두 줄 삽입 → 원래 20번 줄 span이 22번 줄에 있고, 10–12번은 비었다.
    - `no_highlighter_for_unknown_lang`: `foo.xyz` → `null`
  - `decorations_test.dart`
    - `range_style_splits_inside_token`(시험 사례: 토큰 경계가 아닌 6–19열)
    - `span_builder_colors_keyword`: `kind: "keyword"` span이 `KrillEditorColors.syntax["keyword"]` 색을 받는다.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/syntax_test.dart test/editor/decorations_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS. 실제 `rustSyntaxHighlighter`로 `crates/krill-daemon/tests/rpc.rs`를 열어 `fn`이 keyword 색인지 위젯 테스트 하나로 본다(`real_highlighter_colors_rust_fn`, 브리지 dylib가 있는 macOS에서만 돌고 없으면 skip).
- [ ] **Step 5: 커밋** — `feat(app): tree-sitter 강조를 화면 근처 줄에만 연결`

---

### Task 6: `EditorView` 위젯과 기본 편집

**Files:**
- Create:
  - `app/lib/editor/desktop/editor_view.dart`
  - `app/lib/editor/desktop/gutter.dart`(시험 `blocks.dart`의 `GutterModel`·`gutterBuilder`를 P3·P4 패치 기준으로 다시 쓴다. 고정 너비 우회와 `Listener` 우회는 버린다)
  - `app/lib/editor/desktop/find_bar.dart`
  - `app/lib/editor/desktop/lease_banner.dart`
  - `app/lib/editor/editorconfig.dart`
  - `app/lib/editor/languages.dart`
- Test: `app/test/editor/desktop/editor_view_test.dart`, `app/test/editor/editorconfig_test.dart`

**Interfaces:**
- Consumes: Task 3 P6–P9, Task 4 `EditorDocument`, Task 5 `SpanCache`·`editorSpanBuilder`, Task 1 `EditorShortcuts`
- Produces:
  - `EditorView`
    - 필드: `EditorDocument doc`, `GutterModel? gutter`, `CodeLineGaps? gaps`, `Color? Function(int)? lineBackground`, `FocusNode? focusNode`, `int? revealLine`
    - `GlobalKey<CodeEditorState> editorKey`를 밖에 낸다(diff 동기 스크롤·메모 위치용).
  - `class GutterModel extends ChangeNotifier`
    - `Map<int, GitMark> git`(`enum GitMark { added, modified, deleted }`)
    - `Map<int, BlameLine>? blame`
    - `void Function(int line)? onMarkTap`
    - `void Function(int line)? onAddComment`
  - `class EditorConfig { final bool useTabs; final int indentSize; }`
  - `Future<EditorConfig> resolveEditorConfig(String path, Future<String?> Function(String path) read)`
    - 파일 폴더에서 위로 `.editorconfig`를 읽는다. `fs.read`로 읽고, 없으면 `null`이다.
    - `root = true`에서 멈춘다.
    - 섹션 glob `*`, `*.ext`, `*.{a,b}`, `**/x`를 지원한다.
    - 키 `indent_style`, `indent_size`, `tab_width`를 읽는다.
    - 기본은 `useTabs: false`, `indentSize: 4`(내 판단)이고, `.go`는 `useTabs: true`(gofmt)다.
  - `languages.dart`: `CodeCommentFormatter commentFormatterFor(String? lang)`
    - `python`은 `#`
    - 나머지 9개는 `//`와 `/* */`
    - 모르는 언어는 `null`(주석 토글 꺼짐)
- 화면:
  - 글꼴 `KrillType.editor`, 배경 `surface.sheet`, 줄 번호 `color.editor.line-number`
  - 거터: 줄 번호 → git 막대 열(6) → blame 열(켜졌을 때)
  - 접기는 re_editor `DefaultCodeChunkAnalyzer`를 쓴다.
  - 찾기 막대: 오른쪽 위에 붙는다. 대소문자·정규식 토글, 바꾸기 줄, 일치 수(고정폭 숫자)가 있다. 바탕 `surface.popover`.
  - 줄 복제는 `shortcutOverrideActions`로 단다(선택한 줄들을 아래/위로 복사).
  - `doc.readOnly`면 `readOnly: true`이고 `lease_banner`를 위에 둔다.
    - `leasedElsewhere`: `editor_leased_by` + "여기서 편집" 버튼(`doc.takeLease`)
    - `tooLarge`: `editor_readonly_large`, 버튼 없음
  - `doc.failure == binary`면 편집기 대신 `editor_binary` 문구를 보인다.
  - 보이는 줄이 바뀌면(`visibleLinesListenable`) `SpanCache.request`를 부른다.
  - 줄 끝 문자는 원문을 따른다. 텍스트에 `\r\n`이 있으면 `TextLineBreak.crlf`를 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `editor_view_test.dart`(가짜 RPC·가짜 강조, macOS 대상)
    - `typing_sends_doc_change`
    - `read_only_banner_take_lease`: 남의 임대 → 배너와 "여기서 편집"이 보인다. 누르면 `doc.lease`가 가고, 배너가 사라지고 입력이 된다.
    - `too_large_has_no_take_lease_button`
    - `binary_shows_message_not_editor`
    - `find_bar_counts_matches`: ⌘F → `fn` 입력 → "3"이 보인다.
    - `move_and_duplicate_lines`: ⌥↓로 줄을 이동하고, ⇧⌥↓로 복제한다.
    - `comment_toggle_python_uses_hash`
    - `fold_and_unfold`: ⌘⌥[ → 블록이 접혀 보이는 줄 수가 줄고, ⌘⌥] → 원래대로
    - `gutter_mark_tap_calls_callback`
    - `crlf_file_keeps_line_breaks`: `"a\r\nb"` 문서에서 한 글자 넣은 뒤 `controller.text`의 줄 끝이 `\r\n`이다.
    - `cmd_s_is_not_sent_to_terminal_when_editor_focused`: 편집기 포커스에서 ⌘S가 저장 콜백으로만 간다.
  - `editorconfig_test.dart`
    - `nearest_section_wins_and_root_stops`
    - `brace_glob_matches`
    - `go_defaults_to_tabs`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/desktop/editor_view_test.dart test/editor/editorconfig_test.dart` → FAIL
- [ ] **Step 3: 구현** — 숫자는 `tokens.dart`만 쓴다.
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 위젯과 찾기·접기·줄 이동·주석 토글 추가`

---

### Task 7: 편집기 탭과 여는 길(Files·Changes·터미널 `path:line`)

**Files:**
- Create: `app/lib/editor/desktop/editor_tabs.dart`, `app/lib/editor/desktop/editor_tab_view.dart`, `app/lib/editor/desktop/path_links.dart`
- Modify:
  - `app/lib/desktop/tab_row.dart`(레이아웃 탭 뒤에 편집기 탭)
  - `app/lib/desktop/shell.dart`(편집기 탭이 활성이면 시트 자리에 `EditorTabView`)
  - `app/lib/desktop/side_panel.dart`(Files 파일 행·Changes 행 누름)
  - `app/lib/terminal/terminal_pane.dart`(⌘-클릭)
  - `app/lib/main.dart`(`DocRegistry`·`EditorTabs` 생성. 첫 탭 전까지 re_editor 위젯을 만들지 않는다)
- Test: `app/test/editor/desktop/editor_tabs_test.dart`, `app/test/editor/path_links_test.dart`

**Interfaces:**
- Consumes: Task 4 `DocRegistry`, Task 6 `EditorView`, GUI 계획 5의 `Sheet` 분할 위젯·`TabRow`·`SidePanel`·토스트
- Produces:
  - `sealed class EditorTabKind`: `FileTab(path)`, `DiffTab(path)`(Task 8), `HistoryTab(path, commit)`(Task 12)
  - `class EditorTab { final String id; final EditorTabKind kind; EditorSplit root; }`
    - `EditorSplit`은 GUI 계획 5 `Node`와 같은 모양의 앱 로컬 트리다. 잎은 `EditorTabKind`다.
  - `class EditorTabs extends ChangeNotifier`(machine별 하나, 앱 로컬, 공유 레이아웃에 넣지 않음)
    - `List<EditorTab> tabsOf(String spaceId)`
    - `String? activeOf(String spaceId)`(`null`이면 레이아웃 탭이 활성)
    - `Future<void> open(String spaceId, EditorTabKind kind, {int? line})`: 같은 kind가 있으면 그 탭을 활성화하고 `line`으로 이동한다.
    - `Future<bool> close(String spaceId, String tabId)`
      - 그 탭의 문서가 `dirty`면 `editor_unsaved_close` 대화상자를 띄운다: [저장] [버리기] [취소]
      - 버리기는 `doc.revert` 뒤 `release`
      - 취소면 `false`를 돌려준다.
    - `void split(String spaceId, String tabId, SplitDir dir)`: 같은 kind를 옆에 하나 더 연다. 문서는 레지스트리로 공유한다.
  - `({String path, int line, int? column})? parsePathLink(String lineText, int column, String cwd)`
    - 정규식 `(?<path>[A-Za-z0-9_./~-]+):(?<line>\d+)(?::(?<col>\d+))?`에서 `column`을 덮는 일치를 고른다.
    - 상대 경로는 `cwd` 기준으로 풀고, `~`는 그대로 둔다(데몬이 푼다).
- 동작:
  - Files 트리의 파일 행 누름·Enter → `FileTab`
  - Changes 행 → `DiffTab`(D3 와이어프레임 Q1을 이렇게 정한다)
  - 터미널 ⌘-클릭 → xterm_plus `onTapUp(details, CellOffset)`에서 그 줄 텍스트를 `parsePathLink`로 풀어 `FileTab`을 연다. 터미널 `cwd`는 `TermInfo.cwd`다. 일치가 없으면 아무것도 하지 않는다.
  - 편집기 탭 표시는 레이아웃 탭과 같은 `tab` 컴포넌트를 쓴다. 제목은 파일 이름이고, `dirty`면 이름 뒤에 `•`를 둔다. `●`(끝남)와 `!`(응답 필요)는 쓰지 않는다.
  - 창을 닫을 때 `dirty` 문서가 있으면 파일 목록과 함께 [모두 저장] [저장 안 함] [취소]를 묻는다.
  - 탭 목록은 앱 재시작 뒤 복원하지 않는다(내 판단).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `editor_tabs_test.dart`(가짜 레지스트리·가짜 셸)
    - `files_row_opens_file_tab_and_doc_open`
    - `changes_row_opens_diff_tab`
    - `same_file_twice_activates_existing`
    - `editor_tabs_not_in_layout_set`: 편집기 탭을 열고 닫아도 `layout.set`이 0회다.
    - `close_dirty_asks_and_cancel_keeps_tab`
    - `discard_reverts_then_closes`: 호출 순서가 `doc.revert` → `doc.close`다.
    - `split_shares_one_document`: 분할 뒤 `doc.open`이 1회다. 양쪽 중 하나에서 입력하면 다른 쪽에도 보인다.
    - `no_editor_widgets_before_first_tab`: 앱 시작 직후 위젯 트리에 `CodeEditor`가 없다.
  - `path_links_test.dart`
    - `parses_path_line_col`: `"error at src/main.rs:12:5 here"`에서 column 15 → `(…/src/main.rs, 12, 5)`
    - `relative_resolves_against_cwd`
    - `no_match_returns_null`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/desktop/editor_tabs_test.dart test/editor/path_links_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS. 로컬 데몬으로 앱을 띄워 Files에서 파일 열기, 고치기, 탭 닫기 확인을 손으로 한 번 본다.
- [ ] **Step 5: 커밋** — `feat(app): 편집기 탭과 Files·Changes·터미널 경로에서 열기 추가`

---

### Task 8: diff 화면 — 나란히·한 줄, 오른쪽 편집, 가상 맞춤 줄, 동기 스크롤

**Files:**
- Create: `app/lib/editor/line_diff.dart`, `app/lib/editor/diff_layout.dart`, `app/lib/editor/desktop/diff_view.dart`
- Test: `app/test/editor/line_diff_test.dart`, `app/test/editor/diff_layout_test.dart`, `app/test/editor/desktop/diff_view_test.dart`

**Interfaces:**
- Consumes: Task 3 P7·P8, Task 6 `EditorView`, 계약 2 `git.show{path, commit}`
- Produces:
  - `line_diff.dart`
    - `class DiffHunk { final int aStart, aLen, bStart, bLen; }`(0-based)
    - `List<DiffHunk> lineDiff(List<String> a, List<String> b)`: 앞뒤 공통 줄을 자른 뒤 Myers O(ND)로 계산한다.
    - `Future<List<DiffHunk>> lineDiffAsync(List<String> a, List<String> b)`: 두 길이 합이 4,000을 넘으면 `Isolate.run`에서 돈다.
  - `diff_layout.dart`
    - `enum RowKind { removed, added, modified }`
    - `class DiffLayout { Map<int, int> leftGaps, rightGaps; Map<int, RowKind> leftKinds, rightKinds; List<DiffHunk> hunks; }`
    - `static DiffLayout DiffLayout.fromHunks(List<DiffHunk> hunks, int leftLines, int rightLines)`
      - hunk마다 `min(aLen, bLen)` 쌍은 `modified`다.
      - 남는 쪽은 `removed`(왼쪽) 또는 `added`(오른쪽)다.
      - 짧은 쪽에 `|aLen − bLen|`개 가상 줄을 hunk 끝 바로 다음 줄 index 앞에 둔다.
    - `class InlineLayout { Map<int, List<String>> removedBefore; Map<int, RowKind> kinds; }`
    - `static InlineLayout InlineLayout.fromHunks(List<DiffHunk> hunks, List<String> left)`
  - `DiffView`
    - 필드: `EditorDocument right`, `String base`(왼쪽 텍스트), `DiffMode mode`(`sideBySide | inline`), `void Function(int startLine, int endLine)? onComment`
- 동작:
  - `DiffTab(path)`의 왼쪽은 `git.show{path, commit: "HEAD"}`다(내 판단: 에이전트가 커밋 뒤 바꾼 전부를 본다).
    - `not_found`면 빈 텍스트다(새 파일).
    - 파일이 디스크에 없으면(삭제) 오른쪽 없이 왼쪽만 읽기 전용으로, 전체를 `removed`로 보인다.
  - 오른쪽은 `EditorDocument`이고 편집할 수 있다(임대 규칙은 Task 4와 같다).
  - 오른쪽 편집 뒤 300 ms 동안 편집이 없으면 `lineDiffAsync`로 다시 계산해 가상 줄·배경을 갱신한다.
  - 나란히 보기:
    - 왼쪽 `EditorView(readOnly)`와 오른쪽 `EditorView`를 둔다.
    - 줄 배경은 `color.editor.diff.*`이고, 가상 줄은 `color.editor.diff.gap`이다.
    - 두 쪽 `CodeScrollController`의 세로·가로 `ScrollController`를 서로 `jumpTo`로 묶는다. 되먹임은 플래그로 막는다.
    - 가상 줄 덕분에 두 쪽 전체 높이가 같아 픽셀이 같은 위치에 맞는다.
  - 한 줄 보기:
    - 오른쪽 편집기 하나만 둔다.
    - 삭제 줄은 P8 `paint`로 가상 줄 안에 `removed` 배경과 글자를 그린다(선택 불가).
  - 탭 머리에 "나란히 / 한 줄" 토글(`panel-toggle` 모양)을 둔다. 고른 값은 앱 로컬에 기억한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `line_diff_test.dart`
    - `identical_is_empty`
    - `pure_insert`: `[a,c]` → `[a,b,c]`이면 `DiffHunk(1,0,1,1)`
    - `replace_block`
    - `ten_k_with_synthetic_edits_under_200ms`: 시험 `AlignedDiff.synthetic` 규칙(50줄마다 수정, 120줄마다 3줄 추가, 170줄마다 삭제)으로 만든 1만 줄 쌍을 200 ms 안에 계산한다.
  - `diff_layout_test.dart`
    - `modified_pairs_and_gap_on_shorter_side`: `aLen 1, bLen 3` → `leftGaps[hunkEndOnLeft] == 2`
    - `total_rows_equal`: 무작위 hunk 100개(시드 고정)에서 `leftLines + sum(leftGaps) == rightLines + sum(rightGaps)`
    - `inline_removed_before`
  - `diff_view_test.dart`
    - `scroll_sync_offsets_equal`: 왼쪽을 12,000 / 60,000 px로 옮기면 오른쪽 offset이 같다(시험 값).
    - `editing_right_side_keeps_alignment_and_text`
      - 오른쪽 hunk 안에 줄 2개를 넣고 300 ms 지나면 가상 줄 합이 다시 맞는다.
      - `right.controller.text`에 맞춤용 빈 줄이 없다.
      - `doc.change`의 텍스트가 입력한 두 줄뿐이다.
    - `new_file_left_empty`, `deleted_file_left_only_read_only`
    - `inline_mode_paints_removed_rows_not_selectable`: 전체 선택 복사에 삭제 줄 글자가 없다.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/line_diff_test.dart test/editor/diff_layout_test.dart test/editor/desktop/diff_view_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집 가능한 나란히·한 줄 diff 화면 추가`

---

### Task 9: 저장, 충돌 비교, 바깥 변경

**Files:**
- Create: `app/lib/editor/desktop/conflict_view.dart`
- Modify: `app/lib/editor/document.dart`(`save`, `disk`·`saved` 이벤트), `app/lib/editor/desktop/editor_view.dart`(⌘S, 디스크 배너), `app/lib/editor/desktop/editor_tabs.dart`(충돌 화면 열기)
- Test: `app/test/editor/save_test.dart`, `app/test/editor/desktop/conflict_view_test.dart`

**Interfaces:**
- Consumes: 계약 2 `doc.save`, `doc.revert`, `doc.change`, `fs.read`, `Doc` 이벤트 `disk`·`saved`, Task 8 `DiffView`
- Produces:
  - `sealed class SaveResult`: `Saved(String hash)` | `SaveConflict(String diskText, String diskHash)` | `SaveFailed(String code)`
  - `Future<SaveResult> EditorDocument.save()`
    - 보류 편집을 모두 보낸 뒤 `doc.save`를 부른다.
    - 성공이면 `dirty = false`, `diskHash = hash`다.
    - `fs_conflict`면 `fs.read{path}`로 디스크 텍스트를 받아 `SaveConflict`를 돌려준다.
    - `!holdsLease`면 `SaveFailed("doc_not_leased")`다.
  - `Future<SaveResult> EditorDocument.saveAs(String text)`: 충돌 해소용 "내 버전으로 저장"
    1. `doc.revert`를 부른다. 버퍼가 디스크 내용이 되고 기준 해시가 최신이 된다.
    2. `doc.change`로 `text` 전체 교체를 보낸다.
    3. `doc.save`를 부른다.
    - 그 사이 디스크가 다시 바뀌어 또 `fs_conflict`면 `SaveConflict`를 그대로 돌려준다(메모 5).
  - `ConflictView`: 왼쪽은 디스크 텍스트(읽기 전용), 오른쪽은 내 텍스트(편집 가능, 문서와 분리된 임시 컨트롤러)인 `DiffView`이고, 머리 버튼은 다음과 같다.
    - [디스크 버전 쓰기]: `doc.revert`
    - [내 버전으로 저장]: 오른쪽 텍스트로 `saveAs`
    - [취소]: 버퍼를 그대로 두고 닫는다.
- 동작:
  - `disk` 이벤트에 `changes`가 있으면(데몬이 깨끗한 버퍼를 다시 읽음) 그대로 적용한다. `diskState`는 `inSync`다.
  - `changes`가 없으면(내 버퍼가 dirty) `diskState = changedOnDisk`로 두고 배너 `editor_disk_changed`와 [디스크 버전과 비교]를 띄운다. 버퍼는 바꾸지 않는다(메모 6).
  - `saved` 이벤트(다른 기기가 저장): `dirty = false`, `diskHash`를 갱신한다.
  - 읽기 전용 문서에서 ⌘S는 아무것도 하지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `save_test.dart`
    - `save_flushes_pending_then_saves`: 호출 순서가 `doc.change` → `doc.save`다.
    - `conflict_reads_disk_and_never_writes`: `fs_conflict` 뒤 `fs.write`·두 번째 `doc.save`가 0회이고, 결과가 `SaveConflict`다.
    - `save_as_sequence`: 순서가 `doc.revert` → `doc.change`(전체 교체) → `doc.save`다.
    - `save_as_conflict_again_returns_conflict`
    - `saved_event_clears_dirty`
    - `clean_disk_event_applies_changes`
  - `conflict_view_test.dart`
    - `disk_change_when_dirty_shows_banner_keeps_text`: dirty 상태에서 `disk` 이벤트(`changes: null`)가 오면 다음이 성립한다.
      - 배너가 보인다.
      - 컨트롤러 텍스트가 그대로다.
      - ⌘S → 충돌 화면이 열린다.
    - `use_disk_calls_revert`
    - `keep_mine_uses_edited_right_side`: 충돌 화면 오른쪽을 고친 뒤 [내 버전으로 저장]을 누르면, `doc.change` 전체 교체 텍스트가 고친 내용이다.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/save_test.dart test/editor/desktop/conflict_view_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 저장과 디스크 충돌 비교 추가`

---

### Task 10: 줄 메모를 에이전트 터미널로 보내기

**Files:**
- Create: `app/lib/editor/comments.dart`, `app/lib/editor/desktop/comment_composer.dart`
- Modify: `app/lib/editor/desktop/diff_view.dart`(거터 hover 시 "+", 줄 범위 선택 메모, 머리의 보내기 버튼)
- Test: `app/test/editor/comments_test.dart`, `app/test/editor/desktop/comment_composer_test.dart`

**Interfaces:**
- Consumes:
  - 기존 `chat.reply { id, text }`. 데몬이 bracketed paste + `\r`로 넣는다. 오류는 `-32602 invalid_params`(16 KiB 초과·제어 문자)와 `-32015 prompt_pending`이다.
  - `MachineState.terms`, `Layout`(space의 탭·페인에 있는 터미널)
- Produces:
  - `class LineComment { final String relPath; final int startLine, endLine; final String body; }`(1-based, 오른쪽 작업 트리 줄)
  - `String formatComment(LineComment c)`: orca `formatDiffComment`([`diff-comments-format.ts`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/file-review/diff-comments-format.ts))의 비-markdown 형식과 같다.
    - 줄: `File: <relPath>`, 그다음 `Line: <n>` 또는 `Lines: <a>-<b>`, 그다음 `User comment: "<escaped>"`. 줄 사이는 `\n`이다.
    - escape 순서: `\` → `\\`, `"` → `\"`, `\r` → `\\r`, `\n` → `\\n`
  - `String formatComments(List<LineComment> cs)`: `\n\n`으로 잇는다.
  - `List<TermInfo> agentTargets(Layout layout, Map<int, TermInfo> terms, String spaceId)`: 그 space 페인의 터미널 중 `agent != null`이고 `exited`가 아닌 것을 탭 순서대로 고른다.
  - `class CommentDrafts extends ChangeNotifier`: `DiffTab`별로 두고 `add`, `remove`, `List<LineComment> items`를 가진다.
  - `relPath`는 `git.status`의 `root` 기준 상대 경로다.
- 동작:
  - 메모는 오른쪽(작업 트리) 줄에만 단다. 거터 "+"나 범위 선택 → 작은 입력창(`surface.popover`) → Enter로 초안에 넣는다(⇧Enter는 줄바꿈).
  - 초안이 있는 줄은 거터에 메모 표시를 둔다.
  - 머리 버튼 `comment_send`를 누르면 받을 에이전트를 고른다. 후보가 하나면 묻지 않는다. 마지막으로 고른 터미널은 space별로 기억한다.
  - 보내기 전에 UTF-8 길이가 16,384를 넘으면 보내지 않고 `comment_too_long`을 띄운다.
  - 성공하면 초안을 비운다.
  - 실패하면 초안을 두고 다음을 띄운다.
    - `prompt_pending`: `comment_prompt_pending`
    - 대상이 끝남·없음: `comment_target_gone`
    - 그 밖: 일반 오류 토스트

- [ ] **Step 1: 실패하는 테스트 작성**
  - `comments_test.dart`
    - `format_single_line`: `LineComment("src/a.rs", 12, 12, 'use "x"\nplease')` → `'File: src/a.rs\nLine: 12\nUser comment: "use \\"x\\"\\nplease"'`
    - `format_range`: → `Lines: 3-7`
    - `format_many_joined_by_blank_line`
    - `agent_targets_excludes_shells_and_exited`
  - `comment_composer_test.dart`
    - `send_calls_chat_reply_with_formatted_text`: `chat.reply{id: 7, text: formatComments(drafts)}`가 간다.
    - `single_target_does_not_ask`
    - `failed_send_keeps_drafts`: `prompt_pending`·`not_found`·16 KiB 초과 세 경우 모두 초안 수가 그대로고 해당 문구가 보인다. 16 KiB 초과에서는 `chat.reply`가 0회다.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/comments_test.dart test/editor/desktop/comment_composer_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS. 로컬 데몬에서 Claude 터미널을 띄워 메모 2개를 보내고, 입력창에 형식 그대로 붙는지 손으로 본다.
- [ ] **Step 5: 커밋** — `feat(app): diff 줄 메모를 에이전트 터미널로 보내기 추가`

---

### Task 11: git gutter와 hunk 동작

**Files:**
- Create: `app/lib/editor/git_gutter.dart`, `app/lib/editor/desktop/hunk_popup.dart`
- Modify: `app/lib/editor/desktop/editor_view.dart`(파일 탭에서 gutter 모델 연결)
- Test: `app/test/editor/git_gutter_test.dart`, `app/test/editor/desktop/hunk_popup_test.dart`

**Interfaces:**
- Consumes: Task 8 `lineDiffAsync`·`DiffView`, 계약 2 `git.show{commit:"HEAD"}`·`git.stage_hunk{key, path, patch}`, 기존 `git.diff{path, file, staged:false}`
- Produces:
  - `Map<int, GitMark> gitMarks(List<DiffHunk> hunks)`
    - `aLen == 0`이면 `b` 줄 전부 `added`
    - `bLen == 0`이면 `bStart`(줄 수와 같으면 마지막 줄)에 `deleted`
    - 그 밖은 `b` 줄 전부 `modified`
  - `class PatchHunk { final int oldStart, oldLen, newStart, newLen; final List<String> lines; }`
  - `List<PatchHunk> parsePatch(String unifiedDiff)`
  - `String singleHunkPatch(String header, PatchHunk h)`: `header`는 `diff --git`부터 `+++`까지다.
  - `HunkPopup`: 그 hunk의 작은 diff(HEAD 줄 vs 현재 줄)와 버튼 [되돌리기] [스테이징]
- 동작:
  - 파일 탭은 문서를 열 때 `git.show HEAD`를 한 번 받는다. 저장소 밖이거나 `not_a_repository`면 gutter 없이 연다.
  - 편집 뒤 300 ms 동안 편집이 없으면 HEAD vs 버퍼로 `gitMarks`를 다시 계산한다.
  - 표시를 누르면 `HunkPopup`을 띄운다.
  - **되돌리기:** 그 hunk의 버퍼 줄을 HEAD 줄로 바꾸는 **편집기 편집**이다. 실행 취소가 되고 `doc.change`로 나간다. 디스크를 직접 쓰지 않아 열린 버퍼와 부딪히지 않는다(내 판단). 그래서 `git.revert_hunk`는 이 계획에서 쓰지 않는다.
  - **스테이징:** `dirty`면 버튼을 끄고 `hunk_stage_needs_save`를 보인다. 아니면 다음 순서로 한다.
    1. `git.diff`(index vs 작업 트리)를 `parsePatch`로 나누고 누른 줄과 겹치는 hunk를 고른다.
    2. `singleHunkPatch`로 `git.stage_hunk`를 부른다.
    3. 끝나면 Changes 목록을 새로 읽는다.
  - 겹치는 hunk가 없으면(이미 스테이징됨) 버튼을 끈다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `git_gutter_test.dart`
    - `marks_added_modified_deleted`
    - `deleted_at_end_marks_last_line`
    - `parse_patch_two_hunks`
    - `single_hunk_patch_roundtrip`: `parsePatch(singleHunkPatch(h, x))`의 hunk가 `x`와 같다.
  - `hunk_popup_test.dart`
    - `revert_is_undoable_editor_edit`: 되돌리기 뒤 텍스트가 HEAD 줄이고, `doc.change`가 1회 가고, `git.revert_hunk`는 0회다. ⌘Z로 원래대로 돌아간다.
    - `stage_disabled_when_dirty`
    - `stage_sends_overlapping_hunk_only`: hunk 두 개 중 누른 줄의 것만 `patch`에 있다.
    - `marks_update_after_edit_debounce`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/git_gutter_test.dart test/editor/desktop/hunk_popup_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 git gutter와 hunk 되돌리기·스테이징 추가`

---

### Task 12: blame 토글과 파일 이력

**Files:**
- Create: `app/lib/editor/desktop/blame_column.dart`, `app/lib/editor/desktop/history_panel.dart`
- Modify: `app/lib/editor/protocol.dart`(`BlameLine`, `FileCommit`), `app/lib/editor/desktop/editor_tab_view.dart`(머리 버튼 "blame", "파일 이력"), `app/lib/editor/desktop/editor_tabs.dart`(`HistoryTab`)
- Test: `app/test/editor/desktop/blame_history_test.dart`

**Interfaces:**
- Consumes: 계약 2 `git.blame{path}`, `git.log_file{path, limit}`, `git.show{path, commit}`
- Produces:
  - `class BlameLine { final int line; final String commit; final String author; final DateTime time; final String summary; }`
  - `class FileCommit { final String commit; final String author; final DateTime time; final String subject; }`
  - 위 두 모양은 계약에 없어 이렇게 가정한다(메모 7).
  - `BlameColumn`
    - 거터 오른쪽 폭 180이다.
    - 같은 커밋이 이어지는 줄의 첫 줄에만 `짧은 해시 · 작성자 · 날짜`를 `ui-meta`·`text.muted`로 쓴다.
    - hover하면 요약 툴팁을 띄운다.
  - `HistoryPanel`
    - `git.log_file{limit: 100}`의 커밋 목록을 행 30으로 보인다.
    - 누르면 `HistoryTab(path, commit)`을 연다. 왼쪽은 `git.show(commit + "^")`(`not_found`면 빈 텍스트), 오른쪽은 `git.show(commit)`이고 둘 다 읽기 전용인 `DiffView`다.
- 동작:
  - blame은 `dirty`인 동안 숨기고 "저장한 뒤 다시 보여요"를 띄운다. 저장(`saved`)되면 다시 받는다.
  - blame 켜짐 여부는 탭별 앱 로컬 상태다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `blame_groups_consecutive_lines`: 같은 커밋 3줄 → 첫 줄에만 글자가 있다.
  - `blame_hidden_while_dirty_and_refetched_after_save`
  - `history_lists_commits_and_opens_readonly_diff`: 행 누름 → `git.show`가 `abc^`와 `abc`로 불리고 두 편집기가 모두 읽기 전용이다.
  - `first_commit_parent_missing_is_empty`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/desktop/blame_history_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 blame 토글과 파일 이력 추가`

---

### Task 13: 한글 입력 회귀·메모리·큰 파일 측정과 사용자 실기 확인

**Files:**
- Create: `app/test/editor/ime_regression_test.dart`, `app/tool/editor_measure.py`, `app/tool/gen_fixture.py`(시험 것을 옮김)
- Modify: `app/lib/main.dart`(측정 자동화: `!kReleaseMode`에서만 `--dart-define=KRILL_MEASURE_OPEN=<diff|file>:<abs path>`), `docs/krill/install.md`(편집기 측정 절)

**Interfaces:**
- Consumes: Task 4 `MacImeSimulator`, GUI 계획 5 Task 8 `app/tool/measure.py`의 `footprint()`·앱 실행 함수(import해서 쓴다)
- `editor_measure.py` 시나리오. 각 시나리오는 앱을 새로 띄워 측정한다. 안정화 1.5초 뒤 0.4초 간격 3회의 중앙값이다(시험과 같다).
  - `baseline`: 임시 `KRILL_HOME`, 임시 git 저장소 space 하나, 셸 터미널 1개, 편집기 없음
  - `diff10k`: 같은 환경이다. `gen_fixture.py`(시드 고정)로 만든 1만 줄 파일을 커밋하고, 시험 `AlignedDiff.synthetic` 규칙으로 작업 트리를 고친다. `KRILL_MEASURE_OPEN=diff:<path>`로 나란히 diff를 연다. 강조 첫 응답을 기다린 뒤 잰다.
  - `closed`: `diff10k`를 연 뒤 탭을 닫고 5초 기다려 잰다.
  - `open50k`: 5만 줄 파일을 `file:`로 열고 다음을 잰다.
    - 첫 프레임 시간
    - 2초 스크롤(매 프레임 +40 px)의 build·raster p95
    - 5만 줄은 읽기 전용 경계 바로 아래라 편집 가능해야 한다.
  - 출력 JSON 필드: `{baseline_mib, diff10k_mib, closed_mib, open50k: {first_frame_ms, build_p95_ms, raster_p95_ms}, pass}`
  - 통과 조건:
    - `diff10k − baseline ≤ 100`
    - `closed − baseline ≤ 10`(내 판단)
    - `baseline`이 GUI 계획 5 Task 8의 같은 조건 값과 ±3 MiB 안
    - `open50k` p95 ≤ 8.33 ms

- [ ] **Step 1: 실패하는 테스트 작성**(`ime_regression_test.dart`, 실제 `EditorView` + 가짜 RPC)
  - 시험 5개 시나리오를 그대로 옮긴다.
    - `ime_compose_in_place`
    - `ime_commit_once`
    - `ime_sentence_no_jamo`(`koreanSentenceScript()`)
    - `ime_backspace_cancel_leaves_nothing`
    - `ime_abc_after_hangul`
  - 각 시나리오는 다음 세 가지를 함께 확인한다.
    - 컨트롤러 텍스트
    - 데몬으로 간 `doc.change` 텍스트에 자모(U+3131–U+318E)가 없음
    - 조합 중 P5 밑줄이 있음
  - `ime_inside_string_literal`: `let s = "";` 안에서 `"한글"`이 된다.
  - `ime_in_diff_right_side`: diff 오른쪽 편집기에서도 `ime_sentence_no_jamo`가 통과한다.
- [ ] **Step 2: 실패 확인 → 통과 확인** — 앞 Task가 맞으면 바로 통과할 수 있다. 실패하면 원인 Task로 돌아가 고친다. `flutter test test/editor/ime_regression_test.dart` → PASS
- [ ] **Step 3: 측정** — `flutter build macos --profile` 뒤 맥북(M3 Pro)에서 `app/tool/editor_measure.py`를 돌리고 JSON을 보고에 넣는다.
  - `diff10k`가 +100 MiB를 넘거나 `open50k` p95가 예산을 넘으면 멈춘다. 상위 원인(문단 캐시, span 캐시, 강조 캐시 크기)을 조사해 보고한다.
  - 5만 줄 기준을 낮출지는 사용자에게 묻는다.
- [ ] **Step 4: 커밋** — `test(app): 편집기 한글 입력 회귀 시험과 메모리 측정 추가`
- [ ] **Step 5: 사용자 실기 확인 요청** — 앱 실행 명령과 함께 시험 README "실제 한글 입력 수동 확인" 11개 항목을 편집기 탭에서 하도록 보고한다. 2번 줄 끝 대신 아무 줄 끝이다. 추가 두 항목도 함께 요청한다.
  - (12) diff 오른쪽에서 같은 조합
  - (13) 조합 중 ⌘S가 조합을 깨지 않음

  결과에 문제가 있으면 해당 Task로 돌아온다.

---

## 개요 계약에 대한 메모

계약을 바꾸지 않고, 이 계획이 택한 처리와 함께 적는다.

1. **`RequestKey`의 모양:** 계약 2는 "기존 규칙대로 `key: RequestKey`"라고 한다. 그런데 기존 `RequestKey`(`krill-protocol/src/orch.rs`)는 `caller: { terminal: TermId }`를 요구하고, GUI 앱에는 호출 터미널이 없다. 이 계획은 `requestKey()` 한 곳에서 키를 만들고, 계획 1이 정한 앱용 모양을 따른다. 계획 1이 정하지 않으면 개요를 먼저 고쳐야 한다.
2. **자기 임대 판별:** `doc.open`·`doc.lease` 응답과 `Doc{kind:"lease"}` 이벤트의 `Holder`를 이 연결과 비교할 방법이 없다. 이 연결의 `Holder`를 돌려주는 필드가 없기 때문이다. 이벤트와 응답의 도착 순서도 보장되지 않는다. 이 계획은 애매한 경우에만 빈 `changes`의 `doc.change`로 소유를 확인한다(`doc_not_leased`면 남의 것). `doc.open`·`doc.lease` 응답에 `you: Holder`를 더하면 이 확인을 지울 수 있다.
3. **`Doc` 이벤트의 와이어 태그:** 기존 `api::Event`는 `#[serde(tag = "type", rename_all = "lowercase")]`이므로 `"doc"`로 본다. `SearchHits`는 `"searchhits"`가 되어 읽기 어렵다(계획 5 몫). 개요에 태그 문자열을 적어 두는 편이 안전하다.
4. **`Highlighter`의 동기·비동기와 `Change` 전달:** 계약 4는 frb 메서드가 `#[frb(sync)]`인지 정하지 않는다. 이 계획은 `spans`를 비동기로 가정하고 `SpanCache`로 감싼다. `edit`가 받는 `Change`가 계약 1과 같은 frb 구조체인지도 계획 3에서 확인이 필요하다.
5. **의도적 덮어쓰기:** `doc.save`에 기준 해시를 줄 수 없다. 그래서 "내 버전으로 저장"을 `doc.revert` → `doc.change`(전체 교체) → `doc.save` 세 번 호출로 한다. 이 사이에 읽기 전용 기기들은 디스크 내용을 잠깐 받는다. `doc.save { base_hash: Option<String> }`가 있으면 원자적으로 할 수 있다.
6. **`disk` 이벤트의 의미:** 계약은 `changes: Option`만 둔다. 이 계획은 "버퍼가 깨끗해 데몬이 다시 읽었으면 `changes`가 있고, dirty면 `None`"으로 해석한다. 데몬이 dirty 버퍼에서도 `disk_hash`를 갱신하는지는 계획 1이 같은 해석인지 확인이 필요하다. 모든 기기가 닫은 뒤의 복구 파일을 `doc.open`이 다시 불러오는지도 계약에 없다.
7. **`git.blame`·`git.log_file` 결과 모양:** `BlameLine`과 `commits`의 필드가 정해지지 않았다. 이 계획은 `BlameLine { line, commit, author, time, summary }`와 `FileCommit { commit, author, time, subject }`(시간은 RFC 3339)로 가정한다. `git.show`에서 파일이나 부모 커밋이 없을 때의 오류 코드(`not_found`로 가정)도 계약에 없다.
8. **편집기 화면의 디자인 근거:** 설계는 "단축키는 DESIGN.md·OmD 와이어프레임으로 정함"이라고 한다. 하지만 편집기·diff 와이어프레임과 토큰이 없다(D3까지만 있다). 이 계획은 Task 1을 사용자 승인 체크포인트로 둔다. 계획 5·7도 같은 토큰을 쓰므로 Task 1이 먼저 합쳐져야 한다.
