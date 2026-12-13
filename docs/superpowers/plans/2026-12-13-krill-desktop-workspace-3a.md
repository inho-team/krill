# krill 데스크톱 3a(작업 공간·탭·분할) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rust 데스크톱이 데몬의 공유 레이아웃(공간·탭·분할)을 그리고 편집하며, 터미널 목록·레이아웃을 `Watch`로 받는다.

**Architecture:**
- 레이아웃 편집과 저장, 터미널 배치는 `krill-client::layout`에 둔다. Flutter `app/lib/model/layout_editor.dart`와 `shell.dart`의 터미널 동작을 같은 의미로 옮긴다.
- `krill-desktop`은 `Watch` 스냅샷을 받아 순수 상태 모델(`model`)로 화면 상태를 계산한다.
- gpui 뷰는 그 모델을 그리기만 하고, 데몬 호출은 모두 백그라운드 실행기에서 한다.

**Tech Stack:**
- Rust 1.100.1
- `gpui-pre` `=0.3.14`
- `krill-client`, `krill-protocol`
- `getrandom` `=0.4.4`: 이미 workspace의 `krill-core`·`krill-daemon`이 쓰는 같은 버전을 `krill-client`에 추가한다. 요청 id·레이아웃 id용이다.

**Spec:** `docs/superpowers/specs/2026-12-13-krill-desktop-workspace-design.md` (3a 절, "구조" 절)

## Global Constraints

- **계층:** `krill-desktop`은 `krill-client`, `krill-protocol`만 쓴다. `krill-client`는 `krill-protocol`만 쓴다(`architecture.toml`).
- **배포 코드 금지:** `unwrap`, `expect`, `panic!`, `todo!`, `dbg!`, `println!`, 인덱스 접근을 쓰지 않는다. `#[allow]` 대신 가장 좁은 `#[expect(lint, reason = "...")]`를 쓴다.
- **구조 한도:** 함수 80줄, 인자 6개, 중첩 4단계, 인지 복잡도 15 이하. 모듈은 `foo.rs` + `foo/` 형식이고 `mod.rs`는 쓰지 않는다.
- **주석:** 주석과 문서 주석은 영어로 쓴다. 공개 항목에는 `///`와 `# Errors`를 단다. UI 문자열은 한국어다.
- **레이아웃 한도:** `krill_protocol::layout`의 `MAX_SPACES` 64, `MAX_TABS` 32, `MAX_PANES` 16, 깊이 8, 이름 1–80자, 경로 4096바이트, 비율 0.1–0.9.
- **분할 규칙:** 새 칸은 항상 `b`(오른쪽·아래), 비율은 0.5다. 칸을 닫으면 형제가 부모 분할 자리를 잇고, 루트 칸을 닫으면 탭을 지운다.
- **저장:**
  - `layout.set{expect_rev}`가 `STALE_REV`(-32009)이면 `layout.get` 후 같은 편집을 한 번 다시 적용한다. 두 번째 충돌은 `Conflict`다.
  - 편집 결과가 같으면 RPC를 보내지 않는다.
- **터미널 동작:**
  - `layout.terminal_set`의 `request_id`는 동작마다 하나다. 재시도는 같은 요청을 보내고, `STALE_REV`일 때만 요청을 새로 만든다.
- **새 셸:**
  - `term.run_idempotent`에 `request_id`(동작 키), `reconcile_registration: true`를 넣는다.
  - 명령은 `$SHELL -l`(없으면 `/bin/sh -l`, Windows는 `COMSPEC`)이고, `cwd`는 공간 경로, `env`는 `TERM=xterm-256color`, 크기는 80×24다.
- **배치 실패 정리:** 레이아웃에 없는 터미널만 `kill{signal: 1}` → `term.wait{for: exit, timeout_ms: 2000}` → `rm` 순서로 치운다.
- **시험 격리:** 데몬 시험은 격리된 `KRILL_HOME`·`KRILL_SESSION`(`/tmp/...`)을 쓰고, 끝날 때 띄운 셸을 모두 끝낸다.
- **검사:** 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 문서와 커밋 메시지는 한국어로 쓴다(`영역(범위): 요약`).

