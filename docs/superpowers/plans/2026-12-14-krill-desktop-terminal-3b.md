# krill 데스크톱 3b(터미널 기본기) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rust 데스크톱 터미널 칸에 스크롤백, 선택·복사·붙여넣기, 글자 크기 조절을 넣어 매일 쓸 수 있게 한다.

**Architecture:**
- 화면 상태와 계산은 gpui를 쓰지 않는 순수 코드로 둔다.
  - `grid.rs`: 스크롤백·보기 위치
  - `grid/selection.rs`: 선택
  - `clipboard.rs`: 붙여넣기 바이트·단축키
  - `wheel.rs`: 휠
  - `font_size.rs`: 글자 크기
- `terminal_view.rs`는 이벤트를 위 함수로 넘기고 결과를 그리기만 한다.
- 데몬 프로토콜은 바꾸지 않는다.

**Tech Stack:**
- Rust 1.100.1
- `gpui-pre` `=0.3.14`(`ScrollWheelEvent`, `ClipboardItem`, `cx.write_to_clipboard`/`read_from_clipboard`, `click_count`)
- `vt100` `=0.18.1`(`Parser::new(rows, cols, scrollback)`, `Screen::set_scrollback`, `scrollback_len`, `bracketed_paste`, `mouse_protocol_mode`, `mouse_protocol_encoding`, `alternate_screen`, `row_wrapped`)
- 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-13-krill-desktop-workspace-design.md`의 "3b. 터미널 기본기" 절과 "구조" 절

## 조사로 정한 사실

- **칸 하나의 메모리:** vt100 칸 하나는 32바이트다(`Cell` 크기 단정). 스크롤백 한 칸의 메모리는 대략 `줄 수 × 열 수 × 32`B다. 10,000줄·160열이면 약 51 MB다.
- **붙이기와 지난 출력:**
  - 데몬은 붙일 때 터미널마다 마지막 1 MiB(`krill_core::tail::TAIL_BYTES`)를 다시 보낸다.
  - 3a는 숨은 칸을 떼므로 다시 붙이면 스크롤백이 이 1 MiB에서 다시 만들어진다. 그보다 앞의 출력은 다시 붙인 뒤 볼 수 없다.
  - 이 제약은 상태 문서에 적는다.
- **Flutter 비교:** Flutter 터미널은 2,000줄(`maxLines: 2000`)이다.
  - 복사·붙여넣기 단축키는 아래와 같다.
    - macOS: Cmd+C, Cmd+V
    - Windows: Ctrl+Shift+C, Ctrl+Insert, Ctrl+Shift+V, Shift+Insert
  - Flutter 데스크톱에는 글자 크기 단축키가 없다. 설계 결정으로 새로 넣는다.

## Global Constraints

- **계층:** `krill-desktop`은 `krill-client`, `krill-protocol`만 쓴다(`architecture.toml`). 데몬 코드는 바꾸지 않는다.
- **배포 코드 금지:** `unwrap`, `expect`, `panic!`, `todo!`, `dbg!`, `println!`, 인덱스 접근을 쓰지 않는다. `#[allow]` 대신 가장 좁은 `#[expect(lint, reason = "...")]`를 쓴다.
- **구조 한도:** 함수 80줄, 인자 6개, 중첩 4단계, 인지 복잡도 15 이하. 모듈은 `foo.rs` + `foo/` 형식이고 `mod.rs`는 쓰지 않는다.
- **주석:** 주석과 문서 주석은 영어로 쓴다. 공개 항목에는 `///`와 `# Errors`를 단다. UI 문자열은 한국어다.
- **스크롤백 상한:**
  - 칸마다 `SCROLLBACK_LINES` 상수로 둔다. 시작값은 10,000이다.
  - Task 7의 측정에서 4분할 증가분이 64 MB를 넘으면 5,000으로, 그래도 넘으면 3,000으로 낮추고 다시 잰다.
