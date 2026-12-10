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

여러 커서는 `_CodeLineEditingControllerImpl.value`의 묶음 기록과
`_CodeLineEditingCacheNode`의 선택 상태를 넓히면 된다.

갱신 절차는 새 커밋을 받고 P1–P13을 다시 적용한 뒤 이 사본의 테스트를 통과시키는 것이다.