## Review Focus

1. 다른 클라이언트(폰)가 같은 순간 레이아웃을 바꿔 `STALE_REV`가 두 번 나면, 편집이 조용히 사라지지 않고 "레이아웃 충돌" 안내가 보여야 한다. → Task 2 `apply_reports_conflict_after_second_stale_rev`
2. 새 탭을 여는 중 데몬이 끊겼다 돌아오면 셸이 두 개 생기면 안 된다(같은 `request_id` 재전송). → Task 3 `open_terminal_retry_reuses_request_and_terminal`
3. 보이는 탭이 다른 클라이언트에 의해 지워지면, 빈 화면이나 패닉 없이 이웃 탭으로 옮겨야 한다. → Task 4 `active_tab_falls_back_when_removed`
4. 지금 보고 있는 칸의 터미널이 다른 곳에서 닫혀 칸이 사라져도 초점과 확대가 유효한 칸으로 정리돼야 한다. → Task 4 `focus_and_zoom_cleared_when_pane_disappears`
5. 분할 한도(16칸, 깊이 8)에서 분할을 누르면 아무것도 깨지지 않고, 띄운 셸도 남지 않아야 한다. → Task 3 `open_terminal_discards_when_split_limit_reached`

---

### Task 1: `krill-client::layout` 편집 함수와 id

**Files:**
- Modify: `crates/krill-client/Cargo.toml`: `getrandom = "=0.4.4"`
- Modify: `crates/krill-client/src/lib.rs`: `pub mod layout;`
- Create: `crates/krill-client/src/layout.rs`: 모듈 문서, `EditError`, `pub mod edit; pub mod save; pub mod terminal;`, id 함수
- Create: `crates/krill-client/src/layout/edit.rs`: 편집 함수와 트리 도우미
- Test: `crates/krill-client/src/layout/edit.rs` 안 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces:
  - `pub enum EditError { Conflict, Invalid(&'static str) }`. `Display`는 한국어로 "레이아웃이 다른 곳에서 바뀌었습니다" / 한도 문구다.
  - `pub type PanePath = Vec<u8>`. 0은 `a`, 1은 `b`다.
  - `pub fn new_layout_id() -> Result<String, EditError>`: `<현재 마이크로초 base36>-<무작위 u32 base36>`. 난수 실패는 `Invalid`다.
  - `pub fn new_request_id() -> Result<String, EditError>`: 무작위 16바이트 소문자 hex 32자.
  - 편집 함수는 모두 `Fn(&Layout) -> Result<Layout, EditError>` 모양이다.
    - `add_space(path: &str, name: &str, id: String, worktree: Option<i64>) -> impl Fn(&Layout) -> Result<Layout, EditError>`
      - 이름을 다듬고 1–80자, 경로 4096바이트 이하, 공간 64개 미만이어야 한다.
    - `add_tab(space_id: &str, term: Option<TermId>, id: String)`: 탭 32개 미만. 공간이 없으면 `Invalid("공간이 없습니다")`다.
    - `split_pane(tab_id, path: PanePath, dir: SplitDir, expected: Option<TermId>, original_root: Option<Node>, new_term: Option<TermId>)`
    - `close_pane(tab_id, path, expected, original_root)`
    - `close_tab(tab_id)`, `rename_tab(tab_id, title)`, `move_tab(space_id, tab_id, index: usize)`, `set_ratio(tab_id, path, ratio: f32)`
  - 트리 도우미:
    - `pub fn pane_at(node: &Node, path: &[u8]) -> Option<Option<TermId>>`
    - `pub fn pane_path(node: &Node, term: TermId) -> Option<PanePath>`: 양쪽에 같은 터미널이 있으면 `None`이다.
    - `pub fn panes(node: &Node) -> Vec<(PanePath, Option<TermId>)>`

- [ ] **Step 1: 실패하는 시험 작성.** `layout_editor.dart`의 의미를 고정하는 시험이다.