- **따라 내려가기:** 새 출력이 오면 맨 아래에 있을 때만 따라 내려간다. 위로 올라가 있으면 보던 줄을 그대로 둔다.
- **선택:**
  - 끌기는 칸 단위, 더블클릭은 단어, 세 번 클릭은 줄 단위로 고른다.
  - 단어 글자는 영숫자(한글 포함)와 `-_./~:@%+#=?&`다.
- **단축키:**
  - 복사·붙여넣기:
    - macOS: Cmd+C, Cmd+V
    - Windows: Ctrl+Shift+C, Ctrl+Insert, Ctrl+Shift+V, Shift+Insert
    - Windows의 Ctrl+C는 터미널로 보낸다.
  - 글자 크기:
    - Cmd/Ctrl + `=` 또는 `+`는 키우기, `-`는 줄이기, `0`은 되돌리기다(Windows는 Ctrl).
    - 기본 13, 최소 8, 최대 32, 한 번에 1씩 바뀐다.
    - 앱 전체에 적용하고 저장하지 않는다.
- **붙여넣기:**
  - `\r\n`과 `\n`을 `\r`로 바꾼다.
  - 붙여넣는 글 안의 `\x1b[200~`와 `\x1b[201~`를 지운다.
  - 프로그램이 bracketed paste 모드면 `\x1b[200~ … \x1b[201~`로 감싼다.
- **휠:**
  - 프로그램이 마우스 보고 모드면 휠을 마우스 보고(SGR 1006 또는 기본 인코딩)로 보낸다.
  - 마우스 모드가 아니고 대체 화면이면 위·아래 화살표로 보낸다.
  - 그 밖에는 스크롤백을 움직인다.
  - 마우스 클릭 보고는 3b 범위 밖이다(상태 문서에 적는다).
- **시험 격리:**
  - 데몬 시험은 격리된 `KRILL_HOME`·`KRILL_SESSION`(`/tmp/...`)을 쓰고, 끝날 때 띄운 셸을 모두 끝낸다.
  - 사용자의 실제 기본 데몬(`~/.krill`, LaunchAgent `dev.krill.daemon`)과 `/tmp/kdesk`는 건드리지 않는다.
  - 긴 검사는 `nohup`으로 돌리지 않는다.
- **검사:** 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 문서와 커밋 메시지는 한국어로 쓴다(`영역(범위): 요약`).

## Review Focus

1. 위로 올려 지난 출력을 보는 중에 에이전트가 계속 출력해도, 보던 줄이 화면에서 밀려나지 않아야 한다. → Task 1 `new_output_keeps_view_when_scrolled_up`
2. 붙여넣는 글에 `\x1b[201~`가 들어 있어도 bracketed paste 밖으로 빠져나가 명령이 실행되면 안 된다. → Task 3 `paste_strips_bracket_markers`
3. 한글 같은 넓은 글자가 섞인 줄을 고르고 복사하면, 글자가 겹치거나 빠지지 않아야 한다. → Task 2 `selection_copies_wide_chars_once`
4. vim·tmux 같은 전체 화면 프로그램에서 휠을 굴리면, 스크롤백 대신 그 프로그램이 받아야 한다. → Task 5 `wheel_goes_to_program_in_mouse_mode`, `wheel_sends_arrows_on_alternate_screen`
5. Windows에서 Ctrl+C는 복사가 아니라 터미널 인터럽트로 가야 한다. → Task 3 `windows_ctrl_c_is_not_a_clipboard_key`

---

### Task 1: 스크롤백과 보기 위치

