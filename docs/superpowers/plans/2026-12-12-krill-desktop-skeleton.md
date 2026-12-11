# krill 데스크톱 골격(gpui) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** gpui로 그린 `krill-desktop` 창에서 데몬 터미널 하나를 붙여 쓰고(입력, 한글 조합, 크기 변경), 사이드바에서 터미널을 고르거나 새로 연다.

**Architecture:** `krill-desktop`은 frontend 계층의 바이너리 크레이트다. 데몬과는 `krill-client`로만 이야기한다. gpui에 묶이지 않는 로직(키 인코딩, 화면 격자, 셀 크기 계산, 데몬 호출)은 `lib.rs` 아래 모듈로 두고 단위 시험한다. gpui 뷰(`app`, `sidebar`, `terminal_view`)는 얇게 두고 실제 앱 실행으로 확인한다. 출력은 읽기 스레드가 vt100에 넣은 뒤 채널로 알리고, 뷰는 알림을 받을 때만 다시 그린다(스파이크의 16 ms 폴링을 없앤다).

**Tech Stack:** Rust 1.100.1, `gpui-pre`·`gpui-pre-platform` `=0.3.14`(features `font-kit`, `runtime_shaders`), `vt100 =0.18.1`, `futures`(gpui 트리에 이미 있는 버전), `krill-client`, `krill-protocol`.

**Spec:** [docs/superpowers/specs/2026-12-11-krill-rust-desktop-design.md](../specs/2026-12-11-krill-rust-desktop-design.md) 2단계

## Global Constraints

- gpui는 crates.io `gpui-pre`·`gpui-pre-platform` `=0.3.14`를 정확한 버전으로 쓴다. 소스를 저장소에 복사하지 않는다. `gpui-component`는 쓰지 않는다.
- `krill-desktop`은 `architecture.toml [crates]`에 `frontend`로 등록하고 `[lints] workspace = true`를 넣는다. 의존하는 workspace 크레이트는 `krill-client`, `krill-protocol`뿐이다.
- 배포 코드에서 `unwrap`·`expect`·`panic!`·`println!`·`eprintln!`·`process::exit`·인덱스 접근을 쓰지 않는다. 시작 실패도 창 안에 한국어 문구로 보여 준다.
- 상주 보조 프로세스를 만들지 않는다. 데몬이 없으면 `krill-client`의 autostart로 띄운다.
- 데몬 실행 파일은 `KRILL_DAEMON_EXE`가 있으면 그것을, 없으면 `<KRILL 홈>/bin/krill-daemon{EXE_SUFFIX}`를 쓴다(`krill-bridge`의 `installed_daemon`과 같은 규칙).
- `krill-desktop`은 macOS와 Windows CI에서 `scripts/check-rust.sh`를 통과해야 한다. Windows 한글 IME 확인은 3단계로 미룬다.
- 시험과 실행 확인은 격리된 데몬(`KRILL_HOME`, `KRILL_SESSION`을 임시 경로로 지정)에서 한다. 사용자의 실제 데몬과 DB를 건드리지 않는다.
- 새 외부 의존성은 위 Tech Stack 목록 밖으로 늘리지 않는다. `futures`는 `cargo tree`에서 새 크레이트가 생기지 않는 것을 확인하고 넣는다.

## Review Focus

1. 데몬이 출력을 놓쳐 `TerminalEvent::Recovery`를 보낸다 → 화면을 비우고 재생 바이트부터 다시 그려야 한다(이전 화면에 겹쳐 그리지 않는다). Task 4 시험 `recovery_resets_grid`.
2. 한글 조합 중 Enter·화살표·Backspace → 조합 중 글자는 IME가 처리하고, 확정된 글자만 PTY로 간다. 조합 문자열이 두 번 들어가지 않는다. Task 5 수동 확인 항목.
3. 창을 아주 작게 줄인다(셀 하나보다 작음) → 0열·0행을 보내지 않고 최소 2열 1행으로 맞춘다. Task 2 시험 `tiny_bounds_clamp_to_minimum`.
4. 터미널 프로그램이 종료된다(`exit`) → 창이 멈추거나 패닉하지 않고 "종료됨" 표시와 함께 사이드바에서 다른 터미널을 고를 수 있다. Task 4 시험 `closed_stream_marks_view_ended`.
5. 넓은 글자(한글, 이모지) 출력 → 두 칸을 차지하고 뒤 칸을 중복 출력하지 않는다. Task 2 시험 `wide_chars_skip_continuation_cells`.

---

## 파일 구조

