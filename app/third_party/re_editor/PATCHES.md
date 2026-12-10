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

갱신 절차는 새 커밋을 받고 P1–P11을 다시 적용한 뒤 이 사본의 테스트를 통과시키는 것이다.
