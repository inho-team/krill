# krill GUI 계획 5 — Flutter 앱 기반과 macOS 데스크톱 화면 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS 데스크톱 앱을 만든다. 로컬 데몬이나 페어링한 원격 데몬에 붙고, DESIGN.md D1(사이드바·탭·분할 페인)·D2(팔레트·이동)·D3(Files·Changes)를 그린다. 측정 시나리오(터미널 10개)에서 GUI 350 MB 이하를 확인한다.

**Architecture:**
- **Rust 브리지:** `crates/krill-bridge`(frontend 계층)가 flutter_rust_bridge 2.13.0으로 `krill-client`를 감싼다. API는 작게 유지한다.
  - 머신 관리
  - 연결
  - JSON RPC 호출
  - 이벤트 스트림
  - 터미널 attach
  - Chat 스트림
- **Dart 쪽:** 타입 모델, 상태, 화면은 Flutter 프로젝트 `app/`의 Dart가 맡는다.
- **터미널:** `xterm_plus`로 그린다. attach 결과의 `replay_bytes`만큼은 터미널 자동 응답을 PTY로 보내지 않는다.
- **레이아웃:** 데몬 문서(`layout.get/set`)를 그대로 그리고, 편집은 `rev`를 확인해 통째로 저장한다.

**Tech Stack:**
- Flutter stable 3.50.x / Dart 3.14.x
- flutter_rust_bridge 2.13.0
- `xterm_plus` 4.1.0
- Rust 1.96.1
- 글꼴: Geist, Pretendard 1.3.9, JetBrains Mono 2.304. 모두 OFL이고 라이선스 전문을 함께 넣는다.

**Spec:** [docs/superpowers/specs/2026-12-09-krill-gui-design.md](../specs/2026-12-09-krill-gui-design.md) — 목표 2·8·9, "앱 구조", "여러 머신", "space와 레이아웃", "버전", "측정". [DESIGN.md](../../../DESIGN.md) 전체와 OmD 와이어프레임 D1–D3, 문구 `.omd/runs/run-2026-12-08T23-10-19-131Z-…/copy/strings.json`. spike 코드는 브랜치 `dev-inho/krill-spike-flutter`의 `spikes/flutter-desktop/`(frb 연결·dylib 포함 방식 참고).

## Global Constraints

- **메모리:** 03 시나리오(창 1개, 사이드바 펼침, 셸 터미널 10개 중 4개 분할 표시)에서 GUI footprint 350 MB 이하가 통과 조건이다(사용자 결정). 앱은 상주 보조 프로세스를 만들지 않는다.
- **시각 기준:** DESIGN.md의 토큰 이름과 값을 그대로 쓴다.
  - 어두운 테마만 쓴다.
  - 산호색(`brand.coral`)은 로고와 아이콘에만 쓴다.
  - 블러와 반투명 겹침을 쓰지 않고, 장식 애니메이션도 쓰지 않는다. 시스템의 동작 줄이기 설정을 따른다.
