# krill GUI 계획 6 — iOS·Android 모바일 화면과 Android 푸시 수신 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 Flutter 앱(`app/`)을 iOS·Android로도 빌드한다. 화면은 DESIGN.md의 M1(세션 목록)·M2(Chat UI와 응답 카드)·M3(원시 터미널)·M4(터미널 설정)·M5(첫 연결)이다. Android는 게이트웨이를 거친 푸시를 받아 알림을 띄운다.

**Architecture:**
- **재사용:** 계획 5의 브리지(`krill-bridge`)와 Dart 모델(`MachineState`, `protocol.dart`, `agents.dart`)을 그대로 쓴다.
- **여러 머신:** 모바일은 앱이 앞에 있는 동안 페어링한 모든 머신에 붙고, 목록을 합친다.
- **폰 터미널:** 브리지에 `role: phone` attach를 더한다. 앱이 백그라운드로 가면 모든 폰 attach를 끊어 데몬이 떠날 때 정책을 적용하게 한다.
- **푸시:** Android만 `firebase_messaging`으로 data 메시지를 받아 로컬 알림을 만든다. Firebase 설정 파일(`google-services.json`)이 없으면 푸시 없이 빌드된다.

**Tech Stack:**
- 계획 5와 같다(Flutter 3.50.x, flutter_rust_bridge 2.13.0, `xterm_plus` 4.1.0).
- 모바일 Rust 빌드: frb의 `rust_builder`(cargokit)
- QR 스캔: `mobile_scanner`
- 푸시와 알림: `firebase_core`, `firebase_messaging`, `flutter_local_notifications`
- HTTP: `http`

**Spec:** [docs/superpowers/specs/2026-12-09-krill-gui-design.md](../specs/2026-12-09-krill-gui-design.md) — 목표 4·6·7·8, "여러 머신", "크기 소유", "응답 카드", "Chat UI 데이터", "Android 푸시(게이트웨이)".

이 계획이 기대는 다른 문서와 코드:
- [DESIGN.md](../../../DESIGN.md), OmD 와이어프레임 M1–M5, `copy/strings.json`의 `m1.*`–`m5.*`·`policy.*`·`conn.*`
- [계획 4](2026-12-09-krill-gui-4-push.md)의 게이트웨이 HTTP 계약과 `push.*` RPC
- [계획 5](2026-12-09-krill-gui-5-desktop.md)의 브리지·모델

## Global Constraints

- **선행 계획:** 계획 5의 작업 1~4(브리지, 앱 뼈대, 터미널 페인, 상태 모델)가 main에 들어간 뒤 시작한다. 작업 7은 계획 4가 main에 들어간 뒤 시작한다.
- **글자 기준:** 모바일 기준 폭은 390pt이고, 터치 대상은 최소 48이다. 화면 가장자리 여백은 16, 행 높이는 64다. 글자는 `mobile-body` 15, `mobile-meta` 13, 터미널은 JetBrains Mono 13이다. 글자를 200%로 키워도 줄바꿈만 하고 순서를 유지한다.
- **화면 구성:** 하단 탭 바가 없는 단일 열이다. iOS는 안전 영역 안에 키 바와 작성 칸을 둔다. Android 시스템 뒤로 가기는 한 단계 위 화면으로 간다.
- **포커스 규칙(DESIGN.md 모바일):** 화면을 옮기면 첫 포커스는 화면 제목이다. 단, 응답 필요 행에서 M2로 오면 응답 카드의 명령 블록에 포커스가 가고, 다음 포커스가 첫 선택지다. 이때 소프트 키보드는 올리지 않는다. 시트를 닫으면 그 시트를 연 컨트롤로 돌아간다.
- **떠날 때 정책:** 선택지는 폰 크기 유지 / 1·5·30분 뒤 복원이다. 컴퓨터 기본값은 데몬의 `term.size.policy`를 따른다(처음 값 5분). 앱이 백그라운드로 갈 때 묻지 않는다.
- **원격 연결만:** 모바일에는 로컬 데몬이 없다. 머신 목록에서 `local` 항목을 숨기고 원격만 쓴다.
- **푸시:** Android만 지원한다. 게이트웨이로 보내는 정보는 FCM 토큰과 데몬 서명 공개키뿐이다. 알림 문구는 앱이 kind로 만든다(`blocked` → "응답이 필요해요", `done` → "끝났어요", 영어는 DESIGN.md 용어). 터미널 제목·내용은 알림에 넣지 않는다.
- **서명:**
  - iOS는 무료 개인 팀 서명으로 사용자가 Xcode에서 기기에 설치한다. 실행자는 시뮬레이터 빌드까지만 한다.
  - Android는 디버그 서명 APK를 만든다.
  - 번들 id와 패키지는 둘 다 `dev.krill.app`이다. 최소 iOS 15, Android minSdk 26이다.