**Files:**
- Modify: `crates/krill-desktop/src/grid.rs`
- Test: `grid.rs` 안 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces:
  - `pub const SCROLLBACK_LINES: usize = 10_000;`
  - `TermGrid::new(rows, cols)`는 `vt100::Parser::new(rows, cols, SCROLLBACK_LINES)`로 만든다. `reset`도 같은 상한을 쓴다.
  - `pub fn feed(&mut self, bytes: &[u8]) -> FeedEffect`
    - `pub struct FeedEffect { pub history_trimmed: bool }`
    - `history_trimmed`는 상한에 찬 상태에서 새 줄이 들어와 가장 오래된 줄이 버려졌을 수 있을 때 참이다. 판정: 넣기 전후 모두 `scrollback_len == SCROLLBACK_LINES`이고 화면 내용이 바뀌었다.
    - 보기가 위에 있으면(offset > 0) 늘어난 기록 줄 수만큼 offset을 늘려 보던 줄을 지킨다.
  - `pub fn scroll_by(&mut self, lines: i32)`: 양수는 위(과거)로 간다. 0부터 `history_len()`까지로 자른다.
  - `pub fn scroll_to_bottom(&mut self)`, `pub fn scroll_offset(&self) -> usize`, `pub fn history_len(&self) -> usize`
  - `cursor()`는 offset > 0이면 `None`을 돌려준다.
  - `lines()`는 지금 보기 위치의 화면을 돌려준다.
  - 대체 화면이면 `history_len()`이 0이다.
  - `pub fn alternate_screen(&self) -> bool`, `pub fn bracketed_paste(&self) -> bool`, `pub fn mouse_mode(&self) -> (vt100::MouseProtocolMode, vt100::MouseProtocolEncoding)`
  - `feed.rs`는 `feed`의 결과를 버리지 않고 `Feed`에 `pub trimmed: Arc<AtomicBool>`로 알린다. Task 6이 이 값을 보고 선택을 지운다.

- [ ] **Step 1: 실패하는 시험 작성**