- **상태 표시:** 상태 낱말은 DESIGN.md 용어를 쓴다(응답 필요/Needs you, 끝남/Done, 작업 중/Working, 대기/Idle). `!`는 blocked에만, `●`는 done에만 쓴다. 색만으로 상태를 구분하지 않는다.
- **단축키:** 앱 단축키는 ⌘⇧P 하나다(명령 팔레트). 그 밖의 Ctrl·⌘ 조합은 터미널로 보낸다. ⌘V(붙여넣기)·⌘C(선택 복사)는 터미널 위젯의 표준 동작을 쓴다.
- **언어:** OS 언어가 한국어면 한국어, 아니면 영어다. 문구는 OmD `strings.json`의 키를 따른다.
- **경계:** 데몬은 그리지 않고 앱은 데몬을 품지 않는다. 앱은 브리지를 통해서만 데몬과 이야기한다. 색·선택·포커스·줌·패널 열림·고정(pin)은 앱 로컬 상태다.
- **Rust 규칙:** 브리지 크레이트도 workspace lint와 `scripts/check-rust.sh`를 통과한다. frb가 만든 `frb_generated.rs`만 가장 좁은 범위의 `#[expect(...)]`로 연다(이유 문자열 필수). 손으로 쓴 `api` 모듈은 예외 없이 lint를 통과해야 한다.
- **Dart 규칙:** `flutter analyze` 경고 0과 `flutter test` 통과가 필수다. Dart 주석은 영어로 쓴다.
- **버전 고정:** pub 패키지는 정확한 버전으로 고정하고 `pubspec.lock`을 커밋한다.
- **서명:** macOS 서명은 ad-hoc이다(Developer ID는 나중, 사용자 결정). 번들 id는 `dev.krill.app`, 최소 macOS는 12.0이다.
- **커밋:** 형식은 `영역(범위): 한국어 요약`이다. 영역은 `feat(app)`·`feat(bridge)`처럼 쓴다.

## 사용자 실기 확인 (Task 3 끝)

자동 입력 시험은 실물 키보드의 한글 조합 표시를 재현하지 못한다([spike 결과](../../krill/flutter-spike-results.md) "다른 Mac 재현"). 그래서 Task 3 끝에 사용자가 맥북에서 다음을 직접 확인한다. 실행자는 앱을 띄울 명령과 확인 항목을 보고한다.

1. `echo english-ok` 입력
2. `sleep 30` 뒤 Ctrl-C
3. Cmd-V 붙여넣기
4. 두벌식으로 `echo 한글 입력 테스트`: 조합 중 표시가 보이고, 확정 뒤 출력이 정확한지
5. `가` 조합 중 Backspace 두 번으로 완전 취소
6. ABC로 전환한 직후 `abc`

## Review Focus

1. **데몬 연결이 끊겼다 돌아옴:** 각 페인에 "재연결 중…" 배지가 뜨고, 1초 간격으로 다시 붙어야 한다. 다시 붙을 때는 `resume`을 보내 화면이 두 번 그려지지 않아야 한다. 전역 배너는 띄우지 않는다. Task 3 `pane_reconnects_with_resume`, Task 5 `daemon_restart_shows_badges_then_recovers`가 고정한다.
2. **다른 기기가 레이아웃을 동시에 바꿈:** `stale_rev`면 최신 문서를 다시 받아 내 편집을 다시 적용하고 한 번만 재시도해야 한다. 그래도 실패하면 토스트로 알린다. Task 4 `layout_edit_retries_once_on_stale_rev`가 고정한다.
3. **재생 중 자동 응답:** attach 직후 `replay_bytes` 안의 질의에 대한 답이 PTY로 가지 않아야 한다. Task 3 `replay_answers_are_not_sent`가 고정한다.
4. **폰이 크기를 가져감:** 그 페인에 phone-driving 띠가 뜨고, 데스크톱 입력은 막혀야 한다. 되찾기 뒤에는 입력이 다시 되어야 한다. Task 5 `phone_driving_blocks_input_until_take_back`이 고정한다.
5. **종료된 터미널을 가리키는 페인:** 레이아웃에 남은 종료 터미널은 페인에 "끝남"과 종료 코드를 보여야 하고, 다시 attach를 시도하지 않아야 한다. Task 5 `exited_pane_shows_exit_and_does_not_attach`가 고정한다.

---

### Task 1: 브리지 크레이트 `krill-bridge`

**Files:**
- Create:
  - `crates/krill-bridge/Cargo.toml`(`crate-type = ["staticlib", "cdylib", "rlib"]`, `[lints] workspace = true`, `flutter_rust_bridge = "=2.13.0"`)
  - `crates/krill-bridge/src/lib.rs`, `crates/krill-bridge/src/frb_generated.rs`(생성물)
  - `crates/krill-bridge/src/api.rs`
  - `crates/krill-bridge/src/api/machines.rs`, `crates/krill-bridge/src/api/session.rs`, `crates/krill-bridge/src/api/terminal.rs`
  - `app/flutter_rust_bridge.yaml`(`rust_root: ../crates/krill-bridge`, `rust_input: crate::api`, `dart_output: lib/src/rust`)