```rust
#[test] fn split_puts_new_pane_second_with_half_ratio() // Pane(1) → Split{row, 0.5, a: Pane(1), b: Pane(2)}
#[test] fn close_pane_promotes_sibling_and_keeps_ratio_chain() // Split{a: Split{r=.3,..}, b} 에서 b 닫기 → 루트가 a(r=.3)
#[test] fn close_root_pane_removes_tab()
#[test] fn split_finds_moved_expected_term() // path가 낡아도 expected 터미널 위치로 분할
#[test] fn split_missing_expected_term_is_conflict() // Err(EditError::Conflict)
#[test] fn empty_pane_requires_same_topology() // original_root 모양이 다르면 Conflict, 비율만 다르면 성공
#[test] fn split_past_sixteen_panes_is_invalid() // 16칸에서 split → Err(Invalid(_))
#[test] fn split_past_depth_eight_is_invalid()
#[test] fn rename_trims_and_empty_becomes_none()
#[test] fn rename_over_eighty_chars_is_invalid()
#[test] fn move_tab_clamps_index()
#[test] fn set_ratio_clamps_and_ignores_pane_path() // 1.5 → 0.9, 칸 경로면 변화 없음
#[test] fn add_space_rejects_blank_name_and_long_path()
#[test] fn add_space_limit_sixty_four()
#[test] fn add_tab_limit_thirty_two()
#[test] fn unchanged_edit_returns_equal_layout()
#[test] fn ids_have_expected_shape() // layout id에 '-' 하나, request id 32자 hex
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-client --lib layout::edit`를 실행한다. 함수가 없어 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.** 위 시그니처를 `edit.rs`에 만든다.
  - 깊이는 Dart처럼 칸 하나를 1로 센다.
  - 결과 검사는 `Layout::validate`를 다시 쓰지 않는다. 단계별 한도 검사로 `Invalid`의 구체적 문구를 만든다.
- [ ] **Step 4: 통과 확인.** 같은 명령을 실행해 17개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(client): 레이아웃 편집 함수를 Rust로 옮김`

### Task 2: 레이아웃 저장(`save`)

**Files:**
- Create: `crates/krill-client/src/layout/save.rs`
- Create: `crates/krill-client/tests/client/layout.rs`
- Modify: `crates/krill-client/tests/client.rs`: `#[path = "client/layout.rs"] mod layout;`

**Interfaces:**
- Consumes: Task 1의 편집 함수 모양과 `EditError`
- Produces:
  - `pub enum SaveError { Edit(EditError), Rpc(ClientError) }`. `Display`가 있고, `is_unavailable()`은 `ClientError::Unavailable`이거나 RPC -32004일 때 참이다.
  - `pub fn apply(client: &Client, base: &Layout, edit: &dyn Fn(&Layout) -> Result<Layout, EditError>) -> Result<Layout, SaveError>`
    - 결과가 같으면 `base.clone()`을 돌려주고 RPC를 보내지 않는다.
    - `STALE_REV`이면 `layout.get` → 재편집 → 재저장을 한 번 한다. 두 번째 `STALE_REV`는 `SaveError::Edit(EditError::Conflict)`다.
- RPC 시간 제한은 `pub const RPC_TIMEOUT: Duration = Duration::from_secs(10)`이다.

- [ ] **Step 1: 실패하는 시험 작성.** 격리 데몬(`fixture::Daemon::started()`)을 쓴다.

```rust
#[test] fn apply_saves_and_bumps_rev() // add_space → 결과 rev == 1, layout.get과 같음
#[test] fn apply_skips_rpc_when_unchanged() // set_ratio(칸 경로) → rev 그대로 0
#[test] fn apply_retries_once_on_stale_rev() // 다른 Client가 먼저 저장 → 낡은 base로 apply → 둘 다 반영
#[test] fn apply_reports_conflict_after_second_stale_rev() // 편집 클로저가 호출될 때마다 다른 Client가 저장 → Err(Edit(Conflict))
```