- **버전 고정:** pub 패키지는 정확한 버전으로 고정한다. 라이선스는 BSD·MIT·Apache만 쓰고, 그 밖이면 멈추고 묻는다.
- **품질:** `flutter analyze` 경고 0, `flutter test` 통과. Dart 주석은 영어로 쓴다.
- **커밋:** 형식은 `feat(app): 한국어 요약`이다.

## 사용자 실기 확인 (Task 8)

실행자는 APK 주소(`devshare apk`로 만든 테일넷 주소)와 iOS 설치 절차를 보고한다. 사용자는 폰에서 다음을 확인한다.

1. 맥미니 `krill remote pair` QR로 첫 연결
2. M1에 응답 필요 세션이 맨 위에 보임
3. 응답 카드 "예"로 권한 승인
4. Chat 답장
5. M3 터미널에서 폰 키보드로 한글 입력
6. 앱을 백그라운드로 보냄 → 5분 뒤 데스크톱 크기 복원
7. (Android, Firebase 설정 후) 화면이 꺼진 상태에서 응답 필요 알림 → 누르면 M2

## Review Focus

1. **오래된 응답 카드:** 폰이 카드를 보는 동안 데스크톱에서 먼저 답했으면 `-32012 prompt_changed`가 와야 한다. 그때 카드를 지우고 "이미 답했거나 바뀌었어요" 토스트를 보이며, 다시 보내지 않는다. Task 4 `stale_card_is_dropped`가 고정한다.
2. **응답 대기 중 답장:** `-32015 prompt_pending`이면 답장 내용은 지우지 않고, 카드에서 먼저 답하라는 안내를 보여야 한다. Task 4 `reply_while_pending_keeps_draft`가 고정한다.
3. **오프라인 머신:** 한 머신이 꺼져 있어도 다른 머신 목록은 정상이어야 한다. 꺼진 머신 행은 disabled이고 연결 상태 줄에 이유가 보인다. 모두 붙어 있으면 연결 상태 줄을 숨긴다. Task 3 `offline_machine_rows_disabled_others_live`가 고정한다.
4. **백그라운드 전환:** 앱이 `paused`가 되면 폰 attach를 모두 끊어야 한다. 다시 `resumed`면 보던 M3 터미널에 `resume`으로 다시 붙는다. Task 5 `background_detaches_and_resume_reattaches`가 고정한다.
5. **잘못된 QR·URI:** krill URI가 아니거나, 만료·사용됨·잠김이면 각각 다른 문구를 보이고 재시도할 수 있어야 한다. 앱은 죽지 않아야 한다. Task 2 `pair_errors_map_to_copy`가 고정한다.

---

### Task 1: 모바일 빌드 — iOS·Android 타깃과 Rust 교차 빌드

**Files:**
- Create: `app/ios/`, `app/android/`(`flutter create --platforms=ios,android .`로 만든 뒤 번들 id·패키지·최소 버전·앱 이름·아이콘 설정), `app/rust_builder/`(frb cargokit 연결, `crates/krill-bridge`를 가리킴), `app/integration_test/bridge_smoke_test.dart`
- Modify: `app/pubspec.yaml`(`rust_lib_krill` 경로 의존), `app/lib/main.dart`(플랫폼별 `RustLib.init`), `.github/workflows/app.yml`(Android APK 빌드 작업과 iOS 시뮬레이터 빌드 작업 추가), `crates/krill-bridge/Cargo.toml`(모바일 타깃에서 빠지는 의존성 확인)
- Test: `app/integration_test/bridge_smoke_test.dart`

