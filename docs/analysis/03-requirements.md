# 비교와 내 ADE 요구사항 초안

이 문서는 [01-herdr.md](01-herdr.md)와 [02-orca.md](02-orca.md)의 분석을 바탕으로 만들 ADE의 요구사항 초안을 정리한다. 기준 소스와 해시는 [README](README.md#고정-소스)를 따른다.

만들 ADE의 전제는 다음과 같다([설계 문서](../superpowers/specs/2026-12-08-rust-ade-analysis-design.md)).

- 내 서버에서 상시 실행하는 Rust 데몬, macOS·Windows 네이티브 데스크톱 GUI, iOS·Android 모바일 앱으로 구성한다.
- 사용자는 한 명이고, 줄이려는 "무거움"은 메모리다.
- 제품 성격과 사용 방식, 편의 기능은 orca를 따르고, 시각 디자인은 herdr 데스크톱 앱(herdr-app)을 따른다.
- orca에서 가져올 기능은 git, browser, bot, cli, orchestration, browser use, computer use, agent usage, cli update, caffeinate의 10개다.

이 문서에 기록한 사용자 결정은 2026-12-08의 두 가지와, Hermes Agent에 관한 2026-12-09의 두 가지다. 각각 "사용자 결정"과 날짜로 표시했다. 그 밖의 우선순위와 목표값은 모두 초안이며 사용자 확정이 필요하다.

## 가져올 것과 버릴 것

| 항목 | 출처 | 가져옴/버림 | 이유 |
| --- | --- | --- | --- |
| 시각 미감(268px 2단 사이드바, 30px 행, 흐린 위계) | herdr | 가져옴 | 사용자가 깔끔하다고 본 디자인이다([01-herdr 미감](01-herdr.md#미감), [main.json 사이드바](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L217-L296)). |
| 상태 표시를 색과 모양으로 함께 구분(Needs you 배지, 스피너, 채운 점, 빈 원) | herdr | 가져옴 | 색을 구분하기 어려운 상황에서도 읽힌다. 데스크톱과 모바일 Inbox가 같은 규칙을 쓴다([mark()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L60-L68)). |
| done = "끝났고 아직 안 봄", 보고 있지 않을 때만 알림 | herdr | 가져옴 | 모바일 푸시 조건으로 그대로 쓸 수 있다([set_word·alert](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L530-L563)). |
| 터미널 팔레트 하나에서 파생하는 테마 | herdr | 가져옴 | 데스크톱과 모바일이 같은 계산식을 공유하면 테마가 일관된다([resolve()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L300-L364)). |
| UI 부품을 JavaScript mod로 그리는 런타임(QuickJS) | herdr | 버림 | 설정 자유도는 사용자의 요구가 아니다. JS 런타임을 상주시키면 메모리 목표에 불리하다(추정)([herdr-shell lib.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/herdr-shell/src/lib.rs#L1-L9)). |
| 데몬은 그리지 않고 GUI는 데몬을 품지 않는 분리 | herdr | 가져옴 | 데몬만 서버에서 돌리고 GUI·모바일이 붙는 구조에 그대로 맞는다([herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L59-L62)). |
| PTY를 소유하는 holder 프로세스 분리 | herdr | 가져옴 | 데몬을 업데이트하거나 데몬이 죽어도 터미널이 살아 있다. 이전 세대 데몬을 남기지 않고도 무중단 업그레이드를 할 수 있다([holder.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/holder.rs#L1-L4)). |
| 채널 다중화 프레임과 CREDIT 흐름 제어 | herdr | 가져옴 | 한 연결에 JSON-RPC와 터미널 스트림을 싣고, 느린 클라이언트(폰)를 조절한다([hc.rs 상수](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L14-L22)). |
| 연결 시 세대·최소 버전·메서드 목록 검사 | herdr | 가져옴 | 데스크톱·모바일·CLI 중 어느 쪽을 업데이트할지 안내할 수 있다([check](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L236-L298)). |
| 에이전트 상태는 프로그램 보고(OSC 7501·훅) 우선, 화면 감지는 보조 | herdr | 가져옴 | caffeinate·orchestration·푸시가 모두 정확한 상태에 의존한다([01-herdr 에이전트 상태 감지](01-herdr.md#에이전트-상태-감지), [status.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/status.rs#L1-L3)). |
| 모바일 Inbox(상태별 섹션), 두 방향 스와이프, 페이지형 키 바 | herdr | 가져옴 | 폰에서 "나를 기다리는 에이전트"를 바로 찾는 화면이다([01-herdr 모바일](01-herdr.md#모바일)). |
| "폰은 데스크톱 터미널 크기를 바꾸지 않는다"는 규칙 | herdr | 버림 | 사용자 결정(2026-12-08)으로 orca 방식을 택했다. herdr도 크기 다툼 이슈가 열려 있다([herdr-app#1852](https://github.com/herdrdev/herdr-app/issues/1852), 이슈 기준). |
| 기기 내 받아쓰기 모델 번들(`sherpa-onnx`와 `onnxruntime`, 합쳐 26 MB) | herdr | 버림 | 1차 범위에서는 OS 키보드의 받아쓰기로 충분하다. 앱 크기를 키운다([01-herdr 모바일](01-herdr.md#모바일)). |
| ratatui TUI와 서버가 화면을 그리는 구조 | herdr | 버림 | 네이티브 GUI와 모바일 앱이 각자 터미널을 그린다. |
| Electron main·renderer·Chromium GPU·utility 구성 | orca | 버림 | 이 네 종류가 footprint 2,775 MB(980 + 493 + 880 + 422)로 앱 번들 소계 3,030.20 MB의 대부분이다([02-orca 메모리 측정](02-orca.md#앱-번들-경로의-프로세스별-중앙값)). |
| 작업 하나 = worktree 하나, 상태 표시줄 중심의 사용 방식 | orca | 가져옴 | 사용자가 편하다고 한 구조다([02-orca 기능: git](02-orca.md#기능-git)). |
| GUI와 수명이 분리된 독립 PTY 데몬 | orca | 가져옴 | 앱이 재시작돼도 터미널이 유지된다([launchd 헬퍼](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-launchd.ts#L131-L153)). |
| 프로토콜 세대마다 데몬을 따로 띄우고 이전 세대를 남겨 두는 방식 | orca | 버림 | 이전 5세대가 footprint 466.00 MB로, 현재 세대 51.00 MB의 약 9배다([02-orca PTY 데몬 표](02-orca.md#독립-pty-데몬과-보조-실행-파일), [launchd 레이블](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-job-label.ts#L5-L14)). |
| 모바일 터미널 크기 정책("When you leave the app"과 Restore) | orca | 가져옴 | 사용자 결정, 2026-12-08. 앱을 떠난 뒤 폰 크기를 유지할지, 정한 시간 뒤 데스크톱 크기로 복원할지 host마다 고른다([선택지](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L43-L56), [host별 설정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L243-L266)). 데스크톱에는 Restore 배너가 있다([데스크톱 배너](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx#L93-L109)). |
| 모바일 Chat UI | orca | 가져옴 | 사용자 결정, 2026-12-08. orca는 기본 Off지만 내 ADE는 기본으로 켠다([02-orca 앱 화면](02-orca.md#앱-화면-앱-관찰-android-0071)). |
| 백그라운드 유예 뒤 연결 중단, 복귀 시 스냅샷 재동기화, 푸시 등록 | orca | 가져옴 | 배터리와 데이터를 아끼면서 복귀 시 화면을 복구한다([백그라운드 후 중단](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/relay/mobile-relay-background-grace.ts#L174-L208), [스냅샷 적용과 이어받기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/terminal/session/streaming/terminal-stream-resume.ts#L83-L142)). |
| 클라우드 relay·edge Worker | orca | 버림 | 한 사람이 자기 서버에 붙는 구성이라 운영할 클라우드 서비스를 두지 않는다. 테일넷 같은 사설망으로 직접 붙는다고 본다(추정)([edge 라우팅](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay-edge/src/index.ts#L1-L20)). |
| 보고 있을 때만 폴링(한도 조회 등) | orca | 가져옴 | 아무도 보지 않을 때 상주 비용을 줄인다([폴링 조건](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/service/service-polling.ts#L57-L70)). |
| 보조 프로세스 유휴 종료(agent-browser 10분, Windows computer use 120초) | orca | 가져옴 | 요청 때만 뜨는 기능이 상주 메모리를 늘리지 않게 한다([agent-browser 유휴](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-process-environment.ts#L9-L10), [PowerShell 유휴](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/desktop-script/runtime-host/desktop-script-runtime-host.ts#L20-L21)). |
| Node CLI와 Electron-as-Node 실행기, Windows `.cmd` 우회 | orca | 버림 | Rust 단일 바이너리 CLI로 바꾸면 호출마다 JS 런타임을 띄우지 않는다([02-orca 기능: cli](02-orca.md#기능-cli)). |
| 플러그인 호스트, AI Vault 세션 스캐너 | orca | 버림 | 10개 기능에 들지 않는다. 각각 footprint 49.00 MB, 110.00 MB다([02-orca 메모리 측정](02-orca.md#앱-번들-경로의-프로세스별-중앙값)). |
| 팀 정책, 팀원·링크 공유, Orca 커넥터 클라우드 | orca | 버림 | 사용자가 한 명이고, 커넥터 서비스는 비공개 클라우드다([커넥터 origin](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/connector-cloud/connector-origin.ts#L5-L9)). |
| forge 5종 지원 | orca | 버림 | GitHub(`gh`)만 먼저 지원한다. 나머지는 쓰는 일이 생기면 추가한다([provider 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/source-control/forge-provider.ts#L307-L312)). |
| 관리형 에이전트 CLI 사본 | orca | 버림 | 이전 릴리스를 남겨 디스크를 약 1.7GB까지 더 쓸 수 있고, 사용자의 설치가 이미 있다([주석](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/node-runtime/managed-runtime-auto-updater.ts#L18-L20)). |
| 내장 브라우저의 쿠키 가져오기·확장·passkey | orca | 버림 | OS webview로 재현하기 어렵고 1차 가치가 낮다([02-orca 기능: browser](02-orca.md#기능-browser)). |
| Linux·WSL·AppImage 경로 | orca, herdr | 버림 | 지원 OS는 macOS와 Windows다. 서버에서 데몬만 도는 경우는 [다음 단계](#다음-단계에서-정할-것)에서 정한다. |
| Hermes Agent 탑재(데몬 내장·gateway 상주) | Hermes Agent, oh-my-hermes | 버림 | 사용자 결정, 2026-12-09. Hermes는 Python gateway가 모든 실행을 맡고, idle 종료 없이 남은 gateway가 약 270 MB다(Hermes Agent 커밋 `2e0157dd`의 `gateway/run_idle_exit.py` 주석). 데몬 + holder 목표 150 MB와 맞지 않는다. |
| 스킬 자기 업데이트, 장기 메모리, 예약 작업, 여러 봇 협업 | Hermes Agent | 가져옴 | 사용자 결정, 2026-12-09. Hermes를 탑재하지 않고 krill에 직접 구현한다. 봇 모양은 orca bot을 따르고, 전역 티켓(담당자·참조자)과 비서 봇(Look around 전담)을 더한다([봇 기반 설계](../superpowers/specs/2026-12-09-krill-bots-foundation-design.md)). |

## MVP 우선순위

의존 관계·난이도 기준 초안, 사용자 확정 필요

10개 기능보다 먼저 만들어야 하는 기반이 있다. 이 기반은 표에 넣지 않았지만 모든 단계의 전제다.

- 데몬과 holder 프로세스, PTY 세션 영속, 로컬 소켓 RPC
- 에이전트 상태(working·blocked·done·idle) 보고와 감지
- 데스크톱 GUI의 터미널 렌더링과 herdr 미감의 사이드바
- 모바일 앱의 Inbox, 터미널(뷰어별 크기 규칙 포함), Chat UI 기본 화면, 백그라운드 스트림 중지, 푸시

Chat UI를 모바일 기본으로 정했으므로, 에이전트 세션을 구조화된 대화(메시지 ID, 재생 커서, 입력 요청)로 다루는 데몬 기능도 기반에 들어간다([02-orca 모바일 런타임](02-orca.md#모바일-런타임과-flutter-후보), [대화 구독과 커서](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-subscribe-method.ts#L24-L102)).

| 기능 | 1차/2차/나중 | 의존 기능 | 이유 |
| --- | --- | --- | --- |
| cli | 1차 | 없음(기반 RPC) | orchestration, browser use, computer use, bot이 모두 에이전트가 CLI로 데몬을 부르는 구조다. 난이도 중이지만 터미널·워크트리 명령부터 옮기면 범위를 줄일 수 있다([02-orca 기능: cli](02-orca.md#기능-cli)). |
| git | 1차 | cli(에이전트용 명령) | worktree가 orca 사용 방식의 작업 단위다. 난이도 중이며, 시스템 `git`과 `gh`를 실행하는 방식을 그대로 옮긴다([02-orca 기능: git](02-orca.md#기능-git)). |
| caffeinate | 1차 | 에이전트 상태(기반) | 난이도 하다. 데몬을 서버에서 상시 돌리므로 에이전트가 작업 중일 때 머신이 잠들지 않아야 한다([02-orca 기능: caffeinate](02-orca.md#기능-caffeinate)). |
| orchestration | 2차 | cli, git, 에이전트 상태 | 난이도 상이다. 상태 감지 없이 pointer 입력을 넣으면 작업 중인 TUI를 깨뜨린다. `worker-start`·`send`·`check`·`ask` 네 명령과 최소 스키마부터 시작한다([02-orca 기능: orchestration](02-orca.md#기능-orchestration)). |
| agent usage | 2차 | 없음(데몬 RPC 구독) | 난이도 중이다. 다른 기능과 독립적이라 Claude·Codex만 먼저 옮기기 쉽다([02-orca 기능: agent usage](02-orca.md#기능-agent-usage)). |
| cli update | 2차 | 없음(데몬의 프로세스 실행) | 난이도 중이다. Claude·Codex·Antigravity만 지원하고 관리 사본은 뺀다([02-orca 기능: cli update](02-orca.md#기능-cli-update)). |
| browser use | 2차 | cli | 난이도 중이다. `agent-browser`와 별도 headless Chrome을 쓰면 browser 패널 없이도 동작한다. 사용자가 보는 패널과 같은 탭을 조작하려면 browser 결정에 묶인다([02-orca 기능: browser use](02-orca.md#기능-browser-use)). |
| browser | 나중 | GUI 프레임워크 결정(04) | 난이도 상이다. Chromium 패널·프로필·확장을 macOS WKWebView와 Windows WebView2로 재현해야 하고, 두 엔진의 동작이 다르다([02-orca 기능: browser](02-orca.md#기능-browser)). |
| bot | 나중 | cli, orchestration, Chat UI 기반, 푸시 | 난이도 상이다. 기억·예약 실행·Items 범위가 크고, 커넥터는 비공개 클라우드라 재사용할 수 없다([02-orca 기능: bot](02-orca.md#기능-bot)). |
| computer use | 나중 | cli | 난이도 상이다. 플랫폼별 접근성 API, 비공개 API, 권한·서명 처리가 따로 필요하다. 기존 Swift helper를 재사용하면 macOS는 중으로 내려간다([02-orca 기능: computer use](02-orca.md#기능-computer-use)). |

## 구성 요소 경계

herdr의 원칙을 따른다. 공유하는 런타임 사실(터미널, 레이아웃 구조, 에이전트 상태)은 데몬 API에 두고, 색·선택·포커스·줌 같은 표현 상태는 각 클라이언트에 둔다([herdr AGENTS.md](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/AGENTS.md#L66-L80), [herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L64-L71)).

### 데몬(서버에서 상시 실행)

- **터미널:** holder 프로세스가 PTY를 소유하고 출력 꼬리를 보관한다. 데몬은 attach 스트림, 스냅샷, 입력, 리사이즈를 처리한다.
- **구조와 상태:** 프로젝트·워크트리·탭·분할 레이아웃 문서, 에이전트 상태와 seen 플래그, 상태 변화 이벤트 구독을 맡는다([socket-api 이벤트 구독](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L773-L800)).
- **구조화된 에이전트 세션:** Chat UI용 대화 스냅샷, 커서 기반 이어받기, 목록용 상태 스트림을 제공한다([목록 상태 구독](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-status-stream.ts#L1-L17)).
- **터미널 크기 중재:** 뷰어별 크기를 받아 PTY 크기를 정한다. 규칙은 아래 [터미널 크기](#터미널-크기-규칙)에 있다.
- **기능 로직:** git·worktree·파일 감시·PR 조회, orchestration DB와 메시지 전달, agent usage, cli update, caffeinate, browser use의 headless Chrome 수명, bot(나중)을 모두 데몬에 둔다. 02-orca의 각 기능 `### Rust 대안`이 모두 데몬 위치를 권했다.
- **computer use:** 데몬은 RPC와 정책만 맡는다. 입력과 화면 캡처는 대상 머신의 로그인 세션에서 도는 별도 helper가 한다([02-orca 기능: computer use](02-orca.md#기능-computer-use)).
- **푸시 발송:** "Needs you"(blocked)와 보지 않은 done을 모바일 기기 토큰으로 보낸다.
- **세대 관리:** 업그레이드 때 이전 세대를 정리한다. 요구사항은 [비기능 목표](#비기능-목표-제안)에 있다.
- **CLI:** 같은 workspace의 단일 Rust 바이너리이며, 데몬의 클라이언트다.

### 데스크톱 GUI(macOS·Windows)

- 터미널을 직접 렌더링한다. herdr-app은 libghostty-vt로 해석하고 GPUI로 칠한다([01-herdr GUI](01-herdr.md#gui-프레임워크와-렌더링)). 프레임워크는 04에서 비교한다.
- herdr 미감의 사이드바, 탭 바, 상태 표시줄(usage 칩, caffeinate 토글), diff 뷰어, 알림을 맡는다.
- 화면마다 다른 포커스·줌, 테마, 글꼴, 키 설정을 가진다.
- browser 패널(나중)은 OS webview로 GUI 안에 둔다.
- 데몬을 품지 않는다. 설치된 데몬을 찾거나 설치를 돕기만 한다([core_bin.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/core_bin.rs#L1-L8)).
- 폰이 터미널 크기를 바꿨으면 배너와 Restore 버튼을 보여 준다. orca는 폰 세션이 끝난 뒤에도 폰 크기가 남아 있으면 "Still sized for your phone" 배너와 Restore·Restore all 버튼을 띄운다([orca 데스크톱 배너](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx#L93-L109)).

### 모바일 앱(iOS·Android)

- **Inbox:** 모든 에이전트를 Needs you / Done / Working / Idle 순으로 묶어 보여 준다.
- **에이전트 세션 화면:** 기본은 Chat UI다. 세션마다 원시 터미널로 바꿀 수 있다. 사용자 결정, 2026-12-08. orca는 같은 기능이 기본 Off이고 세션 탭을 길게 눌러 그 탭만 바꾼다([02-orca 앱 화면](02-orca.md#앱-화면-앱-관찰-android-0071)). Chat UI를 지원하지 않는 에이전트는 터미널로 연다(추정: 구조화된 출력을 내지 않는 CLI가 있다고 본다).
- **터미널:** 보조 키 바, 작성 상자, 핀치 글꼴 크기(기기별), 터미널 크기 설정을 둔다.
- **가벼운 조작:** git status와 stage, orchestration의 질문·gate 응답, usage 조회, caffeinate 모드 전환, cli update 실행 버튼을 둔다.
- **백그라운드와 푸시:** 아래 [백그라운드 스트림 중지](#백그라운드-스트림-중지) 규칙을 따른다. 알림을 누르면 해당 세션을 연다.

### 터미널 크기 규칙

사용자 결정, 2026-12-08: orca처럼 폰에서 보고 있는 동안 데스크톱 터미널을 폰 크기로 줄인다.

1. 폰이 터미널을 열면 데몬이 그 PTY를 폰 크기로 바꾼다. 데스크톱 GUI는 그 크기로 그리고 "폰 크기 사용 중" 배너를 띄운다.
2. 폰 앱을 떠난 뒤의 정책을 orca처럼 설정으로 둔다. "폰 크기 유지"(시간 제한 없음)와 "N분 뒤 데스크톱 크기로 복원" 중에서 고르고, 값은 데몬(host)·연결마다 따로 저장한다. orca의 선택지는 `Phone size`와 `After 1 minute`·`After 5 minutes`·`After 30 minutes`이고 host마다 저장한다([선택지](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L43-L56), [host별 값 읽기·저장](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L142-L194), [host별 행](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L243-L266)).
3. 데스크톱 배너의 Restore로 언제든 직접 되돌린다. orca도 같은 배너에 Restore와 Restore all을 둔다([orca 데스크톱 배너](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx#L93-L109)).
4. 크기는 뷰어(연결)마다 기록하고, 어느 뷰어의 크기가 PTY에 적용 중인지 데몬이 하나로 정한다. herdr TUI는 같은 탭을 보면 마지막으로 조작한 클라이언트가 크기를 정한다([herdr 개념 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/concepts.mdx#L67-L81)). 폰 두 대가 동시에 보는 경우의 규칙은 다음 단계에서 정한다.
5. herdr는 "폰이 데스크톱 크기를 바꾸지 않는다"고 하면서도 크기 다툼 이슈가 열려 있다([herdr-app#1852](https://github.com/herdrdev/herdr-app/issues/1852), [herdr-core#69](https://github.com/herdrdev/herdr-core/issues/69), 이슈 기준). 그래서 크기 소유권을 명시적인 상태로 둔다.

### 백그라운드 스트림 중지

- 앱이 백그라운드로 가면 터미널 실시간 스트림과 브라우저 screencast 구독을 멈추고, 에이전트 상태 이벤트만 남긴다. herdr 모바일은 백그라운드에서도 스트리밍을 계속해 배터리가 빨리 닳는다는 이슈가 있다([herdr-app#1127](https://github.com/herdrdev/herdr-app/issues/1127), 이슈 기준).
- 상태 이벤트도 짧은 유예 뒤에는 연결을 끊는다. orca도 백그라운드 유예가 끝나면 연결을 중단한다([백그라운드 후 중단](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/relay/mobile-relay-background-grace.ts#L174-L208)).
- 연결이 끊긴 동안 "Needs you"는 푸시로 알린다. orca는 `notifications.registerPush`로 APNs·FCM 토큰을 등록한다([토큰 등록 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/notifications/push-registration/mobile-push-registration-operations.ts#L16-L36)).
- 복귀하면 재연결하고, 터미널은 스냅샷부터 다시 받으며, 대화는 커서로 이어받는다([복귀 처리](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/relay/mobile-relay-background-grace.ts#L83-L114)).

### 통신 방식 후보

| 구간 | herdr 방식 | orca 방식 | 초안 |
| --- | --- | --- | --- |
| CLI·로컬 도구 ↔ 데몬 | 로컬 소켓, NDJSON 공개 API(소켓 권한 0600) | Unix socket·named pipe, NDJSON, 프레임 1MB, 토큰 인증([unix-socket-transport](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/unix-socket-transport.ts#L1-L2)) | 두 방식이 같다. 로컬 소켓 + NDJSON으로 정한다. |
| 데스크톱 GUI ↔ 데몬 | `hc connect`를 자식 프로세스로 띄우고 stdin/stdout으로 `[channel][kind][len][payload]` 프레임을 주고받는다. 원격은 `ssh <host> hc connect`다([Core::connect](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L357-L373), [API 문서](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/schema/README.md#L21-L29)) | Electron IPC(로컬), 원격 호스트는 WebSocket 또는 SSH 터널 | herdr 방식이 유력하다. 로컬·SSH가 같은 코드 경로이고, 사용자 서버는 SSH로 닿는다. |
| 모바일 앱 ↔ 데몬 | 앱이 SSH로 각 머신의 core에 직접 붙는다(추정). 계정·중간 서버가 없다([01-herdr 모바일](01-herdr.md#모바일)) | WebSocket 직결 또는 relay, 그 위에 E2EE v2(Curve25519, HKDF, secretbox/AES-256-GCM)와 JSON RPC + 바이너리 프레임, QR 페어링과 장치 토큰([클라이언트 키 합의](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/remote-runtime/e2ee/paired-e2ee-v2-client-session.ts#L81-L118), [암호화 프레이밍](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/remote-runtime/e2ee/mobile-e2ee-v2-framing.ts#L55-L121)) | 미정. SSH는 인증 계층을 새로 만들 필요가 없지만 모바일 앱에 SSH 클라이언트가 들어간다. WebSocket + E2EE는 페어링·기기 등록·해지를 직접 만들어야 한다. relay는 쓰지 않는다. |
| 데몬 → 폰 알림 | 앱이 열려 있을 때만 배너 | APNs·FCM 푸시 게이트웨이 | 푸시가 필요하다. 발송 경로는 다음 단계에서 정한다. |

어느 전송을 고르든 메시지 계약은 같게 둔다. 채널 0은 JSON-RPC, 터미널 스트림은 채널별 바이너리, CREDIT 흐름 제어, 연결 시 `hello`로 세대·버전·메서드 목록을 확인한다([hc.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L1-L2), [check](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L236-L298)). 모바일에 허용할 메서드는 orca처럼 허용 목록으로 제한한다([모바일 허용 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-mobile-method-allowlist.ts#L1-L4)).

## 비기능 목표 제안

아래 목표값은 모두 **제안, 사용자 확정 필요**다. 메모리는 02-orca와 같이 RSS와 `footprint`(phys_footprint)를 함께 적고, 목표 판정은 공유 메모리 중복이 적은 footprint로 한다.

### 근거로 삼는 orca 측정값

측정 조건과 원값은 [02-orca 메모리 측정](02-orca.md#메모리-측정)에 있다.

| 항목 | 개수 | RSS 합(MB) | footprint 합(MB) |
| --- | ---: | ---: | ---: |
| Electron main | 1 | 1,037.14 | 980.00 |
| Chromium GPU | 1 | 119.61 | 880.00 |
| Electron renderer | 1 | 701.62 | 493.00 |
| Chromium utility | 3 | 670.41 | 422.00 |
| 앱 번들 경로 소계 | 35 | 2,907.27 | 3,030.20 |
| 현재 세대 PTY 데몬(v72) | 1 | 81.45 | 51.00 |
| 이전 세대 PTY 데몬 | 5 | 353.17 | 466.00 |

orca 자체 진단(footprint 기준)에서는 전체 15,516.23 MB 중 에이전트 프로세스 트리가 11,915.44 MB(약 77%), 앱이 2,808.99 MB(약 18%), 터미널 트리가 791.62 MB(약 5%)였다([02-orca 진단과의 차이](02-orca.md#orca-자체-진단과의-차이)).

### 메모리 목표(제안, 사용자 확정 필요)

측정 시나리오는 다음으로 고정한다. 데스크톱 창 1개에 사이드바를 펼치고, 셸만 실행한 터미널 10개를 연다. 그중 4개는 한 탭에 분할해 화면에 보이게 둔다. 에이전트 프로세스는 띄우지 않으며, 데몬과 GUI 프로세스의 `footprint`를 잰다. [04의 실측 계획](04-gui-frameworks.md#메모리-관점에서-본-차이)도 이 시나리오를 쓴다.

이 조건은 orca 측정 조건과 다르다. orca는 이 작업의 워커를 포함한 기존 에이전트 세션이 실행 중인 상태에서 쟀고, 진단에는 워크트리 17개, 터미널 세션 항목 10개, 채팅 항목 11개가 잡혔다. 측정 시점에 실제로 실행 중이던 에이전트 수는 확인하지 못했다([02-orca 측정 조건](02-orca.md#측정-조건)). 따라서 아래 표에서 orca 수치와 비교한 비율(예: 약 1/6)은 같은 조건의 비교가 아니라 규모를 가늠하는 대략적인 비교다.

| 대상 | 목표(footprint) | 근거 |
| --- | --- | --- |
| 데몬 + holder(PTY 소유 포함) | 150 MB 이하 | orca 현재 세대 PTY 데몬이 51.00 MB다. 여기에 git·orchestration·usage 등 main에 있던 로직이 데몬으로 옮겨 온다. herdr-core holder는 터미널마다 약 1MB 꼬리를 보관한다([holder.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/holder.rs#L1-L4)). |
| 데스크톱 GUI | 350 MB 이하 | orca의 Electron main·renderer·GPU·utility 합 2,775 MB를 대체한다. Rust GUI를 측정한 값 없이 정한 출발값이다. 04는 1~2위 후보를 같은 화면에서 `footprint`로 재 보라고 권하므로, 그 측정 뒤 확정한다. |
| 데몬 + GUI 합계 | 500 MB 이하 | orca 앱 번들 소계 3,030.20 MB의 약 1/6이다(측정 조건이 달라 대략적인 비교). GUI 값과 마찬가지로 실측 없이 정한 출발값이며, 04의 후보 측정 뒤 확정한다. |
| 데몬 세대 | 실행 중인 데몬 세대는 항상 1개 | orca는 이전 5세대가 466.00 MB로 현재 세대 51.00 MB의 약 9배를 썼다. |
| 요청 때 뜨는 보조 프로세스(headless Chrome, `agent-browser`, computer use helper) | 쓰지 않을 때 0개, 유휴 종료 | orca도 `agent-browser` 10분, Windows computer use 120초 유휴 종료를 쓴다. |

### 이전 세대 데몬 정리

데몬 업그레이드는 이전 세대를 반드시 정리해야 한다.

- 새 데몬은 시작할 때 이전 세대 데몬을 찾아, 터미널을 넘겨받거나 터미널이 없으면 종료시킨다.
- PTY는 holder 프로세스에 두거나 fd를 넘겨, 데몬 교체가 터미널 수명과 무관하게 한다. herdr TUI는 업데이트 때 PTY master fd를 `SCM_RIGHTS`로 새 서버에 넘긴다([handoff.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/handoff.rs#L19-L29)).
- orca는 launchd 작업 이름에 프로토콜 번호를 넣어 세대별로 따로 띄운다([launchd 레이블](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-job-label.ts#L5-L14), [PTY 데몬 프로토콜](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/protocol/daemon-protocol-version.ts#L33-L38)). 내 ADE는 서비스 이름을 하나로 고정하고, 세대는 `hello`의 값으로만 구분한다.
- 검증 방법: 업그레이드 뒤 데몬 프로세스 목록에 이전 세대가 없는지 확인하는 점검 명령을 CLI에 둔다.

### 에이전트 메모리는 ADE 밖에 있다

orca 진단에서 에이전트 프로세스 트리가 전체의 약 77%였다. ADE 자체를 0 MB로 만들어도 전체는 약 18%만 준다. 따라서 위 목표는 ADE가 통제할 수 있는 몫에만 건다. 에이전트 메모리는 줄일 수 없으므로 대신 보이게 한다. 에이전트별 메모리를 표시하고, 유휴 에이전트를 찾아 끌 수 있게 하는 정도가 ADE가 할 수 있는 일이다(추정).

### 모바일과 네트워크

- 백그라운드 진입 뒤에는 터미널 스트림 바이트가 0이어야 한다. 상태 이벤트 연결은 유예 시간(제안: 30초, 사용자 확정 필요) 뒤 끊는다.
- 복귀 뒤 터미널 스냅샷과 대화를 복구하는 시간을 측정 항목으로 둔다. 목표값은 구현 후 정한다.

## 다음 단계에서 정할 것

1. **MVP 우선순위 확정.** 위 표는 의존 관계와 난이도만 본 초안이다. 특히 orchestration은 사용 빈도에 따라 1차로 올릴 수 있다.
2. **모바일 UI 방식.** "Flutter(+ 필요 시 flutter_rust_bridge)"와 "Rust 코어 + UniFFI + 플랫폼 네이티브 UI(Swift·Kotlin)" 중에서 고른다. 결정하지 않았다. herdr 모바일 Android 앱은 Kotlin/Compose UI에 Rust 코어 `libherdr_kit.so`를 UniFFI 0.32로 붙인 구조로, 후자가 실제 제품으로 동작하는 사례다(APK 확인, Android 1.0.3)([01-herdr 모바일](01-herdr.md#모바일)). [04](04-gui-frameworks.md#모바일-ui-선택지)는 (a) Flutter + flutter_rust_bridge를 잠정 추천했지만 최종 결정은 아니다. 결정은 여전히 열려 있고, 04가 적은 전환 조건을 실기기에서 확인한 뒤 정한다.
3. **모바일 전송.** SSH + 프레임 프로토콜(herdr)과 WebSocket + E2EE 페어링(orca) 중에서 고른다. 집 밖 접속을 테일넷 같은 사설망으로 한정할지도 함께 정한다.
4. **푸시 발송 경로.** relay·클라우드 없이 데몬이 APNs·FCM에 직접 보낼 수 있는지, 아니면 작은 게이트웨이가 필요한지 확인한다(추정: 개발자 계정 키를 데몬이 보관하면 직접 발송이 가능하다고 본다).
5. **Chat UI의 데이터 출처.** 에이전트 CLI(Claude, Codex)에서 구조화된 대화 이벤트를 어떻게 얻을지 정한다. orca의 구조화 세션 구현은 02에서 깊게 보지 않았으므로 추가 조사가 필요하다.
6. **터미널 크기 세부 규칙.** 폰 두 대가 동시에 볼 때, 폰 화면 회전과 키보드 표시로 크기가 바뀔 때, 데스크톱 창이 폰 크기 터미널을 어떻게 배치할지 정한다.
7. **데스크톱 GUI 프레임워크.** 04-gui-frameworks에서 추천 순위를 받고 정한다. 터미널 렌더링 방식(libghostty-vt 재사용 여부)도 함께 정한다.
8. **데몬만 도는 서버 OS.** 데몬을 맥미니 같은 macOS 서버에서 돌릴지, Linux 서버도 지원할지 정한다. 지원 OS는 macOS·Windows로 정해져 있지만, 화면 없는 서버에서는 computer use와 browser 패널이 비활성이다.
9. **메모리 목표값 확정.** 위 제안값을 확정하고, 측정 스크립트(RSS와 footprint 병기)를 구현 초기부터 CI나 점검 명령에 넣을지 정한다.