- [ ] **Step 2: 실패 확인.** `cargo build -p krill-daemon --locked && cargo test -p krill-client --test client layout::`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: `save.rs` 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 4개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(client): 레이아웃 저장과 리비전 충돌 재시도`

### Task 3: 터미널 배치 동작(`terminal`)

**Files:**
- Create: `crates/krill-client/src/layout/terminal.rs`
- Test: `crates/krill-client/tests/client/layout.rs`

**Interfaces:**
- Consumes: Task 1 `new_request_id`, 편집 함수. Task 2 `SaveError`, `RPC_TIMEOUT`.
- Produces:
  - `pub struct TerminalAction { request_id: String, terminal: Option<TermId>, request: Option<TerminalLayoutSetParams> }`
    - `TerminalAction::new() -> Result<Self, EditError>`
    - `pub fn request_id(&self) -> &str`
  - `pub struct ShellSpec { pub argv: Vec<String>, pub cwd: PathBuf, pub cols: u16, pub rows: u16 }`
    - `ShellSpec::login(cwd: PathBuf, remote: bool) -> Self`: Global Constraints의 셸 규칙과 80×24다.
  - `pub fn open_terminal(client: &Client, action: &mut TerminalAction, base: &Layout, shell: &ShellSpec, edit: &dyn Fn(&Layout, TermId) -> Result<Layout, EditError>) -> Result<(TermId, Layout), SaveError>`
    - 터미널은 한 번만 띄우고 `action.terminal`에 기억한다.
    - `request_unconfirmed`이면서 `data.terminal`이 있으면 그 터미널을 쓴다.
    - 배치는 `layout.terminal_set`이다.
    - `Conflict`, `Invalid`, RPC -32602/-32601로 실패하면 `discard_unplaced`를 부른 뒤 원래 오류를 돌려준다.
  - `pub fn close_with_layout(client: &Client, action: &mut TerminalAction, base: &Layout, edit: &dyn Fn(&Layout) -> Result<Layout, EditError>) -> Result<(Layout, Vec<TermId>), SaveError>`: `pending_closes`를 돌려준다.
  - `pub fn discard_unplaced(client: &Client, id: TermId) -> Result<(), SaveError>`: `layout.get`에 그 터미널이 없을 때만 SIGHUP → wait 2초 → `rm`을 한다.

- [ ] **Step 1: 실패하는 시험 작성.**

```rust
#[test] fn open_terminal_places_shell_in_new_tab() // add_space 후 add_tab(term) → layout에 term, ls에 running
#[test] fn open_terminal_retry_reuses_request_and_terminal() // 같은 action으로 두 번 호출 → 같은 TermId, ls 터미널 수 1
#[test] fn open_terminal_discards_when_split_limit_reached() // 16칸 탭에 split → Err(Edit(Invalid)), 새 터미널은 ls에서 사라짐
#[test] fn close_tab_reports_no_leftover_terminals() // close_with_layout(close_tab) 뒤 wait_for로 터미널 종료 확인
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-client --test client layout::`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: `terminal.rs` 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 8개 통과를 확인하고, 남은 holder가 없는지(`pgrep -f /tmp/kclient`) 확인한다.
- [ ] **Step 5: 커밋.** `feat(client): 터미널 열기·닫기 레이아웃 동작`

### Task 4: 데스크톱 화면 상태 모델

**Files:**
- Create: `crates/krill-desktop/src/model.rs`: gpui를 쓰지 않는 순수 상태
- Modify: `crates/krill-desktop/src/lib.rs`: `pub mod model;`
- Test: `model.rs` 안 `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: `krill_protocol::layout::{Layout, Node}`, `krill_client::watch::TrackedTerm`, Task 1 `panes`
- Produces:
  - `pub struct View { pub space: Option<String>, active_tab: HashMap<String, String>, pub focus: Option<PanePath>, pub zoom: Option<PanePath> }`
  - `View::reconcile(&mut self, layout: &Layout)`
    - 없어진 공간·탭·칸을 정리한다.
    - 활성 탭이 사라지면 같은 위치(없으면 마지막) 탭으로 간다.
    - 공간이 사라지면 첫 공간으로 간다.
  - `View::active_tab<'a>(&self, layout: &'a Layout) -> Option<&'a Tab>`
  - `View::select_space(&mut self, id: &str)`, `select_tab(&mut self, space: &str, tab: &str)`, `focus_pane(&mut self, path: PanePath)`, `toggle_zoom(&mut self, path: PanePath)`
  - `pub fn terminal_title(info: &TermInfo) -> String`: 레이블, 없으면 에이전트 이름, 없으면 `터미널 {id}`.
  - `pub fn tab_title(tab: &Tab, terms: &[TrackedTerm]) -> String`
  - `pub fn short_path(path: &Path, home: &Path) -> String`: 홈 아래면 `~/…`다.
  - `pub fn exit_text(info: &TermInfo) -> Option<String>`: "완료 (코드 N)" 또는 "완료 (신호 N)"이다.