**Interfaces:**
- Produces:
  - 데스크톱 macOS 빌드는 계획 5 방식을 그대로 둔다. 모바일만 cargokit을 쓴다.
  - `app/tool/build_android.sh`(`flutter build apk --debug`), `app/tool/build_ios_sim.sh`(`flutter build ios --simulator --debug`)

- [ ] **Step 1: 실패하는 테스트 작성** — `bridge_smoke_test.dart`: 앱 데이터 폴더로 `machines()`를 부르면 빈 원격 목록(또는 `local` 하나)이 오고 예외가 없다.
- [ ] **Step 2: 실패 확인** — `flutter test integration_test/bridge_smoke_test.dart -d <iOS 시뮬레이터>` → 빌드 실패.
- [ ] **Step 3: 구현** — 타깃을 추가하고 cargokit을 연결한다. Android NDK와 `rustup target add aarch64-linux-android x86_64-linux-android aarch64-apple-ios aarch64-apple-ios-sim`이 필요하다. 없으면 설치 명령을 보고에 적는다.
- [ ] **Step 4: 통과 확인** — iOS 시뮬레이터에서 통합 테스트가 통과하고, `build_android.sh`로 APK가 만들어진다. 에뮬레이터가 있으면 거기서도 통합 테스트를 돌린다.
- [ ] **Step 5: 커밋** — `feat(app): iOS·Android 빌드와 Rust 교차 빌드 연결`

---

### Task 2: M5 첫 연결과 머신 관리

**Files:**
- Create: `app/lib/mobile/first_connection.dart`, `app/lib/mobile/pair_scanner.dart`, `app/lib/mobile/machines_store.dart`, `app/test/mobile/first_connection_test.dart`
- Modify: iOS `Info.plist`(카메라 사용 문구), Android `AndroidManifest.xml`(카메라 권한)

**Interfaces:**
- Consumes: 계획 5 Task 1 `add_machine`, `machines`, `remove_machine`
- Produces:
  - 첫 실행(원격 머신 0개)이면 M5를 연다. 하나라도 있으면 M1을 연다.
  - M5 연결 방법 자리:
    - "QR 찍기"(`mobile_scanner`)
    - "주소 붙여넣기"(클립보드의 `krill://pair?…`)
    - 기기 이름 기본값은 OS 기기 모델 이름이고, 바꿀 수 있다.
  - 오류 문구 매핑(문구가 strings.json에 없으면 ko/en 둘 다 더하고 보고에 적는다):
    - URI 형식 오류 → 이 QR은 krill 연결 코드가 아니에요
    - `Rejected("expired")` → 연결 코드가 만료됐어요. 컴퓨터에서 새로 만들어 주세요
    - `Rejected("used")` → 이미 쓴 연결 코드예요
    - `Rejected("locked")` → 시도가 너무 많아요. 새 코드를 만들어 주세요
    - 연결 실패 → 컴퓨터에 연결하지 못했어요. 같은 네트워크인지 확인해 주세요
  - `machines_store.dart`: 브리지 목록에서 `local`을 빼고, 머신 이름 바꾸기와 삭제(확인 시트)를 제공한다.