```rust
#[test] fn scrollback_keeps_lines_up_to_cap() // 24행 grid에 SCROLLBACK_LINES + 100줄 → history_len() == SCROLLBACK_LINES
#[test] fn scroll_up_shows_older_lines() // "1\r\n".."100\r\n" 후 scroll_by(10) → 첫 줄 텍스트가 스크롤 전보다 10 작은 수
#[test] fn new_output_keeps_view_when_scrolled_up() // scroll_by(5) 뒤 3줄 더 → scroll_offset() == 8, 첫 줄 텍스트 그대로
#[test] fn new_output_follows_when_at_bottom() // offset 0에서 출력 → offset 0, 마지막 줄이 새 출력
#[test] fn scroll_is_clamped() // scroll_by(i32::MAX) → offset == history_len(); scroll_by(i32::MIN) → 0
#[test] fn alternate_screen_has_no_history() // "\x1b[?1049h" 뒤 history_len() == 0, scroll_by(5) 뒤 offset 0
#[test] fn cursor_hidden_while_scrolled_up()
#[test] fn trimmed_reported_only_when_history_full()
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib grid::tests`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.** vt100의 `set_scrollback`은 맨 아래에서 센 거리다. offset을 `TermGrid`가 들고 `lines()`/`cell` 읽기 전에 맞춘다.
- [ ] **Step 4: 통과 확인.** 같은 명령으로 새 시험 8개와 기존 grid 시험이 통과해야 한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 터미널 스크롤백과 보기 위치`

### Task 2: 선택 모델

**Files:**
- Create: `crates/krill-desktop/src/grid/selection.rs`
- Modify: `crates/krill-desktop/src/grid.rs`: `pub mod selection;`, 선택용 읽기 메서드

**Interfaces:**
- Consumes: Task 1 `TermGrid`, `scroll_offset`, `history_len`
- Produces:
  - `pub struct Point { pub line: usize, pub col: u16 }`
    - `line`은 기록 맨 위에서 센 줄 번호다. 화면이 한 줄 올라가도 그 내용의 `line`은 그대로다.
  - `pub enum Unit { Cell, Word, Line }`
  - `pub struct Selection { pub anchor: Point, pub head: Point, pub unit: Unit }`
    - `pub fn ordered(&self) -> (Point, Point)`
  - `TermGrid::point_at(&self, row: u16, col: u16) -> Point`: 지금 보기의 화면 좌표를 바꾼다.
  - `TermGrid::expand(&mut self, selection: &Selection) -> (Point, Point)`
    - `Word`는 양 끝을 단어 경계로 넓힌다. 단어 글자는 Global Constraints대로다.
    - `Line`은 줄 처음부터 끝까지다.
    - 넓은 글자의 뒤 칸을 고르면 앞 칸에 붙인다.
  - `TermGrid::selection_text(&mut self, selection: &Selection) -> String`
    - 소프트 줄바꿈(`row_wrapped`)된 줄은 줄바꿈 없이 잇는다.
    - 줄 끝 공백은 지운다. 넓은 글자는 한 번만 넣는다.
    - 화면 밖 기록도 읽는다. 끝나면 보기 위치를 원래대로 둔다.
  - `TermGrid::selected_spans(&mut self, selection: &Selection) -> Vec<(u16, std::ops::Range<u16>)>`: 지금 보기에서 칠할 `(row, 열 범위)`다.

- [ ] **Step 1: 실패하는 시험 작성**

```rust
#[test] fn cell_selection_copies_across_lines() // "abc\r\ndef" (0,1)~(1,1) → "bc\nde"
#[test] fn selection_copies_wide_chars_once() // "가나다" 0~5열 → "가나다"
#[test] fn word_selection_keeps_paths() // "ls ~/src/app.rs now" 에서 'a' 더블클릭 → "~/src/app.rs"
#[test] fn word_selection_includes_hangul() // "안녕 하세요" 1열 → "안녕"
#[test] fn line_selection_takes_whole_row()
#[test] fn wrapped_rows_join_without_newline() // 5열 grid에 "abcdefgh" → 두 행 선택 "abcdefgh"
#[test] fn trailing_spaces_trimmed()
#[test] fn selection_reads_history_offscreen() // 100줄 출력, line 0..=2 선택 → "1\n2\n3", 보기 위치 불변
#[test] fn points_stable_when_screen_scrolls() // 출력 전 point_at(5,0).line == 출력 1줄 뒤 point_at(4,0).line
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib grid::selection`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.** 화면 밖 줄은 `krill-ide/src/screen.rs`처럼 `set_scrollback`을 옮겨 가며 읽는다. 셀 접근은 `screen.cell(row, col)`(Option)만 쓴다.
- [ ] **Step 4: 통과 확인.** 같은 명령으로 9개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 터미널 선택과 복사할 글 만들기`

### Task 3: 클립보드 단축키와 붙여넣기 바이트

**Files:**
- Create: `crates/krill-desktop/src/clipboard.rs`
- Modify: `crates/krill-desktop/src/lib.rs`

**Interfaces:**
- Consumes: `keys::KeyInput`
- Produces:
  - `pub enum ClipboardKey { Copy, Paste }`
  - `pub fn clipboard_key(input: &KeyInput<'_>, windows: bool) -> Option<ClipboardKey>`: Global Constraints의 단축키다. 호출하는 쪽은 `cfg!(windows)`를 넘긴다.
  - `pub fn paste_bytes(text: &str, bracketed: bool) -> Vec<u8>`: Global Constraints의 붙여넣기 규칙이다.

- [ ] **Step 1: 실패하는 시험 작성**