- Modify: `architecture.toml`(`krill-bridge = "frontend"`), `Cargo.lock`, `deny.toml`(필요하면 frb 의존성 라이선스 확인만, 허용 목록 밖이면 멈추고 묻기)
- Test: `crates/krill-bridge/tests/bridge.rs`(krill-client 테스트 픽스처 방식으로 임시 데몬)

**Interfaces:**
- Produces (Rust, frb로 Dart에 노출):
  - `pub struct MachineInfo { pub id: String, pub name: String, pub kind: MachineKind, pub addresses: Vec<String> }`. `MachineKind`는 `Local | Remote`
  - `pub fn machines(app_dir: String) -> Result<Vec<MachineInfo>>`: 첫 항목은 늘 `id: "local"`, 이름은 `this_computer`다. 이름은 Dart가 현지화한다.
  - `pub fn add_machine(app_dir: String, pair_uri: String, name: String, device_name: String) -> Result<MachineInfo>`: `Client::pair`로 페어링한 뒤 `<app_dir>/machines.json`과 `<app_dir>/keys/<id>`(0600)에 저장한다
  - `pub fn remove_machine(app_dir: String, id: String) -> Result<()>`
  - `#[frb(opaque)] pub struct Session`
  - `pub fn connect(app_dir: String, machine_id: String, daemon_exe: Option<String>) -> Result<Session>`:
    - `local`이면 `~/.krill` 기본 세션에 `ConnectOptions`로 붙는다. `daemon_exe`가 없으면 `~/.krill/bin/krill-daemon`을 쓰고 autostart한다. hello client 종류는 desktop이다.
    - 원격이면 `connect_remote`로 붙는다.
  - `Session::call(&self, method: String, params_json: String) -> Result<String>`: 결과 JSON 문자열. RPC 오류는 `"rpc:<code>:<message>"` 형태의 오류 문자열이다.
  - `Session::events(&self, sink: StreamSink<String>) -> Result<()>`: NDJSON 이벤트 줄을 그대로 넘긴다. 끝나면 `sink.add_error("closed:<reason>")`
  - `Session::chat(&self, id: u32, cursor: Option<u64>, sink: StreamSink<String>) -> Result<()>`
  - `#[frb(opaque)] pub struct Terminal`
  - `Session::attach(&self, id: u32, cols: u16, rows: u16, resume: Option<u64>) -> Result<Terminal>`: role은 desktop
  - `Terminal::info(&self) -> AttachInfo { replay_bytes: u64, live_start: u64, lost: bool }`
  - `Terminal::output(&self, sink: StreamSink<Vec<u8>>)`: spike의 `output`과 같은 방식이다. 닫히면 `add_error("closed:<reason>")`
  - `#[frb(sync)] Terminal::write(&self, bytes: Vec<u8>) -> Result<()>`
  - `#[frb(sync)] Terminal::resize(&self, cols: u16, rows: u16) -> Result<()>`
  - `Terminal::detach(&self)`
- 키 파일·machines.json의 쓰기는 임시 파일을 만든 뒤 rename한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `local_connect_call_ls`: 임시 `KRILL_HOME`의 데몬에 `connect` → `call("ls","{}")` 결과에 `terms`가 있다.
  - `attach_reports_replay_and_streams_output`: 터미널을 만들고 `attach`하면 `info().replay_bytes`가 꼬리 길이와 같다. 이어 `write(b"echo hi\r")` 뒤 출력에 `hi`가 있다.
  - `pair_and_connect_remote`: 데몬에서 원격을 켜고 `remote.pairOffer` URI로 `add_machine`한 뒤 `connect`로 `ls`가 된다. 키 파일 모드는 0600이다.
  - `remove_machine_deletes_key`
  - `rpc_error_string_format`: 없는 메서드 호출 오류가 `rpc:-32601:`로 시작한다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-bridge` → FAIL.
- [ ] **Step 3: 구현과 코드 생성** — API를 쓰고 `cd app && flutter_rust_bridge_codegen generate`로 생성물을 만든다. `lib.rs`에서 생성 모듈에 필요한 `#[expect(lint, reason = "generated by flutter_rust_bridge")]`만 단다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-bridge && scripts/check-rust.sh` → PASS.
- [ ] **Step 5: 커밋** — `feat(bridge): Flutter용 krill 브리지 크레이트 추가`