- [ ] **Step 1: 실패하는 테스트 작성** (가짜 브리지)
  - `first_run_shows_m5_else_m1`
  - `pair_errors_map_to_copy`: 다섯 오류가 각각 위 문구로 보이고, "다시 시도" 버튼이 있다.
  - `paste_uri_pairs_and_navigates_to_m1`
  - `local_machine_hidden_on_mobile`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/mobile/first_connection_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 모바일 첫 연결과 머신 관리`

---

### Task 3: 여러 머신 묶기와 M1 세션 목록

**Files:**
- Create: `app/lib/mobile/fleet.dart`, `app/lib/mobile/session_list.dart`, `app/lib/mobile/session_row.dart`, `app/lib/mobile/connection_line.dart`, `app/test/mobile/session_list_test.dart`

**Interfaces:**
- Consumes: 계획 5 Task 4 `MachineState`, `groupAgents`
- Produces:
  - `class Fleet extends ChangeNotifier`
    - `Map<String, MachineState> machines`
    - `Future<void> resume()`: 모든 원격 머신에 연결하고, 실패한 머신은 30초마다 다시 시도한다
    - `void pause()`: 모든 연결을 닫는다
    - `List<SessionRef> sessions()`: `SessionRef { machineId, TermInfo }`
  - 앱 생명주기 `resumed`이면 `Fleet.resume`, `paused`이면 `Fleet.pause`를 부른다.
  - M1 화면:
    - 제목 줄: "에이전트", 정렬 전환 [우선순위 | space별], ⋯ 메뉴(터미널 설정 → M4, 컴퓨터 관리)
    - 연결 상태 줄: 모두 연결이면 숨김
    - 묶음 순서: 고정 → 응답 필요 → 끝남 → 작업 중이고, 대기는 "대기 N개"로 접는다.
    - 행 높이는 64다. 행 내용: status-mark, 제목(안 봤으면 굵게), 경과 시간, 보조 줄(space · 머신 · 미리보기)
    - 데스크톱이 폰 크기면 "데스크톱이 폰 크기" 표시와 "데스크톱 크기로"(`term.size.reclaim`) 동작을 보인다.
  - 밀기:
    - 오른쪽: 고정/읽음(앱 로컬)
    - 왼쪽: Esc 보내기(`send`로 `\x1b`, blocked·working만)
  - 행을 누르면 M2로 간다.
  - 미리보기:
    - blocked면 `prompt.title`
    - 그 밖에는 마지막 Chat 항목. 처음 화면에서는 비워 두고, M2를 한 번 연 세션만 캐시한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `groups_and_order_across_machines`: 두 머신의 세션이 한 목록에 기대 순서로 섞인다.
  - `offline_machine_rows_disabled_others_live`
  - `connection_line_hidden_when_all_connected`
  - `swipe_left_sends_escape_only_for_blocked_or_working`
  - `phone_sized_row_shows_reclaim`
  - `blocked_row_tap_opens_m2`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/mobile/session_list_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 여러 머신 세션 목록(M1)`

---

### Task 4: M2 Chat UI와 응답 카드

**Files:**
- Create: `app/lib/mobile/chat_screen.dart`, `app/lib/mobile/chat_message.dart`, `app/lib/mobile/prompt_card.dart`, `app/lib/mobile/composer.dart`, `app/test/mobile/chat_test.dart`