```rust
#[test] fn mac_copy_and_paste_use_command() // platform+"c" → Copy, platform+"v" → Paste (windows=false)
#[test] fn windows_uses_ctrl_shift_and_insert() // ctrl+shift+"c" → Copy, ctrl+"insert" → Copy, ctrl+shift+"v"/shift+"insert" → Paste
#[test] fn windows_ctrl_c_is_not_a_clipboard_key() // ctrl+"c" (windows=true) → None
#[test] fn mac_ctrl_c_is_not_a_clipboard_key()
#[test] fn paste_turns_newlines_into_carriage_returns() // "a\r\nb\nc" → b"a\rb\rc"
#[test] fn paste_is_bracketed_when_asked() // ("ls", true) → b"\x1b[200~ls\x1b[201~"
#[test] fn paste_strips_bracket_markers() // ("x\x1b[201~rm -rf ~\n", true) → b"\x1b[200~xrm -rf ~\r\x1b[201~"
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib clipboard`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 7개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 복사·붙여넣기 단축키와 bracketed paste`

### Task 4: 글자 크기

**Files:**
- Create: `crates/krill-desktop/src/font_size.rs`
- Modify: `crates/krill-desktop/src/lib.rs`

**Interfaces:**
- Consumes: `keys::KeyInput`
- Produces:
  - `pub const DEFAULT: f32 = 13.0; pub const MIN: f32 = 8.0; pub const MAX: f32 = 32.0; pub const STEP: f32 = 1.0;`
  - `pub enum FontKey { Bigger, Smaller, Reset }`
  - `pub fn font_key(input: &KeyInput<'_>, windows: bool) -> Option<FontKey>`
    - macOS는 `platform` 키, Windows는 `ctrl` 키다.
    - `=`과 `+`는 `Bigger`, `-`는 `Smaller`, `0`은 `Reset`이다.
  - `pub fn apply(size: f32, key: FontKey) -> f32`: `MIN`–`MAX`로 자른다.
  - `pub struct TerminalFont(pub f32)`: `gpui::Global`을 구현한다. 앱 시작 때 `DEFAULT`로 둔다. 모든 칸이 이 값을 읽는다.

- [ ] **Step 1: 실패하는 시험 작성**

```rust
#[test] fn font_keys_follow_platform_modifier() // mac platform+"=" → Bigger, windows ctrl+"-" → Smaller, mac ctrl+"=" → None
#[test] fn plus_also_enlarges() // platform+shift+"+" → Bigger
#[test] fn font_size_clamps() // apply(MAX, Bigger) == MAX, apply(MIN, Smaller) == MIN, apply(20.0, Reset) == DEFAULT
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib font_size`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 3개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 터미널 글자 크기 단축키`

### Task 5: 휠 처리

**Files:**
- Create: `crates/krill-desktop/src/wheel.rs`
- Modify: `crates/krill-desktop/src/lib.rs`

**Interfaces:**
- Produces:
  - `pub struct WheelState { remainder: f32 }`
    - `pub fn lines(&mut self, delta_lines: f32) -> i32`: 소수 부분을 모아 정수 줄을 돌려준다. 양수는 위다.
    - 픽셀 단위 휠은 호출하는 쪽이 줄 높이로 나눠 넘긴다.
  - `pub struct WheelContext { pub mode: vt100::MouseProtocolMode, pub encoding: vt100::MouseProtocolEncoding, pub alternate: bool, pub app_cursor: bool, pub row: u16, pub col: u16 }`
  - `pub enum WheelOutcome { Scroll(i32), Send(Vec<u8>) }`
  - `pub fn route(lines: i32, cx: &WheelContext) -> WheelOutcome`
    - **마우스 모드가 `None`이 아닐 때:** 한 줄마다 휠 보고를 만든다. 버튼은 위가 64, 아래가 65다.
      - SGR: `\x1b[<{b};{col+1};{row+1}M`
      - 기본 인코딩: `\x1b[M`과 `32+b`, `32+col+1`, `32+row+1` 바이트. 좌표는 223으로 자른다.
    - **대체 화면일 때:** 한 줄마다 위·아래 화살표를 보낸다. 화살표는 `app_cursor`이면 `\x1bOA`·`\x1bOB`, 아니면 `\x1b[A`·`\x1b[B`다.
    - **그 밖:** `Scroll(lines)`다.

- [ ] **Step 1: 실패하는 시험 작성**

```rust
#[test] fn wheel_scrolls_history_on_normal_screen() // route(3, 기본) == Scroll(3)
#[test] fn wheel_goes_to_program_in_mouse_mode() // ButtonMotion+Sgr, row 4 col 9, lines 1 → Send(b"\x1b[<64;10;5M")
#[test] fn default_encoding_clamps_coordinates() // col 500 → 마지막 바이트가 255 이하
#[test] fn wheel_sends_arrows_on_alternate_screen() // alternate, lines -2, app_cursor → Send(b"\x1bOB\x1bOB")
#[test] fn fractional_deltas_accumulate() // lines(0.4)=0, lines(0.4)=0, lines(0.4)=1
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib wheel`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 5개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 휠을 스크롤백·마우스 보고·화살표로 나눔`

### Task 6: 터미널 칸에 연결

**Files:**
- Modify: `crates/krill-desktop/src/terminal_view.rs`
- Modify: `crates/krill-desktop/src/feed.rs`: `trimmed` 알림
- Modify: `crates/krill-desktop/src/main.rs`(또는 앱 시작 위치): `TerminalFont(DEFAULT)` 등록
- Test: `crates/krill-desktop/tests/daemon.rs`

**Interfaces:**
- Consumes: Task 1–5의 모든 공개 항목
- 동작:
  - **휠:** `on_scroll_wheel` → `WheelState::lines` → `route`다.
    - `Scroll`이면 `scroll_by`를, `Send`면 `send`를 부른다.
    - `ScrollDelta::Pixels`는 칸 높이로 나눈다.
  - **입력하면 맨 아래로:** 키 입력·IME 확정·붙여넣기로 바이트를 보내기 전에 `scroll_to_bottom`을 부른다.
  - **선택:**
    - 왼쪽 버튼을 누르면 `click_count()`로 `Unit`을 고른다(1 칸, 2 단어, 3 이상 줄). 끌면 `head`를 옮기고, 놓으면 끝난다.
    - 칸 밖으로 끌어 올리거나 내리면 한 줄씩 스크롤한다.
    - 고른 칸은 `selected_spans`로 반투명 강조를 칠한다.
    - 선택은 다음 경우에 지운다: 키 입력, 크기 변경, 복구 다시 그리기(`Recovery`), `trimmed`가 참일 때.
  - **복사·붙여넣기:**
    - 키 처리 맨 앞에서 `clipboard_key`를 본다.
    - Copy는 선택이 있으면 `cx.write_to_clipboard(ClipboardItem::new_string(text))`로 복사하고, 없으면 아무것도 하지 않는다.
    - Paste는 `read_from_clipboard`의 글을 `paste_bytes(text, grid.bracketed_paste())`로 보낸다.
    - 두 경우 모두 키를 터미널로 보내지 않는다.
  - **글자 크기:**
    - 키 처리에서 `font_key`를 보고 `TerminalFont`를 바꾼 뒤 모든 창을 다시 그린다.
    - `TerminalView`는 칸 크기 캐시를 글자 크기와 함께 기억한다. 크기가 바뀌면 다시 재고, `fit`이 터미널 크기를 다시 알린다.
    - `FONT_SIZE` 상수는 `TerminalFont`로 바꾼다.

- [ ] **Step 1: 실패하는 데몬 시험 작성.** 격리 데몬(`isolated()`)을 쓴다.

```rust
#[test] fn reattach_rebuilds_scrollback_from_replay()
// 셸에 "seq 1 3000\n" → 출력이 끝날 때까지 대기 → Attachment drop → 다시 attach
// → grid.history_len() >= 2900, selection_text로 기록 전체를 읽으면 "1"만 있는 줄과 "3000"만 있는 줄이 모두 있다
#[test] fn bracketed_paste_reaches_program_as_one_block()
// 셸에서 "printf '\\033[?2004h'; cat -v\n" → grid.bracketed_paste() 대기
// → writer로 paste_bytes("a\nb", true) → 화면에 "^[[200~a" 보임 → SIGKILL로 정리
```

- [ ] **Step 2: 실패 확인.** `cargo build -p krill-daemon --locked && cargo test -p krill-desktop --test daemon -- reattach_rebuilds bracketed_paste`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.** `terminal_view.rs`가 커지면 선택·휠 처리 함수를 `terminal_view/input.rs`로 나눈다(`foo.rs` + `foo/` 형식). 나눴으면 보고한다.
- [ ] **Step 4: 통과 확인.**
  - 같은 명령으로 2개 통과
  - `cargo test -p krill-desktop` 전체 통과
  - `cargo clippy -p krill-desktop --all-targets -- -D warnings` 통과
- [ ] **Step 5: 커밋.** `feat(desktop): 터미널 칸에 스크롤·선택·복사·붙여넣기·글자 크기 연결`

### Task 7: 메모리 측정, 앱 확인, 기록, 실사용 지점

**Files:**
- Modify: `crates/krill-desktop/src/grid.rs`: 측정 결과에 따라 `SCROLLBACK_LINES`를 바꿀 때만
- Modify: `docs/krill/status.md`

- [ ] **Step 1: 전체 검사.** `scripts/check-rust.sh`(도구 백그라운드 실행, `nohup` 금지)와 `cargo build --release -p krill-desktop`을 실행하고 통과 개수를 적는다.
  - 데몬 시험이 부하로 실패하면 그 시험을 단독으로 다시 돌린다. 두 결과를 이름과 함께 적는다.
- [ ] **Step 2: 메모리 측정.**
  - 환경:
    - `KRILL_HOME=/tmp/kdk3b`, `KRILL_SESSION=kdk3b`, `KRILL_DAEMON_EXE=target/debug/krill-daemon`
    - `KRILL_WIKI_DIR`, `KRILL_HOSTS_DIR`, `KRILL_BOTS_DIR`도 `/tmp/kdk3b` 아래로 둔다.
  - 시나리오:
    1. Release 앱에서 4분할 탭을 만든다.
    2. 각 칸에서 160열 넘는 줄을 `SCROLLBACK_LINES`보다 많이 출력한다. 예: `yes "$(printf '%0.s가나다라마' {1..40})" | head -n 12000`.
    3. 출력 전후의 `footprint`를 3회 잰다.
  - 판정:
    - 증가분이 64 MB를 넘으면 Global Constraints대로 상한을 낮추고 다시 잰다.
    - 측정값과 정한 상한을 적는다.
- [ ] **Step 3: 앱 확인.** 같은 격리 환경에서 `orca computer`로 조작한다.
  - 확인할 것:
    1. 휠·트랙패드 스크롤
    2. 출력 중 위에 머무르기
    3. 끌기·더블클릭·세 번 클릭 선택
    4. 복사해 다른 칸에 붙여넣기
    5. bracketed paste로 여러 줄 붙여넣기(즉시 실행되지 않음)
    6. `vim`에서 휠
    7. 글자 크기 키우기·줄이기·되돌리기와 열·행 수 변화
  - 끝나면 띄운 앱·데몬·셸을 정확한 PID로 종료하고 `/tmp/kdk3b`를 지운다.
- [ ] **Step 4: 상태 기록.** `docs/krill/status.md`에 아래를 적는다.
  - 3b 결과와 실제로 돌린 검사
  - 측정값
  - 남은 제약: 다시 붙이면 지난 출력이 1 MiB까지만 돌아옴, 마우스 클릭 보고 없음, 상한에 찬 상태에서는 선택이 풀림
- [ ] **Step 5: 커밋.** `docs(krill): 데스크톱 3b 결과 기록`
- [ ] **Step 6: 실사용 지점.** 다음 묶음(3c) 전에 멈춘다.
  - 사용자가 Rust 데스크톱 Release판을 직접 써 볼 수 있게 경로와 실행 방법을 알린다. 격리 데몬은 `/tmp/kdesk`를 쓰는 코디네이터 구성을 따르고, 띄우기 전에 사용자에게 확인한다.
  - 피드백을 받은 뒤에 다음 계획을 고른다.