---

### Task 2: Flutter 앱 뼈대 — 테마 토큰, 글꼴, 현지화, macOS 창

**Files:**
- Create:
  - `app/pubspec.yaml`, `app/pubspec.lock`, `app/analysis_options.yaml`(`flutter_lints` + `prefer_const_constructors`)
  - `app/lib/main.dart`
  - `app/lib/theme/tokens.dart`(DESIGN.md 토큰 상수), `app/lib/theme/theme.dart`
  - `app/lib/l10n/app_ko.arb`, `app/lib/l10n/app_en.arb`(strings.json에서 옮김), `app/l10n.yaml`
  - `app/assets/fonts/`(Geist, Pretendard, JetBrains Mono, 각 OFL 전문)
  - `app/macos/`(Runner: 번들 id `dev.krill.app`, 최소 12.0, 샌드박스 없음, 제목 표시줄 숨김과 신호등 [12,16], 최소 창 크기 720×480, 브리지 dylib 포함 빌드 단계, 앱 아이콘은 `assets/brand/icon.png`에서 생성)
  - `app/tool/build.sh`(`pub get` → codegen → `cargo build -p krill-bridge --release` → `flutter build macos`)
  - `app/test/theme_test.dart`
- Modify: `THIRD_PARTY.md`(글꼴 3종과 `xterm_plus` 표기), `.gitignore`(`app/build/`, `app/.dart_tool/`)

**Interfaces:**
- Produces:
  - `abstract final class KrillColors`: `surfaceCanvas = Color(0xFF131518)` 등 DESIGN.md 색 토큰 전부. 이름은 토큰 경로를 camelCase로 바꾼 것이다(예: `status.blocked-chip` → `statusBlockedChip`).
  - `KrillSizes`, `KrillRadius`, `KrillSpace`, `KrillType`(type role마다 `TextStyle`. 한글 대체 글꼴은 `fontFamilyFallback: ['Pretendard']`, 숫자는 tabular)
  - `ThemeData krillTheme()`
- 문구 키는 strings.json 키에서 `.`을 `_`로 바꾼 이름을 쓴다(예: `d1.agents.blocked` → `d1_agents_blocked`).

- [ ] **Step 1: 실패하는 테스트 작성** (`theme_test.dart`)
  - `tokens_match_design_md`: 색 토큰 다섯 개(`surfaceCanvas`, `statusBlocked`, `statusDone`, `accentBase`, `textPrimary`)가 DESIGN.md 값과 같다.
  - `terminal_style_uses_jetbrains_mono_14`
  - `ko_and_en_have_same_keys`: 두 arb의 키 집합이 같다.
- [ ] **Step 2: 실패 확인** — `cd app && flutter test` → FAIL.
- [ ] **Step 3: 구현** — 위 파일을 만든다. 글꼴 파일은 각 공식 릴리스에서 받아 넣고, 출처 URL과 버전을 `THIRD_PARTY.md`에 적는다.
- [ ] **Step 4: 통과 확인** — `flutter analyze`(경고 0), `flutter test`, `app/tool/build.sh`로 빈 창이 뜨는 앱이 빌드된다.
- [ ] **Step 5: 커밋** — `feat(app): Flutter 앱 뼈대와 디자인 토큰 추가`