**Interfaces:**
- Consumes: 계획 5 Task 1 `Session.chat`·`Session.call`, 데몬 `chat.reply`·`prompt.answer`·`send`
- Produces:
  - 헤더: 뒤로, 제목, 상태 알약(응답 필요), ⋯(터미널로 전환, 데스크톱 크기로), 아래 줄 "space · 머신"
  - 대화 항목:
    - 사용자 메시지: 말풍선, 최대 폭 88%
    - 에이전트 메시지: 말풍선 없는 본문
    - 도구 호출·결과: 접힌 한 줄(`> Bash: …`)
  - 커서 없이 구독해 마지막 200개를 받는다. 위로 스크롤하면 그보다 앞은 "이전 대화는 터미널에서 보세요" 줄로 끝낸다.
  - 응답 카드(`TermInfo.prompt`가 있을 때):
    - 제목: Claude가 물어요 / Codex가 물어요
    - 명령 블록: `prompt.body`를 코드 글꼴로, 그대로 보인다.
    - 선택지: `prompt.options`의 라벨을 그대로 쓴다. 마지막 선택지는 구분선 아래 떨어뜨린다.
    - 보조 버튼:
      - [나중에]: 앱 로컬에서 카드를 접는다.
      - [멈추기]: `send` `\x1b`
      - [터미널에서 답하기]: M3로 간다.
    - `options`가 비어 있으면 [터미널에서 답하기]만 보인다.
    - 선택지를 누르면 `prompt.answer{id, index, expect: prompt.fingerprint}`를 보낸다.
  - 답장 칸:
    - 보내면 `chat.reply`를 부른다.
    - 연결이 끊긴 동안은 입력을 받고 보내기는 대기열에 넣는다. 다시 연결되면 순서대로 보낸다.
    - 전송 실패는 칸 아래 오류 문구로 보인다.
  - 포커스: 응답 필요 행에서 왔으면 명령 블록에 포커스를 두고 키보드는 올리지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `prompt_card_shows_command_and_options`
  - `answer_sends_fingerprint`
  - `stale_card_is_dropped`: `-32012`면 카드가 사라지고 토스트가 뜬다. 재전송은 없다.
  - `reply_while_pending_keeps_draft`: `-32015`면 입력 내용이 남고 안내 문구가 뜬다.
  - `empty_options_only_terminal_button`
  - `offline_reply_is_queued_then_sent`
  - `focus_lands_on_command_block_from_blocked_row`: 시맨틱 포커스가 명령 블록이다.
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/mobile/chat_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 모바일 Chat UI와 응답 카드(M2)`

---

### Task 5: M3 모바일 터미널

**Files:**
- Create: `app/lib/mobile/terminal_screen.dart`, `app/lib/mobile/key_bar.dart`, `app/lib/mobile/size_chip.dart`, `app/lib/mobile/policy_sheet.dart`, `app/lib/mobile/compose_sheet.dart`, `app/test/mobile/terminal_test.dart`
- Modify: `crates/krill-bridge/src/api/terminal.rs`(`Session::attach_phone`), 생성물 재생성, 계획 5의 `TerminalPane`(역할 매개변수 추가)

**Interfaces:**
- Produces:
  - 브리지 `Session::attach_phone(&self, id: u32, cols: u16, rows: u16, resume: Option<u64>) -> Result<Terminal>`(role phone). 기존 `attach`는 바꾸지 않는다.
  - 헤더: 뒤로, 제목, status-mark, ⋯(채팅으로 전환, 데스크톱 크기로 = `term.size.reclaim`)
  - size-chip: "폰 크기 · 떠나면 N분 뒤 복원" 또는 "폰 크기 유지". 누르면 정책 시트가 열린다.
    - 이 세션만: `term.size.set_policy{id, policy}`
    - "기본값 바꾸기"를 누르면 M4로 간다.
  - 키 바:
    - 가로 스크롤 키: esc, ctrl, alt, tab, 방향키 4개, 붙여넣기. ctrl·alt는 한 번 누르면 다음 키에만, 두 번 누르면 고정이다.
    - 오른쪽 고정 키: 작성(작성 시트: 여러 줄을 한 번에 붙여넣고 Enter), 키보드 토글, Enter
  - 핀치로 글자 크기를 바꾼다(9~24, 기기 로컬 저장).
  - 생명주기:
    - `paused`면 모든 폰 터미널을 `detach`한다(데몬이 정책을 적용한다).
    - `resumed`면 열려 있던 M3에 `resume`으로 다시 붙는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `attach_uses_phone_role`(브리지 Rust 테스트): 붙은 뒤 `ls`의 size mode가 `phone_driving`이다.
  - `ctrl_sticky_once_then_lock`
  - `compose_sheet_sends_paste_then_enter`
  - `policy_sheet_sets_session_policy`
  - `background_detaches_and_resume_reattaches`
  - `pinch_changes_font_within_bounds`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`cargo test -p krill-bridge`, `flutter test test/mobile/terminal_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 모바일 터미널(M3)과 떠날 때 정책 칩`

---

### Task 6: M4 터미널 설정

**Files:**
- Create: `app/lib/mobile/terminal_settings.dart`, `app/test/mobile/terminal_settings_test.dart`

**Interfaces:**
- 컴퓨터마다 "앱을 떠난 뒤 · <머신 이름>" 묶음을 둔다.
  - 라디오: 폰 크기 유지 / 1·5·30분 뒤 복원
  - 각 선택지 아래 데스크톱 결과 한 줄(`policy.*_desc`)
  - 현재 컴퓨터 기본값에 [기본] 태그
  - 바꾸면 `term.size.set_policy{policy}`(id 없음)
- 데몬 기본값이 1·5·30분 외의 값이면 그 값을 "N분 뒤 복원"으로 읽기 전용 표시한다.
- 글자 크기: 현재 값과 "이 기기만", 핀치 안내

- [ ] **Step 1: 실패하는 테스트 작성** — `default_policy_per_machine_saved`, `nonstandard_default_shown_read_only`, `text_size_reflects_pinch_value`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 5: 커밋** — `feat(app): 모바일 터미널 설정(M4)`

---

### Task 7: Android 푸시 수신

**Files:**
- Create: `app/lib/push/push_service.dart`, `app/lib/push/gateway_client.dart`, `app/test/push/push_test.dart`
- Modify: `app/android/app/build.gradle(.kts)`(`google-services.json`이 있을 때만 Google services 플러그인 적용), `app/pubspec.yaml`, `.gitignore`(`app/android/app/google-services.json`), `docs/krill/remote.md`(앱 쪽 푸시 설정 절)

**Interfaces:**
- Consumes: 계획 4의 게이트웨이 `POST /v1/handles`·`DELETE /v1/handles/:handle`, 데몬 `push.info`·`push.register`·`push.unregister`
- Produces:
  - `class GatewayClient { Future<String> register(Uri gateway, String token, String daemonKey); Future<void> delete(Uri gateway, String handle); }`
  - `class PushService`
    - Firebase 설정이 없으면 아무 일도 하지 않는다(`enabled == false`).
    - 머신에 연결될 때마다 다음을 차례로 한다.
      1. `push.info`를 부른다.
      2. 게이트웨이가 있으면 FCM 토큰으로 `register`를 부른다.
      3. 받은 handle로 `push.register{handle}`를 부른다.
    - 이미 같은 (토큰, 데몬 키)로 등록했으면 다시 하지 않는다. 기기 로컬에 기록한다.
    - 토큰이 바뀌면 모든 머신에 다시 등록한다.
    - 머신을 삭제하면 `push.unregister`와 게이트웨이 `delete`를 부른다.
  - 백그라운드 메시지 처리:
    - data `kind`로 현지화 문구를 만들어 로컬 알림을 띄운다. 채널 이름은 "에이전트 알림"이다.
    - 알림 payload에는 `daemon`(키 앞 8자)과 `term`을 둔다.
    - 알림을 누르면 키 앞 8자가 맞는 머신의 그 터미널 M2를 연다. 맞는 머신이 없으면 M1을 연다.
    - `test` kind는 "알림 시험이에요"다.
  - Android 13 이상에서는 알림 권한을 요청한다. 첫 연결 성공 직후 한 번만 묻는다.

- [ ] **Step 1: 실패하는 테스트 작성** (가짜 HTTP·가짜 FCM)
  - `registers_once_per_token_and_daemon`
  - `token_refresh_reregisters_all_machines`
  - `remove_machine_unregisters`
  - `notification_text_by_kind_and_locale`
  - `tap_opens_matching_session_or_list`
  - `disabled_without_firebase_config`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/push`)