| 파일 | 맡는 일 |
| --- | --- |
| `crates/krill-desktop/Cargo.toml` | 크레이트 정의, bin `krill-desktop` |
| `crates/krill-desktop/src/lib.rs` | 모듈 공개(시험용) |
| `crates/krill-desktop/src/main.rs` | 진입점: gpui 앱 시작, 창 열기 |
| `crates/krill-desktop/src/keys.rs` | 키 입력 → PTY 바이트 |
| `crates/krill-desktop/src/grid.rs`, `grid/color.rs` | vt100 화면 → 그릴 줄·색 구간, 커서 |
| `crates/krill-desktop/src/metrics.rs` | 픽셀 크기 → 열·행 |
| `crates/krill-desktop/src/daemon.rs` | 데몬 연결, 터미널 목록, 셸 실행 |
| `crates/krill-desktop/src/feed.rs` | 읽기 스레드: 출력·재생·종료를 격자에 반영하고 알림 |
| `crates/krill-desktop/src/terminal_view.rs` | gpui 터미널 뷰, 키·IME·크기 변경 |
| `crates/krill-desktop/src/sidebar.rs` | gpui 사이드바 |
| `crates/krill-desktop/src/workspace.rs` | 루트 뷰: 사이드바 + 현재 터미널 + 오류 표시 |
| `crates/krill-desktop/tests/daemon.rs` | 격리 데몬으로 `daemon.rs` 시험 |

---

### Task 1: 크레이트 등록과 빈 창

**Files:**
- Create: `crates/krill-desktop/Cargo.toml`, `src/lib.rs`, `src/main.rs`
- Modify: `architecture.toml` (`krill-desktop = "frontend"`), `Cargo.toml` workspace members(목록을 쓰는 경우), `Cargo.lock`

**Interfaces:**
- Produces: bin `krill-desktop`. `main`은 `gpui_platform::application().run(...)`으로 1100×720 창을 연다. 이 단계의 창 내용은 "krill" 글자 하나.

- [ ] **Step 1:** `scripts/check-architecture.py`가 등록 누락을 잡는지 본다: 크레이트 폴더만 만들고 `architecture.toml`에 적지 않은 채 실행. Expected: 실패, `krill-desktop` 언급.
- [ ] **Step 2:** `architecture.toml`에 등록하고 `Cargo.toml`에 의존성(gpui 둘, `krill-client`, `krill-protocol`, `vt100 =0.18.1`)과 `[lints] workspace = true`를 넣는다. `main.rs`는 창을 열기만 한다.
- [ ] **Step 3:** `cargo deny check`와 `cargo build -p krill-desktop --locked`. Expected: 둘 다 통과. 라이선스 거부가 나오면 멈추고 사용자에게 묻는다(설계 "라이선스와 툴체인").
- [ ] **Step 4:** 격리 환경 없이도 되는 단계이므로 `cargo run -p krill-desktop`으로 창이 뜨는지 스크린샷(`screencapture -l <창 id>`)으로 확인. 스크린샷은 scratchpad에만 두고 커밋하지 않는다.
- [ ] **Step 5:** `scripts/check-rust.sh` 통과 후 커밋 `feat(desktop): krill-desktop 크레이트와 빈 gpui 창`.

### Task 2: 화면 격자, 색, 셀 크기 계산

**Files:**
- Create: `src/grid.rs`, `src/grid/color.rs`, `src/metrics.rs`

**Interfaces:**
- Produces:
  - `pub struct Rgb(pub u32)`; `pub fn color::resolve(c: vt100::Color, fallback: Rgb) -> Rgb` (기본 16색은 herdr-app 기본 팔레트와 같은 값, 16–231 큐브, 232–255 회색)
  - `pub struct Run { pub text: String, pub fg: Rgb, pub bg: Rgb, pub bold: bool, pub cells: u16 }`
  - `pub struct TermGrid`: `new(rows: u16, cols: u16) -> Self`, `feed(&mut self, bytes: &[u8])`, `reset(&mut self)`, `resize(&mut self, rows: u16, cols: u16)`, `lines(&self) -> Vec<Vec<Run>>`, `cursor(&self) -> Option<(u16, u16)>`(숨김이면 `None`), `application_cursor(&self) -> bool`, `size(&self) -> (u16, u16)`
  - `pub fn metrics::grid_size(width: f32, height: f32, cell_w: f32, cell_h: f32) -> (u16, u16)` → `(cols, rows)`, 최소 `(2, 1)`, 최대 `u16::MAX`
- 0행·0열 요청은 `vt100`에 넘기기 전에 최소값으로 맞춘다.