- [ ] **Step 1: 실패하는 시험 작성.**

```rust
#[test] fn first_layout_selects_first_space_and_tab()
#[test] fn active_tab_falls_back_when_removed() // [t1,t2,t3]에서 t2 활성 → t2 제거 → t3, 마지막이면 앞 탭
#[test] fn focus_and_zoom_cleared_when_pane_disappears()
#[test] fn removed_space_selects_first_space()
#[test] fn tab_title_prefers_title_then_first_pane_terminal()
#[test] fn short_path_replaces_home()
#[test] fn exit_text_reports_code_or_signal()
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib model`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: `model.rs` 구현.** 기존 `daemon::entry`의 제목 규칙을 `terminal_title`로 옮기고, `daemon.rs`가 그것을 쓰게 한다.
- [ ] **Step 4: 통과 확인.** 같은 명령으로 7개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 공간·탭·칸 선택 상태 모델`

### Task 5: `Watch` 연결과 백그라운드 호출

**Files:**
- Create: `crates/krill-desktop/src/machine.rs`
- Modify: `crates/krill-desktop/src/workspace.rs`: 2초 폴링(`refresh_periodically`)과 동기 `connect`·`spawn_shell` 호출을 지운다.
- Modify: `crates/krill-desktop/src/sidebar.rs`: `TermEntry` 대신 `TrackedTerm`을 받는다.
- Test: `crates/krill-desktop/tests/daemon.rs`

**Interfaces:**
- Consumes: `krill_client::watch::{Watch, WatchOptions, RetryPolicy, WatchUpdate, WatchSnapshot}`, `daemon::connect`
- Produces:
  - `pub struct Machine { watch: Watch, updates: futures::channel::mpsc::UnboundedReceiver<WatchSnapshot> }`
    - `Machine::start(connect: Connector) -> Result<Self, DesktopError>`: `RetryPolicy::Fixed(1초)`, `rpc_timeout` 10초다.
    - `pub fn client(&self) -> Option<Arc<Client>>`, `pub fn reconnect(&self)`, `pub fn accept_layout(&self, layout: &Layout)`
    - `pub fn parse_layout(snapshot: &WatchSnapshot) -> Option<Layout>`
  - 리스너는 `WatchUpdate::State`만 채널에 넣고, 다른 호출은 하지 않는다(교착 방지).
  - `Workspace`는 `cx.spawn`으로 채널을 읽어 `terms`, `layout`, `phase`를 갱신하고 `View::reconcile`을 부른다.
  - 데몬 호출은 `cx.background_executor().spawn`에서 `Arc<Client>`로 한다.

- [ ] **Step 1: 실패하는 시험 작성.**

```rust
#[test] fn machine_receives_layout_set_by_other_client()
// isolated() 데몬 → Machine::start → 다른 Client로 add_space 저장 → wait_for(채널 스냅샷 parse_layout의 spaces.len()==1)
#[test] fn machine_reports_reconnecting_after_daemon_stops()
// 데몬 SIGTERM(정확한 child PID) → wait_for(phase == Reconnecting)
```

- [ ] **Step 2: 실패 확인.** `cargo build -p krill-daemon --locked && cargo test -p krill-desktop --test daemon machine_`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.** `machine.rs`를 만들고 `Workspace`가 그것을 쓰게 바꾼다. 연결 오류와 "다시 연결" 버튼(`Machine::reconnect`)은 유지한다.
- [ ] **Step 4: 통과 확인.** 같은 명령으로 2개, 기존 데스크톱 시험 3개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): Watch로 터미널·레이아웃을 받고 폴링 제거`

