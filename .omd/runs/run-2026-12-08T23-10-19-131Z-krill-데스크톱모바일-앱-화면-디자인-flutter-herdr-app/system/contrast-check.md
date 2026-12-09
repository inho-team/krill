# contrast-check — graphite 파생 색 대비 (WCAG 2.x 상대 휘도)

계산: herdr-app `src/settings.rs` `resolve()`·`mix()`를 그대로 옮긴 스크립트로 파생 색을 만들고, 알파 색은 아래 면 위에 합성한 뒤 대비를 쟀다(2026-12-09, master).

| 전경 | 배경 | 대비 | 기준 | 결과 |
| --- | --- | --- | --- | --- |
| text.primary `#eeeeef` | chrome `#101114` | 16.28 | 4.5 | 통과 |
| text.primary | sheet `#17191d` | 15.18 | 4.5 | 통과 |
| text.terminal `#d2d4d9` | sheet | 11.87 | 4.5 | 통과 |
| text.muted `#98999b` | chrome | 6.62 | 4.5 | 통과 |
| text.muted | sheet | 6.17 | 4.5 | 통과 |
| text.muted | selected 합성 `#262629`(chrome 위) | 5.29 | 4.5 | 통과 |
| text.dim `#696a6d` | chrome | 3.49 | 4.5 | **글자 실패** → 장식 전용 규칙 |
| status.blocked `#f0705f` | chrome | 6.46 | 4.5 | 통과 |
| status.blocked | blocked-chip 합성 `#311f1f`(chrome 위) | 5.34 | 4.5 | 통과 |
| status.blocked | blocked-chip 합성 `#372627`(sheet 위) | 4.89 | 4.5 | 통과 |
| status.working `#e5c07b` | chrome | 10.93 | 3 | 통과 |
| status.done `#76a8ff` | chrome | 7.93 | 3 | 통과 |
| status.idle `#696a6d` | chrome | 3.49 | 3 | 통과(그래픽) |
| accent.foreground `#17191d` | accent `#96b2d7` | 8.08 | 4.5 | 통과 |
| focus.ring `#aeaeb0` | chrome | 높음(>8) | 3 | 통과 |

참고: herdr paper(라이트)는 chrome `#f1f1ee` 위에서 idle 2.1, done 4.11, working 4.3, blocked 배지 글자 3.62로 기준에 못 미친다. 그래서 이번 시스템은 다크만 정의한다.

## 추가 (와이어프레임 검토 후, 팝오버·raised 면)

| 전경 | 배경 | 대비 | 기준 | 결과 |
| --- | --- | --- | --- | --- |
| text.primary | popover `#25272b` | 12.9 | 4.5 | 통과 |
| text.muted | popover | 5.25 | 4.5 | 통과 |
| text.primary | raised `#2c2e31` | 11.74 | 4.5 | 통과 |
| text.muted | raised | 4.78 | 4.5 | 통과 |
| accent.base | popover | 6.87 | 4.5 | 통과 |

## 추가 (컴포넌트 단계: 입력 경계·오류·경고)

| 전경 | 배경 | 대비 | 기준 | 결과 |
| --- | --- | --- | --- | --- |
| border.input `#ffffff24`(합성) | sheet | 약 1.53 | 3 (비텍스트) | **실패** → 장식 구분선 전용 |
| border.control `#78797c` (sheet·fg 45% 혼합) | sheet / chrome / popover / raised | 4.04 / 4.34 / 3.44 / 3.13 | 3 | 통과 |
| feedback.error `#dc8c95` (graphite ANSI 1) | sheet / chrome / popover / raised | 6.9 / 7.4 / 5.86 / 5.34 | 4.5 | 통과 |
| feedback.warning `#d8be87` (graphite ANSI 3) | sheet / chrome / popover / raised | 9.75 / 10.46 / 8.29 / 7.54 | 4.5 | 통과 |

참고: feedback.error와 status.blocked는 서로 1.14:1로 비슷한 색이다. 그래서 오류는 항상 아이콘+문구, 응답 필요는 알약 배지로 모양을 나눈다.
