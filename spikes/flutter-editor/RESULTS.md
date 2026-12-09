# Flutter 코드 에디터(re_editor) spike 결과

2026-12-09 · 기준 `main` `6938352` · MacBook Pro Apple M3 Pro, RAM 36 GiB, macOS 27.2.1, Xcode 27.2, Flutter stable 3.50.1 / Dart 3.14.0, 디스플레이 120 Hz.

`re_editor` 0.10.0(2026-07-01 배포, MIT)과 `re_highlight` 0.0.3(MIT)을 정확한 버전으로 고정했다. 전이 의존성 `isolate_manager`는 4.3.1이다. 모든 수치는 `--profile` 빌드에서 얻었다. 앱은 `open -g`로 띄워 포커스를 가져가지 않았고, 창은 1280×800, Menlo 13px(행 높이 18.2px), 줄 바꿈 없음, Rust 구문 강조(`langRust`, atom-one-dark)를 켰다. 측정 방법과 재현 명령은 [README](README.md#측정-재현)에 있다. [re_editor 0.10.0](https://pub.dev/packages/re_editor/versions/0.10.0) · [re_highlight 0.0.3](https://pub.dev/packages/re_highlight/versions/0.0.3) · [저장소](https://github.com/reqable/re-editor)

측정 중 창은 다른 앱 뒤에 있었다(`NSWindow.occlusionState`에 visible 없음). 그래도 vsync 콜백은 8.33 ms 간격으로 돌았고 `FrameTiming`의 raster 시간도 기록됐다. 앞에 보이는 창에서는 합성 비용이 더 들 수 있다 (추정).

## 1. 큰 파일 성능

픽스처는 시드를 고정해 만든 10,000줄 Rust 형태 파일(351,293바이트, 한글 주석 포함)과 저장소의 `crates/krill-daemon/tests/rpc.rs`(1,289줄)다. 파일마다 앱을 새로 세 번 띄워 각각 쟀다.

- **열기:** 파일 읽기 직전부터 잰다. "UI 완료"는 첫 프레임의 `endOfFrame`, "첫 프레임 표시"는 그 프레임의 `FrameTiming` raster 종료 시각이다. "강조 표시"는 `spanBuilder`가 처음으로 강조된 줄을 받은 시각이다.
- **스크롤:** 2초 동안 매 프레임 `verticalScroller.jumpTo(+40px)`로 내렸다(끝에서 방향 전환). 약 2,400 px/s다.
- **입력:** 5,000번째 줄 가운데에 커서를 두고 `controller.replaceSelection`으로 200자를 한 글자씩 넣었다. 글자마다 호출부터 `endOfFrame`까지 시간을 쟀다.

| 파일 | UI 완료 (ms) | 첫 프레임 표시 (ms) | 첫 프레임 build / raster (ms) | 강조 표시 (ms) |
| --- | --- | --- | --- | --- |
| 10k | 22.6 / 23.0 / 21.1 | **38.0** / 38.5 / 37.2 | 6.9 / 15.5 | 1,307 / 1,531 / 1,256 |
| rpc.rs | 8.5 / 8.6 / 7.2 | **22.3** / 25.2 / 19.9 | 5.5 / 13.9 | 92 / 59 / 57 |

첫 프레임 build와 raster는 첫 실행 값이다. 10k 파일에서 `CodeLines.fromText`까지 15.0–16.8 ms가 걸렸다. 구문 강조는 백그라운드 isolate에서 문서 전체를 다시 계산하므로, 강조 전 약 1.3초 동안 10k 파일은 단색으로 보인다.

| 2초 스크롤, 3회 | build p95 / 최대 (ms) | raster p95 / 최대 (ms) | 16.7 ms 초과 (build·raster·전체 구간) | vsync 간격 최대 (ms) |
| --- | --- | --- | --- | --- |
| 10k | 3.6–3.8 / 5.9–6.1 | 2.4–2.6 / 13.9–16.0 | 0 · 0 · 1–2 / 240 | 16.67 |
| rpc.rs | 3.4–4.2 / 4.8–5.6 | 2.3–2.6 / 14.7–18.1 | 0 · 0–1 · 1–2 / 240 | 16.67 |
| diff 10k 두 개 (§4e) | 4.4 / 5.2 | 2.5 / 3.1 | 0 · 0 · 0 / 241 | 8.33 |

"전체 구간"은 `FrameTiming.totalSpan`(vsync 대기 포함)이다. 120 Hz 기준 예산 8.33 ms로 보면 build·raster p95는 모두 그 안에 있고, 스크롤 시작 직후 raster 한두 프레임만 13–18 ms였다.

| 입력 200자, 3회 | 입력→프레임 p50 / p95 / 최대 (ms) | build p95 / 최대 (ms) | raster p95 / 최대 (ms) | 전체 구간 16.7 ms 초과 |
| --- | --- | --- | --- | --- |
| 10k | 8.3 / 9.0–9.1 / 12.3–16.7 | 2.6–3.6 / 6.3–20.0 | 4.0–4.4 / 11.8–12.8 | 1–3 / 약 300 |
| rpc.rs | 8.3 / 8.6–8.8 / 10.1–15.4 | 1.4–1.7 / 4.8–6.5 | 0.7–0.8 / 11.1–12.8 | 0–1 / 약 395 |

입력 자체는 다음 vsync(8.33 ms) 안에 화면에 반영됐다. 문제는 구문 강조다. `re_editor`는 문서가 바뀔 때마다 문서 전체를 isolate로 보내 다시 강조하고, 작업 큐에 상한이나 병합이 없다(`_code_highlight.dart`의 `_onCodesChanged` → `_tasker.run`, `isolate_manager`의 FIFO 큐, `_isolate.dart`의 `concurrent: 1`).

| 파일 | 문서 전체 강조 1회, AOT isolate (ms) | 200자 입력 후 강조 결과 도착 | 마지막 도착 |
| --- | --- | --- | --- |
| 10k | 1,595–2,085 | 58–67회 | 90초 관찰 한도(89.1–89.5 s)까지 계속 도착, 따라잡지 못함 |
| rpc.rs | 36–79 | 162–164회 | 입력 종료 후 6.6–9.3 s |

200자 입력이 강조 작업 약 200개를 쌓으므로, 10k 파일에서는 수 분 동안 CPU 코어 하나를 쓰며 오래된 강조를 차례로 적용한다. 그동안 편집한 줄의 색은 옛 결과를 텍스트 차이로 맞춘 근사치다. 유휴 1초 동안 같은 줄의 다시 그리기는 0회였으므로, 입력 뒤의 다시 그리기는 강조 결과 도착으로 보았다. 큐 병합(마지막 작업만 실행)과 화면 근처 줄만 강조하기가 필요하다. 같은 증상이 저장소 이슈에도 있다. [#2 slow highlight performance](https://github.com/reqable/re-editor/issues/2) · [#126 50,000줄 SQL 편집 시 멈춤](https://github.com/reqable/re-editor/issues/126) · [#102 큰 HTML](https://github.com/reqable/re-editor/issues/102)

## 2. 메모리

`proc_pid_rusage(RUSAGE_INFO_V0)`의 `phys_footprint`를 상태마다 앱을 새로 띄워 1.5초 안정화 후 0.4초 간격으로 세 번 읽은 중앙값이다. 에디터가 있는 상태는 첫 강조가 끝난 뒤 쟀다. 빈 창은 같은 profile 바이너리에서 에디터를 만들지 않은 상태다. 강조 isolate는 같은 프로세스 안에 있어 포함된다.

| 상태 | 앱 footprint (MiB) | 빈 창 대비 (MiB) |
| --- | ---: | ---: |
| 빈 Flutter 창 | 74.3 | 0 |
| 에디터 1개 · rpc.rs | 115.1 | +40.8 |
| 에디터 1개 · 10k | 130.4 | +56.1 |
| 나란히 diff 2개 · 10k (각 10,238행) | 152.8 | +78.5 |

성능 측정 실행에서 연 직후 값은 10k 129.8 / 134.9 / 135.5, rpc.rs 115.8 / 116.0 / 115.9, diff 151.2 MiB로 같은 범위였다. 앞선 터미널 spike의 WebView 추가분(80–270 MiB)과 비교하면, 10k 파일 diff 하나가 WebView 하나의 최소 추가분과 비슷하다. 터미널과 같은 프로세스에서 잰 값이 아니므로 350 MB 예산 판정에는 터미널 10개와 함께 실측해야 한다. 터미널 spike 결과는 `origin/dev-inho/krill-spike-flutter` 브랜치의 `spikes/flutter-desktop/RESULTS.md`에 있다.

## 3. 한글 입력(모의)

실제 입력기는 쓰지 않았다. 에디터가 붙인 `TextInputClient`에 macOS 엔진과 같은 규칙으로 만든 델타를 보냈다. 엔진의 `setMarkedText`는 조합 범위를 새 표시 문자열로 바꾸는 델타를, `insertText`는 조합 범위를 확정 문자열로 바꾸고 조합을 끝내는 델타를, `unmarkText`는 텍스트 변화 없는 델타를 보낸다. `MacImeSimulator`는 이를 `text_input_model.cc`의 `BeginComposing`·`UpdateComposingText`·`AddText`·`CommitComposing`과 같은 순서로 재현한다. 위젯 테스트(`test/ime_test.dart`, macOS 대상)와 profile 앱의 `ime` 시나리오에서 같은 결과를 얻었다. [FlutterTextInputPlugin.mm](https://github.com/flutter/flutter/blob/ae9b586f34/engine/src/flutter/shell/platform/darwin/macos/framework/Source/FlutterTextInputPlugin.mm) · [text_input_model.cc](https://github.com/flutter/flutter/blob/ae9b586f34/engine/src/flutter/shell/platform/common/text_input_model.cc)

| 단계 | 줄 내용(앱, 2번 줄 끝에서 시작) | 조합 범위 | 결과 |
| --- | --- | --- | --- |
| `setMarkedText` ㅎ → 하 → 한 | `…; ㅎ` → `…; 하` → `…; 한` | [28, 29] | 제자리 표시 |
| `insertText(한)` | `…; 한` | 없음 | 한 번만 확정 |
| `한글 입력 테스트` 연속(28회 호출) | `…; 한 한글 입력 테스트 ` | 없음 | 음절 누락·자모 분리 없음 |
| `가` → `ㄱ` → 빈 문자열 | `…테스트 가` → `…테스트 ㄱ` → `…테스트 ` | [40, 41] → [40, 40] | 자모 남지 않음 |
| ABC로 `a`, `b`, `c` | `…테스트 abc` | 없음 | 첫 글자부터 정상 |

연속 문장의 중간 상태는 `한ㄱ → 한그 → 한글`, `텟 → 테 + 스`처럼 받침이 다음 음절로 넘어가는 경우도 포함했다. 단계별 원본은 `.build/ime-steps.json`(위젯 테스트)과 `.build/results-*.json`(앱)에 남는다. 위젯 테스트는 다음도 확인했다.

- 조합 중 하드웨어 Backspace를 프레임워크에 보내면 `re_editor` 단축키가 처리하지 않았다(`sendKeyEvent` 반환 false). 조합 중에는 `_CompoDoNothingCallbackAction.consumesKey`가 false를 돌려준다. macOS 엔진은 프레임워크가 처리하지 않은 키만 입력기로 넘기므로(`FlutterKeyboardManager.mm`), 실제 입력기도 Backspace를 받을 수 있다. [FlutterKeyboardManager.mm](https://github.com/flutter/flutter/blob/ae9b586f34/engine/src/flutter/shell/platform/darwin/macos/framework/Source/FlutterKeyboardManager.mm)
- 문자열 리터럴 `let s = "";` 안에서 조합해도 `let s = "한글";`이 됐다.

**조합 표시:** 조합 중 글자는 제자리에 그려지지만 `re_editor`는 조합 범위에 밑줄을 긋지 않는다. 테스트에서 조합 중 `TextSpan`에 장식이 없음을 확인했다. 이 spike의 `spanBuilder`가 조합 범위에 밑줄을 얹으면 표시된다(굵기를 키워야 잘 보인다). [밑줄 없음](screenshots/ime-composing-raw.png) · [spike 밑줄](screenshots/ime-composing-underline.png) · [최종 줄](screenshots/ime-final.png)

**모의의 한계:** 입력기 후보 창 위치(`setComposingRect`, `setCaretRect`), 조합 중 방향키·Enter·Cmd 단축키, 한자 변환, 클릭으로 인한 조합 중단은 실제 입력기에서만 확인할 수 있다. `re_editor`는 현재 줄만 입력기에 보낸다(`_code_input.dart`의 `_buildTextEditingValue`). [수동 확인 절차](README.md#실제-한글-입력-수동-확인)

## 4. LSP UI 구성 요소

모두 코드로 구현해 스크린샷과 자동 검사로 확인했다.

### a. 자동 완성 팝업

`CodeAutocomplete`와 `DefaultCodeAutocompletePromptsBuilder`에 고정 목록 6개를 넣고, 모의 입력기로 `pr`을 쳤다. 오른쪽 끝(캐럿 x=1,233/1,280)에서는 팝업이 왼쪽으로 밀려 창 안에 들어왔고, 아래쪽 끝(캐럿 y=761/768)에서는 캐럿 위로 뒤집혀 창 안에 들어왔다. [오른쪽 끝](screenshots/ui-complete-right.png) · [아래쪽 끝](screenshots/ui-complete-bottom.png)

LSP에 바로 쓰기에는 제약이 있다. `CodeAutocompletePromptsBuilder.build`는 동기 함수라 비동기 `textDocument/completion` 결과를 기다릴 수 없다. 팝업은 사용자 입력 50 ms 뒤에만 뜨고(`_code_editable.dart`의 `_onCodeUserInputChanged`), Ctrl-Space 같은 수동 호출 API가 없다. 화면 크기 판정은 에디터가 아니라 `MediaQuery` 전체 크기 기준이다. 캐럿 좌표(§4c와 같은 방법)로 자체 팝업을 띄우는 편이 낫다.

### b. 진단 범위 장식

공개 API인 `CodeLineEditingController(spanBuilder:)`로 줄마다 `TextSpan`을 받아, 구문 강조 스팬을 임의 문자 경계에서 다시 잘라 물결 밑줄을 얹었다(`applyRangeStyles`). 토큰 경계가 아닌 범위(57번 줄 6–19열, 공백과 `let mut d`에 걸침)에도 파란 물결 밑줄이 그어졌고, 밑줄 아래 토큰의 구문 색은 유지됐다. 오류(빨강)·경고(노랑)도 같은 방식이다. [진단·거터 스크린샷](screenshots/ui-diagnostics-gutter.png) · [호버 스크린샷의 57·66·87번 줄](screenshots/ui-hover.png)

빠진 API는 다음과 같다. 장식은 한 줄 단위라 여러 줄 범위는 호출부가 줄별로 나눠야 한다. 진단만 바뀌고 텍스트가 그대로면 `forceRepaint()`를 불러야 한다. 장식 데이터는 앱이 줄 번호로 들고 있으므로 편집 시 줄 이동을 직접 따라가야 한다. 문단 캐시가 줄 스팬 단위이므로 큰 비용은 아니다 (추정).

### c. 호버

`CodeEditor`는 포인터 위치를 텍스트 위치로 바꾸는 공개 API가 없다(`_CodeFieldRender.calculateTextPosition`은 비공개). 대신 `indicatorBuilder`가 받는 `CodeIndicatorValueNotifier`에서 보이는 줄의 `CodeLineRenderParagraph`(뷰포트 기준 offset, `getPosition`, `getRangeRects`)를 얻어 같은 계산을 했다. 앱 안에서 합성한 마우스 호버(포인터 149.4, 49.9)가 56번 줄 11열 `new`로 풀렸고, 팝업이 그 단어 사각형 바로 아래에 붙었다. 위젯 테스트도 `item_7`의 `t` 위 포인터를 7번 줄 4–5열, 단어 `item_7`로 풀었다. [호버 스크린샷](screenshots/ui-hover.png)

거터 너비를 고정값으로 알아야 하는 우회라서, 비공개 메서드를 공개하는 작은 포크나 업스트림 PR이 필요하다.

### d. 거터

`indicatorBuilder`에 줄 번호와 표시 열을 직접 그렸다. git 추가(초록)·수정(파랑)·삭제(빨간 삼각형)와 중단점(빨간 원)이 줄 위치를 따라 스크롤된다. 표시 열 클릭으로 중단점 토글도 된다(앱: 56번 줄 false → true, 위젯 테스트 통과). [스크린샷](screenshots/ui-diagnostics-gutter.png)

두 가지를 고쳐야 했다. `DefaultCodeLineNumber`는 tight 너비 제약을 무시하고 자기 숫자 너비로 크기를 정한다(debug에서 "does not meet its constraints"). `Align`으로 느슨한 제약을 줘 우회했다. 또 `re_editor`의 선택 제스처 감지기가 거터까지 감싸 탭 경쟁에서 이기므로, `GestureDetector` 대신 원시 `Listener`를 써야 클릭이 들어온다.

### e. diff 줄 배경과 동기 스크롤

줄 배경 API는 없다. 에디터 배경을 투명하게 두고 뒤에 `CustomPaint`를 깔아, §4c와 같은 문단 목록으로 줄마다 전체 너비 배경을 칠했다. 삭제(빨강)·추가(초록)·수정(파랑)·빈 맞춤 줄(회색)이 나오고, 오른쪽 줄 번호는 `customLineIndex2Text`로 원래 번호를, 맞춤 줄은 빈칸을 표시했다. [diff 스크린샷](screenshots/diff-side-by-side.png)

두 `CodeScrollController`의 세로·가로 `ScrollController`를 서로 `jumpTo`로 묶었다. 왼쪽을 12,000 / 60,000 / 150,000 px로 옮기면 오른쪽 offset이 같았고, 첫 행 번호(666 / 3333 / 8333)와 첫 행 y 위치도 일치했다. 2초 스크롤 동안 두 에디터의 offset 차이는 0이었다(프레임 수치는 §1 표).

맞춤용 빈 줄은 실제 문서 줄이라 선택·복사·편집에 섞인다. 읽기 전용 왼쪽은 괜찮지만 편집 가능한 오른쪽에서는 저장할 때 빼야 하고, 커서가 들어가지 않게 막을 수 없다. 높이만 있는 가상 줄 개념이 없다.

## 5. 다중 커서·다중 선택

지원하지 않는다. 선택 모델이 `CodeLineSelection` 하나(base·extent)이고 컨트롤러의 `selection` getter·setter도 하나다(`code_line.dart`의 `CodeLineSelection`, `set selection`). 그리기도 선택 하나만 받는다(`_code_field.dart` 212행 `_CodeFieldSelectionPainter(selectionColor, _selection)`). 여러 범위를 칠하는 코드는 찾기 결과용 `highlightSelections`(`_CodeFieldHighlightPainter`)뿐이다. 편집 연산 약 2,500행(`_code_line.dart`의 `_CodeLineEditingControllerImpl`)과 입력기 연결(`_buildTextEditingValue`, 현재 줄 하나만 전송)이 모두 단일 선택을 전제한다.

다중 커서를 넣으려면 선택 모델을 목록으로 바꾸고, 삽입·삭제·들여쓰기·되돌리기 기록을 모든 커서에 적용하며 offset을 서로 보정하고, 커서·선택을 여러 개 그리고, Alt-클릭·Cmd-D 같은 단축키를 더해야 한다. 포크 후 핵심 편집 코드를 다시 쓰는 일이라 L(수 주)로 본다 (추정). 저장소에 다중 커서 요청 이슈는 검색되지 않았다.

## 6. 유지 관리 신호

2026-12-09 GitHub API 기준이다.

- 최신 pub.dev 배포는 0.10.0(2026-07-01)이고, 0.8.0(2025-09-25) → 0.9.0(2026-06-02) → 0.10.0으로 배포 간격이 1–9개월이었다. [버전 목록](https://pub.dev/packages/re_editor/versions)
- 0.10.0 이후 미배포 커밋이 16개 있다. 마지막 커밋은 2026-11-27(외부 기여자의 floating cursor 타이머 dispose 수정 PR #119 병합)이다. 최근 커밋은 2026-07 11개, 08 9개, 10 1개, 11 1개다. [커밋](https://github.com/reqable/re-editor/commits/main)
- 별 761개, 열린 이슈 34개, MIT, 보관되지 않음. GitHub 릴리스·태그는 v0.6.0에서 멈춰 pub.dev 배포와 맞지 않는다. [저장소](https://github.com/reqable/re-editor)
- 성능 관련 열린 이슈: [#2 slow highlight performance](https://github.com/reqable/re-editor/issues/2)(2024-02), [#14 endless loop, UI frozen](https://github.com/reqable/re-editor/issues/14), [#102 큰 HTML](https://github.com/reqable/re-editor/issues/102), [#126 50,000줄 SQL에서 멈춤](https://github.com/reqable/re-editor/issues/126)(2026-09). IME 관련 열린 이슈는 모바일 중심이다: [#117 모바일 문서 단위 IME 탐색](https://github.com/reqable/re-editor/issues/117), [#28 안드로이드 전체 선택](https://github.com/reqable/re-editor/issues/28). 한국어·일본어 조합 이슈는 검색되지 않았다.
- `re_editor`는 지원 중단 예정인 `package:flutter/material.dart`를 쓴다(`lib/src/re_editor.dart`). Flutter 3.50 템플릿은 `package:material_ui`를 쓰며, 둘은 별도 라이브러리라 앱이 `material_ui`의 `Theme`을 쓰면 `re_editor`의 `Theme.of`가 그 값을 보지 못한다. 이 spike는 앱도 `flutter/material.dart`로 맞췄다.
- 위젯 테스트 기본 플랫폼(Android)에서는 모바일 경로가 켜진다. `kIsAndroid`가 처음 읽힐 때 값이 고정되는 전역 `final`이라(`_consts.dart`), 테스트는 처음부터 macOS 대상으로 돌려야 한다.

## 채택 판단

**조건부 진행(go-with-conditions).** 네이티브 Flutter 경로를 유지하되, `re_editor`를 고정 버전으로 포크해 아래 막힘 항목을 먼저 고치는 것을 조건으로 둔다. 막힘 항목은 모두 패키지 안 몇 파일에 국한되고, 막히지 않는 항목은 공개 API나 우회로 이번에 동작을 확인했다. 실제 한글 입력 수동 확인에서 조합이 깨지면 판단을 다시 한다.

근거 수치는 다음과 같다. 10k줄 파일의 첫 프레임은 38 ms에 표시됐고, 스크롤과 입력의 build·raster p95가 모두 120 Hz 예산(8.33 ms) 안에 있었다. 에디터 추가 메모리는 10k 파일 1개 +56 MiB, 10k diff 2개 +79 MiB로, WebView 하나의 추가분(80–270 MiB)보다 작거나 비슷했다. 모의 한글 조합 5개 시나리오는 모두 통과했다. 반면 구문 강조는 10k 파일에서 편집마다 1.6–2.1초짜리 전체 재강조를 큐에 쌓아, 200자 입력 뒤 90초가 지나도 따라잡지 못했다.

| 공백 | 노력 | 막힘 | 내용 |
| --- | --- | --- | --- |
| 구문 강조 큐 병합·지연 | S | 예 | 최신 작업만 남기고 디바운스한다. 큰 파일 편집 시 CPU와 강조 지연을 막는 최소 조건이다. |
| 증분·화면 근처 강조 또는 LSP semantic tokens | M | 아니오(큰 파일만) | 10k에서 강조 1회 1.6–2.1초. 데몬 쪽 tree-sitter나 LSP 토큰으로 대체할지 설계에서 정한다. |
| 실제 한글 입력 확인 | S | 예 | README의 11개 항목. 후보 창 위치, 조합 중 단축키, 클릭 중단은 모의 밖이다. |
| 조합 밑줄 | S | 아니오 | `spanBuilder`로 해결 확인. 기본 동작으로 넣는다. |
| 위치↔좌표 공개 API | S | 아니오 | `calculateTextPosition`·캐럿 좌표 공개. 지금은 거터 고정 너비 우회. |
| LSP 자동 완성 | M | 아니오 | 동기 프롬프트 빌더·수동 호출 없음. 자체 오버레이와 비동기 요청·취소를 만든다. |
| 진단 장식 | S | 아니오 | `spanBuilder`로 동작. 편집 시 범위 이동과 여러 줄 범위 분할만 앱 몫이다. |
| 거터 | S | 아니오 | 동작. `DefaultCodeLineNumber` 제약 버그와 탭 경쟁 우회가 필요했다. |
| diff 가상 줄 | M | 아니오(리뷰 중심이면) | 맞춤 줄이 실제 텍스트다. 편집 가능한 diff에는 높이만 차지하는 가상 줄이 필요하다. |
| 줄 배경 API | S | 아니오 | 뒤에 칠하는 우회로 동작. 포크에서 배경 painter 훅으로 정리한다. |
| 다중 커서·다중 선택 | L | 아니오 | 선택 모델 전체 교체. IntelliJ급 목표에서는 필요하지만 리뷰·수정 중심 1차 범위에서는 뺄 수 있다. |
| `material_ui` 이전 | S | 아니오 | 포크에서 import를 바꾼다. 앱 전체 이전 시점에 맞춘다. |
| 업스트림 유지 | — | 아니오 | 배포 간격 1–9개월, 미배포 커밋 16개. 포크 유지비를 전제로 한다. |

LSP 서버는 데몬 머신에서 돌리고 결과만 받는 구성이므로, 에디터 쪽 일은 위 UI 구성 요소와 문서 동기화(증분 변경 전송)에 한정된다 (추정). Windows와 모바일은 이번에 빌드하지 않았다. 모바일에서는 `re_editor`의 모바일 선택 경로와 소프트 키보드 IME를 따로 확인해야 한다.
