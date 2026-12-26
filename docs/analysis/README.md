# 분석 문서

[Orca 설정 하위 항목 조사표와 최신 이식 현황](orca-settings/README.md)을 함께 확인한다.

krill을 처음부터 다시 설계하기 전에 사용자 시안과 참고 저장소를 분석한 문서다(2026-12-18).

## 근거 규칙

- 참고 저장소는 `docs/references/`에 클론하고 커밋하지 않는다(`.gitignore`). 문서는 아래 고정 커밋 기준으로 `path:line`을 인용한다.
- 저장소에서 확인하지 못한 내용은 `(추정)`으로 표시한다.
- 문서에 `/Users/` 절대 경로를 쓰지 않는다. 홈은 `~`로 적는다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [01-design-mockup.md](01-design-mockup.md) | 사용자 시안 「krill ADE 레이아웃 개선」 29장 명세(토큰, 화면별 px·문구·상태, 미결정 질문) |
| [02-orca-architecture.md](02-orca-architecture.md) | orca 구조와 가져올 기능 10종(git, browser, bot, cli, orchestration, browser use, computer use, agent usage, cli update, caffeinate) |
| [03-orca-ux.md](03-orca-ux.md) | orca UI·UX(셸 구조, 상태 글리프, Chat cover, 팔레트, 리뷰 흐름, 모바일) |
| [04-herdr-core.md](04-herdr-core.md) | herdr·herdr-core(holder 분리, 프레임 프로토콜, leader 크기 모델, OSC 7501) |
| [05-herdr-app-design.md](05-herdr-app-design.md) | herdr-app 시각 디자인(토큰 계산식, 레이아웃 수치) |
| [06-t3code.md](06-t3code.md) | t3code(구조화 에이전트 프로토콜, TurnItem, Chat UI) |
| [07-ghostty.md](07-ghostty.md) | ghostty·libghostty-vt(데몬 화면 상태 엔진 후보) |
| [08-ego-lite.md](08-ego-lite.md) | ego-lite(에이전트 browser use 설계) |
| [09-desktop-stack-spike.md](09-desktop-stack-spike.md) | Tauri 2 대 Electron 실측(같은 시안 화면) |
| [10-b0-orca-connection.md](10-b0-orca-connection.md) | B0 orca 연결 검증 결과(맥북·맥미니 실측, 설계 5.1·5.3·6.4 확정) |
| [11-b1a-desktop-terminal.md](11-b1a-desktop-terminal.md) | B1a 데스크톱 터미널 실사용 점검(세 기기 적합성, 시안 비교, 메모리) |
| [12-b1b-agent-tab.md](12-b1b-agent-tab.md) | B1b 에이전트 탭 실사용 점검(적합성·e2e, 시안 비교, 승인 경로 미확인) |
| [13-b1c-mobile-remote.md](13-b1c-mobile-remote.md) | B1c 모바일·외부 접속·폰 크기 터미널 점검(세 기기 e2e, 실제 Tailscale, 폰 연결 방법) |
| [14-b2-git-files.md](14-b2-git-files.md) | B2 Git·Files 패널 점검(세 기기 적합성·e2e, orca에 없는 동작, 시안 대조) |
| [15-b3-settings.md](15-b3-settings.md) | B3 설정 전체 점검(사용량 적합성·세 기기 e2e, 넣지 않은 시안 요소) |
| [16-b4-teams.md](16-b4-teams.md) | B4 팀·Needs you 점검(팀원 세션 실제 e2e, 실측으로 고친 것) |
| [17-b5-pwa.md](17-b5-pwa.md) | B5 PWA 점검(서비스 워커 캐시 범위, 연결 안 됨 화면, 실제 Tailscale 에뮬레이션 확인) |
| [17-b6-tickets.md](17-b6-tickets.md) | B6 티켓·칸반 점검(팀원에게 시키기 실제 e2e, 넣지 않은 시안 요소) |
| [18-b7-workflows.md](18-b7-workflows.md) | B7 워크플로우 점검(편집기·실행기, 에이전트 단계 실제 e2e, 최종 리뷰 반영) |
| [19-b8-web-push.md](19-b8-web-push.md) | B8 웹 푸시 점검(VAPID·aes128gcm 직접 구현, Android 에뮬레이터 실수신, 알림기) |
| [20-b9-windows-desktop.md](20-b9-windows-desktop.md) | B9 Windows 데스크톱 점검(맥북 krill 원격 창, CI Windows 시험·설치본) |
| [21-c1-cli-tickets.md](21-c1-cli-tickets.md) | C1 krill 명령·스킬(티켓) 점검(Claude 실제 확인, Codex는 사용 한도로 미확인) |
| [22-b10-cloudflare.md](22-b10-cloudflare.md) | B10 Cloudflare 공개 점검(Access JWT로 막은 전용 포트, cloudflared, 설정 칸) |
| [23-c2-cli-lookup.md](23-c2-cli-lookup.md) | C2 krill 명령·스킬(기기·워크트리·세션 조회) 점검 |
| [24-d0-windows-daemon.md](24-d0-windows-daemon.md) | D0 Windows 터미널 데몬 시험(관문 결과, 서명·시작 방법 조건, 다른 ADE 조사) |
| [25-d1-daemon.md](25-d1-daemon.md) | D1 데몬 세션 엔진 점검(다시 붙기·기록, 파일서버 확인, 커서 질의 응답) |
| [26-browser-probe.md](26-browser-probe.md) | krill 브라우저 0단계 시험(숨은 페이지, 페이지 읽기, 로그인 일부, 쿠키 암호화) |
| [27-browser-tabs.md](27-browser-tabs.md) | krill 브라우저 1단계(내 탭, 격리 공간, 수명, 메모리) |
| [28-c3-cli-messages.md](28-c3-cli-messages.md) | C3 krill 명령·스킬(채팅 시작·메시지) 점검 |
| [29-browser-agent.md](29-browser-agent.md) | krill 브라우저 2단계(에이전트의 읽기와 조작) 결과: `krill browser`, Claude 두 세션 동시 확인, 한계 |
| [30-d2-daemon-link.md](30-d2-daemon-link.md) | D2 krill 데몬 원격 연결 점검(파일서버 실제 확인, 입력 지연, 함께 쓰기, 다시 붙기) |
| [31-emulator.md](31-emulator.md) | 시뮬레이터·에뮬레이터 칸 점검(실제 e2e, 로컬·원격 측정, 폰 자판, 실측으로 고친 것) |
| [32-c4-cli-terminals.md](32-c4-cli-terminals.md) | C4 krill 명령·스킬(터미널) 점검 |
| [33-browser-control.md](33-browser-control.md) | krill 브라우저 3단계(제어권과 로그인) 결과: 가져오기·돌려주기, 승인, 로그인 공유와 저장, 한계 |
| [34-d3-daemon-install.md](34-d3-daemon-install.md) | D3 krill 데몬 설치·자동 시작·업데이트 점검(터미널을 켠 채 업데이트, 되돌리기, 강제 종료, 제거) |
| [35-browser-phone.md](35-browser-phone.md) | krill 브라우저 4단계(폰과 Needs you) 결과: 화면 전송, 폰 조작, 알림, iOS 한글 입력, 한계 |
| [36-c5-cli-remote.md](36-c5-cli-remote.md) | C5 krill 명령·스킬(다른 기기) 점검 |
| [37-agent-status.md](37-agent-status.md) | 데몬 터미널의 에이전트 상태 신호 점검(ConPTY 통과, 실제 Claude Code·Codex) |
| [37-browser-teams.md](37-browser-teams.md) | krill 브라우저 5단계(팀원·티켓) 결과: 티켓에서 공간 열기, 돌려준 소식, 화면 요소 보내기, 한계 |
| [38-c7-cli-tasks.md](38-c7-cli-tasks.md) | C7 krill 명령·스킬(일 맡기기) 결과 |
| [39-c8-chat-visuals.md](39-c8-chat-visuals.md) | C8 채팅 시각화와 마크다운 결과 |
| [40-c10-cli-computer.md](40-c10-cli-computer.md) | C10 컴퓨터 제어(`krill computer`) 결과 |
| [38-s1-screen.md](38-s1-screen.md) | S1 macOS 화면 모듈(원격 데스크톱) 점검: 속도, 입력, 느린 망, 꺼진 모니터, 권한, 한계 |
| [39-remote-parity-r1.md](39-remote-parity-r1.md) | 원격 동등화 R1 점검: 태블릿 서랍 배치, 폰의 파일·Git 전체·분할, iOS 터미널 한글 입력, 한계 |
| [40-s2-screen.md](40-s2-screen.md) | S2 화면 탭(원격 데스크톱) 확인: 속도, 단축키, 한/영, 끊김과 복구, 폰과 함께 보기, 한계 |
| [41-cloudflare-real.md](41-cloudflare-real.md) | B10 Cloudflare 실계정 확인 결과와 MCP 없이 다시 하는 절차·철회 순서 |
| [41-remote-parity-r2.md](41-remote-parity-r2.md) | 원격 동등화 R2: 폰·태블릿의 기기·접속 관리, PIN과 Face ID·지문 잠금, 시뮬레이터 확인, 한계 |
| [42-d4-daemon-hardening.md](42-d4-daemon-hardening.md) | D4 krill 데몬 설치·업데이트 안정화(버전 앞뒤, launcher까지 바꾸는 다시 설치, 되돌리기) 파일서버 확인과 한계 |
| [43-m1-agent-answers.md](43-m1-agent-answers.md) | M1 에이전트의 질문에 답하기와 메시지 대기열: 적합성, 두 화면, Android 확인 결과와 한계 |
| [44-m2-worktrees.md](44-m2-worktrees.md) | M2 워크트리 만들기와 지우기: 세 기기의 적합성과 실제 흐름, 잃을 것 확인, 알아 둘 orca 동작과 한계 |
| [45-m3-review-pr.md](45-m3-review-pr.md) | M3 검토와 PR: 실제 GitHub에서 메모부터 CI 통과까지, 폰 확인, 알아 둘 orca 동작과 한계 |
| [46-m4-edit-conflicts.md](46-m4-edit-conflicts.md) | M4 파일 편집과 충돌 해결: 세 기기의 실제 충돌, 메모리, 알아 둘 orca 동작과 한계 |
| [47-orca-settings.md](47-orca-settings.md) | Orca의 설정 페이지 23개를 비교하고 Pitter에 반영한 항목과 적용 범위를 정리했다. |
| [47-orca-terminal-chat.md](47-orca-terminal-chat.md) | Orca 터미널과 채팅을 비교하고 Pitter 이식 순서와 검증 기준을 정리했다. |
| [49-video-engine.md](49-video-engine.md) | 영상 엔진: 가져온 범위, `pitter video`·화면·워크플로 노드, 실제 앱과 설치본에서 확인한 것, 알아 둘 것 |
| [49-t0-trading-probe.md](49-t0-trading-probe.md) | T0 매매 엔진 버리는 시험(차트 라이브러리 실측, 엔진 연결, 증권사 2곳·거래소 6곳 문서 조사, 첫 연결기 제안) |
| [50-omt-pstack-work-methods.md](50-omt-pstack-work-methods.md) | oh my teams 4.0.0과 pstack 0.15.51의 업무 처리 방식: 워크트리 단계, 업무 유형 5개와 필수 근거, 들인 것과 들이지 않은 것 |
| [51-o1-task-stop.md](51-o1-task-stop.md) | O1 일 맡기기의 멈춤·닫기·다시 맡기기·강도: 정지에 대한 orca 동작, 두 기기의 실제 확인, 못 한 확인 |
| [52-orca-browser-device-terminal.md](52-orca-browser-device-terminal.md) | Orca의 브라우저·에뮬레이터·터미널 탭을 옮긴 결과: 옮긴 것, 다른 점, 확인하지 못한 것 |
| [53-connections-ssh.md](53-connections-ssh.md) | 연결 C1: 저장한 서버와 SSH 터미널. 컴퓨터와 폰에서 되는 것, 시뮬레이터·에뮬레이터 확인, 알아 둘 것, 못 한 확인 |
| [54-connections-sftp.md](54-connections-sftp.md) | 연결 C2: 저장한 서버의 파일(SFTP). 컴퓨터와 폰에서 되는 것, 시뮬레이터·에뮬레이터 확인, 메모리, 못 한 확인 |
| [55-design-check.md](55-design-check.md) | UI 검사 U1: `pitter design check`와 스킬. 실제 화면의 오류를 대조한 표, 대조하며 고친 것, 알려진 한계 |
| [56-cli-parity-capture.md](56-cli-parity-capture.md) | CLI parity table (P0) and screen capture (P1): how many features have a command, the screens and menus that `pitter capture` reads, what the manual can use, and the limits |

## 고정 커밋

| 저장소 | 커밋 |
| --- | --- |
| stablyai/orca | `2bff2a6317e7cfbd7edc011fe96d4649975b696e` |
| herdrdev/herdr | `fc0f99a5c54e40e60270c4f91c20ebaef03bb924` |
| herdrdev/herdr-core | `87897769d249586853732804463d7932d8b5fcde` |
| herdrdev/herdr-app | `11ca88ff7f968cf7bb6503b9707893ebb7b53bef` |
| pingdotgg/t3code | `c567c1a07ceb251df0e25771e37c368a9544e69a` |
| ghostty-org/ghostty | `2b913a8b7ff2c81b557519511e8b2549bc4b0092` |
| citrolabs/ego-lite | `aa6659cf86bb3e0e16625baa1d5785bbad0e38f5` |
