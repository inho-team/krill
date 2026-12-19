# B1c 모바일·외부 접속·폰 크기 터미널 실사용 점검 결과

- 날짜: 2026-12-19
- 계획: [2026-12-19-krill-b1c-mobile-remote.md](../superpowers/plans/2026-12-19-krill-b1c-mobile-remote.md)
- 브랜치: `b1c-mobile-remote`
- 설치본: `apps/desktop/dist/mac-arm64/krill.app`(281MB, adhoc 서명)을 맥북 `/Applications/krill.app`에 다시 설치

## 만든 것

- **외부 접속**: 켜면 krill 서버가 `127.0.0.1:47801`에 외부 전용 리스너를 열고, `tailscale serve --bg --https=47843`이 테일넷 안에 https로 내보낸다. 다른 serve 항목(443, 8443 등)은 건드리지 않는다. 끄면 47843 항목만 지운다.
- **기기 등록**: 맥 krill이 일회용 코드(8자, 5분, 0·1·O·I 없음)를 내고 QR로 `https://<맥>.ts.net:47843/pair?code=…`를 보여 준다. 폰이 코드와 이름을 보내면 서버가 `HttpOnly; Secure; SameSite=Strict` 기기 쿠키(32바이트, 서버에는 sha256만 저장)를 심는다. 틀린 코드 5번이면 살아 있는 코드를 모두 버린다. 해제하면 그 기기의 WebSocket을 4401로 닫는다.
- **폰 크기 터미널**: 등록한 기기가 터미널을 열면(화면 폭과 상관없이, 서버가 기기 쿠키로 판단) orca `terminal.resizeForClient`(`mobile-fit`)로 폰 크기에 맞춘다. 마지막 폰이 떠나면 설정한 분(기본 5분) 뒤 복원하고, "폰 크기 유지"를 켜면 복원하지 않는다. 데스크톱 칸에는 `Phone size 48×16` 띠와 `Restore` 버튼이 뜬다.
- **모바일 화면**(시안 5절): Spaces 탭 화면(도움 필요·진행 중 묶음, 기기 → 저장소 카드 → 워크트리 → 터미널·에이전트 세션, 떠 있는 하단 탭), 세션 화면(두 줄 머리, 탭 줄, `+` 새 탭 시트), 터미널 단축키 줄(`esc ctrl alt tab ↑ ↓ ⏎`, ctrl·alt는 다음 글자 한 번), 에이전트 모바일 변형(아바타 없음, 말풍선 r14 82%, 승인 버튼 h44).
- **데스크톱 설정**: 헤더 ⚙와 앱 메뉴 설정이 "폰 접속" 대화상자를 연다(켜기, Tailscale 상태·주소, 폰 추가 QR·코드·남은 시간, 등록 폰·해제, 폰 크기 유지·복원 분). 나머지 설정은 다음 묶음이다.

## 폰 연결 방법

1. 맥과 폰 모두 같은 Tailscale 테일넷에 로그인한다(맥은 Tailscale 앱이 `/usr/local/bin/tailscale` 등에 CLI를 둔다).
2. 맥 krill에서 헤더 ⚙ → `Allow phones over Tailscale`을 켠다. `Tailscale connected`와 주소가 보이면 준비된 것이다.
3. `Add phone`을 누르고 폰 카메라로 QR을 찍는다. 열린 등록 화면에서 이 폰 이름을 넣고 `Add this phone`을 누른다(코드는 5분 안에 한 번만 쓸 수 있다).
4. 이후에는 폰 Safari에서 같은 주소를 열면 바로 Spaces 화면이 나온다. 해제는 같은 대화상자의 폰 목록에서 한다.

## 폰 크기 적합성(Task 2)

`KRILL_CONFORMANCE_HOST=<기기> pnpm --filter @krill/orca-client conformance phone`

| 시험 | 맥북(1.4.310) | 맥미니(1.4.295) | 파일서버(1.4.295) |
| --- | --- | --- | --- |
| `mobile-fit`이 폰 크기로 바꾸고 `restore`가 되돌린다 | 통과 | 통과 | 통과 |
| 폰 크기 중 입력 | desktop client만 받음 | desktop client만 받음 | desktop client만 받음 |

- 세 기기 모두 폰 크기인 동안 `type: 'mobile'` 입력을 `runtime_error … mobile_input_floor_unavailable`로 거절하고, `type: 'desktop'` 입력은 받았다. B0 때와 반대다. 그래서 서버는 입력을 desktop으로 먼저 보내고, 거절되면 mobile로 한 번 더 보낸다(둘 다 실패하면 첫 오류를 올린다).
- orca는 복원 때 "폰이 붙기 직전 크기"로 돌아간다. krill은 폰이 붙을 때 그 크기를 이미 폰 크기로 알려 주므로, 복원 뒤에도 48열로 남는 문제가 e2e에서 나왔다. 데스크톱 칸이 `terminal.fit`(desktop)을 받으면 제 크기를 다시 알리게 고쳤다.

## e2e

`KRILL_E2E_HOST=<기기> [KRILL_E2E_AGENT=1] [KRILL_E2E_WINDOWS=1] pnpm --filter @krill/web e2e mobile`

실제 krill 서버의 외부 포트(47891)를 390×844 폰 화면으로 연다. tailscale은 가짜 실행기이고, 복원 지연의 1분은 2초로 줄였다(`phoneMinuteMs`).