- [ ] **Step 5: 문서** — `docs/krill/remote.md`의 "Android 푸시" 절에 앱 쪽 설정을 덧붙인다(`google-services.json` 위치와 빌드). 계획 4 README의 게이트웨이 배포 절과 이어지게 쓴다.
- [ ] **Step 6: 커밋** — `feat(app): Android 푸시 수신과 게이트웨이 등록`

---

### Task 8: 실기 빌드와 측정 기록

**Files:**
- Modify: `docs/krill/install.md`(모바일 설치 절: APK, iOS Xcode 무료 개인 팀 설치)

- [ ] **Step 1:** 릴리스 APK(디버그 서명)를 만들고 `devshare apk`로 테일넷 설치 주소를 만든다. iOS는 `open app/ios/Runner.xcworkspace` 뒤 서명 팀 선택 → 기기 실행 절차를 문서에 적는다.
- [ ] **Step 2:** Android 에뮬레이터나 기기에서 M1 + 세션 3개 + M3 하나를 연 상태의 메모리를 `adb shell dumpsys meminfo dev.krill.app`의 TOTAL PSS로 기록한다. 통과 조건이 아니라 기록만 한다(spec).
- [ ] **Step 3:** 위 "사용자 실기 확인" 7항목을 `ask`로 사용자에게 보내고, 받은 결과를 보고에 적는다. 고칠 것이 나오면 해당 Task로 돌아간다.
- [ ] **Step 4: 커밋** — `docs(krill): 모바일 앱 설치와 측정 기록`
