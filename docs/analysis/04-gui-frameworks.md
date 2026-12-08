# Rust GUI 프레임워크 후보 비교

내 ADE의 데스크톱 GUI(macOS·Windows)와 모바일 UI를 무엇으로 만들지 고르기 위한 비교다. 판단 기준은 다음 순서다.

1. **터미널.** 에이전트가 PTY에서 돌기 때문에 터미널 화면을 직접 그릴 수 있어야 한다. 설계 문서가 가장 중요한 기준으로 정한 항목이다.
2. **메모리.** 이 ADE에서 "무겁다"는 메모리 사용량을 뜻한다. 이 ADE를 만드는 이유이므로 핵심 관심사로 계속 본다.
3. **브라우저 패널.** orca처럼 worktree마다 브라우저를 붙일 수 있어야 한다([02-orca browser](02-orca.md#기능-browser)).
4. **한국어 IME.** 조합 중인 한글이 터미널과 입력창에서 올바르게 보이고 확정되어야 한다.
5. **시각 디자인.** herdr 데스크톱 앱(herdr-app)의 화면을 기준으로 삼는다([01-herdr 시각 디자인](01-herdr.md#시각-디자인)).

버전, 라이선스, 저장소 정보는 2026-12-08에 `gh api repos/<owner>/<repo>`, `gh api repos/<owner>/<repo>/releases/latest`, crates.io API(`https://crates.io/api/v1/crates/<crate>`)로 확인했다. GitHub 릴리스가 없거나 crate 버전과 다른 저장소는 crates.io 값을 적었다. 예제는 빌드하지 않았다. 출처로 확인하지 못한 내용에는 `(추정)`을 붙였다.

## herdr-app이 쓰는 GUI 방식

herdr-app은 **GPUI**를 쓴다. 이번 후보 목록의 `gpui`와 같으므로 후보를 따로 추가하지 않고, 아래 표에 "herdr-app 사용"으로 표시했다. 세부 구성은 다음과 같다.

- **GPUI 버전.** crates.io의 `gpui` 0.2.2를 쓰지 않는다. Zed 저장소의 주간 스냅샷인 `gpui-pre` 0.3.14를 vendor로 넣고 패치했다. 정확한 커밋은 `zed@f126950`이다([gpui-pre 설명](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-pre/Cargo.toml#L24), [01-herdr GUI 프레임워크](01-herdr.md#gui-프레임워크와-렌더링)).
- **위젯 키트.** longbridge의 `gpui-kit`(옛 이름 `gpui-component`)를 vendor로 넣었다. gpui-kit 쪽 주석은 GPUI 스냅샷이 바뀔 때마다 API가 깨질 수 있다고 설명한다. 실제로 느슨한 버전 지정 때문에 컴파일이 깨진 적이 있어서, 지금은 `=0.3.14`처럼 정확한 버전으로 고정한다([gpui-kit Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-kit/Cargo.toml#L25-L34)).
- **터미널.** libghostty-vt로 해석한 셀 격자를 GPUI의 `paint_quad`와 `shape_line`으로 직접 그린다([paint_grid](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L2758-L2820)).
- **한국어 IME.** 터미널 뷰가 GPUI의 `EntityInputHandler`를 구현한다. 주석은 Pinyin, 일본어, 한국어 같은 OS 텍스트 입력의 조합 미리보기가 이 핸들러로 들어오고, 프로그램에는 확정된 텍스트만 보낸다고 설명한다([IME 핸들러](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L3093-L3112)). Windows에서는 OS가 조합 중인 입력을 키 인코딩으로 보내지 않고 이 핸들러에 맡긴다([Windows 분기](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L1950-L1956)).
- **웹뷰.** vendor한 `gpui-pre`에는 GPUI 창 안에 `WKWebView`를 합성하는 예제가 있다. 다만 이 예제는 macOS에서만 동작하고, 다른 OS에서는 "Native views are only composited on macOS."를 출력하고 끝난다([native_view 예제 머리](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-pre/examples/native_view.rs#L1-L14), [macOS 외 분기](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-pre/examples/native_view.rs#L563-L571)). herdr-app 본체에는 브라우저 패널이 없다. gpui-kit 작업 공간은 wry 기반 `gpui-webview` crate를 선언한다([선언](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-kit/Cargo.toml#L22)). 그러나 herdr이 vendor한 사본에는 `base`와 `fps` crate만 들어 있다.

## 후보 저장소·버전·라이선스 (2026-12-08 확인)

| 후보 | 저장소 | 최신 버전(날짜) | 라이선스 | 비고 |
| --- | --- | --- | --- | --- |
| gpui | [zed-industries/zed](https://github.com/zed-industries/zed) `crates/gpui` | crates.io `gpui` 0.2.2(2025-10-22), `gpui-pre` 0.3.16(2026-12-07) | Apache-2.0(crate) | 저장소 전체 라이선스는 GitHub에서 `NOASSERTION`으로 표시된다. Zed 앱의 최신 릴리스는 v1.31.0(2026-12-02)이다. **herdr-app 사용(`gpui-pre` 0.3.14)** |
| gpui-kit | [longbridge/gpui-kit](https://github.com/longbridge/gpui-kit) | v0.13.0(2026-12-07) | Apache-2.0(crate) | gpui용 위젯 키트이며 `gpui-component` crate 이름으로도 배포된다 |
| iced | [iced-rs/iced](https://github.com/iced-rs/iced) | 0.14.0(2025-12-07) | MIT | 저장소 push는 2026-12-05까지 계속되고 있다 |
| egui (eframe) | [emilk/egui](https://github.com/emilk/egui) | 0.38.0(2026-12-01) | MIT OR Apache-2.0 | |
| Tauri (참고용) | [tauri-apps/tauri](https://github.com/tauri-apps/tauri) | crate `tauri` 2.13.0(2026-11-28), 3.0.0-alpha.6 | Apache-2.0 OR MIT | GitHub 최신 릴리스는 `tauri-driver-v2.2.0`이라 crates.io 값을 적었다 |
| wry (웹뷰 부품) | [tauri-apps/wry](https://github.com/tauri-apps/wry) | 0.58.2(2026-11-26) | Apache-2.0 OR MIT | Tauri가 쓰는 OS 웹뷰 래퍼다. 다른 후보에서도 브라우저 패널용으로 쓸 수 있다 |
| Slint | [slint-ui/slint](https://github.com/slint-ui/slint) | v1.19.1(2026-11-24) | GPL-3.0-only OR Slint Royalty-free 2.0 OR Slint Software 3.0 | [LICENSE.md](https://github.com/slint-ui/slint/blob/master/LICENSE.md) 기준으로 Royalty-free 라이선스를 고르면 비공개 데스크톱 앱에도 무료로 쓸 수 있다 |
| wgpu + winit 직접 | [gfx-rs/wgpu](https://github.com/gfx-rs/wgpu) | v31.0.1(2026-12-05) | MIT OR Apache-2.0 | 프레임워크가 아니라 그리기 계층이다. 터미널 선례로 Rio의 렌더러 `sugarloaf`(wgpu 기반)가 있다. [raphamorim/rio](https://github.com/raphamorim/rio)의 최신 버전은 v0.5.32(2026-11-15), 라이선스는 MIT다 |

터미널 위젯과 엔진 부품도 같은 날 확인했다.

| 부품 | 버전(날짜) | 라이선스 | 근거 |
| --- | --- | --- | --- |
| `iced_term` | 0.8.0(2026-03-27) | MIT | [iced_term](https://github.com/kemokempo/iced_term) 설명은 "ICED framework and alacritty terminal backend"이고 `iced` 0.14.0과 `alacritty_terminal` 0.25.1에 의존한다 |
| `egui_term` | 0.1.0(2025-04-24) | MIT | [egui_term](https://github.com/kemokempo/egui_term) |
| `alacritty_terminal` | 0.26.0(2026-04-06) | Apache-2.0 | Zed의 터미널도 이 crate를 쓴다([zed crates/terminal/Cargo.toml](https://github.com/zed-industries/zed/blob/main/crates/terminal/Cargo.toml)) |
| `libghostty-vt` | 0.2.2(2026-09-28) | MIT OR Apache-2.0 | [libghostty-rs](https://github.com/uzaaft/libghostty-rs). herdr-app은 이 crate 대신 자체 바인딩 `ghostty-sys`를 쓴다 |

## 비교표

`(추정)`은 공식 문서나 소스로 확인하지 못한 항목이다. 메모리 열은 실측값이 아니라 구조에서 나오는 상대 비교다.

| 후보 | 터미널 직접 렌더링 | 메모리 | macOS | Windows | 임베디드 브라우저 | 한국어 IME | 성숙도 | 라이선스 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **gpui** (herdr-app 사용) | 가능. herdr-app(libghostty-vt)과 Zed(`alacritty_terminal`)가 실제 제품에서 쓴다 | 프로세스 하나와 GPU 렌더러. 웹뷰를 붙이지 않으면 Chromium 계열 프로세스가 없다. 수치는 측정하지 않음 (추정) | Metal. Zed와 herdr-app이 출시되어 있다 | Zed가 Windows `.exe`를 배포한다. herdr-app도 `gpui-pre-windows`를 쓴다 | macOS는 네이티브 뷰 합성 예제가 있다. Windows 경로는 gpui-kit의 wry 기반 `gpui-webview`뿐이며 검증하지 못했다 (추정) | herdr-app 터미널이 `EntityInputHandler`로 한국어 조합을 처리한다. Zed에는 한자 키 이슈가 열려 있다([zed#46319](https://github.com/zed-industries/zed/issues/46319)) | 1.0 이전이다. 주간 스냅샷마다 API가 깨질 수 있다 | Apache-2.0 |
| iced | 가능. `iced_term`(alacritty 백엔드) | 프로세스 하나와 wgpu 또는 tiny-skia 렌더러 (추정) | 지원 | 지원 | 공식 지원이 없다. `iced_webview` 0.0.5는 2024년 이후 갱신이 없어 wry 자식 창을 직접 붙여야 한다 (추정) | 0.14에서 입력기 지원이 들어왔다([#2777](https://github.com/iced-rs/iced/pull/2777), [0.14.0 릴리스](https://github.com/iced-rs/iced/releases/tag/0.14.0)). Windows 11 한국어 입력 이슈는 닫혀 있다([#1706](https://github.com/iced-rs/iced/issues/1706)) | 1.0 이전이다. 릴리스 간격이 길다(0.14.0 이후 1년) | MIT |
| egui | 가능하지만 위젯이 오래됐다. `egui_term` 0.1.0(2025-04) | 즉시 모드라 매 프레임 다시 그린다. 상주 메모리는 작고 유휴 CPU 관리가 필요하다 (추정) | 지원 | 지원 | 0.38에서 `EmbeddedView`가 추가됐다. `egui_webview`는 현재 네이티브에서 Chromium 임베드를 쓰고, WKWebView·WebView2 백엔드는 개발 중이다([0.38.0 릴리스](https://github.com/emilk/egui/releases/tag/0.38.0)) | 지원하지만 열린 이슈가 있다: macOS 한자 후보창([#7974](https://github.com/emilk/egui/issues/7974)), 웹 Windows 한글 공백 누락([#9004](https://github.com/emilk/egui/issues/9004), 닫힘). 0.38에서 포커스 재요청 시 조합이 끊기던 문제를 고쳤다 | 1.0 이전이다. 릴리스가 잦다 | MIT OR Apache-2.0 |
| Tauri (참고용) | 불가. 웹뷰 안의 xterm.js(DOM 또는 WebGL)로 그린다 | OS 웹뷰가 별도 프로세스를 만든다. Windows WebView2는 브라우저·렌더러·GPU·유틸리티 프로세스로 나뉜다([WebView2 프로세스 모델](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model)). macOS WKWebView도 WebContent·Networking 프로세스를 따로 띄운다 (추정) | WKWebView | WebView2 | 기본 기능이다. 창 하나에 웹뷰 여러 개를 두려면 `unstable` 기능이 필요하다([tauri Cargo.toml](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri/Cargo.toml)) | OS 웹뷰의 IME를 그대로 쓴다. xterm.js의 한글 조합 품질은 따로 검증해야 한다 (추정) | 2.x 안정판 | Apache-2.0 OR MIT |
| Slint | 공개된 터미널 위젯을 찾지 못했다. 셀 격자를 직접 그려야 한다 (추정) | 프로세스 하나. 임베디드 기기를 겨냥해 설계되어 작다 (추정) | 지원 | 지원 | 없다. 웹뷰 요소 이슈가 열려 있다([#3930](https://github.com/slint-ui/slint/issues/3930)) | winit을 거쳐 지원한다 (추정). 한국어 관련 이슈는 검색되지 않았다 | 1.x 안정판 | 3중 라이선스. 비공개 앱은 Royalty-free를 고른다 |
| wgpu + winit 직접 | 가능하지만 모두 직접 만든다. Rio(`sugarloaf`)가 선례다 | 그리는 만큼만 쓴다. 가장 작게 만들 수 있다 (추정) | Metal 백엔드 | DX12·Vulkan 백엔드 | wry `build_as_child`로 자식 웹뷰를 붙인다([wry 문서](https://docs.rs/wry/latest/wry/struct.WebViewBuilder.html)) | winit의 `Ime` 이벤트로 조합 표시를 직접 구현한다 (추정) | 그리기 계층은 성숙했다. UI 계층은 직접 만든다 | MIT OR Apache-2.0 |

### 메모리 관점에서 본 차이

- **기준점은 orca다.** orca는 Electron 앱이라 Chromium GPU 프로세스 하나가 footprint 880 MB, renderer가 493 MB였다([02-orca 메모리 측정](02-orca.md#메모리-측정)). 터미널을 xterm.js로 그리는 구조는 이 비용을 기본값으로 진다.
- **GPU 가속 툴킷.** gpui, iced(wgpu), egui(wgpu·glow), wgpu 직접 방식은 모두 앱 프로세스 안에서 GPU 컨텍스트를 연다. 글리프 아틀라스와 프레임 버퍼가 드라이버 메모리를 쓰지만, Chromium처럼 GPU 전용 프로세스를 따로 띄우지는 않는다 (추정).
- **웹뷰는 별도 비용이다.** WKWebView와 WebView2는 앱 밖에 자체 프로세스를 띄운다. 그래서 어느 툴킷을 골라도 브라우저 패널을 여는 순간 그만큼 늘어난다. 브라우저 패널은 열 때만 만들고, 숨긴 패널은 해제하는 규칙이 필요하다. orca의 Memory Saver와 같은 개념이다([02-orca browser](02-orca.md#기능-browser)).
- **Tauri의 이중 비용.** Tauri는 UI 전체를 웹뷰로 그리므로 브라우저 패널이 없어도 웹뷰 프로세스가 항상 떠 있다. 터미널도 xterm.js라서 메모리를 가장 중시하는 기준에서는 참고용으로만 둔다.
- **실측 계획.** 아래 순위의 1~2위 후보는 [03의 고정 측정 시나리오](03-requirements.md#메모리-목표제안-사용자-확정-필요)(창 1개, 사이드바 펼침, 셸만 실행한 터미널 10개 중 4개를 한 탭에 분할 표시, 에이전트 없음)로 `footprint`를 재서 비교해야 한다. 이 문서의 메모리 판단은 구조에 근거한 추정이다.

### 브라우저 패널은 어느 툴킷이든 wry로 붙는다

wry는 macOS에서 WKWebView, Windows에서 WebView2를 감싼다. 부모 창 핸들을 받아 자식 웹뷰를 만들 수 있으므로(`build_as_child`), 툴킷이 웹뷰를 직접 지원하지 않아도 패널을 붙일 수 있다([wry 문서](https://docs.rs/wry/latest/wry/struct.WebViewBuilder.html)). 따라서 브라우저 패널은 툴킷 선택을 가르는 기준이 아니다. 실제로 갈리는 것은 겹침 처리다. 팝업이나 명령 팔레트가 웹뷰 위로 올라가는 경우, 그리고 포커스와 키 입력을 GPU 화면과 주고받는 경우를 얼마나 매끄럽게 처리하느냐다. herdr-app이 vendor한 GPUI 예제는 macOS에서 이 겹침을 렌더러 차원에서 처리한다. 팔레트가 페이지 위에 열리고 키 입력을 가져간다([native_view 예제 머리](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-pre/examples/native_view.rs#L1-L14)). Windows에서 같은 수준으로 처리되는지는 확인하지 못했다 (추정). orca의 CDP 기반 자동화(browser use)가 필요하면 Windows WebView2는 CDP를 호출할 수 있지만 macOS WKWebView는 그렇지 않다. 이 차이는 02-orca의 Rust 대안 절에 정리돼 있다([02-orca browser](02-orca.md#기능-browser)).

## 추천 순위

**최종 결정 아님.** 실측과 시험 구현을 거치기 전의 잠정 순위다.

1. **gpui(`gpui-pre` + gpui-kit).** 가장 중요한 기준인 터미널 직접 렌더링이 실제 제품에서 동작한다. herdr-app은 libghostty-vt, Zed는 `alacritty_terminal`로 셀 격자를 GPU로 직접 그린다. 한국어 IME 처리도 같은 herdr-app 터미널에 있어 가장 위험한 두 요구사항의 선례가 있다. 목표로 삼는 herdr-app 디자인도 바로 이 조합으로 만들어졌다. macOS와 Windows 모두 Zed와 herdr-app이 출시된 플랫폼이다. 대신 비용도 있다. 1.0 이전이라 스냅샷마다 API가 깨지므로 herdr처럼 정확한 버전으로 고정하고 vendor해야 한다. 문서가 적고, Windows 브라우저 패널(`gpui-webview`/wry)은 검증되지 않았다.
2. **iced.** 터미널 위젯 `iced_term`(alacritty 백엔드)이 계속 유지되고 있어 터미널 기준을 위젯 수준에서 충족하고, 0.14부터 입력기를 공식 지원한다. Elm 방식의 메시지 구조는 데몬에서 오는 이벤트를 상태로 반영하는 구조와 잘 맞는다 (추정). 대신 웹뷰는 wry로 직접 붙여야 하고, herdr 수준의 화면을 만들려면 스타일 작업이 많다. 릴리스 간격이 길어 최신 기능은 git 의존성으로 받아야 할 수 있다.
3. **egui.** 터미널 위젯 `egui_term`은 0.1.0(2025-04) 이후 갱신이 멈춰 터미널 기준에서 iced보다 불리하다. 릴리스가 잦고 0.38의 `EmbeddedView`로 웹뷰를 공식 경로로 넣으려 한다. 다만 네이티브 웹뷰는 지금 Chromium 임베드라서 메모리 기준과 어긋나고, OS 웹뷰 백엔드는 아직 개발 중이다. 한국어 IME 이슈도 열려 있다. 즉시 모드 특성상 herdr처럼 정돈된 화면을 만들기가 더 어렵다 (추정).

터미널을 1순위 기준으로 두어도 순위는 바뀌지 않는다. 세 후보 모두 터미널을 직접 그릴 수 있고, 실제 제품 선례와 터미널 위젯의 유지 상태가 gpui, iced, egui 순이기 때문이다. Slint는 공개된 터미널 위젯과 웹뷰가 모두 없어서 순위에서 뺐다. wgpu 직접 방식은 Rio라는 터미널 선례가 있고 메모리 면에서 가장 유리하지만, 텍스트 입력, 레이아웃, 접근성을 모두 직접 만들어야 해서 1인 개발 범위를 넘는다고 보고 뺐다. Tauri는 터미널을 직접 그리지 못하고(xterm.js) 메모리 기준에도 어긋나서 참고용으로만 둔다.

## 모바일 UI 선택지

설계 문서는 모바일 앱을 GUI 비교 범위 밖에 두었다. 이 절은 그 범위를 넘는 참고 확장으로, 모바일 UI 선택이 공유 Rust 코어의 경계에 영향을 주기 때문에 덧붙였다.

이미 정한 사항은 다음과 같다. 모바일은 기본으로 Chat UI를 보여 준다. 터미널을 열면 orca처럼 데스크톱 터미널을 폰 크기로 줄이고, 앱을 떠난 뒤 폰 크기를 유지할지 정한 시간 뒤 데스크톱 크기로 복원할지는 "When you leave the app" 같은 설정으로 고른다([02-orca 앱 화면](02-orca.md#앱-화면-앱-관찰-android-0071)). 그래서 모바일에는 채팅 목록·스트리밍 화면과, 가끔 여는 터미널이 함께 필요하다. 터미널 크기 변경은 UI 방식과 상관없이 같은 프로토콜 메시지(열·행 계산 뒤 resize 요청)로 처리하고, 공유 Rust 코어에 두는 것이 맞다 (추정). herdr에서는 데스크톱과 폰이 같은 터미널 크기를 두고 다툰다는 이슈가 열려 있다([01-herdr 모바일](01-herdr.md#모바일)). 크기 소유권 규칙은 데몬 쪽에서 먼저 정해야 한다.

| 선택지 | 구성 (2026-12-08 확인 버전) | Chat UI | 터미널 | 메모리·비용 | 선례 |
| --- | --- | --- | --- | --- | --- |
| (a) Flutter + Rust 코어(FFI) | Flutter 3.50.2 stable(2026-12-04, BSD-3-Clause) + [flutter_rust_bridge](https://github.com/fzyzcjy/flutter_rust_bridge) 2.13.0(MIT) | Flutter 위젯으로 직접 그린다. 스트리밍 텍스트와 마크다운은 Dart에서 처리한다 | ① WebView에 xterm.js를 넣는다(`webview_flutter` 4.14.1). orca와 같은 역할 분리다. ② 네이티브로 그린다면 `xterm`(xterm.dart) 4.0.0이 있지만 마지막 배포가 2024-02라 유지 여부가 불확실하다. ③ Rust 코어의 VT 해석 결과를 Flutter `CustomPainter`로 그린다 (추정) | ①을 고르면 터미널을 열 때 WebView 프로세스가 더해진다. 코드베이스는 하나라서 1인 개발에 유리하다 | 터미널을 WebView로 처리하는 방식은 orca 모바일이 쓴다([02-orca 모바일](02-orca.md#모바일-런타임과-flutter-후보)) |
| (b) Rust 코어 + UniFFI + 네이티브 UI | [uniffi-rs](https://github.com/mozilla/uniffi-rs) 0.33.0(MPL-2.0, GitHub 릴리스가 없어 crates.io 값) + SwiftUI / Jetpack Compose | 각 OS 기본 목록·텍스트 컴포넌트로 그린다. 스크롤과 키보드 처리가 OS 기본 동작과 같다 | 네이티브 뷰로 셀 격자를 그린다. 한국어 IME는 각 OS 입력 API로 직접 구현해야 한다 (추정) | 웹 런타임이 없어 셋 중 메모리가 가장 작다 (추정). 대신 UI를 Swift와 Kotlin으로 두 번 만든다 | herdr 모바일: Android APK 1.0.3 기준 Compose UI와 `libherdr_kit.so`, UniFFI 0.32 구성이다([01-herdr 모바일](01-herdr.md#모바일)) |
| (c) React Native | [react-native](https://github.com/react/react-native) v0.88.2(2026-12-07, MIT), [Expo](https://github.com/expo/expo)(MIT) | RN 컴포넌트로 그린다 | WebView에 xterm.js를 넣는다 | JS 런타임과 WebView가 모두 든다. Rust 코어를 쓰려면 네이티브 모듈을 따로 만들어야 한다 (추정) | orca 모바일(Expo·React Native, xterm.js WebView)([02-orca 모바일](02-orca.md#모바일-런타임과-flutter-후보)) |

**추천(최종 결정 아님): (a) Flutter + flutter_rust_bridge를 1순위로 유지한다.** 기본 화면이 Chat UI라 대부분의 시간은 Flutter 위젯만 쓰고, 터미널은 가끔 연다. 따라서 처음에는 WebView xterm.js로 시작해도 메모리 영향이 제한적이다 (추정). 프로토콜, 암호화, 터미널 크기 계산은 Rust 코어에 두고 FFI로 공유한다. 이렇게 하면 나중에 (b)로 바꿀 때도 코어를 그대로 재사용할 수 있다. 다음 중 하나라도 실기기에서 확인되면 (b)로 전환한다.

- WebView 터미널에서 한글 조합이 깨진다.
- 터미널을 열고 닫을 때 메모리가 크게 늘어난다.
- 백그라운드 복귀 시 복구가 불안정하다.

(c)는 Rust 코어 공유가 가장 번거로워 후순위로 둔다.

## 남은 확인 사항

- gpui의 Windows 웹뷰 겹침 처리와 `gpui-webview`(wry) 동작은 시험 구현으로 확인해야 한다.
- 1~2위 후보의 실제 메모리(footprint)는 03의 고정 측정 시나리오로 측정해야 한다.
- iced 0.14와 gpui의 Windows 한국어 IME(MS 한글 입력기)는 실기기에서 확인해야 한다.
- 모바일에서 WebView xterm.js의 한글 조합과 키보드 표시에 따른 resize는 iOS·Android 실기기에서 확인해야 한다.