| 시험 | 맥북 | 맥미니 | 파일서버(Windows) |
| --- | --- | --- | --- |
| `phone pairs with code` | 통과 | 통과 | 통과 |
| `phone opens scratch terminal at phone size`(`stty size` 70열 미만) | 통과 | 통과 | 통과 |
| `desktop restore button restores` | 통과 | 통과 | 통과 |
| `leaving restores after delay` | 통과 | 통과 | 통과 |
| `phone agent tab answers`(PONG) | 통과 | 통과 | 건너뜀(로그인 안 됨) |

기존 e2e도 다시 돌렸다: 맥북 터미널 5/5, 가짜 API 화면 4/4.

## 실제 Tailscale 확인(시뮬레이터 대용 포함)

- e2e 서버를 `KRILL_E2E_TAILSCALE=real`로 띄워 실제 `tailscale serve`(47843)를 켰다. 다른 serve 항목은 그대로였고, 서버를 끄자 47843 항목만 지워졌다.
- **iOS 시뮬레이터 Safari**로 `https://<맥>.ts.net:47843/pair?code=…`를 열어 등록 화면이 실제 https로 뜨는 것을 확인했다.
- 이 맥의 Xcode에는 Simulator 앱(GUI)이 없어 시뮬레이터 안에서 글자를 치거나 누를 수 없었다. 그래서 등록 뒤 단계는 **Playwright WebKit의 iPhone 15 에뮬레이션**으로 같은 실제 주소에서 확인했다: 등록 → Spaces → 시험 워크트리 새 터미널 → `stty size` `16 48` → 단축키 ctrl+c(새 프롬프트), ↑(이전 명령 불러옴).
- 이 확인에서 "등록 직후 안내 문구가 기본값 5분으로 보이는" 문제가 나와 고쳤다(등록 응답에도 폰 크기 설정을 담는다). 고친 뒤 `restores 1 min after you leave`를 확인했다.
- 실기 iPhone은 확인하지 않았다(메모리 규칙: 시뮬레이터·에뮬레이터로 대신).

## 시안 비교(5절, 390×844)

`pnpm --filter @krill/web e2e mobile-mock`(가짜 API, 등록한 폰처럼)

| 항목 | 시안 | krill |
| --- | --- | --- |
| 하단 탭 틀 | x 16, y 762–828 | x 16, y 762–828 |
| 뒤로 버튼 | 44×44, y 12 | 44×44, y 12 |
| 탭 줄 높이 | 44 | 44 |
| 단축키 줄 | padding 6/12 + 키 h44 + 경계선 1 | 높이 63, 화면 아래 끝 |
| 사용자 말풍선 반경 | 14 | 14px |
| 답변 아바타 | 없음 | 없음 |
| 터미널 첫 줄 | `Phone size · restores 5 min after you leave` | 같음(설정한 분) |

다른 점: 모바일 저장소 머리에 시안은 데몬 주소를 쓰지만 krill은 기기 이름을 저장소 위 라벨로 둔다(주소를 화면에 내지 않는다). 시안의 `+ New worktree`, Git 버튼, 검색 버튼은 이번 묶음 범위 밖이라 없다.

## 내린 판단

- 폰 크기 중 입력은 desktop client로 보낸다(세 기기 실측).
- 등록 코드 글자에서 0·1·O·I를 뺀다.
- 틀린 코드 5번이면 살아 있는 코드를 모두 버린다.
- Tailscale이 없어도 외부 리스너는 127.0.0.1에 연다(e2e가 쓴다).
- 기기 whoami와 등록 응답에 폰 크기 유지·복원 분을 담는다(안내 문구용).
- 앱 메뉴·헤더 설정은 폰 접속 대화상자를 연다. 등록한 기기의 넓은 화면에서는 "다음 묶음" 안내 그대로다(원격 설정 API는 로컬 창에만 있다).
- 폰 화면에서 분할 터미널 탭은 마지막 칸만 보인다.
- 모바일 설정 시트는 언어만 바꾼다(기기 쿠키에 설정 변경 권한을 주지 않는다).
- Teams·Tickets 하단 탭과 Browser 항목은 누르면 "다음 묶음" 안내.
- 폰 연결 방법은 이 문서에 둔다(저장소 최상위 README가 아직 없다).

## 최종 리뷰 뒤 고친 것

- attach가 기다리는 사이 detach·끊김이 오면 늦은 attach를 버린다(폰 크기로 고정되던 경우).
- 폰으로 붙인 터미널의 크기 변경은 Restore 뒤에도 데스크톱 viewport로 보내지 않는다.
- 등록한 기기는 가로 화면(>640)에서도 폰으로 붙는다.
- 해제한 기기의 소켓은 메시지를 받지 않고 1초 뒤 끊는다.
- 폰에서는 orca 기기를 더하거나 지울 수 없다(403).

## 남은 위험

- 실기 iPhone·Android 브라우저는 확인하지 않았다. 소프트 키보드가 터미널 높이를 줄일 때의 동작(폰 크기 다시 맞춤)은 e2e에 없다.
- 시뮬레이터 안 상호작용은 WebKit 에뮬레이션으로 대신했다. iOS Safari의 실제 키보드 입력(xterm 입력란)과 다를 수 있다.
- 폰이 붙기 전 데스크톱 화면이 하나도 없던 터미널은 복원 때 orca 기록 크기(폰 크기)로 남을 수 있다. 데스크톱 칸이 다시 붙으면 제 크기로 바로잡힌다.
- 파일서버는 Claude Code·Codex 로그인이 없어 폰 에이전트 시험을 건너뛰었다.
