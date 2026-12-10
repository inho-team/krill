# krill 편집기 계획 4 — 데스크톱 편집기 기본 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS 앱에서 파일을 편집기 탭으로 열어 고치고 저장하며, Changes에서 에이전트 변경을 diff로 검토·수정하고 줄 메모를 에이전트 터미널로 보내고, git gutter·blame·파일 이력을 본다.

**Architecture:**
- **re_editor 사본:** 상류 `reqable/re-editor` 커밋을 고정해 `app/third_party/re_editor/`에 두고, 시험에서 찾은 공백을 패치 P1–P11로 메운다. 패치마다 `PATCHES.md`에 한 줄씩 적는다.
- **문서 동기화:** 문서의 진실은 데몬 버퍼(계획 1의 `doc.*`)다. 앱의 `EditorDocument`가 탭 수명에 맞춰 `doc.open`·`doc.close`를 부른다. 편집은 패치 P10이 컨트롤러에 더한 `lastEditBatch`(문서 줄 기준 `CodeTextEdit` 목록, 시작 위치 내림차순)를 `Change` 목록으로 바꿔 한 사용자 편집당 `doc.change` 한 번과 `Highlighter.edit` 한 번으로 보낸다(개요 계약 5). 남이 고친 내용은 `Doc` 이벤트를 `EditorDocument.applyEvent`로 받는다. 자기 임대는 `doc.open`·`doc.lease`가 돌려준 `you: Holder`와 비교해 판별한다.
- **강조:** 계획 3의 `Highlighter`(tree-sitter)에 화면 근처 줄의 span만 묻는다. 요청마다 `seq`를 올려 보내고 마지막으로 보낸 `seq`의 응답만 적용한다. 결과는 `spanBuilder`로 입힌다.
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
- **메모리:** 시작 시 GC 후 Dart 힙에서 `EditorTabs`, `DocRegistry`, `MachineEditorRpc` 등 편집기 인스턴스가 0개여야 한다. 이전 앱과 현재 앱의 교차 쌍별 footprint 차이 중앙값은 ±5 MiB 이내여야 한다. 편집기 인스턴스를 지연 초기화한 뒤에도 AOT 코드 관련 객체와 상주 코드·상수 페이지가 약 2 MiB 늘었고, 실행마다 footprint도 달랐다. macOS용 Flutter는 Dart 코드 지연 로드를 지원하지 않아 시작 시 코드가 포함된 AOT 스냅샷을 로드한다. 1만 줄 나란히 diff를 연 상태는 +100 MiB 이하여야 한다. 편집기 위젯과 `Highlighter` 인스턴스는 첫 탭을 열 때 만든다. [Flutter 지연 컴포넌트](https://docs.flutter.dev/perf/deferred-components)
- **시각:** DESIGN.md 토큰만 쓴다. 편집기용 새 토큰은 Task 1 체크포인트에서 사용자 승인을 받은 뒤 추가한다("새 토큰은 체크포인트를 거쳐 추가한다"). 장식 애니메이션은 쓰지 않는다. 오류·경고는 `color.feedback.*`에 아이콘과 문구를 함께 쓴다.
- **단축키:** 앱 전역 단축키는 ⌘⇧P 하나다(DESIGN.md). 편집기 단축키는 편집기에 포커스가 있을 때만 받는 위젯 단축키다. 목록은 개요 계약 5의 단축키 표를 따르고, 거기에 없는 것은 Task 1에서 승인받는다. 상류 re_editor의 ⌘D(줄 삭제)는 패치 P11로 ⌘⇧K로 옮기고, ⌘D는 계획 6(다음 일치 추가)에 남겨 둔다.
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
  - `abstract final class KrillEditorColors`: `diffAdded`, `diffRemoved`, `diffModified`, `diffGap`, `gitAdded`, `gitModified`, `gitDeleted`, `composingUnderline`, `lineNumber`, `lineNumberActive`, `syntax`(`Map<String, Color>`, 키는 계약 4의 `kind` 열두 값). diff 색 이름은 계획 5·7이 그대로 쓴다("다른 계획에 내는 이름").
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
  | 문법 `keyword·string·comment·type·function·variable·number·operator·punctuation·constant·property·attribute` | graphite ANSI 계열. 모두 `surface.sheet` 위 4.5:1 이상 |

  키 표(macOS 기준, Windows는 ⌘→Ctrl, ⌥→Alt). "계약"은 개요 계약 5가 이미 정한 키라 승인 대상이 아니고, "제안"만 승인받는다. "계획 6"은 이 계획이 묶지 않고 비워 두는 키다.

  | 단축키 | 동작 | 출처 |
  | --- | --- | --- |
  | ⌘S | 저장 | 제안 |
  | ⌘F / ⌘⌥F | 찾기 / 바꾸기 | 제안 |
  | ⌘Z / ⌘⇧Z | 실행 취소 / 다시 실행 | 제안 |
  | ⌘/ | 줄 주석 토글 | 계약 |
  | ⌥↑ / ⌥↓ | 줄 이동 | 계약 |
  | ⌥⇧↑ / ⌥⇧↓ | 줄 복제(위로 / 아래로) | 계약 |
  | ⌘⇧K | 줄 삭제(상류 ⌘D에서 옮김, P11) | 계약 |
  | ⌘⌥[ / ⌘⌥] | 접기 / 펴기 | 제안 |
  | ⌘W | 편집기 탭 닫기 | 제안 |
  | ⌘D, ⌘⇧L, Esc, ⌥-클릭, ⌥-끌기 | 다음 일치 추가, 모든 일치 선택, 커서 하나로, 커서 추가, 세로 선택 | 계획 6 |

- 문구 키(ko 기준, en은 같은 뜻): `editor_readonly_large` "파일이 커서 읽기 전용으로 열었어요", `editor_binary` "바이너리 파일은 열 수 없어요", `editor_leased_by` "{device}에서 편집 중이에요", `editor_take_lease` "여기서 편집", `editor_disk_changed` "디스크의 파일이 바뀌었어요", `editor_disk_deleted` "디스크에서 파일이 지워졌어요", `editor_compare_disk` "디스크 버전과 비교", `editor_use_disk` "디스크 버전 쓰기", `editor_keep_mine` "내 버전으로 저장", `editor_unsaved_close` "저장하지 않은 변경이 있어요", `editor_save`, `editor_discard`, `editor_cancel`, `editor_reloaded_remote` "연결이 끊긴 동안 다른 기기가 고쳐서 그 내용을 불러왔어요", `editor_lease_lost` "다른 기기가 편집을 가져갔어요", `diff_side_by_side` "나란히", `diff_inline` "한 줄", `comment_add` "메모", `comment_send` "메모 {count}개 보내기", `comment_target` "받을 에이전트", `comment_prompt_pending` "에이전트가 질문에 대한 답을 기다리고 있어요", `comment_too_long` "메모가 너무 길어요(16 KiB까지)", `comment_target_gone` "받을 터미널이 끝났어요", `hunk_revert` "되돌리기", `hunk_stage` "스테이징", `hunk_stage_needs_save` "저장한 뒤 스테이징할 수 있어요", `blame_toggle` "blame", `blame_uncommitted` "커밋 안 됨", `history_title` "파일 이력"

- [ ] **Step 1: 제안 정리와 승인 요청** — 위 두 표(키 표는 "제안" 행만)와 문구를 `omd:apply`로 DESIGN.md·graph 변경 초안으로 만들고 대비 수치를 계산해 사용자에게 보인다. **사용자 승인 전에는 다음 단계로 가지 않는다.** 바뀐 값은 승인된 값으로 아래 테스트에 넣는다.
- [ ] **Step 2: 실패하는 테스트 작성**
  - `syntax_colors_meet_contrast_on_sheet`: `KrillEditorColors.syntax`의 모든 값이 `KrillColors.surfaceSheet` 위에서 4.5:1 이상이다.
  - `syntax_has_every_highlighter_kind`: 키 집합이 계약 4의 열두 값 `{keyword, string, comment, type, function, variable, number, operator, punctuation, constant, property, attribute}`과 같다.
  - `editor_type_is_jetbrains_mono_13`
  - `shortcuts_match_contract_table`: `EditorShortcuts.deleteLine`이 ⌘⇧K, `duplicateLineDown`·`duplicateLineUp`이 ⌥⇧↓·⌥⇧↑, `moveLineDown`·`moveLineUp`이 ⌥↓·⌥↑, `toggleComment`가 ⌘/이다. 어느 상수도 ⌘D·⌘⇧L에 묶이지 않는다.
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
- 상류 버전 사이 사본 갱신은 이 계획 범위 밖이다. `PATCHES.md`에 "갱신 절차: 새 커밋을 받고 P1–P11을 다시 적용, 이 파일의 테스트 통과"만 적는다.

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

### Task 3: re_editor 그리기·편집 묶음·단축키 패치(P6–P11)

**Files:**
- Create: `app/third_party/re_editor/lib/src/code_text_edit.dart`(P10)
- Modify: `app/third_party/re_editor/lib/src/`(`code_editor.dart`, `_code_editable.dart`, `_code_field.dart`, `code_line.dart`, `_code_line.dart`, `_code_formatter.dart`, `code_shortcuts.dart`), `lib/re_editor.dart`(`code_text_edit.dart` export), `PATCHES.md`, `test/krill_patches_test.dart`

**Interfaces:**
- Produces(패치가 공개하는 API):
  - **P6 위치↔좌표:** `CodeEditorState`를 공개하고 `GlobalKey<CodeEditorState>`로 닿는다.
    - `CodeLinePosition? positionAt(Offset global)`
    - `Rect? caretRect(CodeLinePosition position)`(전역 좌표)
    - `List<Rect> rangeRects(int line, TextRange range)`(전역 좌표)
    - `(int first, int last)? get visibleLines`
    - `ValueListenable<(int, int)?> get visibleLinesListenable`
    - 기존 비공개 `calculateTextPosition`을 감싼다.
    - 이 API의 줄 번호는 re_editor의 **화면 줄**(접힘 반영)이다. 프로토콜·진단·거터 모델에 쓰기 전에 P10의 `docLineOf`/`displayLineOf`로 바꾼다(계약 1).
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
  - **P10 편집 묶음과 접힘 변환**(`code_text_edit.dart`, `_code_line.dart`): 개요 계약 5의 `lastEditBatch`. 계획 6이 같은 타입을 여러 커서로 넓힌다.
    - `class CodeTextEdit { final int startLine, startCharacter, endLine, endCharacter; final String text; }`: 문서 줄(접힘을 펼친 줄) 기준, UTF-16.
    - `class CodeEditBatch { final List<CodeTextEdit> edits; }`: 적용 순서대로, 시작 위치 내림차순. 순차 적용과 "모두 원본 기준" 해석이 같은 결과를 낸다(계약 1).
    - `static CodeEditBatch? CodeEditBatch.between(CodeLines before, CodeLines after)`
      - 최상위 줄 목록의 앞뒤 공통 줄을 `identical` 또는 `==`로 건너뛴다.
      - 남은 구간만 접힌 `chunks`까지 펼쳐 비교하고, 앞뒤 공통 글자를 다시 잘라 편집 하나를 만든다.
      - 시작 줄은 앞쪽 공통 줄의 펼친 줄 수 합이다. 텍스트가 같으면(접기·펴기만 바뀜) `null`이다.
    - 컨트롤러 `CodeEditBatch? get lastEditBatch`: `value`가 바뀔 때 함께 설정된다. 텍스트가 바뀐 변경(입력·삭제·붙여넣기·줄 이동·복제·삭제·들여쓰기·주석·실행 취소·다시 실행)은 `CodeEditBatch.between(이전, 새)`이고, 텍스트가 그대로면 `null`이다. 상류 단일 커서 연산을 하나하나 고치지 않고 `value` 설정 지점 한 곳에서 계산한다.
    - 컨트롤러 `void applyExternalEdits(List<CodeTextEdit> edits)`: 원격 편집을 순서대로 적용하고 선택을 편집 뒤 위치로 옮긴다. 실행 취소 기록에 넣지 않고, 이때 `lastEditBatch`는 `null`이다.
    - 컨트롤러 `void applyLocalEdits(List<CodeTextEdit> edits, {({int line, int character})? caretAfter})`: 앱이 만든 편집(충돌 화면의 내 버전, hunk 되돌리기, 계획 5의 LSP 편집)을 사용자 편집처럼 적용한다. `edits`는 순차 적용 순서(시작 위치 내림차순)이고 문서 줄 기준이다. 범위가 접힌 줄에 걸리면 그 접힘만 먼저 편다. `value`를 한 번만 바꿔 실행 취소 한 단위가 되고, `lastEditBatch`는 `CodeEditBatch(edits)`(원래 순서 그대로)다. 그래서 송신은 Task 4의 `lastEditBatch` 경로를 그대로 탄다. `caretAfter`(문서 줄, UTF-16)가 있으면 끝에 캐럿을 그 위치로 옮기고, 없으면 마지막으로 적용한 편집의 끝에 둔다. 상류 `runRevocableOp`·`replaceSelection`을 앱에서 직접 부르지 않는다.
    - 컨트롤러 `int docLineOf(int displayLine)`, `int displayLineOf(int docLine)`: 접힘 변환. 접힌 구간 안의 문서 줄은 그 접힘 머리 줄의 화면 줄로 간다. 줄마다 펼친 줄 수 누적표를 `value`가 바뀔 때 한 번 만들고 이분 탐색한다.
  - **P11 단축키**(`code_shortcuts.dart`): 상류 기본 표(`_kDefaultMacCodeShortcutsActivators`, `_kDefaultCommonCodeShortcutsActivators`)에서 `CodeShortcutType.lineDelete`(`ShortcutLineDeleteIntent`)의 키를 ⌘D(Ctrl+D)에서 ⌘⇧K(Ctrl+Shift+K)로 옮긴다. ⌘D에는 아무것도 묶지 않는다(계획 6 몫). `CodeShortcutType.lineDuplicateDown`·`lineDuplicateUp`과 의도 `ShortcutLineDuplicateIntent(bool down)`를 새로 두고 ⌥⇧↓/⌥⇧↑(Alt+Shift+↓/↑)에 묶는다. 연산은 컨트롤러 `void duplicateSelectionLines({bool down = true})`(선택한 줄들을 아래/위로 복사)이고, 계획 6 Task 4는 이 이름을 여러 커서로 넓힌다.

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
  - `p10_single_insert_batch`: `"ab\ncd"`의 (1,1)에 `X` 입력 → `lastEditBatch.edits == [CodeTextEdit(1,1,1,1,"X")]`
  - `p10_batch_applies_to_old_text`: 입력·Backspace·줄 합치기·붙여넣기(여러 줄)·⌥↓ 줄 이동·실행 취소 각각에서, 이전 텍스트에 `lastEditBatch`를 순차 적용하면 새 `controller.text`와 같다.
  - `p10_utf16_columns`: 이모지 뒤 삽입의 `startCharacter`가 UTF-16 단위(2 증가)다.
  - `p10_fold_only_is_null`: 접기·펴기만 하면 `lastEditBatch == null`이다.
  - `p10_batch_uses_doc_lines_under_fold`: 2–5번 줄을 접은 뒤 화면 3번 줄(문서 6번 줄)에 입력 → `startLine == 6`
  - `p10_external_edits_not_undoable`: `applyExternalEdits` 뒤 `lastEditBatch == null`, 캐럿이 편집 뒤로 옮겨지고, `undo()`는 그 편집을 되돌리지 않는다.
  - `p10_local_edits_are_one_undo_step`: `"abc def"`에 `applyLocalEdits([CodeTextEdit(0,4,0,7,"y"), CodeTextEdit(0,0,0,3,"x")], caretAfter: (line: 0, character: 1))` → 텍스트 `"x y"`, `lastEditBatch.edits`가 넘긴 두 편집과 같은 순서, 캐럿 `(0, 1)`, `undo()` 한 번에 `"abc def"`
  - `p10_local_edits_unfold_touched_chunk`: 2–5번 줄을 접은 뒤 문서 3번 줄을 바꾸는 `applyLocalEdits` → 그 접힘만 펴지고 텍스트가 바뀐다. `lastEditBatch.edits[0].startLine == 3`
  - `p10_doc_display_line_roundtrip`: 2–5번 줄 접힘에서 `docLineOf(2) == 2`, `docLineOf(3) == 6`, `displayLineOf(6) == 3`, `displayLineOf(4) == 2`(접힘 머리)
  - `p11_cmd_shift_k_deletes_line_and_cmd_d_does_nothing`: ⌘⇧K → 캐럿 줄이 지워진다. ⌘D → 텍스트·선택이 그대로다.
  - `p11_alt_shift_down_duplicates_lines`: 두 줄 선택 뒤 ⌥⇧↓(`duplicateSelectionLines(down: true)`) → 두 줄이 아래에 복사되고 선택이 아래 블록(복사본)으로 간다. ⌥⇧↑(`down: false`) → 같은 두 줄이 위에 하나 더 생기고, 선택은 같은 문서 위치, 곧 위 블록에 남는다(VS Code와 같다). 두 경우 모두 `lastEditBatch`는 편집 하나다.
- [ ] **Step 2: 실패 확인** — 사본 `flutter test` → FAIL
- [ ] **Step 3: 구현과 `PATCHES.md` 기록** — P8은 렌더러의 줄 offset 계산(`_code_field.dart`)에 가상 행을 더하는 방식으로 한다. 편집 연산(`_code_line.dart`)은 가상 줄을 모른다. P10은 컨트롤러의 `value` 설정 지점에서만 묶음을 계산하고, 계획 6이 고칠 접점(`value` 설정, 되돌리기 노드)을 `PATCHES.md`에 적는다.
- [ ] **Step 4: 통과 확인** — 사본 `flutter test`, 앱 `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): re_editor 사본에 좌표 API·줄 배경·가상 줄·탭 들여쓰기·편집 묶음·단축키 패치 적용`

---

### Task 4: 편집기 프로토콜과 `EditorDocument`(열기·변경·임대·재연결)

**Files:**
- Create: `app/lib/editor/protocol.dart`, `app/lib/editor/rpc.dart`, `app/lib/editor/edit_batch.dart`, `app/lib/editor/document.dart`, `app/lib/editor/registry.dart`
- Modify: `app/lib/model/protocol.dart`(`EventKind.doc`, 원시 JSON 보존), `app/lib/model/machine_state.dart`(`Stream<JsonObject> rawEvents`, `Stream<DocEvent> docEvents`)
- Test: `app/test/editor/edit_batch_test.dart`, `app/test/editor/document_test.dart`, `app/test/editor/support/fake_editor_rpc.dart`, `app/test/editor/support/mac_ime_simulator.dart`(시험 `lib/src/ime.dart`의 `CapturingInputControl`·`MacImeSimulator`·`koreanSentenceScript`를 옮김)

**Interfaces:**
- Consumes: 계약 2의 `doc.open/close/change/lease/save/revert`, `Doc` 이벤트(태그 `"doc"`), Task 3 P10(`CodeTextEdit`, `CodeEditBatch`, `lastEditBatch`, `applyExternalEdits`, `docLineOf`/`displayLineOf`). 계약 4의 `Highlighter`는 Task 5에서 붙인다(여기서는 `SyntaxHighlighter?` 자리만 둔다).
- Produces:
  - `protocol.dart`
    - `class Pos { final int line, character; }`
    - `class DocRange { final Pos start, end; }`
    - `class Change { final DocRange? range; final String text; }`
    - `class Holder { final String conn, device; }`: `==`·`hashCode`는 두 필드 전체 비교다(계약 2 자기 임대 판별).
    - `class EditKey { final String requestId; }`: JSON은 `{"request_id": …}`
    - `class DocOpenResult { int version; String text; String? diskHash; bool dirty; Holder? lease; Holder you; bool readOnly; }`
    - `class DocLeaseResult { int version; String text; Holder you; }`
    - `enum DocEventKind { changed, lease, disk, saved, renamed }`
    - `class DocEvent { String path; DocEventKind kind; int version; List<Change>? changes; Holder? holder; String? diskHash; String? newPath; }`
    - `abstract final class EditorErrors`: 계약 2 오류 코드 문자열 상수 전부
    - 모두 `fromJson`/`toJson`을 가진다. 이벤트 태그는 `"doc"`이고 `kind`는 계약 2의 소문자 문자열이다.
  - `rpc.dart`
    - `abstract interface class EditorRpc { Future<JsonObject> call(String method, JsonObject params); Stream<DocEvent> get docEvents; Stream<void> get reconnected; }`
    - `class MachineEditorRpc implements EditorRpc`: `MachineState`를 감싼다. `reconnected`는 phase가 `reconnecting → live`로 바뀔 때 낸다.
  - `machine_state.dart`
    - `Stream<JsonObject> get rawEvents`(broadcast): 데몬이 보낸 모든 이벤트의 원시 JSON. 계획 5가 `lsp`·`search_hits` 이벤트를 여기서 거른다.
    - `Stream<DocEvent> get docEvents`: `rawEvents` 중 `type == "doc"`을 `DocEvent.fromJson`으로 바꾼 것.
  - `edit_batch.dart`
    - `List<Change> changesFromBatch(CodeEditBatch batch)`: 순서를 지키고, 줄·열을 그대로 옮긴다(둘 다 문서 줄, UTF-16).
    - `List<CodeTextEdit> editsFromChanges(List<Change> changes)`: range 없는 전체 교체는 빈 목록을 돌려준다. 호출부가 `controller.text`로 바꾼다.
    - 계획 6 Task 11은 이 두 함수를 여러 커서 묶음에 그대로 쓴다.
  - `document.dart` — `class EditorDocument extends ChangeNotifier`
    - 생성자: `EditorDocument({required String path, required EditorRpc rpc, SyntaxHighlighterFactory? syntax, bool autoLease = true})`. `autoLease`는 `open()`이 빈 임대를 가져올지다. 모바일(계획 7)은 `false`로 열어 데스크톱 편집을 막지 않는다.
    - 계약 5 필드: `path`, `version`, `leaseHolder`(`Holder?`), `you`(`Holder?`, 첫 `doc.open` 전에는 `null`), `bool get leasedByMe`(`you != null && leaseHolder == you`), `dirty`, `diskHash`(`String?`), `readOnly`, `controller`(`CodeLineEditingController`), `highlighter`(`SyntaxHighlighter?`)
    - 추가 필드:
      - `ReadOnlyReason? readOnlyReason`(`enum ReadOnlyReason { tooLarge, leasedElsewhere }`)
      - `DiskState diskState`(`enum DiskState { inSync, changedOnDisk, deletedOnDisk }`)
      - `OpenFailure? failure`(`binary | forbidden | notFound | other`)
    - `EditKey requestKey()`: 변경 요청의 `key`를 만드는 유일한 곳이다. `request_id`는 앱 시작 때 한 번 정한 무작위 접두사와 증가 번호를 잇는다. 같은 id를 다시 쓰지 않는다.
    - `int docLineOf(int displayLine)`, `int displayLineOf(int docLine)`: P10 컨트롤러 메서드에 위임한다. 이 클래스 밖에서 re_editor 줄 번호를 프로토콜에 쓸 때는 반드시 이것을 거친다.
    - `Future<void> open()`
      1. `doc.open`을 부르고 `you`·`leaseHolder`·`diskHash`·`dirty`를 받는다. `fs_binary`이면 `failure = binary`로 둔다.
      2. `autoLease && lease == null && !read_only`이면 `doc.lease`를 불러 임대를 가져온다(`doc.open`은 임대를 잡지 않는다). `autoLease == false`면 임대 없이 둔다(`leasedByMe == false`, `readOnlyReason`은 `null`).
      3. `lease != null && lease != you`이면 `readOnlyReason = leasedElsewhere`다. `lease == you`(같은 연결의 재동기화)면 편집할 수 있다.
    - `Future<void> close()`: `doc.close`를 부르고 `highlighter?.dispose()`를 부른다.
    - `Future<void> takeLease()`: `doc.lease` → 받은 `text`·`version`으로 컨트롤러를 바꾸고, `leaseHolder = you = 응답의 you`
    - `Future<void> revert()`: `doc.revert` → 텍스트·버전 교체
    - 보내기 규칙:
      - 컨트롤러 값이 바뀌고 `controller.lastEditBatch != null`이면 `changesFromBatch`로 바꿔 보류 목록 뒤에 붙인다. 같은 묶음을 `highlighter.edit(changes, newVersion)`에 한 번 넘긴다(Task 5). 한 사용자 편집은 `Change` 목록 하나다.
      - `lastEditBatch == null`이면(접기·선택만 바뀜, 또는 `applyExternalEdits`) 보내지 않는다.
      - `controller.isComposing`인 동안은 보내지 않는다. 조합이 끝날 때 `CodeEditBatch.between(조합 전 값, 확정 값)`의 순변경 묶음 하나만 넣는다.
      - `doc.change`는 한 번에 하나만 보낸다. 응답을 기다리는 동안 쌓인 묶음은 다음 요청의 `changes`에 순서대로 이어 담는다(계약 1의 순차 적용이라 그대로 이어도 된다).
      - 응답의 `version`이 새 확인 버전이다.
    - 오류 처리:
      - `doc_version_mismatch`: `doc.open`(재동기화)을 다시 불러 텍스트를 바꾼다. 커서는 같은 줄·열(범위 안으로 자름)에 둔다. 보류 편집은 버린다.
      - `doc_not_leased`: 보류 편집을 버리고 `doc.open`으로 `leaseHolder`를 다시 받는다. `editor_lease_lost` 토스트를 띄운다.
    - `void applyEvent(DocEvent e)`: `Doc` 이벤트 적용의 유일한 입구다. `docEvents`에서 `e.path == path`인 것만 받는다.
      - `changed`: `changes != null`이면 `controller.applyExternalEdits(editsFromChanges(changes))`(전체 교체면 `controller.text`를 바꾼다)를 하고 `highlighter.edit(changes, version)`을 부른다. `changes == null`이면 `doc.open`으로 재동기화한다.
      - `lease`: `leaseHolder = e.holder`. 그 결과 `leasedByMe`가 거짓이 되면 조합 중 글자를 `clearComposing`으로 지우고, 보류 편집을 버리고, 읽기 전용(`leasedElsewhere`)으로 바꾼다. `holder == null`(풀림)이면 읽기 전용 배너의 "여기서 편집"이 살아 있다.
      - `disk`, `saved`, `renamed`: Task 9에서 처리한다(`renamed`는 Task 7이 탭 경로도 바꾼다).
    - 재연결(`reconnected`): 새 연결이라 `you`가 바뀐다.
      1. `doc.open`을 다시 불러 새 `you`·`leaseHolder`를 받는다.
      2. 받은 `version`이 마지막 확인 버전과 같고 보류 편집이 있으면, `doc.lease` 뒤 보류 편집을 보낸다.
      3. 다르면 받은 텍스트로 바꾸고 보류 편집을 버리고 `editor_reloaded_remote` 토스트를 띄운다.
  - `registry.dart` — `class DocRegistry`
    - `Future<EditorDocument> acquire(String path)`, `Future<void> release(EditorDocument doc)`
    - 같은 경로는 참조 수를 센다. 처음 `acquire`할 때 `open`, 마지막 `release`에서 `close`를 부른다.
    - `void rekey(String from, String to)`: `renamed` 이벤트로 문서 경로가 바뀌면 키를 옮긴다(Task 9).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `edit_batch_test.dart`
    - `changes_from_batch_keep_order_and_utf16`: `[(3,2)-(3,2) "한", (0,0)-(1,0) ""]` → 같은 순서의 `Change` 두 개
    - `edits_from_changes_roundtrip`: `editsFromChanges(changesFromBatch(b)) == b.edits`
    - `full_replace_change_gives_empty_edits`
  - `document_test.dart`(가짜 RPC)
    - `open_free_doc_takes_lease`: `lease: null, you: {conn:"7", device:"local"}` → `doc.lease`가 호출되고 `leasedByMe`가 참이다.
    - `open_without_auto_lease_never_leases`: `autoLease: false`로 `lease: null`인 문서를 열면 `doc.lease`가 0회이고 `leasedByMe`가 거짓이다.
    - `open_leased_doc_is_read_only`: `lease: {conn:"c2", device:"iPhone"}`, `you: {conn:"7", device:"local"}` → `readOnly`이고 `readOnlyReason == leasedElsewhere`
    - `resync_open_with_own_lease_stays_editable`: `lease == you`인 `doc.open` 응답 → `leasedByMe`가 참이고 `doc.lease`를 부르지 않는다.
    - `same_device_other_conn_is_not_mine`: `lease: {conn:"8", device:"local"}`, `you: {conn:"7", device:"local"}` → `leasedByMe`가 거짓이다.
    - `binary_open_sets_failure`: `fs_binary` 오류 → `failure == binary`
    - `one_edit_one_doc_change_from_batch`: 한 글자 입력 → `doc.change` 1회, `changes`가 `lastEditBatch`를 바꾼 것과 같고 `key.request_id`가 있다.
    - `request_keys_are_unique`: `requestKey()` 1,000번의 `request_id`가 모두 다르다.
    - `edits_coalesce_while_in_flight`: 첫 `doc.change` 응답 전에 세 번 입력하면 두 번째 요청 하나에 변경 3개가 순서대로 간다.
    - `fold_does_not_send`: 접기·펴기만 하면 `doc.change`가 0회다.
    - `composing_changes_are_not_sent_until_commit`: `MacImeSimulator`로 `ㅎ→하→한`을 조합하면 `doc.change`가 0회다. `insertText(한)` 뒤 1회 가고, 그 `text`는 `"한"`이다.
    - `cancelled_composition_sends_nothing`: `가 → ㄱ → ""` 뒤 `doc.change`가 0회다.
    - `version_mismatch_reopens`
    - `lease_event_to_other_makes_read_only_without_probe`: 다른 `Holder`의 `lease` 이벤트 → `readOnly`이고, 소유 확인용 빈 `doc.change`가 0회다.
    - `lease_lost_while_composing_drops_marked_text`: 조합 중 남의 `lease` 이벤트가 오면 다음이 성립한다.
      - 컨트롤러 텍스트에 자모가 없다.
      - `readOnly`가 참이다.
      - 보낸 `doc.change`에 자모가 없다.
    - `remote_changed_event_applies`: `applyEvent(changed)` 뒤 텍스트가 바뀌고, 실행 취소로 되돌릴 수 없고, `doc.change`가 0회다.
    - `changed_without_changes_resyncs`: `changes: null`인 `changed` → `doc.open` 1회
    - `reconnect_resends_pending_only_if_version_unchanged`: 두 경우를 본다. 같은 버전이면 보류 편집이 다시 간다. 다른 버전이면 데몬 텍스트로 바뀌고 토스트가 뜬다. 두 경우 모두 `you`가 새 연결 값이다.
    - `registry_opens_once_per_path`: 같은 경로 `acquire` 두 번 → `doc.open` 1회. `release` 두 번 → `doc.close` 1회.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/edit_batch_test.dart test/editor/document_test.dart` → FAIL
- [ ] **Step 3: 구현** — `MachineState._handle`에서 모든 이벤트의 원시 JSON을 `rawEvents`에 넣고, `type == "doc"`이면 `DocEvent.fromJson`으로 바꿔 `docEvents`에도 넣는다. 나머지는 위 인터페이스대로 쓴다.
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 편집기 문서 동기화와 편집 임대 모델 추가`

---

### Task 5: 강조 연결 — `Highlighter`와 화면 근처 span

**Files:**
- Create: `app/lib/editor/syntax.dart`, `app/lib/editor/decorations.dart`(시험 `decorations.dart`의 `RangeStyle`·`applyRangeStyles`를 옮긴다. 진단·조합 부분은 옮기지 않는다)
- Modify: `app/lib/editor/document.dart`(편집 묶음마다 `highlighter.edit` 한 번, 닫을 때 `dispose`)
- Test: `app/test/editor/syntax_test.dart`, `app/test/editor/decorations_test.dart`

**Interfaces:**
- Consumes: 계약 4의 `Highlighter::for_path(path, text) -> Option<Highlighter>`, `edit(changes: Vec<Change>, new_version)`(`#[frb(sync)]`), `spans(seq, first_line, last_line) -> Spans { seq, version, lines }`(비동기), `HighlighterLifecycle.close()`(`app/lib/bridge/highlighter.dart`)
- Produces:
  - `syntax.dart`
    - `class SyntaxSpan { final int start, end; final String kind; }`
    - `class LineSpans { final int line; final List<SyntaxSpan> spans; }`
    - `class SpansResult { final int seq, version; final List<LineSpans> lines; }`
    - `abstract interface class SyntaxHighlighter { void edit(List<Change> changes, int version); Future<SpansResult> spans(int seq, int first, int last); void dispose(); }`
      - `edit`는 동기이고 대기열에 넣기만 한다. 한 사용자 편집의 묶음 전체를 한 번에 넘긴다.
    - `typedef SyntaxHighlighterFactory = Future<SyntaxHighlighter?> Function(String path, String text)`
    - `Future<SyntaxHighlighter?> rustSyntaxHighlighter(String path, String text)`: `Highlighter.forPath`가 `null`이면 `null`. `SyntaxHighlighter.dispose`는 `HighlighterLifecycle.close()`를 부른다. frb 호출은 이 파일 안에만 둔다.
  - `class SpanCache extends ChangeNotifier`
    - `SpanCache(SyntaxHighlighter h)`
    - `void onChanges(List<Change> changes)`: 변경마다 바뀐 줄 범위의 캐시를 지우고, 그 아래 줄은 줄 수 차이만큼 옮긴다. `EditorDocument`가 `highlighter.edit`와 같은 묶음으로 부른다.
    - `void request(int first, int last)`: 문서 줄 기준이다. 위아래 50줄씩 넓히고, `seq`를 하나 올려 바로 `spans(seq, …)`를 부른다.
    - 응답 적용 규칙:
      - 응답의 `seq`가 마지막으로 보낸 `seq`가 아니면 버린다(밀린 요청은 `lines`가 비어 온다).
      - 응답의 `version`이 마지막으로 `edit`에 넘긴 버전보다 작으면 버리고 같은 범위를 다시 요청한다.
    - `List<SyntaxSpan>? line(int docLine)`
    - 결과를 적용하면 `notifyListeners`를 부르고, 편집기는 `controller.forceRepaint()`를 부른다.
    - `void dispose()`: 캐시를 비우고 `SyntaxHighlighter.dispose`를 부른다. 탭을 닫을 때(`EditorDocument.close`) 명시적으로 불린다.
  - `decorations.dart`
    - `CodeLineSpanBuilder editorSpanBuilder({required EditorDocument doc, required SpanCache? cache, required Map<String, TextStyle> styles, List<RangeStyle> Function(int docLine)? extra})`
      - re_editor가 넘기는 화면 줄을 `doc.docLineOf`로 바꿔 `cache.line`과 `extra`를 찾는다.
      - `extra`는 강조 합성 지점이다. 계획 5가 진단 밑줄·의미 강조를 여기에 넣는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `syntax_test.dart`(가짜 `SyntaxHighlighter`, 응답을 손으로 늦춤)
    - `only_latest_seq_applied`: `request` 세 번(seq 1·2·3) 뒤 응답이 3·1·2 순으로 오면 3만 캐시에 들어간다.
    - `request_widens_by_50`: `request(100, 140)` → `spans(_, 50, 190)`
    - `stale_version_response_dropped_and_rerequested`: 응답 대기 중 `edit`(버전 6)가 가고 응답이 버전 5면 버리고 같은 범위를 한 번 더 요청한다.
    - `edit_shifts_cached_lines`: 10번 줄 아래 두 줄 삽입 → 원래 20번 줄 span이 22번 줄에 있고, 10–12번은 비었다.
    - `one_user_edit_calls_highlighter_edit_once`: `EditorDocument`에서 줄 이동(⌥↓) 한 번 → `edit` 1회, 넘긴 묶음이 `doc.change`의 `changes`와 같다.
    - `close_disposes_highlighter`: `EditorDocument.close()` → `dispose` 1회
    - `no_highlighter_for_unknown_lang`: `foo.xyz` → `null`
  - `decorations_test.dart`
    - `range_style_splits_inside_token`(시험 사례: 토큰 경계가 아닌 6–19열)
    - `span_builder_colors_keyword`: `kind: "keyword"` span이 `KrillEditorColors.syntax["keyword"]` 색을 받는다.
    - `span_builder_uses_doc_lines_under_fold`: 2–5번 줄이 접혔을 때 화면 3번 줄에 문서 6번 줄의 span이 입혀진다.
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
- Consumes: Task 3 P6–P11, Task 4 `EditorDocument`, Task 5 `SpanCache`·`editorSpanBuilder`, Task 1 `EditorShortcuts`
- Produces:
  - `EditorView`
    - 필드: `EditorDocument doc`, `GutterModel? gutter`, `CodeLineGaps? gaps`, `Color? Function(int docLine)? lineBackground`, `FocusNode? focusNode`, `int? revealLine`(문서 줄)
    - `GlobalKey<CodeEditorState> editorKey`를 밖에 낸다(diff 동기 스크롤·메모 위치용). 이 키로 닿는 P6 API가 다른 계획에 내는 위치↔좌표 API이고, 줄 번호는 화면 줄이라 `doc.docLineOf`/`displayLineOf`와 함께 쓴다.
    - `lineBackground`·`revealLine`은 문서 줄로 받고 위젯 안에서 화면 줄로 바꾼다.
  - `gutter.dart`
    - `class GutterModel extends ChangeNotifier`: 모든 키와 콜백 인자는 **문서 줄**이다.
      - `Map<int, GitMark> git`(`enum GitMark { added, modified, deleted }`)
      - `Map<int, BlameLine>? blame`
      - `void Function(int docLine)? onMarkTap`
      - `void Function(int docLine)? onAddComment`
      - `List<GutterColumn> columns`: 거터 지시자 확장 열. `class GutterColumn { final String id; final double width; final Widget? Function(BuildContext context, int docLine) build; }`. 계획 5가 진단 아이콘·실행 ▶ 열을 여기에 더한다.
    - `CodeIndicatorBuilder editorIndicatorBuilder(EditorDocument doc, GutterModel? gutter)`: `CodeEditor.indicatorBuilder`에 넘기는 거터 지시자다. 줄 번호 → git 막대 열 → `columns` → blame 열 순으로 그리고, re_editor가 넘기는 화면 줄을 `doc.docLineOf`로 바꿔 모델을 찾는다.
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
  - 거터: 줄 번호 → git 막대 열(6) → `columns` → blame 열(켜졌을 때)
  - 접기는 re_editor `DefaultCodeChunkAnalyzer`를 쓴다.
  - 찾기 막대: 오른쪽 위에 붙는다. 대소문자·정규식 토글, 바꾸기 줄, 일치 수(고정폭 숫자)가 있다. 바탕 `surface.popover`.
  - 줄 복제(⌥⇧↓/⌥⇧↑)와 줄 삭제(⌘⇧K)는 P11의 기본 단축키 표를 그대로 쓴다. `shortcutOverrideActions`로 따로 달지 않는다.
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
    - `move_and_duplicate_lines`: ⌥↓로 줄을 이동하고, ⌥⇧↓로 복제한다. 각각 `doc.change`가 1회다.
    - `cmd_shift_k_deletes_line_cmd_d_reserved`: ⌘⇧K → 캐럿 줄이 지워지고 `doc.change` 1회. ⌘D → 텍스트가 그대로고 `doc.change` 0회.
    - `comment_toggle_python_uses_hash`
    - `fold_and_unfold`: ⌘⌥[ → 블록이 접혀 보이는 줄 수가 줄고, ⌘⌥] → 원래대로
    - `gutter_mark_tap_calls_callback`: 2–5번 줄이 접힌 상태에서 화면 3번 줄 표시를 누르면 `onMarkTap(6)`(문서 줄)이 불린다.
    - `gutter_extra_column_builds_per_doc_line`: `columns`에 열 하나를 더하면 보이는 줄마다 문서 줄 번호로 `build`가 불린다.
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
- Create: `app/lib/editor/desktop/editor_tabs.dart`, `app/lib/editor/desktop/editor_tab_view.dart`, `app/lib/editor/desktop/path_links.dart`, `app/lib/editor/desktop/open_editor.dart`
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
    - `void renamePath(String from, String to)`: 모든 space의 `FileTab`·`DiffTab`·`HistoryTab` 경로를 바꾼다. `Doc{kind:"renamed"}`를 받은 `EditorDocument`가 부른다(Task 9).
  - `open_editor.dart` — 다른 계획이 쓰는 파일 열기 함수
    - `Future<void> openEditor(BuildContext context, String path, {int? line, int? character})`
      - 현재 머신의 `EditorTabs`와 활성 space를 찾아 `open(spaceId, FileTab(path), line: line)`을 부른다.
      - `line`·`character`는 문서 줄과 UTF-16 열(계약 1)이고, 열린 뒤 그 위치에 캐럿을 두고 화면 가운데로 스크롤한다.
      - 이미 열린 탭이면 그 탭을 활성화하고 위치만 옮긴다.
  - `({String path, int line, int? column})? parsePathLink(String lineText, int column, String cwd)`
    - 정규식 `(?<path>[A-Za-z0-9_./~-]+):(?<line>\d+)(?::(?<col>\d+))?`에서 `column`을 덮는 일치를 고른다.
    - 상대 경로는 `cwd` 기준으로 풀고, `~`는 그대로 둔다(데몬이 푼다).
- 동작:
  - Files 트리의 파일 행 누름·Enter → `FileTab`
  - Changes 행 → `DiffTab`(D3 와이어프레임 Q1을 이렇게 정한다)
  - 터미널 ⌘-클릭 → xterm_plus `onTapUp(details, CellOffset)`에서 그 줄 텍스트를 `parsePathLink`로 풀어 `openEditor`로 연다(줄은 1-based에서 0-based로 바꾼다). 터미널 `cwd`는 `TermInfo.cwd`다. 일치가 없으면 아무것도 하지 않는다.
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
    - `open_editor_reveals_position`: `openEditor(ctx, p, line: 40, character: 3)` → `FileTab(p)`이 활성이고 캐럿이 (40, 3)이다. 같은 호출을 한 번 더 하면 탭 수가 그대로다.
    - `rename_path_updates_open_tabs`: `renamePath(a, b)` 뒤 탭 제목·kind 경로가 `b`이고 `doc.open`이 다시 불리지 않는다.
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
- Modify: `app/lib/editor/document.dart`(`save`, `saveOverwrite`, `applyEvent`의 `disk`·`saved`·`renamed`), `app/lib/editor/registry.dart`(`rekey` 호출), `app/lib/editor/desktop/editor_view.dart`(⌘S, 디스크 배너), `app/lib/editor/desktop/editor_tabs.dart`(충돌 화면 열기, `renamePath` 연결)
- Test: `app/test/editor/save_test.dart`, `app/test/editor/desktop/conflict_view_test.dart`

**Interfaces:**
- Consumes: 계약 2 `doc.save { key, path, base_hash: Option }`, `doc.revert`, `doc.open`(재동기화), `fs.read`, `Doc` 이벤트 `disk`·`saved`·`renamed`, Task 8 `DiffView`, Task 3 P10 `applyLocalEdits`
- Produces:
  - `sealed class SaveResult`: `Saved(String hash)` | `SaveConflict(String diskText, String? diskHash)` | `SaveFailed(String code)`
    - `SaveConflict.diskHash == null`은 디스크에서 파일이 지워진 경우다(`diskText`는 빈 문자열).
  - `Future<SaveResult> EditorDocument.save()`
    - 보류 편집을 모두 보낸 뒤 `doc.save { base_hash: None }`를 부른다.
    - 성공이면 `dirty = false`, `diskHash = hash`다.
    - `fs_conflict`면 `fs.read{path}`로 디스크 텍스트와 해시를 받아 `SaveConflict`를 돌려준다. `fs.read`가 `not_found`면 `SaveConflict("", null)`이다.
    - `!leasedByMe`면 부르지 않고 `SaveFailed("doc_not_leased")`다.
  - `Future<SaveResult> EditorDocument.saveOverwrite(SaveConflict conflict, {String? text})`: 충돌 화면의 "내 버전으로 저장"
    1. `text`가 있고 `controller.text`와 다르면, 컨트롤러 전체를 `text`로 바꾸는 **편집기 편집**을 한다. `controller.applyLocalEdits([CodeTextEdit(0, 0, 마지막 줄, 마지막 줄 UTF-16 길이, text)])`(Task 3 P10)를 부르므로 Task 4 규칙대로 `lastEditBatch` → `doc.change` 한 번으로 나가고 실행 취소할 수 있다.
    2. 보류 편집을 모두 보낸 뒤 `doc.save { base_hash: conflict.diskHash }`를 **한 번** 부른다. `diskHash`가 있으면 `Some(그 해시)`(계약 2: 현재 디스크 해시가 그것일 때 덮어씀)이고, 지워진 파일이면 `None`이다.
    3. 그 사이 디스크가 다시 바뀌어 또 `fs_conflict`면 새 `SaveConflict`를 돌려준다. `doc.revert`나 `fs.write`는 쓰지 않는다.
  - `ConflictView`: 왼쪽은 디스크 텍스트(읽기 전용), 오른쪽은 내 텍스트(편집 가능, 문서와 분리된 임시 컨트롤러)인 `DiffView`이고, 머리 버튼은 다음과 같다.
    - [디스크 버전 쓰기]: `doc.revert`
    - [내 버전으로 저장]: `saveOverwrite(conflict, text: 오른쪽 텍스트)`
    - [취소]: 버퍼를 그대로 두고 닫는다.
- 동작(`applyEvent`, 계약 2 `Doc` `kind`별 의미):
  - `disk`, `disk_hash: None`: 디스크에서 지워졌다. `diskHash = null`, `diskState = deletedOnDisk`로 두고 배너 `editor_disk_deleted`를 띄운다. 버퍼는 바꾸지 않는다. 저장하면 파일을 다시 만든다(`doc.save { base_hash: None }`).
  - `disk`, `changes != null`(데몬이 깨끗한 버퍼를 다시 읽음): `applyExternalEdits`로 적용하고 `highlighter.edit`를 부른다. `diskHash`를 갱신하고 `diskState = inSync`다.
  - `disk`, `changes == null`, 이 문서가 `dirty`: `diskHash`만 갱신하고 `diskState = changedOnDisk`로 두고 배너 `editor_disk_changed`와 [디스크 버전과 비교]를 띄운다. 버퍼는 바꾸지 않는다.
  - `disk`, `changes == null`, 이 문서가 깨끗함(이벤트 상한을 넘은 큰 변경): `doc.open`으로 재동기화한다.
  - `saved`(다른 기기나 내가 저장): `dirty = false`, `diskHash = disk_hash`, `diskState = inSync`
  - `renamed`: `path = new_path`로 바꾸고 `DocRegistry.rekey`, `EditorTabs.renamePath`를 부른다. 강조 언어가 바뀌면(확장자 변경) `highlighter`를 `dispose`하고 새 경로로 다시 만든다.
  - 읽기 전용 문서에서 ⌘S는 아무것도 하지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `save_test.dart`
    - `save_flushes_pending_then_saves`: 호출 순서가 `doc.change` → `doc.save`이고 `doc.save`의 `base_hash`가 없다.
    - `conflict_reads_disk_and_never_writes`: `fs_conflict` 뒤 `fs.write`·두 번째 `doc.save`가 0회이고, 결과가 `SaveConflict`다.
    - `save_overwrite_is_one_save_with_base_hash`: 오른쪽을 고치지 않은 `saveOverwrite(SaveConflict(t, "h1"))` → 호출이 `doc.save { base_hash: "h1" }` 하나뿐이다. `doc.revert`·`fs.write`는 0회다.
    - `save_overwrite_with_edited_text_sends_one_change_then_save`: 순서가 `doc.change`(1회) → `doc.save { base_hash: "h1" }`다.
    - `save_overwrite_conflict_again_returns_conflict`
    - `saved_event_clears_dirty`
    - `clean_disk_event_applies_changes`
    - `clean_disk_event_without_changes_resyncs`: 깨끗한 문서에 `changes: null` `disk` → `doc.open` 1회
    - `disk_deleted_sets_state_and_keeps_text`
    - `renamed_event_moves_path_and_tab`: `renamed{new_path: b}` 뒤 `doc.path == b`, 레지스트리 키가 `b`, 탭 경로가 `b`다.
  - `conflict_view_test.dart`
    - `disk_change_when_dirty_shows_banner_keeps_text`: dirty 상태에서 `disk` 이벤트(`changes: null`)가 오면 다음이 성립한다.
      - 배너가 보인다.
      - 컨트롤러 텍스트가 그대로다.
      - ⌘S → 충돌 화면이 열린다.
    - `use_disk_calls_revert`
    - `keep_mine_uses_edited_right_side`: 충돌 화면 오른쪽을 고친 뒤 [내 버전으로 저장]을 누르면, `doc.change` 결과 텍스트가 고친 내용이고 뒤이은 `doc.save`의 `base_hash`가 충돌 때 읽은 디스크 해시다.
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
  - `class LineComment { final String relPath; final int startLine, endLine; final String body; }`(1-based, 오른쪽 작업 트리 줄). 데스크톱은 오른쪽에만 메모를 달므로 옛/새 쪽 구분 필드를 두지 않는다.
  - `String formatLineComment(LineComment c)`: orca `formatDiffComment`([`diff-comments-format.ts`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/file-review/diff-comments-format.ts#L8-L39))의 비-markdown 형식과 같다.
    - 줄: `File: <relPath>`, 그다음 `Line: <n>` 또는 `Lines: <a>-<b>`, 그다음 `User comment: "<escaped>"`. 줄 사이는 `\n`이다.
    - escape 순서: `\` → `\\`, `"` → `\"`, `\r` → `\\r`, `\n` → `\\n`
  - `String formatLineComments(List<LineComment> cs)`: `\n\n`으로 잇는다.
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
    - `send_calls_chat_reply_with_formatted_text`: `chat.reply{id: 7, text: formatLineComments(drafts)}`가 간다.
    - `single_target_does_not_ask`
    - `failed_send_keeps_drafts`: `prompt_pending`·`not_found`·16 KiB 초과 세 경우 모두 초안 수가 그대로고 해당 문구가 보인다. 16 KiB 초과에서는 `chat.reply`가 0회다.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/comments_test.dart test/editor/desktop/comment_composer_test.dart` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS. 로컬 데몬에서 Claude 터미널을 띄워 메모 2개를 보내고, 입력창에 형식 그대로 붙는지 손으로 본다.
- [ ] **Step 5: 커밋** — `feat(app): diff 줄 메모를 에이전트 터미널로 보내기 추가`

---

### Task 11: git gutter와 hunk 동작

**Files:**
- Create: `app/lib/editor/git_gutter.dart`, `app/lib/editor/unified_diff.dart`, `app/lib/editor/desktop/hunk_popup.dart`
- Modify: `app/lib/editor/desktop/editor_view.dart`(파일 탭에서 gutter 모델 연결)
- Test: `app/test/editor/git_gutter_test.dart`, `app/test/editor/unified_diff_test.dart`, `app/test/editor/desktop/hunk_popup_test.dart`

**Interfaces:**
- Consumes: Task 8 `lineDiffAsync`·`DiffView`, Task 3 P10 `applyLocalEdits`, 계약 2 `git.show{commit:"HEAD"}`·`git.stage_hunk{key, path, patch}`, 기존 `git.diff{path, file, staged:false}`
- Produces:
  - `Map<int, GitMark> gitMarks(List<DiffHunk> hunks)`
    - `aLen == 0`이면 `b` 줄 전부 `added`
    - `bLen == 0`이면 `bStart`(줄 수와 같으면 마지막 줄)에 `deleted`
    - 그 밖은 `b` 줄 전부 `modified`
  - `Map<int, GitMark>`의 키는 문서 줄이다(Task 6 `GutterModel`).
  - `unified_diff.dart`(계획 7이 모바일 한 줄 diff에 그대로 쓴다)
    - `enum PatchLineKind { context, added, removed }`
    - `class PatchLine { final PatchLineKind kind; final String text; final bool noNewlineAfter; }`: `\ No newline at end of file` 줄은 목록에 넣지 않고 바로 앞 줄의 `noNewlineAfter`로 남긴다.
    - `class PatchHunk { final int oldStart, oldCount, newStart, newCount; final List<PatchLine> lines; }`: 시작 줄은 헤더 값 그대로(1-based)다.
    - `String unifiedDiffHeader(String unifiedDiff)`: `diff --git`부터 `+++`까지
    - `List<PatchHunk> parseUnifiedDiff(String unifiedDiff)`
    - `String singleHunkPatch(String header, PatchHunk h)`
    - 줄 diff 결과 `DiffHunk`(Task 8, Myers)와 이름을 나눈다. 패치 텍스트를 해석한 결과는 `PatchHunk`이다.
  - `HunkPopup`: 그 hunk의 작은 diff(HEAD 줄 vs 현재 줄)와 버튼 [되돌리기] [스테이징]
- 동작:
  - 파일 탭은 문서를 열 때 `git.show HEAD`를 한 번 받는다. 저장소 밖이거나 `not_a_repository`면 gutter 없이 연다.
  - 편집 뒤 300 ms 동안 편집이 없으면 HEAD vs 버퍼로 `gitMarks`를 다시 계산한다.
  - 표시를 누르면 `HunkPopup`을 띄운다.
  - **되돌리기:** 그 hunk의 버퍼 줄을 HEAD 줄로 바꾸는 **편집기 편집**이다. `controller.applyLocalEdits`(Task 3 P10)에 편집 하나를 넘기므로 실행 취소가 되고 `doc.change`로 나간다. 디스크를 직접 쓰지 않아 열린 버퍼와 부딪히지 않는다(내 판단). 그래서 `git.revert_hunk`는 이 계획에서 쓰지 않는다.
  - **스테이징:** `dirty`면 버튼을 끄고 `hunk_stage_needs_save`를 보인다. 아니면 다음 순서로 한다.
    1. `git.diff`(index vs 작업 트리)를 `parseUnifiedDiff`로 나누고 누른 줄과 겹치는 hunk를 고른다.
    2. `singleHunkPatch`로 `git.stage_hunk { key: doc.requestKey(), path, patch }`를 부른다.
    3. 끝나면 Changes 목록을 새로 읽는다.
  - 겹치는 hunk가 없으면(이미 스테이징됨) 버튼을 끈다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `git_gutter_test.dart`
    - `marks_added_modified_deleted`
    - `deleted_at_end_marks_last_line`
  - `unified_diff_test.dart`
    - `parses_two_hunks_with_counts`: `@@ -3,4 +3,5 @@` 헤더에서 `oldStart == 3, oldCount == 4, newStart == 3, newCount == 5`, 줄 종류가 맞다.
    - `no_newline_marker_attaches_to_previous_line`: 표시 줄은 `lines`에 없고 앞 줄의 `noNewlineAfter`가 참이다.
    - `single_hunk_patch_roundtrip`: `parseUnifiedDiff(singleHunkPatch(h, x))`의 hunk가 `x`와 같다(표시 줄 포함).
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
  - `class BlameLine { final int line; final String commit; final String author; final DateTime time; final String summary; }`: 계약 2 모양 그대로다. `line`은 계약 1 규칙대로 0-based 문서 줄이고, `time`은 RFC 3339를 읽는다. `commit`이 40자 `0`이면 커밋되지 않은 줄이다.
  - `class FileCommit { final String commit; final String author; final DateTime time; final String subject; }`: 계약 2 모양 그대로다.
  - `git.show`는 파일이나 커밋이 없으면 `not_found`다(계약 2). 아래에서 빈 텍스트로 바꾸는 곳은 이 오류만 받는다.
  - `BlameColumn`
    - 거터 오른쪽 폭 180이다.
    - 같은 커밋이 이어지는 줄의 첫 줄에만 `짧은 해시 · 작성자 · 날짜`를 `ui-meta`·`text.muted`로 쓴다. 커밋되지 않은 줄은 `blame_uncommitted`만 쓴다.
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
  - `first_commit_parent_missing_is_empty`: `git.show(abc^)`가 `not_found` → 왼쪽이 빈 텍스트다. 다른 오류는 오류 토스트다.
  - `uncommitted_lines_show_label`: `commit`이 40자 `0`인 줄에 `blame_uncommitted`가 보인다.
  - `blame_line_and_time_parsed_from_contract_json`: `{line: 0, time: "2026-12-01T09:00:00+09:00", …}` → 첫 줄, 해당 `DateTime`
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
- `editor_measure.py`는 시작 상태를 기본 6쌍, 나머지 편집기 시나리오를 기본 3회 측정한다. `--baseline-pairs`와 `--runs`에 양의 정수를 주면 각각 횟수를 바꿀 수 있다. 시나리오마다 새 앱과 격리된 데몬을 띄운다. 각 footprint는 시나리오가 안정된 뒤 0.4초 간격으로 찍은 표본 3개의 중앙값이다.
  - 시작 상태는 임시 `KRILL_HOME`에 Git 저장소 space 하나와 셸 터미널 하나를 띄운다. 편집기를 열지 않고 셸 연결 후 1.5초 기다려 잰다. 한 쌍은 `--previous`의 이전 Profile 앱과 현재 Profile 앱을 연달아 실행한다. 첫 쌍은 이전 앱부터 실행하고, 다음 쌍부터는 먼저 실행하는 앱을 매번 바꾼다. 차이는 쌍마다 현재 앱에서 이전 앱을 뺀 값이다.
  - 현재 Profile 앱의 시작 footprint를 잰 뒤 Dart VM 서비스에서 GC를 요청하고 모든 앱 isolate의 `EditorTabs`, `DocRegistry`, `MachineEditorRpc`, `EditorDocument`, `EditorTab`, `SpanCache` 인스턴스 수를 확인한다.
  - `diff10k`는 같은 환경에서 `gen_fixture.py`로 만든 1만 줄 파일을 커밋하고 합성 변경을 적용한다. `KRILL_MEASURE_OPEN=diff:<path>`로 나란히 diff를 연다. 편집기 표시와 첫 문법 강조가 끝난 뒤 입력 없이 6.5초 기다려 잰다. 캐럿은 5초 후 켜진 채로 깜박임을 멈추며, 나머지 1.5초 동안 Flutter가 백 버퍼를 정리한다.
  - `closed`는 `diff10k`와 같은 조건으로 열고 같은 유휴 시간을 기다린다. 탭을 닫은 뒤 별도로 5초 기다려 잰다.
  - `open50k`: 5만 줄 파일을 `file:`로 열고 다음을 잰다.
    - 첫 프레임 시간
    - 2초 스크롤(매 프레임 +40 px)의 build·raster p95
    - 5만 줄은 읽기 전용 경계 바로 아래라 편집 가능해야 한다.
  - JSON은 `baseline_pairs`에 쌍별 실행 순서(`order`), `baseline_mib`, `previous_baseline_mib`, `delta_mib`, 현재 앱의 `startup_editor_objects`를 담는다. 최상위 `startup_editor_objects`는 클래스별로 모든 현재 앱 실행에서 확인한 최댓값이다. `runs`에는 회차별 `diff10k_mib`, `closed_mib`, `open50k`가 들어간다. `open50k`의 항목은 `first_frame_ms`, `build_p95_ms`, `raster_p95_ms`, `editable`이다. `median`에는 지표별 중앙값과 쌍별 `delta_mib`의 중앙값인 `baseline_delta_mib`를, `pass`에는 종합 판정을 담는다. 편집 가능 여부는 과반을 기준으로 하며 동률은 실패다.
  - 다음 조건을 모두 만족해야 한다.
    - `diff10k − baseline ≤ 100`
    - `closed − baseline ≤ 10`(내 판단)
    - 쌍별 시작 상태 차이의 중앙값(`baseline_delta_mib`)이 ±5 MiB 이내
    - 모든 현재 앱 시작에서 GC 후 확인한 편집기 인스턴스 수가 클래스별로 0개
    - `open50k`가 편집 가능하고 build·raster p95가 각각 8.33 ms 이하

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

## 다른 계획에 내는 이름

개요 계약 5가 "계획 4의 실제 이름이 기준"이라고 한 이름들이다. 계획 5·6·7은 이 표의 이름에 맞춘다. 이름을 바꿔야 하면 이 표와 개요를 먼저 고친다.

| 항목 | 이름과 모양 | 파일 | 태스크 | 쓰는 계획 |
| --- | --- | --- | --- | --- |
| unified diff 해석 | `List<PatchHunk> parseUnifiedDiff(String unifiedDiff)`, `PatchHunk { oldStart, oldCount, newStart, newCount, List<PatchLine> lines }`, `PatchLine { PatchLineKind kind /* context·added·removed */, text, noNewlineAfter }`, `unifiedDiffHeader`, `singleHunkPatch` | `app/lib/editor/unified_diff.dart` | 11 | 7 |
| 줄 diff(Myers) | `List<DiffHunk> lineDiff(a, b)`, `lineDiffAsync`, `DiffHunk { aStart, aLen, bStart, bLen }`(0-based) | `app/lib/editor/line_diff.dart` | 8 | 5 |
| 줄 메모 | `LineComment { relPath, startLine, endLine /* 1-based */, body }`, `String formatLineComment(LineComment)`, `String formatLineComments(List<LineComment>)` | `app/lib/editor/comments.dart` | 10 | 7 |
| diff·git 색 토큰 | `KrillEditorColors.diffAdded`·`diffRemoved`·`diffModified`·`diffGap`, `gitAdded`·`gitModified`·`gitDeleted`, `syntax[kind]`(계약 4의 열두 kind) | `app/lib/theme/tokens.dart` | 1 | 5, 7 |
| 강조 합성 지점 | `editorSpanBuilder({doc, cache, styles, List<RangeStyle> Function(int docLine)? extra})`를 `CodeEditor.spanBuilder`로 쓴다. `extra`에 밑줄·의미 강조를 더한다 | `app/lib/editor/decorations.dart` | 5 | 5 |
| 거터 지시자 | `editorIndicatorBuilder(doc, gutter)`를 `CodeEditor.indicatorBuilder`로 쓴다. `GutterModel.columns`에 `GutterColumn { id, width, build(context, docLine) }`을 더한다 | `app/lib/editor/desktop/gutter.dart` | 6 | 5 |
| 위치↔좌표 API | `EditorView.editorKey`(`GlobalKey<CodeEditorState>`)로 닿는 P6 `positionAt(Offset)`, `caretRect(CodeLinePosition)`, `rangeRects(line, TextRange)`, `visibleLines`, `visibleLinesListenable`. 줄은 화면 줄이라 `EditorDocument.docLineOf`/`displayLineOf`로 바꾼다 | `app/third_party/re_editor/lib/src/code_editor.dart`, `app/lib/editor/desktop/editor_view.dart` | 3, 6 | 5, 6 |
| 파일 열기 | `Future<void> openEditor(BuildContext context, String path, {int? line, int? character})`(문서 줄, UTF-16) | `app/lib/editor/desktop/open_editor.dart` | 7 | 5 |
| 데몬 원시 이벤트 스트림 | `MachineState.rawEvents`(`Stream<JsonObject>`, broadcast, 모든 이벤트), `MachineState.docEvents`(`Stream<DocEvent>`) | `app/lib/model/machine_state.dart` | 4 | 5, 7 |
| 편집 묶음 | re_editor `CodeTextEdit`, `CodeEditBatch`, `CodeEditBatch.between`, 컨트롤러 `lastEditBatch`·`applyExternalEdits`·`applyLocalEdits(edits, {caretAfter})`·`docLineOf`·`displayLineOf`·`duplicateSelectionLines({down})`; 앱 `changesFromBatch`, `editsFromChanges` | `app/third_party/re_editor/lib/src/code_text_edit.dart`, `app/lib/editor/edit_batch.dart` | 3, 4 | 5, 6 |
| `EditorDocument` 생성자 | `EditorDocument({required path, required rpc, syntax, bool autoLease = true})` | `app/lib/editor/document.dart` | 4 | 5, 7 |
| `EditorDocument` 필드 | `path`, `version`, `leaseHolder`, `you`, `leasedByMe`, `dirty`, `diskHash`, `readOnly`, `readOnlyReason`, `diskState`, `failure`, `controller`, `highlighter` | `app/lib/editor/document.dart` | 4 | 5, 6, 7 |
| `EditorDocument` 메서드 | `open()`, `close()`, `takeLease()`, `revert()`, `save()`, `saveOverwrite(conflict, {text})`, `applyEvent(DocEvent)`, `requestKey()`, `docLineOf(int)`, `displayLineOf(int)` | `app/lib/editor/document.dart` | 4, 9 | 5, 6, 7 |
| 프로토콜 타입 | `Pos`, `DocRange`, `Change`, `Holder`, `EditKey`, `DocOpenResult`, `DocLeaseResult`, `DocEvent`, `DocEventKind`, `EditorErrors`, `BlameLine`, `FileCommit` | `app/lib/editor/protocol.dart` | 4, 12 | 5, 6, 7 |
| 강조 래퍼 | `SyntaxHighlighter { edit(changes, version), spans(seq, first, last), dispose() }`, `SpanCache`, `rustSyntaxHighlighter` | `app/lib/editor/syntax.dart` | 5 | 7 |
| 문서 공유 | `DocRegistry.acquire(path)`·`release(doc)`·`rekey(from, to)` | `app/lib/editor/registry.dart` | 4, 9 | 5 |
| 단축키 상수 | `EditorShortcuts.deleteLine`·`duplicateLineDown`·`duplicateLineUp`·`moveLineDown`·`moveLineUp`·`toggleComment` 외 Task 1 표 | `app/lib/theme/tokens.dart` | 1 | 5, 6 |

## 개요 반영 결과

초안 끝 메모 여덟 개가 개요에 어떻게 반영됐고 이 계획에서 무엇을 바꿨는지 적는다. 번호는 개요의 "(4-N)"과 같다.

1. **요청 키(4-1):** 개요 계약 2가 `EditKey { request_id }`로 정했다. `EditorDocument.requestKey()` 한 곳에서 만들고, `rpc.dart`의 `requestKey()`는 없앴다(Task 4). `git.stage_hunk`도 이 키를 쓴다(Task 11).
2. **자기 임대 판별(4-2):** `doc.open`·`doc.lease`가 `you: Holder`를 돌려준다. `leasedByMe = leaseHolder == you`(필드 전체 비교)로 판별하고, 빈 `doc.change`로 소유를 확인하던 우회와 `holdsLease` 필드를 없앴다(Task 4).
3. **`Doc` 이벤트(4-3, 4-6):** 태그는 `"doc"`이다. `disk`는 깨끗한 버퍼면 `changes`를 싣고, dirty면 `changes: None`에 `disk_hash`만 갱신한다. `disk_hash: None`은 삭제다. `renamed`는 탭 경로를 바꾼다. `changes: None`인 `changed`와 깨끗한 문서의 `disk`는 `doc.open`으로 재동기화한다. 모두 `EditorDocument.applyEvent` 하나로 처리한다(Task 4, 9). 복구 파일은 `doc.open`이 `dirty: true`로 돌려주므로 앱에 따로 할 일이 없다.
4. **`Highlighter` API(4-4):** `edit(List<Change>, version)` 동기 한 번, `spans(seq, …)`는 마지막 `seq`만 적용, 탭을 닫을 때 `dispose`, 생성은 `for_path`다. `SpanCache`를 이 규칙에 맞게 고쳤다(Task 5).
5. **의도적 덮어쓰기(4-5):** "내 버전으로 저장"은 `doc.save { base_hash: Some(충돌 때 읽은 디스크 해시) }` 한 번이다. `doc.revert` → `doc.change` → `doc.save` 세 번 우회를 없앴다. 충돌 화면 오른쪽을 고쳤으면 그 내용을 편집기 편집 한 번(`doc.change` 1회)으로 넣은 뒤 저장한다(Task 9).
6. **편집 → `Change`(6-3):** 값 차이로 `Change` 하나를 만들던 `change_tracker.dart`를 없앴다. 패치 P10의 `lastEditBatch`를 `changesFromBatch`로 바꿔 한 사용자 편집당 `doc.change` 한 번과 `Highlighter.edit` 한 번으로 보낸다(Task 3, 4). 계획 6은 같은 타입을 여러 커서로 넓힌다.
7. **접힘 변환(6-4):** `docLineOf`/`displayLineOf`를 P10 컨트롤러에 두고 `EditorDocument`가 위임한다. 강조·거터·`lineBackground`·`revealLine`은 문서 줄로 받는다(Task 3, 5, 6).
8. **단축키(6-5):** P11이 상류 ⌘D 줄 삭제를 ⌘⇧K로 옮기고 ⌥⇧↓/⌥⇧↑ 줄 복제를 더한다. Task 1 키 표는 계약 행과 제안 행을 나눠 제안 행만 승인받는다.
9. **`BlameLine`·`FileCommit`(4-7):** 개요 계약 2 모양을 그대로 쓰고 가정 문구를 없앴다. `git.show`가 없을 때는 `not_found`다(Task 12).
10. **디자인 체크포인트(4-8):** Task 1을 그대로 사용자 승인 체크포인트로 둔다. 계획 5·6·7은 Task 1이 합쳐진 뒤 시작한다.
11. **다른 계획에 내는 이름(5-12, 7-2):** 위 "다른 계획에 내는 이름" 표로 확정했다.

이 계획이 개요에 없어 정했고 계획 1과 맞춰 확정한 것:

- 지워진 파일을 충돌 화면에서 "내 버전으로 저장"하면 `doc.save { base_hash: None }`을 보낸다. 삭제 `disk` 이벤트로 버퍼의 `disk_hash`가 `None`이 되므로, 계획 1 Task 7("디스크 파일이 지워진 상태의 `base_hash: None` 저장은 버퍼 `disk_hash`도 `None`일 때만 된다")대로 데몬이 파일을 다시 만든다.
- `BlameLine.line`은 0-based다(계획 1 Task 1 `BlameLine`).
- 앱이 만든 편집은 컨트롤러 `applyLocalEdits` 하나로 넣는다(P10). 계획 5의 LSP 편집 적용과 계획 6의 여러 커서 확장이 같은 입구를 쓴다.
- `EditorDocument`의 `autoLease`(기본 `true`)는 이 계획이 둔다. 계획 7은 `false`로 쓰기만 한다.