---

### Task 3: 터미널 페인 위젯과 입력 검증

**Files:**
- Create: `app/lib/terminal/terminal_pane.dart`, `app/lib/terminal/replay_gate.dart`, `app/test/terminal/replay_gate_test.dart`, `app/tool/input_check.sh`(spike `tool/input.swift`·`measure.py --input-only`를 이 앱에 맞게 옮긴 자동 입력 시험)
- Modify: `app/pubspec.yaml`(`xterm_plus: 4.1.0`)

**Interfaces:**
- Consumes: Task 1 `Session.attach`, `Terminal.output/write/resize/detach/info`
- Produces:
  - `class ReplayGate { ReplayGate(int replayBytes); void consumed(int n); bool get replaying; }`: 받은 바이트 수가 `replayBytes`에 닿으면 `replaying == false`
  - `class TerminalPane extends StatefulWidget { final Session session; final int termId; final bool inputBlocked; final VoidCallback? onFocus; }`
- 동작:
  - 출력은 스트리밍 UTF-8 디코더로 `Terminal.write`에 넣는다(spike와 같다).
  - `ReplayGate.replaying` 동안 `onOutput`(터미널 자동 응답 포함)을 버린다. 사용자의 키 입력은 그동안 보류했다가 재생이 끝난 뒤 보낸다.
  - 연결이 끊기면 마지막으로 받은 절대 위치(`live_start` + 그 뒤 받은 바이트)를 `resume`으로 1초 간격으로 다시 붙는다.
  - `inputBlocked`가 참이면 키 입력을 보내지 않는다.
  - 터미널 글꼴은 JetBrains Mono 14, 색은 `text.terminal`, 선택 색은 `selection.terminal`이다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `replay_gate_switches_after_replay_bytes`(유닛)
  - `replay_answers_are_not_sent`(위젯 테스트, 가짜 Terminal 어댑터): 재생 바이트에 `ESC[6n`이 있어도 `write`가 호출되지 않는다.
  - `keys_during_replay_are_sent_after`: 재생 중 누른 키가 재생 뒤 순서대로 간다.
  - `pane_reconnects_with_resume`: 가짜 세션이 스트림을 닫으면 1초 뒤 `attach(resume: 마지막 위치)`가 불린다.
- [ ] **Step 2: 실패 확인** — `flutter test test/terminal` → FAIL.
- [ ] **Step 3: 구현** — 브리지 타입을 감싼 얇은 어댑터 인터페이스를 두어 위젯 테스트에서 가짜로 바꿀 수 있게 한다.
- [ ] **Step 4: 통과 확인** — `flutter test` → PASS.
- [ ] **Step 5: 자동 입력 시험** — 맥미니에서 `app/tool/input_check.sh`를 돌린다. 영어, Ctrl-C, 화살표, Cmd-V, ABC 전환은 통과해야 한다. 한글 합성 이벤트 결과(`echo 한글 입력 테스트`가 그대로 나오는지)는 기록만 한다.
- [ ] **Step 6: 커밋** — `feat(app): xterm_plus 터미널 페인과 재생 중 자동 응답 차단`
- [ ] **Step 7: 사용자 실기 확인 요청** — 위 "사용자 실기 확인" 6개 항목과 앱 실행 명령을 보고한다. 결과에 따라 고칠 것이 생기면 이 Task로 돌아온다.

---

### Task 4: 머신 상태 모델 — 이벤트, 터미널 목록, 레이아웃, 에이전트 묶음

**Files:**
- Create: `app/lib/model/protocol.dart`(TermInfo·Event·Layout·Node·TermSize·Prompt JSON 모델), `app/lib/model/machine_state.dart`, `app/lib/model/layout_editor.dart`, `app/lib/model/agents.dart`, `app/test/model/*_test.dart`