### Task 6: 한 줄 입력 필드

**Files:**
- Create: `crates/krill-desktop/src/text_field.rs`
- Modify: `crates/krill-desktop/src/lib.rs`

**Interfaces:**
- Produces:
  - `pub struct TextField`(gpui Entity)
    - `TextField::new(initial: &str, cx) -> Self`, `pub fn text(&self) -> &str`, `pub fn focus(&self, window, cx)`
    - 이벤트는 `pub enum FieldEvent { Submit(String), Cancel }`(`EventEmitter`)다.
  - IME는 `TerminalView`와 같은 `EntityInputHandler` 방식으로 받는다.
  - 순수 편집 상태는 `pub struct FieldText { text: String, cursor: usize }`이고 `insert(&str)`, `backspace()`, `left()`, `right()`, `home()`, `end()`를 가진다. 커서는 char 경계에 둔다.

- [ ] **Step 1: 실패하는 시험 작성.** `FieldText` 단위 시험이다.

```rust
#[test] fn insert_and_backspace_respect_char_boundaries() // "안녕" 뒤 backspace → "안"
#[test] fn cursor_moves_by_char()
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib text_field`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.** `FieldText`와 gpui 래퍼를 만든다. Enter는 Submit, Esc는 Cancel이다.
- [ ] **Step 4: 통과 확인.** 같은 명령으로 2개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 한글 조합을 받는 한 줄 입력 필드`

### Task 7: 칸·분할 그리기와 터미널 붙이기

**Files:**
- Create: `crates/krill-desktop/src/sheet.rs`: 분할 트리, 분할선 끌기
- Create: `crates/krill-desktop/src/pane.rs`: 칸 머리줄, 칸 버튼, 종료 표시
- Modify: `crates/krill-desktop/src/workspace.rs`: 칸별 `TerminalView` 관리
- Modify: `crates/krill-desktop/src/terminal_view.rs`: 붙이기를 백그라운드로 옮긴다(`attach`를 `background_executor`에서 호출).

**Interfaces:**
- Consumes: Task 4 `View`, `panes`, `terminal_title`, `short_path`, `exit_text`. Task 5 `Machine::client`.
- Produces:
  - `Workspace`는 `HashMap<TermId, Entity<TerminalView>>`를 둔다.
    - 활성 공간의 활성 탭에 보이는 칸(확대 중이면 그 칸만)의 터미널만 붙인다.
    - 나머지는 버려(Drop) 떼어 낸다. 메모리를 위해서다.
  - `pub enum PaneAction { Split(PanePath, SplitDir), Close(PanePath), Zoom(PanePath), Focus(PanePath) }`: Task 9가 처리한다.
  - 분할선 끌기 중에는 화면의 비율만 바꾸고, 놓을 때 `set_ratio`를 저장한다.
    - 저장은 `save::apply`를 백그라운드에서 하고, 결과는 `Machine::accept_layout`으로 넘긴다.

- [ ] **Step 1: 분할 계산 시험 작성.** `sheet.rs`의 순수 함수다.

```rust
#[test] fn split_bounds_follow_ratio_and_direction() // 1000px row, ratio .3 → a 300, b 700
#[test] fn drag_ratio_clamps_to_bounds() // 0.05 → 0.1, 0.95 → 0.9
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib sheet`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.**
  - 칸 머리줄은 아이콘, `제목 · 짧은 cwd · 브랜치`, 상태 점으로 구성한다.
  - 마우스를 올리거나 초점이 있으면 오른쪽 분할, 아래 분할, 확대, 닫기 버튼을 보인다. 칸 폭이 240px보다 좁으면 "…" 메뉴로 접는다.
  - 초점 칸은 강조 테두리를 두고, 나머지 칸은 불투명도 0.75로 그린다.
  - 종료 칸은 `exit_text`를 보이고, 재연결 중이면 "연결 끊김"을 보인다.
- [ ] **Step 4: 통과 확인.** 같은 명령으로 2개 통과를 확인한다. `cargo clippy -p krill-desktop --all-targets -- -D warnings`도 통과해야 한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 분할 칸 그리기와 보이는 칸만 붙이기`