- [ ] **Step 1: 실패하는 시험**(`grid.rs`, `metrics.rs`의 `#[cfg(test)]`)
  - `plain_text_is_one_run`: `feed(b"hi")` → 첫 줄 구간 하나, `text == "hi"`, 기본 색.
  - `sgr_color_splits_runs`: `feed(b"a\x1b[31mb")` → 구간 둘, 둘째 `fg == color::resolve(Idx(1), ..)`.
  - `inverse_swaps_colors`: `feed(b"\x1b[7mx")` → `fg`와 `bg`가 바뀐다.
  - `wide_chars_skip_continuation_cells`: `feed("가a".as_bytes())` → 텍스트 `"가a"`, `cells == 3`.
  - `hidden_cursor_is_none`: `feed(b"\x1b[?25l")` → `cursor() == None`.
  - `decckm_sets_application_cursor`: `feed(b"\x1b[?1h")` → `true`.
  - `reset_clears_screen`: 글자를 넣고 `reset()` → 모든 줄의 텍스트가 공백뿐.
  - `grid_size_floors_cells`: `grid_size(805.0, 410.0, 8.0, 20.0) == (100, 20)`.
  - `tiny_bounds_clamp_to_minimum`: `grid_size(1.0, 1.0, 8.0, 20.0) == (2, 1)`, `grid_size(0.0, 0.0, 0.0, 0.0) == (2, 1)`.
- [ ] **Step 2:** `cargo test -p krill-desktop --lib` → 컴파일 실패(항목 없음) 확인.
- [ ] **Step 3:** 구현. 연속 셀(`is_wide_continuation`)은 건너뛰고, 같은 속성이 이어지면 한 구간으로 합친다.
- [ ] **Step 4:** 시험 통과 확인.
- [ ] **Step 5:** 커밋 `feat(desktop): 터미널 화면 격자와 셀 크기 계산`.

### Task 3: 키 인코딩

**Files:**
- Create: `src/keys.rs`

**Interfaces:**
- Produces: `pub struct KeyInput<'a> { pub key: &'a str, pub key_char: Option<&'a str>, pub ctrl: bool, pub alt: bool, pub shift: bool, pub platform: bool }`; `pub fn encode(input: &KeyInput<'_>, app_cursor: bool) -> Option<Vec<u8>>`. `platform`(⌘)이 눌린 키는 `None`(앱 단축키 몫).

- [ ] **Step 1: 실패하는 시험**
  - `enter_backspace_tab_escape`: `"enter"`→`b"\r"`, `"backspace"`→`[0x7f]`, `"tab"`→`b"\t"`, `"escape"`→`[0x1b]`.
  - `shift_tab_is_backtab`: `b"\x1b[Z"`.
  - `arrows_follow_cursor_mode`: `"up"`, `app_cursor=false`→`b"\x1b[A"`, `true`→`b"\x1bOA"`.
  - `home_end_page_delete`: `home`→`b"\x1b[H"`, `end`→`b"\x1b[F"`, `pageup`→`b"\x1b[5~"`, `pagedown`→`b"\x1b[6~"`, `delete`→`b"\x1b[3~"`.
  - `ctrl_letter_is_control_byte`: ctrl+`c`→`[0x03]`, ctrl+`[`→`[0x1b]`, ctrl+`space`→`[0x00]`.
  - `alt_prefixes_escape`: alt+`b`(key_char `"b"`)→`b"\x1bb"`.
  - `printable_uses_key_char`: key `"a"`, key_char `"A"`, shift → `b"A"`; key_char `"가"` → UTF-8 바이트.
  - `platform_shortcut_is_not_sent`: ⌘+`c` → `None`.
- [ ] **Step 2:** 실패 확인. **Step 3:** 구현. **Step 4:** 통과 확인.
- [ ] **Step 5:** 커밋 `feat(desktop): 키 입력을 터미널 바이트로 인코딩`.

### Task 4: 데몬 연결과 출력 공급

**Files:**
- Create: `src/daemon.rs`, `src/feed.rs`, `tests/daemon.rs`