**Interfaces:**
- Consumes: Task 1 `Session.call/events`
- Produces:
  - `class MachineState extends ChangeNotifier`
    - 필드: `Map<int, TermInfo> terms`, `Layout layout`, `ConnectionPhase phase`(`connecting | live | reconnecting`)
    - `Future<void> start()`: `events` 구독. `snapshot`이면 전체를 교체하고, `created|status|size|exited|agent`면 그 터미널만 `ls`로 다시 읽어 갱신한다. `layout`이면 `layout.get`, `missed`면 다음 `snapshot`을 기다린다.
  - `List<AgentGroup> groupAgents(Iterable<TermInfo> terms, Set<int> pinned)`: 순서는 pinned → blocked → done → working → idle이고, 그룹 안은 최근 상태 변화 순이다. `agent`가 없는 셸 터미널은 넣지 않는다.
  - `class LayoutEditor`
    - `Future<Layout> apply(Layout Function(Layout current) edit)`: `layout.set(expect_rev)`. `-32009`면 `layout.get` 뒤 `edit`를 다시 적용해 한 번 더 보낸다. 그래도 실패하면 `LayoutConflict`를 던진다.
    - 편집 함수: `addSpace(path, name)`, `addTab(spaceId)`, `splitPane(tabId, paneTerm, SplitDir)`, `closePane`, `renameTab`, `moveTab`, `setRatio`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `snapshot_then_status_updates_term`
  - `group_order_and_idle_excluded_shells`: 섞인 상태 6개의 그룹 순서가 기대와 같다.
  - `layout_edit_retries_once_on_stale_rev`: 첫 `set`이 `-32009`면 `get` 뒤 재적용한 두 번째 `set`이 간다. 두 번째도 실패하면 `LayoutConflict`.
  - `split_and_close_keep_tree_valid`: 분할·닫기 뒤 페인 수와 트리 깊이가 상한 안이다.
- [ ] **Step 2: 실패 확인** — `flutter test test/model` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다.
- [ ] **Step 4: 통과 확인** — `flutter test` → PASS.
- [ ] **Step 5: 커밋** — `feat(app): 머신 상태와 레이아웃 편집 모델 추가`

---

### Task 5: D1 주 화면

**Files:**
- Create: `app/lib/desktop/shell.dart`(사이드바 | 작업 열), `app/lib/desktop/sidebar.dart`, `app/lib/desktop/rail.dart`, `app/lib/desktop/tab_row.dart`, `app/lib/desktop/sheet.dart`(분할 트리 → 페인), `app/lib/desktop/pane_frame.dart`(헤더·포커스 테두리·흐림·띠·배지), `app/lib/desktop/phone_size_strip.dart`, `app/lib/desktop/toasts.dart`, `app/lib/widgets/status_mark.dart`, `app/lib/widgets/icon_button.dart`, `app/lib/desktop/machine_switcher.dart`(머신 추가: 페어링 URI 붙여넣기), `app/test/desktop/*_test.dart`
- Modify: `app/lib/main.dart`