### Task 8: 사이드바 공간 목록과 탭 줄

**Files:**
- Modify: `crates/krill-desktop/src/sidebar.rs`: 공간 구역으로 바꾼다. 터미널 목록 구역은 3c 에이전트 구역 전까지 그대로 둔다.
- Create: `crates/krill-desktop/src/tab_row.rs`
- Create: `crates/krill-desktop/src/branch.rs`: 공간별 브랜치 캐시

**Interfaces:**
- Consumes: Task 4 `View`, `tab_title`. Task 6 `TextField`.
- Produces:
  - `pub enum ChromeAction { SelectSpace(String), NewSpace, SelectTab(String), NewTab, CloseTab(String), RenameTab(String, String), MoveTab(String, usize) }`: Task 9가 처리한다.
  - `branch::Branches`
    - `pub fn wanted(&mut self, space_id: &str, path: &str) -> Option<String>`: 처음 볼 때만 경로를 돌려준다.
    - `pub fn set(&mut self, space_id: &str, branch: Option<String>)`
    - `pub fn clear(&mut self)`: 재연결 때 부른다.
  - `git.status` 실패는 브랜치 없음으로 둔다.
- 탭 줄:
  - 탭은 제목과 상태 점을 보이고, 선택된 탭에만 닫기 버튼을 둔다. 줄 끝에 "+"를 둔다.
  - 더블클릭하면 제목 자리에 `TextField`가 열린다.
  - 끌어서 놓은 위치의 index로 `MoveTab`을 보낸다(gpui `on_drag`/`on_drop`).
- 공간 줄은 첫 글자, 이름, 선택된 공간만 브랜치를 보인다. 머리의 "+"는 `NewSpace`다.

- [ ] **Step 1: 실패하는 시험 작성.**