**Interfaces:**
- Consumes: `TermGrid`(Task 2).
- Produces:
  - `pub enum DesktopError`(`thiserror` 없이 직접 `Display` 구현): `Paths`, `Connect`, `Rpc`, `Attach`. 문구는 한국어, 원인 문자열을 덧붙인다.
  - `pub fn daemon::daemon_exe(env: Option<OsString>, home: &Path) -> PathBuf`
  - `pub fn daemon::connect() -> Result<Client, DesktopError>`
  - `pub struct TermEntry { pub id: TermId, pub title: String, pub running: bool }`; `pub fn daemon::terminals(client: &Client) -> Result<Vec<TermEntry>, DesktopError>` (제목: `label` → 없으면 `argv` 첫 단어 → `#id`)
  - `pub fn daemon::spawn_shell(client: &Client, cols: u16, rows: u16) -> Result<TermId, DesktopError>` (`$SHELL -l`, Windows는 `COMSPEC`, `cwd`는 홈, `TERM=xterm-256color`)
  - `pub enum FeedState { Live, Ended(String) }`; `pub struct Feed { pub grid: Arc<Mutex<TermGrid>>, pub state: Arc<Mutex<FeedState>> }`; `pub fn feed::start(stream: Arc<Stream>, grid: Arc<Mutex<TermGrid>>, notify: futures::channel::mpsc::UnboundedSender<()>) -> io::Result<Feed>`. 스레드 이름 `krill-desktop-feed`. `read_uncredited`로 받고, 격자에 넣은 뒤 `consume_output`으로 credit을 돌려준다. `Recovery`면 `reset()`. `Closed`·오류면 `Ended(이유)`로 바꾸고 알린 뒤 끝낸다. 알림 채널이 닫히면 detach하고 끝낸다.
  - 처리 로직은 시험할 수 있게 `pub fn feed::apply(grid: &mut TermGrid, event: TerminalEvent) -> Option<FeedState>`로 뗀다.

- [ ] **Step 1: 실패하는 시험**
  - `daemon_exe_prefers_env`: env `Some("/x/d")` → `/x/d`. `daemon_exe_defaults_to_home_bin`: `None`, home `/h` → `/h/bin/krill-daemon{EXE_SUFFIX}`.
  - `recovery_resets_grid`: 글자를 넣은 격자에 `apply(Recovery{..})` → 화면 비어 있음, 반환 `None`.
  - `closed_stream_marks_view_ended`: `apply(Closed(Some("eof")))` → `Some(Ended("eof"))`.
  - `tests/daemon.rs`(격리 데몬, `krill-client/tests/client/fixture.rs`처럼 상위 디렉터리에서 `krill-daemon`을 찾고 `KRILL_HOME`·`KRILL_SESSION`을 임시 경로로): `spawn_then_list_shows_running_shell`(`spawn_shell` 뒤 `terminals`에 `running == true`인 항목), `attach_feed_renders_echo`(`Stream::open` + `feed::start`, `printf krill-ok\r` 입력 → 5초 안에 격자 줄에 `krill-ok`).
- [ ] **Step 2:** 실패 확인. **Step 3:** 구현. `futures` 추가 전 `cargo tree -p gpui-pre -i futures`로 같은 버전이 이미 있는지 확인한다.
- [ ] **Step 4:** `RUST_TEST_THREADS=1 cargo test -p krill-desktop` 통과.
- [ ] **Step 5:** 커밋 `feat(desktop): 데몬 연결과 터미널 출력 공급`.

### Task 5: 터미널 뷰(그리기, 키, 한글 조합, 크기 변경)

**Files:**
- Create: `src/terminal_view.rs`

**Interfaces:**
- Consumes: Task 2–4 전부.
- Produces: `pub struct TerminalView`; `TerminalView::new(client: &Client, id: TermId, cx: &mut Context<Self>) -> Result<Self, DesktopError>`. 고정폭 글꼴은 macOS `Menlo`, Windows `Consolas`, 13 px.
- 그리기: `lines()`의 구간을 색 있는 `div`로, 커서 칸은 반전 색. 조합 중인 글자(`marked`)는 커서 위치에 밑줄로 그린다.
- 키: `on_key_down` → `keys::encode(.., grid.application_cursor())` → `stream.write_input`. 조합 중(`marked.is_some()`)이면 키를 보내지 않고 IME에 맡긴다.
- IME: `EntityInputHandler` 구현(herdr-app `src/terminal.rs` 3097–3160행 방식). `replace_text_in_range`는 확정 문자열을 PTY로 보내고 `marked`를 비운다. `replace_and_mark_text_in_range`는 `marked`만 바꾼다. `bounds_for_range`는 커서 칸 위치를 돌려줘 후보 창이 커서 옆에 뜨게 한다. 그리기 단계에서 `window.handle_input(&focus, ElementInputHandler::new(bounds, view), cx)`.
- 크기 변경: 그릴 때 영역 크기로 `metrics::grid_size`를 계산하고, 바뀌었을 때만 `grid.resize`와 `stream.resize`.
- 다시 그리기: 알림 채널을 `cx.spawn`에서 `next().await`로 받아 `cx.notify()`. 타이머 폴링을 쓰지 않는다.
- `FeedState::Ended`면 화면 아래에 "터미널이 종료되었습니다: {이유}"를 보이고 입력을 막는다.

