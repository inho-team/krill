# krill GUI 계획 7 — Windows 원격 전용 데스크톱 앱과 GUI 단계 인수 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 Flutter 앱을 Windows로 빌드한다. 이 앱은 로컬 데몬 없이 페어링한 원격 데몬(맥미니)에만 붙는다. 이어 GUI 단계 목표 1~9를 실제 근거와 대조한 인수 문서를 남긴다.

**Architecture:**
- **빌드:** 계획 5의 데스크톱 화면과 브리지를 그대로 Windows로 빌드한다. 브리지 dylib 대신 DLL을 frb `rust_builder`(cargokit)로 포함한다.
- **원격 전용:** Windows에서는 머신 목록에서 `local`을 숨긴다. 첫 실행이면 "컴퓨터 추가"(페어링 URI 붙여넣기)로 시작한다.
- **창 모양:** Windows에서는 앱이 탭 행 오른쪽 끝에 캡션 버튼(최소화·최대화·닫기, 28px 사각)을 그리고, 레일 폭은 44다(DESIGN.md "Platform: windows").

**Tech Stack:** 계획 5와 같다. 추가로 Windows 창 제어에 `window_manager`를 쓴다(MIT, 정확한 버전으로 고정).

**Spec:** [docs/superpowers/specs/2026-12-09-krill-gui-design.md](../specs/2026-12-09-krill-gui-design.md) — 목표 3·8·9, 사용자 결정 "Windows". [DESIGN.md](../../../DESIGN.md) "Platform: windows". 선행: [계획 5](2026-12-09-krill-gui-5-desktop.md), [계획 6](2026-12-09-krill-gui-6-mobile.md)(작업 1의 cargokit 연결).

## Global Constraints

- **선행 계획:** 계획 5 전체와 계획 6 작업 1이 main에 들어간 뒤 시작한다.
- **로컬 데몬 없음:** Windows 로컬 데몬은 만들지 않는다(사용자 결정). `krill-client`의 Windows 로컬 연결은 계속 `Unsupported`다.
- **메모리:** Windows GUI 메모리는 03 시나리오로 재서 기록만 하고 통과 조건으로 두지 않는다(spec).
- **서명:** Windows 앱에 코드 서명을 하지 않는다. 배포는 zip이다. SmartScreen 경고가 뜨는 것은 알려진 제약으로 문서에 적는다.
- **입력:** `xterm_plus`의 Windows 입력기 수정(조합→확정, 클립보드 단축키)을 그대로 쓴다. Windows 한글 입력은 사용자 실기 확인으로 판정한다.
- **커밋:** 형식은 `영역(범위): 한국어 요약`이다.

## 사용자 실기 확인 (Task 2 끝)

Windows PC가 있으면 확인한다. 없으면 인수 문서에 "미확인"으로 남긴다.

1. zip을 풀어 실행한 뒤 맥미니 `krill remote pair` URI로 연결
2. 사이드바와 터미널 표시
3. 영어 입력, Ctrl-C, Ctrl+Shift+V(또는 우클릭) 붙여넣기
4. Microsoft 한글 입력기로 `echo 한글 입력 테스트`
5. 캡션 버튼(최소화·최대화·닫기)
6. 맥미니 쪽에서 데몬을 재시작한 뒤 재연결 배지와 복구

## Review Focus

1. **원격 연결이 하나도 없는 첫 실행:** 빈 사이드바가 아니라 "컴퓨터 추가" 화면이 떠야 한다. Task 1 `windows_first_run_shows_add_machine`이 고정한다.
2. **원격 머신이 꺼져 있음:** 앱이 죽지 않고, 페인마다 재연결 배지가 뜨고, 머신 메뉴에 오류 상태가 보여야 한다. Task 1 `remote_down_shows_badges_not_crash`가 고정한다.
3. **⌘ 대신 Ctrl:** 명령 팔레트는 Ctrl+Shift+P로 열려야 한다. 그 밖의 Ctrl 조합은 터미널로 가야 한다. Task 1 `ctrl_shift_p_opens_palette_on_windows`가 고정한다.
4. **창 크기:** 최소 창 크기 720×480 아래로 줄어들지 않고, 레일 폭은 44여야 한다. Task 1 `windows_rail_width_44`가 고정한다.
5. **경로 표시:** 원격 머신의 cwd(POSIX 경로)는 Windows에서도 `~/…` 형태 그대로 보여야 한다. Task 1 `remote_posix_paths_render_unchanged`가 고정한다.