**Interfaces:**
- Consumes: Task 3 `TerminalPane`, Task 4 `MachineState`·`LayoutEditor`·`groupAgents`, 데몬 RPC `term.size.reclaim`·`term.size.restore_all`, `run`(새 탭의 셸), `kill`·`rm`(페인 닫기 확인 뒤)
- 화면 요소(DESIGN.md 컴포넌트 이름 그대로):
  - 사이드바(268, 44~480 조절): search-field(누르면 팔레트), "이동…", Spaces(space-row, +), Agents(agent-section-header + agent-row, blocked 헤더의 이동 버튼), 바닥의 machine-switcher
  - 좁은 창에서는 레일(76): space 글리프와 blocked/done 표시
  - 탭 행 46: tab(상태, 더블클릭 이름 바꾸기, 끌어 옮기기), 새 탭 +, panel-toggle
  - 시트: 페인 간격 8. pane 헤더 32(아이콘·이름·~/cwd·브랜치·상태). 포커스 페인은 accent 1px 테두리, 나머지는 15% 흐림.
  - phone-size-strip:
    - phone-driving: "되찾기" → `term.size.reclaim`, 입력 막음
    - phone-sized: "데스크톱 크기로" → `term.size.reclaim`, "이 컴퓨터 전부 데스크톱 크기로" → `term.size.restore_all`
  - reconnect-badge: 페인 오른쪽 아래 "재연결 중…"
  - toast: 오른쪽 아래, 폭 340. 응답 필요 토스트는 누르면 그 에이전트 페인으로 간다. 오류·경고는 8초, 나머지는 5초.
  - agent-row를 누르면 그 터미널이 있는 space·탭·페인으로 포커스를 옮긴다. 레이아웃에 없으면 현재 space에 새 탭으로 연다.
  - 빈 Agents, 빈 space 상태는 와이어프레임 D1 ③④ 문구를 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성** (위젯 테스트, 가짜 MachineState)
  - `blocked_row_focuses_pane`: blocked agent-row 탭 → 해당 페인의 포커스 테두리가 켜지고 탭이 활성이 된다.
  - `phone_driving_blocks_input_until_take_back`: size `phone_driving`이면 띠가 보이고 페인 `inputBlocked == true`다. "되찾기"를 누르면 `term.size.reclaim{id}` 호출 뒤 입력이 풀린다.
  - `phone_sized_restore_all_calls_rpc`
  - `exited_pane_shows_exit_and_does_not_attach`
  - `daemon_restart_shows_badges_then_recovers`: phase `reconnecting`이면 모든 페인에 배지가 뜨고, 전역 배너는 없다.
  - `narrow_window_collapses_to_rail`: 폭 720이면 레일 76이다.
  - `blocked_toast_appears_once_per_transition`
- [ ] **Step 2: 실패 확인** — `flutter test test/desktop` → FAIL.
- [ ] **Step 3: 구현** — 위 요소를 만든다. 값은 `tokens.dart`만 쓴다(숫자를 직접 쓰지 않는다).
- [ ] **Step 4: 통과 확인** — `flutter analyze && flutter test` → PASS. 앱을 띄워 로컬 데몬에서 새 탭, 분할, 닫기, 에이전트 이동을 손으로 한 번씩 확인한다.
- [ ] **Step 5: 커밋** — `feat(app): 데스크톱 주 화면(사이드바·탭·분할 페인) 추가`

---

### Task 6: D2 명령 팔레트와 이동

**Files:**
- Create: `app/lib/desktop/palette.dart`, `app/lib/desktop/goto_picker.dart`, `app/lib/desktop/fuzzy.dart`, `app/test/desktop/palette_test.dart`

**Interfaces:**
- 동작:
  - ⌘⇧P로 연다. 위치는 위에서 60, 폭은 620이다.
  - 고정 명령 4개: 이동…, 사이드바로, 탭 행으로, 패널로.
  - 그룹 순서: 최근, 탭, 페인, space, 에이전트, 창, 앱. 행 높이 32, 10행이 보이고 일치한 글자는 accent로 칠한다.
  - 결과가 없으면 빈 결과로 보인다(오류가 아니다).
  - 이동 창: space별로 묶고 blocked를 먼저 둔다. "+ 새 탭", "+ 새 space", "조용한 space N개 더 보기"를 둔다.
  - `fuzzy.dart`: `int? score(String query, String text)`. 대소문자를 무시하고, 한글은 완성형 글자 단위로 연속 부분 일치에 가산점을 준다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `shortcut_opens_palette_and_escape_closes`
  - `ctrl_letters_still_reach_terminal`: 팔레트가 닫혀 있으면 Ctrl-C가 페인 `write`로 간다.
  - `goto_lists_blocked_first`
  - `no_results_is_empty_state`
  - `fuzzy_scores_prefix_higher`
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`flutter test test/desktop/palette_test.dart`)
- [ ] **Step 5: 커밋** — `feat(app): 명령 팔레트와 이동 창 추가`

---

