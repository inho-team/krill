# Flutter 데스크톱 터미널 spike 결과

시험 코드는 main에 넣지 않고 [`dev-inho/krill-spike-flutter`](https://github.com/inho-team/krill/blob/8372e054cc60aae0d59b5ea12a598646a3aeb416/spikes/flutter-desktop/) 브랜치(`8372e05`)에 남겼다. 이 문서는 그 브랜치의 `RESULTS.md`를 옮기고 MacBook 재현 결과를 더한 것이다.

2026-12-09 · 기준 `origin/main` `9d7ac46` · Mac mini M1, RAM 16 GiB, macOS 26.5.2, Xcode 26.6, Flutter stable 3.50.2 / Dart 3.14.2, Rust 1.96.1, flutter_rust_bridge 2.13.0.

A는 Flutter 공식 `webview_flutter` 4.14.1 / `webview_flutter_wkwebview` 3.27.2와 로컬 xterm.js 6.0.0, fit 애드온 0.11.0을 썼다. B는 `xterm` 4.0.0이다. 둘 다 1280×800 창 안에서 같은 krill 브리지를 사용한다. JetBrains Mono Medium 14를 번들했으며 Mac의 한글 대체 글꼴로 넓은 글자를 그렸다. 창 하나에서 실제 격자는 A 150×40, B 152×52였다. 셀 높이와 표시하는 글자 수가 달라 렌더러 자체에 동일 면적의 작업을 준 비교로 해석하기는 어렵다. [Flutter WebView 패키지](https://pub.dev/packages/webview_flutter) · [xterm.js 6.0.0 릴리스](https://github.com/xtermjs/xterm.js/releases/tag/6.0.0) · [xterm.dart 패키지](https://pub.dev/packages/xterm/versions/4.0.0)

## 메모리와 렌더링

`--profile` 앱을 렌더러마다 새 임시 krill 홈에서 띄웠다. 각 상태에서 1.5초 안정화 후 약 0.4초 간격으로 `proc_pid_rusage(RUSAGE_INFO_V0)`를 세 번 읽고 전체 합계의 중앙값에 해당하는 샘플을 기록했다. 데몬은 `krill doctor --memory --json`의 같은 운영체제 카운터를 사용했다. A 보조 프로세스는 시험용 WKWebView 프로세스 풀 SPI가 반환한 WebContent·Networking·GPU에서 PID를 중복 제거해 합산했다. 빈 앱은 같은 profile 바이너리의 빈 Flutter 창이며 브리지와 WebView를 초기화하지 않는다. 4개 상태는 첫 페인에 부하·Vim·입력 검사를 거친 뒤 유휴 셸 세 개를 추가한 시점이다. 셸과 WindowServer는 표의 범위 밖이다.

| 상태 | 앱 | WebKit | krill core | holder 합계 | 합계 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 빈 Flutter | 71.2 | 0.0 | 0.0 | 0.0 | 71.2 |
| A · 1개 유휴 | 95.5 | 82.7 | 1.3 | 1.1 | 180.5 |
| A · 1 MiB 출력 후 | 84.0 | 135.7 | 3.4 | 2.5 | 225.6 |
| A · 4개 | 84.9 | 271.1 | 3.8 | 2.7 | 362.5 |
| B · 1개 유휴 | 86.7 | 0.0 | 1.3 | 1.1 | 89.1 |
| B · 1 MiB 출력 후 | 128.9 | 0.0 | 3.3 | 2.6 | 134.8 |
| B · 4개 | 157.7 | 0.0 | 3.8 | 2.8 | 164.2 |

단위는 MiB다. 합계는 반올림 전 값으로 계산했다. A의 WebContent / GPU / Networking 소계는 1개 유휴에서 54.9 / 20.2 / 7.6 MiB, 출력 후 107.7 / 20.5 / 7.5 MiB, 4개에서 244.6 / 16.2 / 10.3 MiB였다. [WebKit 프로세스 풀 SPI](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/API/Cocoa/WKProcessPoolPrivate.h)

1 MiB는 ASCII 126바이트와 PTY의 CRLF로 이뤄진 128바이트 행 8,192개다. 입력 전송 직전부터 완료 마커를 렌더러가 처리하는 시점까지 세 번 쟀다. A는 xterm.js `write` 완료 뒤 `requestAnimationFrame` 두 번, B는 Flutter `endOfFrame`으로 종료 시점을 잡았다. 각 수치에는 셸, PTY, 데몬, FRB, 렌더러가 모두 포함된다. 이어 2초 동안 매 프레임 위로 스크롤하면서 렌더러의 콜백 간격을 관찰했다. A는 브라우저 `requestAnimationFrame`, B는 Flutter 스케줄러와 Flutter `FrameTiming`을 사용했다.

| 렌더러 | 1 MiB 완료, 3회 (ms) | 중앙값 (ms) | 스크롤 간격 p95 / 최댓값 (ms) | 25 ms 초과 |
| --- | --- | ---: | ---: | ---: |
| A | 288.4 / 124.8 / 99.0 | 124.8 | 18.0 / 21.0 | 0 / 121 |
| B | 108.6 / 112.7 / 86.0 | 108.6 | 16.7 / 16.7 | 0 / 120 |

B의 Flutter `FrameTiming` 122개에서 build의 p95와 최대는 8.66 / 14.82 ms, raster는 3.34 / 11.31 ms였다. 같은 장비의 앞선 B 실행에서는 build 최대 20.10 ms와 16.67 ms 초과 2건도 관찰됐다. 두 렌더러의 최종 2초 스크롤에서 25 ms를 넘긴 콜백 간격은 없었으며, 이 계측만으로 실제 표시 프레임 누락률을 알 수는 없다.

Vim 읽기 전용 TUI에서 줄 번호와 상태 줄이 나왔고, 숫자만 있는 줄과 한글이 섞인 줄의 오른쪽 `|`가 같은 열에 맞았다. [A Vim 스크린샷](https://github.com/inho-team/krill/blob/8372e054cc60aae0d59b5ea12a598646a3aeb416/spikes/flutter-desktop/screenshots/a-vim.png) · [B Vim 스크린샷](https://github.com/inho-team/krill/blob/8372e054cc60aae0d59b5ea12a598646a3aeb416/spikes/flutter-desktop/screenshots/b-vim.png)

Release `.app`은 **42.5 MiB (44,570,939바이트)**였다. 앱 하나에 두 렌더러와 FRB 라이브러리, 로컬 웹 자산을 넣었고, 로컬에서 별도로 빌드한 krill 데몬과 CLI는 크기에 포함되지 않는다. macOS에서 `codesign --verify --deep --strict`를 통과했고 Release 실행에서 A와 B 모두 PTY 프롬프트를 표시했다. `flutter analyze`는 Flutter 3.50.2의 `material.dart` 지원 중단 예정 안내 한 건을 보고했다.

## 입력

macOS에서 ABC와 두벌식을 번갈아 선택하고, 전면 spike 창에 Quartz 키 이벤트를 보냈다. 렌더러가 PTY로 내보낸 입력과 조합 시점의 페인을 함께 확인했다. 아래 표에는 깨끗한 프롬프트에서 따로 한 입력 실행 결과를 기록했다.

| 항목 | A · WKWebView + xterm.js | B · xterm.dart |
| --- | --- | --- |
| 영어 일반 키 | `abc` 전송 | `abc` 전송 |
| Ctrl-C | `0x03` 전송 | PTY 전송 관찰 안 됨 |
| 방향키 위·아래·좌·우 | 네 키의 이스케이프 시퀀스 전송 | 네 키의 이스케이프 시퀀스 전송 |
| Cmd-V 붙여넣기 | `paste-ok`를 bracketed paste로 전송 | PTY 전송 관찰 안 됨 |
| 한글 조합 중 표시 | `ㅎ → 하 → 한` 조합 이벤트와 화면의 `한` 확인. 부하 검사 직후의 실행에서는 자모가 조합 없이 PTY로 넘어간 경우도 관찰 | 확정 전 PTY 전송이 없었고, 스크린샷에서 커서와 조합 글자가 겹쳐 `한` 표시를 확인하기 어려웠음 |
| 한글 확정 | `한`과 문장 `한글 입력 테스트`의 한글은 전송. Space가 줄바꿈 없는 공백(`U+00A0`)으로 전달됨 | `한`과 ASCII Space 전송. 연속 조합에서는 `한`, `ㅡ`, `입`, `ㅕ`, `테`, `트` 등으로 전송되어 문장이 깨짐 |
| Backspace 조합 취소 | 완전 취소 실패. PTY에 `ㄱ`과 DEL 전송 | 완전 취소 실패. PTY에 `ㄱ` 전송 |
| ABC 전환 직후 입력 | `abc` 전송 | `abc` 전송 |

같은 한글 키가 조합 여부에 따라 다르게 처리됐다. 실물 키보드로 두 렌더러의 조합 표시, 확정과 실제 셸에서의 공백, Backspace 취소, ABC 전환 직후 입력을 확인해야 한다. B는 Ctrl-C로 `sleep 30`이 중단되는지와 Cmd-V도 확인해야 한다. [A 조합 스크린샷](https://github.com/inho-team/krill/blob/8372e054cc60aae0d59b5ea12a598646a3aeb416/spikes/flutter-desktop/screenshots/a-ime.png) · [B 조합 스크린샷](https://github.com/inho-team/krill/blob/8372e054cc60aae0d59b5ea12a598646a3aeb416/spikes/flutter-desktop/screenshots/b-ime.png) · [수동 확인 절차](https://github.com/inho-team/krill/blob/8372e054cc60aae0d59b5ea12a598646a3aeb416/spikes/flutter-desktop/README.md#입력-재현)

## 다시 붙기와 데몬

두 앱 모두 창을 닫았다가 다시 열었을 때 동일한 PTY ID에 붙었고, 직전에 출력한 `SPIKE_REATTACH_OK`가 화면에 돌아왔다. 1 MiB 꼬리 상한을 넘긴 상태에서 두 렌더러 모두 `lost=true`를 받았다. Vim이 종료된 뒤에도 꼬리에 남은 커서 위치와 장치 속성 조회를 렌더러가 다시 처리했다. 답신이 현재 셸로 넘어가 두 렌더러 모두 재연결 직후 프롬프트에 문자가 남았다.

- 서버는 `tail_start`와 `lost`를 알리고 재생 직후 PTY를 리사이즈해 다시 그리도록 한다. 클라이언트는 재생과 실시간 출력을 같은 스트림으로 받는다. 재생 종료 경계를 프로토콜에 넣으면 재생 중 터미널 자동 응답을 억제하고 실시간으로 전환할 수 있다. 잘린 꼬리까지 화면을 정확히 복원하려면 별도의 VT 화면 상태 또는 스냅샷 계약도 필요하다. [attach 처리](../../crates/krill-daemon/src/viewers.rs) · [프로토콜](../../crates/krill-protocol/src/api.rs) · [tail 상한](../../crates/krill-core/src/tail.rs)
- 현재 attach와 resize는 같은 터미널의 단일 열·행 값을 바꾸며 연결별 크기 소유 상태가 없다. 폰이 들어오면서 크기를 가져가거나 앱을 떠나도 데몬이 규칙을 적용하려면, 세션별 소유 연결과 현재 모드, 직전 데스크톱 크기, 자동 복원 기한을 기록하고 상태를 구독할 수 있어야 한다. 데스크톱의 되찾기와 복원은 조건부 RPC로 처리해 다른 연결의 늦은 resize를 막는 구성이 맞다 (추정). [디자인](../../DESIGN.md) · [현재 PTY 크기 갱신](../../crates/krill-daemon/src/runtime/controls.rs)

## 채택 판단

**데스크톱은 B를 우선 후보로 두고 입력 보완을 채택 조건으로 둔다.** 4개에서 GUI footprint는 A 356.0 MiB, B 157.7 MiB로 약 198.4 MiB 차이였다. 1 MiB 출력 중앙값은 B가 이번 실행에서 16.2 ms 빨랐으나 표본이 세 건이라 순위를 단정하기 어렵다. B의 연속 한글 조합과 취소, 단축키를 먼저 보완할 수 있는지 확인하고, 입력 문제가 남으면 A의 한글 조합과 WebContent 메모리를 함께 재검증한다. 4개 결과는 제안 문서의 10개 터미널 조건과 달라 제품 메모리 목표 판정에는 10개 실측이 필요하다. [메모리 목표 초안](../analysis/03-requirements.md#메모리-목표제안-사용자-확정-필요)

`xterm.dart`의 마지막 pub.dev 배포는 2024-02-27 UTC다. Flutter 입력 API 변경, 조합과 단축키를 자체 수정해야 할 가능성이 있다 (추정). xterm.js 6.0.0은 2025-12-22에 배포됐고 A는 Flutter 공식 WKWebView 플러그인을 사용한다. A에는 JavaScript 브리지와 네이티브 WebView 포커스·IME를 플랫폼마다 검증하는 일이 추가된다. [xterm.dart 배포 메타데이터](https://pub.dev/api/packages/xterm) · [xterm.js 릴리스](https://github.com/xtermjs/xterm.js/releases/tag/6.0.0) · [Flutter WKWebView 패키지](https://pub.dev/packages/webview_flutter_wkwebview)

Windows는 공식 `webview_flutter`의 지원 대상에서 빠져 있고, 별도 `webview_flutter_windows` 1.3.2는 WebView2에 기반한 후보로 확인했다. WebView2 Runtime 배포가 필요하다. 같은 HTML 번들을 재사용할 수 있을 것으로 보이지만 포커스, IME, 클립보드, 프레임 타이밍과 메모리는 Windows에서 측정해야 한다 (추정). B 패키지는 Windows를 지원 대상으로 표기하나 이 spike는 Windows에서 빌드하지 않았다. 현재 `krill-client`의 Windows 소켓 구현은 `Unsupported`를 돌려준다. 어느 렌더러든 로컬 데몬 통신과 Windows PTY를 연결할 구현이 선행돼야 한다. [공식 WebView 지원 대상](https://pub.dev/packages/webview_flutter) · [Windows 플러그인](https://pub.dev/packages/webview_flutter_windows) · [WebView2 배포](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) · [xterm.dart 지원 대상](https://pub.dev/packages/xterm) · [krill-client 플랫폼 구현](../../crates/krill-client/src/platform.rs)

## 다른 Mac 재현

MacBook(Apple Silicon, Flutter cask 3.50.1, Xcode 27.2)에서 README 절차대로 `tool/spike.sh build profile`이 성공했고 profile 앱은 65.7 MB였다. A와 B 모두 PTY 프롬프트를 표시했다. 메모리는 MacBook에서 다시 재지 않았다.

입력은 Mac mini와 같은 Quartz 키 이벤트로 확인했다.

| 항목 | A | B |
| --- | --- | --- |
| 영어 일반 키, 방향키, ABC 전환 직후 입력 | 전송 | 전송 |
| Ctrl-C, Cmd-V | 전송 | PTY 전송 관찰 안 됨 |
| `echo 한글 입력 테스트` | 판정 불가. 한 번은 두벌식이 적용되지 않은 라틴 글자(`gksrmf …`)가, 한 번은 아무 입력도 전달되지 않았다 | `echo 한ㅡ 입ㅕ 테트`로 깨짐 |

이 MacBook에서는 합성 키 이벤트를 받은 두벌식 입력기가 조합 중 표시(`setMarkedText`)를 쓰지 않고 `insertText`의 교체 범위(`replacementRange`)로 `ㅎ → 하 → 한`을 바꿔 넣었다. AppKit `NSTextView`만 둔 대조용 앱은 같은 이벤트로 `한글 입력 테스트`를 정확히 받았다. 따라서 B의 문장 깨짐은 교체 범위를 처리하지 않는 B의 결함이다. A의 결과와 실물 키보드의 조합 표시는 이 방식으로 판정할 수 없어 실기 확인이 남는다.