---

### Task 1: Windows 타깃과 플랫폼 분기

**Files:**
- Create: `app/windows/`(`flutter create --platforms=windows .` 뒤 앱 이름·아이콘·최소 창 크기 설정), `app/lib/platform/window_chrome.dart`(macOS 신호등 자리와 Windows 캡션 버튼), `app/test/platform/windows_test.dart`
- Modify: `app/pubspec.yaml`(`window_manager`), `app/lib/desktop/shell.dart`, `app/lib/desktop/tab_row.dart`, `app/lib/desktop/rail.dart`, `app/lib/desktop/palette.dart`(단축키 플랫폼 분기), `app/lib/mobile/machines_store.dart` 또는 공용 머신 목록(Windows에서 `local` 숨김), `.github/workflows/app.yml`(windows-latest에서 `flutter test`와 `flutter build windows --release`)

**Interfaces:**
- Produces:
  - `enum DesktopPlatform { macos, windows }`, `DesktopPlatform currentDesktopPlatform()`
  - 테스트에서는 `debugDefaultTargetPlatformOverride`로 바꾼다.
  - `class WindowChrome extends StatelessWidget`
    - macOS: 신호등 자리 [12,16]만 비운다.
    - Windows: 캡션 버튼 세 개(28px, icon-button 규칙, 툴팁·접근성 이름)를 그린다.

- [ ] **Step 1: 실패하는 테스트 작성** — 위 Review Focus의 다섯 테스트와 `caption_buttons_have_labels`
- [ ] **Step 2: 실패 확인** — `flutter test test/platform/windows_test.dart` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다. Windows 빌드에서 브리지는 cargokit으로 DLL을 포함한다.
- [ ] **Step 4: 통과 확인** — `flutter test` PASS. CI의 windows 작업에서 `flutter build windows --release`가 성공한다. 로컬에서 Windows 빌드를 할 수 없으면 CI 결과로 확인한다.
- [ ] **Step 5: 커밋** — `feat(app): Windows 원격 전용 데스크톱 빌드와 캡션 버튼`

---

### Task 2: Windows 배포 zip과 실기 확인

**Files:**
- Modify: `.github/workflows/release.yml`(태그 릴리스에 Windows 앱 zip과 체크섬 추가), `docs/krill/install.md`(Windows 앱 절: 다운로드, 압축 풀기, SmartScreen 안내, 원격 머신 추가)

- [ ] **Step 1:** `release.yml`에 Windows 앱 빌드 → `krill-app-windows-x64.zip` → 기존 체크섬 단계에 포함하는 작업을 더한다. 태그 없이 `workflow_dispatch`로 한 번 돌려 산출물이 생기는지 확인한다.
- [ ] **Step 2:** 문서 절을 쓴다.
- [ ] **Step 3:** 위 "사용자 실기 확인" 6항목과 산출물 다운로드 위치를 `ask`로 보낸다. 결과를 보고에 적는다.
- [ ] **Step 4: 커밋** — `chore(release): Windows 앱 zip 배포 추가`

---

### Task 3: GUI 단계 인수 문서

**Files:**
- Create: `docs/krill/gui-acceptance.md`

**Interfaces:**
- 문서 구조: spec 목표 1~9마다 다음 네 열을 표로 둔다.
  - 판정: 통과 / 미확인 / 실패
  - 근거: 커밋 SHA, 테스트 이름, 측정값, 사용자 확인 날짜
  - 남은 일
- 측정 표:
  - macOS GUI(통과 조건 350 MB), 데몬 + holder(150 MB): 계획 5 작업 8의 JSON
  - Windows GUI, Android: 기록만
- 알려진 제약:
  - iOS 푸시 없음
  - relay 없음(같은 네트워크·VPN 전제)
  - Windows·macOS 서명 없음
  - 꼬리 1 MiB보다 오래된 화면은 복원하지 않음(재생 정리 방식)

- [ ] **Step 1:** 계획 1~6의 `worker_done` 보고와 main 커밋에서 근거를 모아 표를 채운다. 근거가 없는 목표는 "미확인"으로 두고 무엇이 필요한지 적는다. 경로는 `~`로 적고 원본 스크린샷은 넣지 않는다.
- [ ] **Step 2:** 사용자에게 문서를 보여 판정을 확인받는다.
- [ ] **Step 3: 커밋** — `docs(krill): GUI 단계 인수 기록`