```rust
#[test] fn branches_requested_once_per_space_until_cleared()
#[test] fn drop_index_maps_pointer_to_slot() // tab_row의 순수 함수 drop_index(x, &widths) -> usize
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib branch tab_row`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 2개 통과를 확인한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 공간 목록과 탭 줄`

### Task 9: 동작 처리(새 공간·탭, 분할, 닫기, 재시도)

**Files:**
- Create: `crates/krill-desktop/src/actions.rs`: 단일 실행과 재시도 상태(순수)
- Modify: `crates/krill-desktop/src/workspace.rs`: `ChromeAction`, `PaneAction` 처리, 빈 상태, 오류 줄

**Interfaces:**
- Consumes: Task 2 `apply`, Task 3 `open_terminal`·`close_with_layout`·`TerminalAction`·`ShellSpec`, Task 5 `Machine`, Task 7·8의 동작 열거형
- Produces:
  - `pub struct TerminalQueue { running: bool, retry: Option<PendingAction> }`
    - `try_start(&mut self) -> bool`, `finish(&mut self, outcome: Outcome)`, `take_retry_on_live(&mut self) -> Option<PendingAction>`
  - `pub enum Outcome { Done, Retry(PendingAction), Failed }`
    - `PendingAction`은 `TerminalAction`과 동작 종류(새 탭, 분할, 닫기)를 담는다.
- 동작별 처리:
  - **새 공간:** 경로 입력 `TextField`를 쓴다. 절대 경로가 아니면 "절대 경로를 입력하세요"다. macOS 로컬은 "폴더 고르기" 버튼(`cx.prompt_for_paths`)을 둔다. 이름은 경로의 마지막 부분이다. 저장은 `add_space(…, None)`이다.
  - **새 탭·분할:** `open_terminal`을 쓴다. 성공하면 그 탭을 활성화하고 새 칸에 초점을 둔다.
  - **닫기:** `window.prompt`로 "닫을까요?"를 묻고 확인 시 진행한다. `close_with_layout`을 쓰고, `pending_closes`가 있으면 오류 줄에 "터미널 N개가 아직 종료 중입니다"를 보인다.
  - **재시도:** `SaveError::is_unavailable()`이거나 `request_unconfirmed`이면 보관한다. 스냅샷 단계가 Reconnecting에서 Live로 바뀔 때 같은 `TerminalAction`으로 다시 실행한다.
  - **오류 문구:** `Conflict`는 "레이아웃이 다른 곳에서 바뀌었습니다. 다시 시도하세요.", 그 밖은 "작업에 실패했습니다: {오류}"다. 3c 토스트 전까지 오류 줄에 보인다.
- 빈 상태:
  - 공간이 없으면 "새 공간" 버튼, 탭이 없으면 "새 탭" 버튼을 보인다.
  - 연결 중이면 "연결 중…"이다.
  - 프로토콜이 맞지 않으면 "데몬 버전이 맞지 않습니다: {오류}"다.

- [ ] **Step 1: 실패하는 시험 작성.**

```rust
#[test] fn queue_runs_one_action_at_a_time()
#[test] fn retry_kept_until_phase_returns_live()
#[test] fn failed_action_is_not_retried()
```

- [ ] **Step 2: 실패 확인.** `cargo test -p krill-desktop --lib actions`를 실행한다. 컴파일에 실패해야 한다.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** 같은 명령으로 3개 통과를 확인한다. 이어서 데몬 시험 `new_tab_split_close_leaves_no_terminals`를 `tests/daemon.rs`에 추가해 통과시킨다.
  - 이 시험은 `Workspace`를 쓰지 않는다. `krill-client` 동작을 데스크톱 경로 그대로 부른다.
  - 순서는 새 공간 → 새 탭 → 분할 → 칸 닫기 → 탭 닫기이고, 마지막에 `ls`에 running 터미널이 없어야 한다.
- [ ] **Step 5: 커밋.** `feat(desktop): 새 공간·탭·분할·닫기와 재연결 뒤 재시도`

### Task 10: 앱 확인과 상태 기록

**Files:**
- Modify: `docs/krill/status.md`: 데스크톱 절에 3a 결과, 실제 실행한 검사, 남은 일을 적는다.

- [ ] **Step 1: 전체 검사.** `scripts/check-rust.sh`와 `cargo build --release -p krill-desktop`을 실행한다. 둘 다 오류·경고가 없어야 하고, 통과 개수를 적는다.
- [ ] **Step 2: 격리 데몬으로 앱 확인.**
  - 환경은 `KRILL_HOME=/tmp/kdk3a`, `KRILL_SESSION=kdk3a`, `KRILL_DAEMON_EXE=target/debug/krill-daemon`이다.
  - 조작은 `orca computer`로 한다.
  - 확인할 것:
    1. 새 공간
    2. 새 탭
    3. 오른쪽·아래 분할
    4. 분할선 끌기
    5. 확대·복귀
    6. 탭 이름 바꾸기
    7. 탭 끌어 옮기기
    8. 칸·탭 닫기 확인 창
    9. 다른 클라이언트(`krill` CLI나 시험 클라이언트)로 바꾼 레이아웃이 바로 보이는지
    10. 데몬 종료 뒤 "다시 연결"
  - 끝나면 띄운 앱·데몬·셸을 정확한 PID로 종료하고 `/tmp/kdk3a`를 지운다.
- [ ] **Step 3: 커밋.** `docs(krill): 데스크톱 3a 결과 기록`