- [ ] **Step 1:** 격리 데몬(`KRILL_HOME=$SCRATCH/kdesk`, `KRILL_SESSION=default`, `KRILL_DAEMON_EXE=target/debug/krill-daemon`)으로 앱을 띄운다. Task 6 전까지는 `main`이 첫 터미널을 열거나 없으면 새 셸을 연다.
- [ ] **Step 2: 수동 확인**(스크린샷을 scratchpad에 남김): `ls -la` 색 출력, `vim` 열고 화살표·`:q`, 한글 "안녕하세요" 입력 후 Enter 시 한 번만 출력, 조합 중 Backspace로 자모 지우기, 창 크기 변경 뒤 `tput cols`가 바뀜, `exit` 뒤 종료 문구.
- [ ] **Step 3:** 유휴 CPU 확인: 출력 없이 30초 둘 때 `ps -o %cpu`가 0.0–0.2 % 수준(스파이크 0.4 %보다 낮음).
- [ ] **Step 4:** `scripts/check-rust.sh` 통과 후 커밋 `feat(desktop): 터미널 뷰와 한글 조합 입력`.

### Task 6: 사이드바와 작업 공간

**Files:**
- Create: `src/sidebar.rs`, `src/workspace.rs`; Modify: `src/main.rs`

**Interfaces:**
- Consumes: `daemon::terminals`, `daemon::spawn_shell`, `TerminalView::new`.
- Produces: `pub struct Workspace`(루트 뷰). 사이드바 폭 220 px, 항목은 제목과 상태 점(실행 중/종료), 맨 위 "새 터미널" 버튼. 항목을 누르면 현재 뷰를 놓고(drop → detach) 그 터미널을 붙인다. 목록은 2초마다 `terminals`로 갱신하되, 결과가 같으면 `notify`하지 않는다.
- 연결 실패나 RPC 오류는 작업 공간 위쪽 띠에 `DesktopError` 문구로 보인다. 연결 자체가 실패하면 창에 오류와 "다시 연결" 버튼만 보인다.

- [ ] **Step 1: 실패하는 시험**(`sidebar.rs` 순수 함수): `pub fn sidebar::changed(old: &[TermEntry], new: &[TermEntry]) -> bool` — 같은 목록 `false`, 상태만 바뀌어도 `true`. `TermEntry`에 `PartialEq` 파생.
- [ ] **Step 2–4:** 실패 확인 → 구현 → 통과.
- [ ] **Step 5: 수동 확인:** 새 터미널 두 개 만들고 오가며 각 화면이 재생되는지, 하나를 `exit` 하면 점이 바뀌는지, 데몬을 띄우지 않은 상태(`KRILL_DAEMON_EXE`를 없는 경로로)에서 오류 문구가 보이는지.
- [ ] **Step 6:** `scripts/check-rust.sh` 통과 후 커밋 `feat(desktop): 사이드바와 작업 공간`.

### Task 7: 메모리 관문과 기록

**Files:**
- Modify: `docs/krill/status.md`, 설계 문서의 진행 메모

- [ ] **Step 1:** `cargo build --release -p krill-desktop -p krill-daemon --locked`.
- [ ] **Step 2:** 격리 데몬에 셸 터미널 10개를 만들고, Rust판을 띄워 사이드바를 펼치고 터미널 하나를 보이게 둔 뒤 60초 기다려 `footprint <pid>`를 잰다. 같은 데몬·같은 조건으로 Flutter Release 데스크톱 앱(`app/`, `flutter build macos --release`)을 재다. 03 시나리오의 4분할 표시는 분할이 3단계 기능이라 두 앱 모두 "1개 표시"로 맞추고, 3단계에서 4분할로 다시 잰다(판정 근거를 status에 적는다).
- [ ] **Step 3:** Rust판이 더 크면 멈추고 숫자와 함께 사용자에게 묻는다(설계 "메모리 관문"). 작거나 같으면 계속한다.
- [ ] **Step 4:** `status.md`에 결과, 확인한 항목, 남은 일(Windows IME, 4분할 재측정)을 적고 커밋 `docs(krill): 데스크톱 골격 상태와 메모리 측정 기록`.
- [ ] **Step 5:** `scripts/check-rust.sh`와 `cargo build --release --locked` 최종 확인, 실행 결과와 시험 수를 보고한다.
