# re_editor 사본 패치

상류 [reqable/re-editor](https://github.com/reqable/re-editor)의
`7426377f685778e7e9711f71e3a3077d64e44a31`을 2026-12-10에 가져왔다.

| id | 파일 | 바꾼 것 | 이유 | 상류 PR 후보 |
| --- | --- | --- | --- | --- |
| P1 | pubspec.yaml, re_editor.dart, _code_paragraph.dart, _code_compute.dart, 찾기·접기·자동완성 | re_highlight와 isolate_manager 제거, spanBuilder로 강조, Flutter compute로 찾기·접기 계산 | tree-sitter 강조를 한 경로로 제공 | 아니요 |
| P2 | re_editor.dart, pubspec.yaml | material_ui 1.12.0 사용 | 앱 테마를 편집기와 공유 | 아니요 |
| P3 | _code_indicator.dart | 부모 너비 제약을 따르고 줄 번호를 오른쪽에 맞춤 | 고정 너비 거터에서 레이아웃 오류 방지 | 예 |
| P4 | code_editor.dart, _code_editable.dart | 선택 제스처 감지를 본문으로 옮김 | 거터 탭이 편집기 선택과 경합하는 문제 방지 | 예 |
| P5 | code_editor.dart, _code_editable.dart, _code_field.dart | 조합 중인 문자열에 2px 밑줄 | 한글 입력 확정 전 범위 표시 | 아니요 |
| P6 | code_editor.dart, _code_editable.dart, _code_field.dart, _code_paragraph.dart | 위치·캐럿·보이는 줄, 세로 스크롤러, 뷰별 spanBuilder 공개와 분할 포커스 연결 | 강조·거터·diff 연동과 화면 측정 | 예 |
| P7 | code_editor.dart, _code_editable.dart, _code_field.dart | 글자 뒤 전체 너비 줄 배경 | 변경한 줄 표시 | 아니요 |
| P8 | code_editor.dart, code_line_gaps.dart, _code_editable.dart, _code_field.dart | 가상 행과 선택 시 인접 줄 경계 | diff 양쪽 맞춤과 한 줄 삭제 표시 | 아니요 |
| P9 | code_line.dart, _code_line.dart | 탭 들여쓰기·내어쓰기 | .editorconfig 지원 | 아니요 |
| P10 | code_line.dart, _code_line.dart, code_text_edit.dart | UTF-16 편집 묶음, 접힘 위치 변환, 외부·로컬 편집 | 데몬과 편집 동기화 | 아니요 |
| P11 | code_shortcuts.dart, _code_shortcuts.dart, _code_line.dart | 줄 삭제를 ⌘⇧K로 이동, ⌥⇧↑/↓ 줄 복제 | 계약 단축키와 여러 커서 확장 | 아니요 |
| P12 | _code_input.dart | 입력 컨트롤러를 해제할 때 문서와 위젯 참조를 제거 | Flutter가 마지막 입력 연결을 보관할 때 닫힌 편집기와 문서가 메모리에 남는 문제 방지 | 예 |
| P13 | _code_editable.dart, _code_floating_cursor.dart | 키·포인터·편집 상태가 5초 동안 바뀌지 않으면 캐럿을 켜 둔 채 깜박임을 멈춤. 포인터 이동은 현재 깜박임을 유지하면서 유휴 시점만 늦춤 | 유휴 편집기에서 캐럿 때문에 계속 화면을 다시 그리는 문제 방지 | 예 |
| P14 | re_editor.dart, code_editor.dart, _code_field.dart, debug/_trace.dart, krill_editor_geometry_test.dart | Flutter 3.50 API로 색·키 처리 이관, 미사용 import와 추적 코드 제거 | 사본 단독 분석 경고 0건 | 예 |

## P-MC 여러 커서

고정 커밋은 상류 HEAD와 같은 `7426377`이다. 이 패치부터 상류 추적을 멈추고 상류 수정은 체리픽으로 가져온다. 새 로직은 `_code_multi_*.dart`, `code_multi_selection.dart`, `code_text_edit.dart`에 둔다. 상류 파일에는 연결 분기와 필드를 더하며 각 변경 지점 바로 앞에 `// KRILL(multi-cursor): <reason>`을 붙인다. 상류 파일에는 `dart format`을 실행하지 않는다.

재적용 순서는 계획 4의 P1–P13, 계획 5, 계획 6의 P14와 P-MC다. 계획 5의 편집 지능 변경은 앱에서 사본의 기존 API를 사용한다. `origin/main`의 `ad5aa28`을 병합할 때 사본에 별도로 재적용할 계획 5 변경은 없었다.

| 파일 | 변경 지점 | 이유 |
| --- | --- | --- |
| `re_editor.dart` | 선택 모델 part | 라이브러리 공개 API에 포함 |
| `code_line.dart` | 컨트롤러 API, 편집 값·복사·동등성 | 정렬된 선택 목록과 주 선택 노출 |
| `_code_line.dart` | 선택 목록 갱신, 기록, 위임자 | 텍스트와 실행 취소 기록을 유지하며 선택 변경 |
| `_code_line.dart`, `code_line.dart`, `re_editor.dart` | 문자 편집 분기, 엔진 part와 검증 훅, 원격·로컬 편집과 실행 취소 기록 | 변경과 역변경을 문서 줄 기준 묶음으로 기록하고 선택을 사상 |
| `code_text_edit.dart` | 순차 편집과 스냅샷의 선택 사상 | 로컬 편집과 원격 동기화 뒤 보조 선택 유지 |
| `_code_line.dart`, `code_line.dart`, `_code_shortcuts.dart` | 줄바꿈·들여쓰기·주석·이동·복제·삭제 | 여러 선택이 덮는 줄을 블록으로 묶어 한 번에 처리 |
| `_code_line.dart` | 복사·잘라내기·붙여넣기 | 문서 순서로 복사하고 클립보드 줄 수가 맞으면 커서별로 붙여넣기 |
| `_code_line.dart` | 방향·단어·줄 경계 이동과 선택 확장, 페이지 이동 | 선택마다 상류 이동을 계산하고 주 커서만 화면에 표시 |
| `re_editor.dart`, `_code_line.dart` | 입력 델타 분기, 조합 전 편집 값과 기록 | 주 커서의 조합은 임시 표시하고 확정 글만 여러 커서에 적용 |
| `re_editor.dart`, `_code_editable.dart`, `_code_field.dart` | 선택 목록 전달, 선택·캐럿 painter | 보이는 줄만 그리며 유휴 전환과 깜박임 위상 공유 |
| `re_editor.dart`, `code_line.dart`, `_code_line.dart`, `code_shortcuts.dart`, `_code_shortcuts.dart` | ⌘D·⌘⇧L·Esc와 Ctrl 대응 키 | 접힌 문서에서도 리터럴 일치를 찾아 읽기 전용 뷰에서 선택 |
| `re_editor.dart`, `_code_selection.dart` | Alt 탭과 세로 끌기, 자동 스크롤 | 문단의 픽셀 좌표에서 커서와 줄별 범위를 계산 |
| `_code_multi_edit.dart`, `_code_multi_occurrence.dart`, `code_lines.dart` | 줄 묶음 직접 순회, 일치 검색 인덱스, 접히지 않은 줄 변환 | 연속 입력과 전체 일치 선택의 복사 및 줄 변환 비용 감소 |
| `code_editor.dart`, `_code_field.dart`, `_code_paragraph.dart` | 대기 중인 편집과 강조 갱신을 함께 배치하고 문단 캐시 최대 256개와 장식 없는 네이티브 스타일 재사용 | 연속 입력 중 중복 배치와 스타일 생성 감소 |
| `_code_multi_edit.dart`, `_code_lines.dart`, `code_line.dart` | 접힘 없는 줄 묶음의 문서 줄 수 재사용, 편집 값 비교 순서 변경 | 편집 도중 줄 순회 감소 |
| `_code_paragraph.dart`, `_code_field.dart` | 같은 원문의 기본·강조 문단을 함께 캐시하고 가로 스크롤에 필요한 문단 너비를 한 번만 읽음 | 재강조·Backspace에서 배치와 너비 조회 감소 |
| `_code_multi_edit.dart`, `code_multi_selection.dart` | 줄 수를 유지하는 편집에서 바뀐 세그먼트만 한 번 복사하고 이미 정렬된 목록은 그대로 순회 | 입력·삭제에서 배열 복사와 정렬 감소 |

표시 주석은 `re_editor.dart` 6개, `_code_line.dart` 60개, `code_line.dart` 8개, `_code_editable.dart` 1개, `_code_field.dart` 17개, `_code_selection.dart` 8개, `_code_shortcuts.dart` 3개, `code_shortcuts.dart` 5개, `_code_paragraph.dart` 8개, `code_editor.dart` 1개, `code_lines.dart` 2개, `_code_lines.dart` 1개로 총 120개다. 사본 루트에서 `rg -c 'KRILL\(multi-cursor\)' lib/src`로 확인한다.

사본 시험은 `test/multi_cursor/`의 `selection_model_test.dart`, `edit_engine_test.dart`, `line_ops_test.dart`, `clipboard_test.dart`, `movement_test.dart`, `ime_multi_test.dart`, `render_test.dart`, `occurrence_test.dart`, `gesture_shortcut_test.dart`에 있다. 앱의 RPC·강조·읽기 전용 시험은 `app/test/editor/multi_cursor_document_test.dart`에 있다.

릴리스 브리지를 빌드한 뒤 `app`에서 프로필을 실행한다.

```sh
mkdir -p build
python3 tool/gen_fixture.py 10000 build/editor_multi_cursor_fixture.rs
flutter drive --profile -d macos --driver=test_driver/perf_driver.dart \
  --target=integration_test/editor_multi_cursor_perf_test.dart \
  --dart-define="KRILL_MULTI_CURSOR_FIXTURE=$PWD/build/editor_multi_cursor_fixture.rs" \
  --dart-define=INTEGRATION_TEST_SHOULD_REPORT_RESULTS_TO_NATIVE=false
```

측정 결과는 `app/build/editor_multi_cursor_perf.json`에 쓴다. 1만 줄 Rust 픽스처를 Menlo 13px, 1280×800, 줄 바꿈 없이 열고 tree-sitter 강조를 켠다. B의 밀집 100줄 가운데 주 커서를 창 안에 둔다. D의 undo와 redo는 A의 마지막 Backspace 직전과 직후 텍스트를 비교한다. 편집 기록이 조작당 한 건이므로 undo 한 번은 마지막 조작을 되돌린다.

Mac mini M1, macOS 26.5.2, Flutter 3.50.2에서 빌드를 마친 arm64 앱에 Profile 드라이버를 다시 연결했다. A와 B는 각각 250회 편집과 250프레임을 수집했다. 수치 단위는 ms다.

| 시나리오 | 연산 | Build p95 | Raster p95 | 판정 |
| --- | --- | --- | --- | --- |
| A 흩어진 100개 | p95 4.841 | 8.244 | 1.810 | 연산 기준 4 초과 |
| B 모인 100개 | p95 4.235 | 17.399 | 1.427 | 연산 기준 4, Build 기준 8.33 초과 |
| C 전체 일치 100개 | 선택 2.421, 입력 2.706 | | | 통과 |
| D 되돌리기·다시 실행 | undo 1.626, redo 0.574 | | | 통과 |

같은 빌드의 다른 실행에서는 A 연산 p95 4.908, B 연산 p95 2.178, B Build p95 14.595였다. 공유 호스트의 반복 측정 편차가 있었으며 A 연산과 B Build 기준은 해당 두 실행에서 모두 초과했다.

### main 병합 후 타임라인

A와 B에서 각각 마지막 입력 20회와 첫 Backspace 20회를 기록했다. 줄마다 위젯을 만드는 구조는 없고, 입력마다 편집기 본문 위젯 하나가 다시 빌드됐다. B에서 화면에 들어온 46줄은 모두 편집 대상이었다. 입력마다 46줄의 span 빌더와 문단을 조회했고, 46개 문단에 `ui.Paragraph.layout`이 실행됐다. Backspace에서는 캐시 적중에 따라 0–46개를 배치했다. span 빌더는 강조 캐시가 비어 있으면 원문 span을 돌려준다. B의 입력 한 번에서 span 빌더 호출 시간 합계 p95는 0.170 ms, 문단 배치 합계 p95는 6.061 ms, 문단 생성·조회·배치 합계 p95는 10.658 ms였다. A는 같은 46줄을 조회했고 입력마다 실제로 바뀐 한 줄만 배치했다.

A의 Stopwatch 구간 중 여러 커서 편집 엔진 p95가 입력 3.000 ms, Backspace 2.124 ms로 가장 컸다. B에서는 네이티브 강조 편집 호출 p95가 입력 1.779 ms, Backspace 0.877 ms로 가장 컸다. 강조 편집은 조작당 한 번이었다. 타임라인 수치에는 계측 비용이 포함된다.

### 수정 후 Profile 두 번

Mac mini M1의 같은 arm64 Profile 앱으로 각각 A·B 250회 편집과 250프레임을 기록했다. Xcode 프로젝트 조회가 멈춰 Flutter의 `profile_macos_bundle_flutter_assets`로 Dart 프레임워크를 다시 빌드하고 기존 macOS 러너와 병합 후 릴리스 브리지를 묶었다. 두 실행의 프레임워크와 브리지 해시가 같았다. 측정 중 컴파일러는 관측되지 않았고 Rust 통합 시험은 진행 중이었다. 값은 ms다.

| 실행 | A 연산 p95 | A Build p95 | A Raster p95 | B 연산 p95 | B Build p95 | B Raster p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 15.420 | 16.523 | 4.762 | 4.386 | 30.826 | 1.601 |
| 2 | 7.065 | 11.134 | 2.896 | 4.373 | 61.325 | 2.281 |

| 실행 | C 전체 일치 | C 입력 | D Undo | D Redo |
| --- | ---: | ---: | ---: | ---: |
| 1 | 11.513 | 3.153 | 1.205 | 1.380 |
| 2 | 2.594 | 7.662 | 3.894 | 1.225 |

두 번 모두 C에서 100개를 선택했다. A·B Raster와 C·D는 기준 이내였고, A·B 연산과 Build는 모두 초과했다. 이전 Profile보다 B Build가 높았으며 이번 두 실행의 B Build 자체도 약 두 배 차이 났다. 합격선은 그대로 유지했다.

추가 최적화 후보는 개행 없는 편집의 세그먼트 복사·선택 재정렬을 줄이는 A 경로, 줄 인덱스와 FFI 변환을 줄이는 B의 강조 경로, 고정 줄 높이 뷰에서 여러 문단을 묶어 글리프와 위치를 계산하는 B의 렌더링 경로다. 계측에서 확인한 해당 구간 p95는 각각 3.000 ms, 1.779 ms, 6.061 ms다. 예상 작업 목표는 각 경로에서 약 0.5–1 ms, 0.3–1 ms, 2–4 ms 절감이다. 공유 호스트의 실행 간 차이가 이보다 커서, 별도 시험 부하가 없는 재현 환경에서 각 변경의 효과를 확인해야 한다.

### 후속 최적화와 디버그 측정

줄바꿈을 끈 뷰에서는 같은 줄의 기본 문단과 강조 문단을 각각 재사용한다. 텍스트나 강조가 바뀌어 캐시에 없는 문단만 새로 배치하고, 가로 스크롤에 필요한 너비는 문단당 한 번 읽는다. 펼친 문서에서 줄 수를 유지하는 편집은 바뀐 세그먼트만 복사하고, 편집과 선택이 문서 순서에 있으면 정렬을 생략한다.

강조기는 LF와 CRLF를 보존하는 내림차순 편집에서 기존 줄 시작점에 바이트 차이를 누적한다. 같은 문자열을 쓰는 여러 단일 줄 편집은 UTF-16 범위와 공통 문자열을 묶어 FFI에 전달한다. 같은 문서 버전과 범위를 세 번 조회하는 회귀 시험에서 강조기에 전달한 조회는 3회에서 1회로 줄었다. 나머지 회귀 시험은 텍스트·선택·실행 취소 결과, 문단 배치·가로 스크롤 범위, UTF-16 강조 span과 Rust의 순차 편집 결과를 각각 비교한다.

MacBook에서 `flutter test`의 Stopwatch 중앙값을 마이크로초 단위로 기록했다. 문단 시험은 4회 워밍업 뒤 21회의 강조 갱신을 측정했다. 입력·삭제 시험은 1만 줄과 커서 100개로 20회 워밍업 뒤 61회를 쟀다. 네이티브 강조 시험은 디버그 Dart 테스트에서 릴리스 브리지의 동기 편집 호출을 쟀다.

| 측정 구간 | 변경 전 (µs) | 변경 후 (µs) |
| --- | ---: | ---: |
| 줄바꿈 없는 문단의 강조 갱신 | 823 | 437 |
| 흩어진 커서 100개 입력 / Backspace | 343 / 551 | 231 / 443 |
| 모인 커서 100개 네이티브 강조 삽입 / 삭제 | 195 / 189 | 48–72 / 42–70 |

### 후속 최적화 Profile 재측정

다른 빌드와 시험이 끝난 macOS 기기에서 동일한 커밋·Flutter SDK·릴리스 브리지로 두 번 실행한다. 이전 결과 JSON이 있으면 별도 이름으로 보관한다. 저장소 루트에서 아래 명령을 실행한다.

```sh
CARGO_BUILD_JOBS=4 cargo build --locked --release -p krill-bridge
export KRILL_BRIDGE_DYLIB="$PWD/target/release/libkrill_bridge.dylib"
cd app
flutter pub get && flutter gen-l10n
mkdir -p build
python3 tool/gen_fixture.py 10000 build/editor_multi_cursor_fixture.rs
for run in 1 2; do
  perf_exit_code=0
  flutter drive --profile -d macos --driver=test_driver/perf_driver.dart \
    --target=integration_test/editor_multi_cursor_perf_test.dart \
    --dart-define="KRILL_MULTI_CURSOR_FIXTURE=$PWD/build/editor_multi_cursor_fixture.rs" \
    --dart-define=INTEGRATION_TEST_SHOULD_REPORT_RESULTS_TO_NATIVE=false \
    > "build/editor_multi_cursor_perf_$run.log" 2>&1 || perf_exit_code=$?
  if test -f build/editor_multi_cursor_perf.json; then
    mv build/editor_multi_cursor_perf.json "build/editor_multi_cursor_perf_$run.json"
  fi
  printf 'Profile %s exit status: %s\n' "$run" "$perf_exit_code"
done
```

드라이버는 기준을 초과해도 수집한 JSON을 기록한다. JSON이 없다면 해당 로그에서 빌드·기동 오류를 확인한다. 두 실행별로 A·B의 연산 p95가 4 ms 이하인지, Build·Raster p95가 각각 8.33 ms 이하인지 확인한다. C에서 일치 100개를 선택했는지 확인하고 C의 선택·입력과 D의 Undo·Redo가 각각 16.7 ms 이하인지 확인한다. 기기·macOS·Flutter 버전과 커밋, 시나리오별 연산·프레임 수를 수치와 함께 기록한다.
