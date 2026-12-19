# B3 설정 전체 점검 결과

- 날짜: 2026-12-19
- 계획: [2026-12-19-krill-b3-settings.md](../superpowers/plans/2026-12-19-krill-b3-settings.md)
- 브랜치: `b3-settings`

## 만든 것

- **설정 대화상자**(시안 4.9절): 왼쪽 메뉴 220(General·Connected AI·Daemons · remote·Notifications), 최대 1040×760, z 45. 헤더 ⚙·⌘,는 General, 상태 표시줄 사용량 칩은 Connected AI, 플러그는 Daemons · remote를 연다.
  - General: 테마(Dark·Light·System), 강조색 4개, 언어, 터미널 글꼴(JetBrains Mono·D2Coding × 12·13·14), 폰 크기 세션 복원(로컬 화면만).
  - Connected AI: 기기별로 묶은 엔진 카드(요금제, 막대 2개와 리셋 문구), 사용량 체크박스 3개.
  - Daemons · remote: 기기 목록과 상태(`Running`, `Connected · 12ms`), `+ Connect remote computer`·`Show pairing QR`(로컬 화면만, 누르면 설정을 닫고 해당 대화상자를 연다).
  - Notifications: 체크박스 5개.
- **상태 표시줄**(4.0.6절): 사용량 칩(C·X·G, 80% 이상 빨강, 못 읽으면 `–`), 새로고침(`updated 1m ago`), caffeinate 토글(데스크톱 앱만, 기본 켜짐).
- **모바일 설정**(5.13절): 전체 화면. Connected AI 카드, 테마(Dark·Light), 언어, 원격 데몬 수, Needs-you 알림, 80% 알림.
- **외형 적용**: html에 `light` 클래스와 `--krill-accent`를 건다. 열린 터미널의 색·글꼴도 바로 바뀐다.
- **80% 알림**: 한 창이 80%를 넘으면 화면 알림을 한 번 띄운다(내려갔다 다시 넘으면 다시).
- **서버**: `GET/PATCH /api/v1/settings`(SQLite `krill.settings`, 옛 형식은 기본값과 합침), `GET /api/v1/hosts/:id/usage?refresh=1`, 기기 목록에 `latencyMs`. 폰도 설정·사용량을 쓴다.
- **orca 감싸기**: `orcaUsage`(`accounts.list`의 `rateLimits`만 읽는다). 계정 이메일·계정 id는 읽지도 싣지도 않는다. 모르는 `status` 값은 `accounts.list` 오류.
- **데스크톱**: Electron `powerSaveBlocker`(`prevent-app-suspension`)로 caffeinate, 상태는 userData `caffeinate.json`.

## 넣지 않은 것

| 시안 요소 | 이유 |
| --- | --- |
| 엔진 기본 모델 select, `Disconnect`, `+ Connect AI` | 계정을 바꾸는 orca RPC를 이번 묶음에서 쓰지 않는다. 카드 아래에 "로그인은 그 컴퓨터의 orca 앱에서" 안내 |
| `Members on this engine`, 모바일 `n members` | 팀 묶음에서 |
| 실행 중 서버 버튼·팝오버 | orca에 포트 RPC가 없다. 브라우저 탭 묶음에서 |
| 알림 5개, `handoff`, `stopAt50`의 실제 동작 | 저장만 한다. 웹 푸시·팀 묶음에서 적용(화면에 안내 문구) |

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` | 통과(protocol 9, orca-client 66, server 78, web 123, desktop 7) |
| 적합성 `usage` | 맥북·맥미니·파일서버 통과(읽기만, 결과에 `@` 없음) |
| mock e2e | 11 통과(설정 3 추가: 크기, Light가 열린 터미널 글자색까지, 칩→Connected AI, 플러그→Daemons, 모바일) |
| 실제 e2e `settings.spec` | 맥북·맥미니·파일서버 각 2 통과(칩·Connected AI 기기 묶음·Daemons, 새로고침 뒤 설정 유지) |
| 실제 e2e 전체(맥북) | 23 통과 |

## 실측으로 안 것

- `accounts.list`의 `status`는 `ok`·`unavailable`·`error` 세 값. 파일서버는 Claude가 API 키 과금이라 `unavailable`, Codex는 토큰이 낡아 `error`(401)였다. 화면은 카드에 `Not connected`와 오류 한 줄을 보인다.
- `session`(5시간) 창은 세 기기 모두 `null`이었다. 그래서 칩은 주간 값을 보인다(5시간 창이 오면 그 값).
- xterm 테마 글자색은 `.xterm-rows`에 실린다(배경은 바깥 `var(--bg)`).

## 시안 대조

Connected AI·General·모바일 설정을 1440×900·390×844로 캡처해 대조했다(캡처는 커밋하지 않음). 칩의 `%`가 버튼 간격 때문에 떨어져 보이던 것을 숫자와 묶어 고쳤다.

## 최종 리뷰 반영

| 지적 | 고친 내용 | 시험 |
| --- | --- | --- |
| System 테마에서 OS 밝기가 바뀌면 열린 터미널은 어두운 채로 남는다 | 설정 제공자가 실제 밝기(`light`)를 내고 터미널은 그 값으로 다시 칠한다 | e2e `system theme follows the OS into open terminals` |
| 설정 저장이 겹치면 늦은 응답·실패 되돌리기가 다른 저장을 지운다 | 마지막 요청의 응답만 반영하고, 실패하면 서버 값을 다시 읽는다 | `overlapping patches keep the latest server state` |
| 공급자 오류 문구에 이메일이 섞일 수 있다 | `parseUsage`가 오류 문구의 이메일을 `<email>`로 가린다 | `오류 문구 속 이메일은 가린다` |

다음 묶음으로 미룬 작은 지적: 기기 하나가 느리면 다른 기기 사용량도 늦게 뜬다, 수동 새로고침이 폴링과 겹치면 버려질 수 있다, 79.6%는 80%(빨강)로 보이지만 알림은 없다, 80% 알림이 앱을 켤 때마다 다시 뜨고 오류 모양이다, 끊긴 기기는 Connected AI에 카드가 없다, 폰에서 System 테마가 Dark로 보인다, 폰에 엔진 없음 안내가 없다.
