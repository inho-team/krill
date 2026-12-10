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

표시 주석은 현재 106개다. 사본 루트에서 `grep -rc "KRILL(multi-cursor)" lib/src | grep -v ':0'`으로 확인한다.