### Task 7: D3 Files·Changes 패널과 데몬 `fs.list`

**Files:**
- Create: `crates/krill-protocol/src/fs.rs`, `crates/krill-daemon/src/server/methods/fs.rs`, `crates/krill-daemon/tests/rpc/fs.rs`, `app/lib/desktop/side_panel.dart`, `app/test/desktop/side_panel_test.dart`
- Modify: `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/api.rs`(`METHODS`), `crates/krill-daemon/src/server/methods.rs`

**Interfaces:**
- Produces (데몬):
  - `FS_LIST = "fs.list"`: `{ path: String }` → `{ entries: Vec<FsEntry>, truncated: bool }`. `FsEntry { name: String, dir: bool }`이다.
  - 한 단계만 읽고 이름순으로 정렬하며 최대 2000개다. `.git`은 뺀다.
  - 없는 경로는 `-32016 "not_found"`다(번호가 이미 쓰이면 다음 빈 번호).
- 앱 패널:
  - 오른쪽 368(280~900 조절), 배경 chrome, 헤더 32(이름 · space · 브랜치 · ✕)
  - Files: 트리 행 30이고, 폴더를 펼칠 때 `fs.list`를 부른다.
  - Changes: `git.status` 결과를 M/A/D 글자 · 경로로 보이고, 누르면 `git.diff`를 보인다.
  - 상태:
    - 로딩: 글자만 쓰고 스피너는 없다.
    - 빈 상태: "커밋하지 않은 변경이 없어요"
    - 오류: "폴더가 없어요"
  - 열림 여부는 space별로 앱 로컬에 기억한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `fs_list_sorts_and_hides_git`, `fs_list_truncates_at_2000`, `fs_list_missing_path_error`(daemon)
  - `changes_empty_state_text`, `missing_folder_error_text`, `panel_open_state_per_space`(앱 위젯)
- [ ] **Step 2–4: 실패 확인 → 구현 → 통과 확인** (`cargo test -p krill-daemon --test rpc fs`, `flutter test test/desktop/side_panel_test.dart`, `scripts/check-rust.sh`)
- [ ] **Step 5: 커밋** — `feat(app): Files·Changes 패널과 fs.list RPC 추가`

---

### Task 8: 메모리 측정과 CI

**Files:**
- Create: `app/tool/measure.py`(spike `measure.py`의 footprint 방식 재사용), `.github/workflows/app.yml`
- Modify: `docs/krill/install.md`(앱 빌드·실행 절)

**Interfaces:**
- `measure.py`는 03 시나리오를 만든다.
  - 임시 `KRILL_HOME`, 셸 터미널 10개, 레이아웃은 탭 하나에 4분할 + 나머지 6개는 다른 탭, 사이드바 펼침
  - release 앱을 띄우고, 각 터미널에 `seq 1 20000`을 출력한 뒤 5초 안정화한다.
  - 앱 footprint를 3회 재서 중앙값을 낸다. 데몬 + holder는 `krill doctor --memory --json`으로 잰다.
  - JSON으로 출력한다: `{gui_mib, daemon_mib, holders_mib, pass: gui_mib <= 350}`
- `app.yml`: macOS runner에서 `flutter analyze`, `flutter test`, `app/tool/build.sh`(release)를 돈다.

- [ ] **Step 1:** `measure.py`를 쓰고 맥미니에서 실행한다. 결과 JSON을 보고에 넣는다. 350 MB를 넘으면 멈추고, 상위 원인(이미지 캐시, 스크롤백 줄 수 등)을 조사해 보고한다.
- [ ] **Step 2:** `app.yml`을 더하고 브랜치 push에서 통과를 확인한다.
- [ ] **Step 3:** `docs/krill/install.md`에 앱 빌드·실행과 원격 머신 추가(페어링 URI 붙여넣기)를 적는다.
- [ ] **Step 4: 커밋** — `chore(app): 앱 메모리 측정 스크립트와 CI 추가`
