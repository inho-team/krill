# 기기 연결 상태 Rust 이전(MachineWatch) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dart `MachineState`의 연결·재연결·이벤트 처리·갱신 묶기를 Rust `krill-client::watch`로 옮기고, Dart `MachineState`는 공개 API를 유지한 얇은 어댑터로 바꾼다.

**Architecture:** `krill-client::watch`에 입출력 없는 상태(`WatchState`)와 스레드 구동기(`Watch`)를 둔다. `krill-bridge::api::watch`가 이를 frb `StreamSink`로 Flutter에 노출한다. Dart `MachineState`는 스트림을 받아 기존 getter와 알림을 채운다.

**Tech Stack:** Rust 1.96.1(std 스레드·`mpsc`, `serde_json`), flutter_rust_bridge 2.13.0, Flutter 3.50.

**Spec:** `docs/superpowers/specs/2026-12-11-krill-machine-watch-design.md`

## Global Constraints

- 작업 위치: 워크트리 `~/orca/workspaces/melody/mobile-machine-watch`, 브랜치 `feat/mobile-machine-watch`. `feat/rust-desktop` 작업 트리는 건드리지 않는다.
- 새 외부 의존성 금지. tokio 금지. `krill-client`는 `krill-protocol`에만 의존한다(client 계층).
- 배포 코드에서 `unwrap`, `expect`, `panic!`, `println!`, 인덱스 접근 금지. 공개 항목에는 문서 주석(`# Errors` 등)을 단다. 주석은 영어, `#[allow]` 금지.
- 함수 80줄, 인자 6개, 중첩 4단계, 인지 복잡도 15 이하.
- 기기당 Rust 스레드는 최대 2개다(구동 1, 이벤트 읽기 1). 이벤트 대기열에는 상한을 둔다.
- 재연결 지연 값은 지금대로 둔다: Flutter 데스크톱 1초, 모바일 `Fleet` 30초.
- 배포 Dart 코드의 `MachineState` 사용처(약 60개 파일)는 고치지 않는다. 테스트 가짜 구현은 새 생성자에 맞춰 고친다.
- frb 생성물은 `app/tool/codegen.sh`로만 만든다.
- 메모리 합격선: Android 에뮬레이터(krill-api36), 기기 1대, 터미널 10개, 이전·이후 각 5회 `dumpsys meminfo` PSS 중앙값 증가가 +5 MiB 이하.
- 커밋 메시지는 `영역(범위): 한국어 요약`이고, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 단다.

## Review Focus

1. **Session 이중 종료:** 지금 `Session`은 drop할 때 `Client::close()`를 부른다. watch가 빌려준 `Session`을 Dart가 dispose하면 watch의 연결까지 닫힌다. 빌려준 Session은 닫지 않아야 한다(작업 3 테스트).
2. **Session 정체성:** Flutter `TerminalPane`은 `widget.session != oldWidget.session`이면 다시 붙인다. 어댑터가 알림마다 새 Session 객체를 만들면 터미널이 계속 다시 붙는다. 연결 세대가 바뀔 때만 새로 받아야 한다(작업 4 테스트).
3. **TermInfo 정체성:** 바뀌지 않은 터미널의 Dart `TermInfo`는 같은 객체를 유지해야 한다. 지금 테스트가 `same(second)`로 확인한다(작업 4 테스트).
4. **닫은 뒤 잔여물:** `Fleet.pause()`나 기기 삭제 뒤에는 재연결 대기 중이어도 두 스레드가 끝나고 연결이 닫혀야 한다(작업 2 테스트).
5. **알 수 없는 이벤트 유형:** 데몬이 이 앱이 모르는 `type`을 보내도 연결을 유지하고 원본 이벤트로 넘겨야 한다. Dart는 이를 `EventKind.other`로 처리했다(작업 1 테스트).

---

### Task 1: 순수 상태 `WatchState`

**Files:**
- Create: `crates/krill-client/src/watch.rs` (모듈 루트, 공개 타입 재노출)
- Create: `crates/krill-client/src/watch/state.rs`
- Modify: `crates/krill-client/src/lib.rs` (`pub mod watch;`)
- Test: `crates/krill-client/src/watch/state.rs` 안의 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces(`krill_client::watch`):
  - `pub enum Phase { Connecting, Live, Reconnecting }`
  - `pub struct TrackedTerm { pub info: krill_protocol::api::TermInfo, pub status_changed_at_ms: Option<i64> }`
  - `pub struct WatchSnapshot { pub generation: u64, pub phase: Phase, pub terms: Vec<TrackedTerm>, pub layout_rev: u64, pub layout_json: Option<String>, pub last_error: Option<String> }`. `terms`는 id 순서다.
  - `pub struct TermBatch { pub all: bool, pub ids: BTreeSet<TermId>, pub epoch: u64 }`
  - `pub enum LineOutcome { Applied { changed: bool, reconnected: bool }, Lost(String) }`
  - `impl WatchState`:
    - `pub fn new() -> Self`
    - `pub fn connected(&mut self)`: 세대를 올리고 snapshot 대기로 둔다.
    - `pub fn line(&mut self, line: &str, now_ms: i64) -> LineOutcome`
    - `pub fn take_term_batch(&mut self) -> Option<TermBatch>`
    - `pub fn apply_ls(&mut self, batch: TermBatch, result: Result<Vec<TermInfo>, String>, now_ms: i64) -> bool`
    - `pub fn take_layout_refresh(&mut self) -> bool`
    - `pub fn apply_layout(&mut self, json: String) -> bool`: `rev`를 읽어 비교한다.
    - `pub fn lost(&mut self, error: Option<String>)`
    - `pub fn snapshot(&self) -> WatchSnapshot`

규칙은 지금 `app/lib/model/machine_state.dart`의 `_handle`, `_drainTermRefreshes`, `_timestamp`, `_lost`, `acceptLayout`과 같다. 이벤트는 먼저 `serde_json::Value`로 읽고 `type`으로 나눈다. `snapshot`만 `Vec<TermInfo>`로 엄격하게 역직렬화한다. 알 수 없는 `type`은 `Applied { changed: false, .. }`로 처리한다. snapshot 대기 중에 처리에 실패하면 `Lost`, live 중에 실패하면 `last_error`만 기록한다. dirty 집합이 4096개 이상이면 `all`로 바꾼다. `apply_ls`의 결과가 `Err`이면 batch를 dirty로 되돌리고 `last_error`를 기록한다. 이때 `take_term_batch`는 새 입력(`line` 또는 dirty 추가)이 올 때까지 `None`을 돌려준다(Dart의 `rethrow`로 drain을 멈추는 동작). `apply_ls`는 batch의 `epoch`가 현재와 다르면 무시한다. "읽는 동안 바뀜"은 batch를 꺼낸 뒤 다시 dirty가 된 id를 뜻한다.

- [ ] **Step 1: 실패하는 테스트 작성**

테스트 이름과 단언(`term(id, status, seq)`는 `TermInfo`를 만드는 테스트 도우미, `ev(json)`은 줄 문자열):
- `malformed_initial_snapshot_is_lost`: `connected()` 뒤 `{"type":"snapshot","terms":[{"state":"running"}]}` → `LineOutcome::Lost(_)`. `lost(..)` 뒤 phase는 `Reconnecting`.
- `snapshot_goes_live_and_requests_layout`: snapshot(1 idle, 2 working) → phase `Live`, terms id `[1,2]`, `take_layout_refresh()==true`, `take_term_batch()==None`.
- `status_applies_when_seq_not_older`: live 상태에서 `status id1 blocked seq2` → status Blocked, `status_seq==2`, `status_changed_at_ms==Some(now)`. 이어서 `seq1 working` → 그대로 Blocked.
- `term_events_coalesce_into_one_batch`: `size` 100회와 `created 2` → `take_term_batch()`는 ids `{1,2}`인 batch 하나. 그 직후 두 번째 호출은 `None`.
- `status_during_read_wins_over_equal_seq_ls`: batch를 꺼낸 뒤 `status id1 blocked seq4`, 그 다음 `apply_ls(batch, Ok([term(1,"done",4)]))` → Blocked, seq 4. 다음 `take_term_batch()`는 `{1}`을 담는다.
- `failed_ls_restores_batch_and_waits_for_input`: batch `{1}` 꺼냄 → `apply_ls(Err("timeout"))` → `last_error==Some("timeout")`, phase `Live`, `take_term_batch()==None`. 이어서 `size id3` → batch ids `{1,3}`.
- `dirty_overflow_switches_to_full_refresh`: 서로 다른 id 4096개 `created` → batch `all==true`, `ids` 비어 있음.
- `missed_ignores_events_until_next_snapshot`: `missed` 뒤 `status` → 변화 없음. 다음 snapshot → 반영됨, `reconnected==false`.
- `reconnect_snapshot_reports_reconnected`: `lost` → `connected` → snapshot → `Applied { reconnected: true, .. }`.
- `stale_epoch_ls_is_ignored`: batch 꺼냄 → 새 snapshot → 옛 batch `apply_ls` → `false` 반환, terms는 새 snapshot 값.
- `layout_rev_older_is_ignored`: `apply_layout({"rev":5,...})` 뒤 `apply_layout({"rev":3,...})` → `layout_rev==5`. `layout` 이벤트 `rev:5` → `take_layout_refresh()==false`, `rev:6` → `true`.
- `unknown_event_type_keeps_live`: `{"type":"future_thing","x":1}` → `Applied { changed:false, .. }`, phase `Live`.
- `invalid_json_while_live_records_error`: `{invalid` → phase `Live`, `last_error.is_some()`.

- [ ] **Step 2: 실패 확인**

Run: `cargo test -p krill-client watch::state`
Expected: 컴파일 실패(`WatchState` 없음)

- [ ] **Step 3: 위 Interfaces대로 `WatchState` 구현**

- [ ] **Step 4: 통과 확인**

Run: `cargo test -p krill-client watch::state` → 13개 통과. `cargo clippy -p krill-client --all-targets -- -D warnings` → 경고 없음.

- [ ] **Step 5: 커밋**

`git commit -m "feat(client): 기기 연결 상태 기계 WatchState 추가"`

### Task 2: 구동기 `Watch`

**Files:**
- Create: `crates/krill-client/src/watch/driver.rs`
- Modify: `crates/krill-client/src/watch.rs` (재노출)
- Test: `crates/krill-client/tests/client/watch.rs`, `crates/krill-client/tests/client.rs`(`#[path] mod watch;` 추가)

**Interfaces:**
- Consumes: 작업 1의 `WatchState`, `WatchSnapshot`, `TermBatch`, `LineOutcome`
- Produces(`krill_client::watch`):
  - `pub enum WatchUpdate { State(WatchSnapshot), Event(String), Reconnected }`
  - `pub type Connector = Box<dyn FnMut() -> Result<Client, ClientError> + Send>`
  - `pub type Listener = Box<dyn Fn(WatchUpdate) + Send>`
  - `pub struct WatchOptions { pub retry_delay: Duration, pub rpc_timeout: Duration }`
  - `impl Watch`:
    - `pub fn start(connect: Connector, listener: Listener, options: WatchOptions) -> Result<Self, ClientError>`: 구동 스레드를 띄운다(`std::thread::Builder`, 이름은 `krill-watch`).
    - `pub fn client(&self) -> Option<Arc<Client>>`: 현재 live 연결이 있을 때만 준다.
    - `pub fn reconnect(&self)`: 재연결 대기 중일 때만 바로 다시 연결한다.
    - `pub fn refresh(&self, id: TermId) -> Result<(), String>`: 그 id가 들어간 `ls`가 끝날 때까지 막는다. 실패하면 그 오류 문자열을 준다. live가 아니면 `Err("rpc:-32004:unavailable")`.
    - `pub fn accept_layout(&self, json: String)`
    - `pub fn close(&self)`. `Drop`에서도 부른다. 두 스레드를 join하고 연결을 닫는다.

구동 루프: 연결에 실패하면 `lost`를 기록하고 `retry_delay` 동안 명령 채널을 `recv_timeout`으로 기다린다(`Reconnect`나 `Close`를 받으면 깨어남). 연결되면 `EventLines::events`를 열고 읽기 스레드(`krill-watch-events`)를 띄운다. 읽기 스레드는 줄을 `sync_channel(1024)`로 보낸다. 대기열이 차면 읽기가 멈추고, 데몬이 `missed`를 보낸다. 줄과 명령에는 연결 번호를 붙여 옛 연결의 입력을 버린다. 한 번 깨어날 때마다 대기 중인 입력을 `try_recv`로 모두 처리한 뒤, `take_layout_refresh` → `layout.get`, `take_term_batch` → `ls` 순으로 부른다. **RPC가 끝나면 그동안 쌓인 입력을 먼저 처리한 다음** 결과를 적용한다. 상태가 바뀐 처리마다 `State`를 보내고, 모든 줄은 `Event`로 보낸다. 재연결 뒤 snapshot이면 `Reconnected`를 `State`보다 먼저 보낸다. `refresh` 대기자는 그 id를 담은 batch의 결과로 응답받는다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/client/fixture.rs`의 `Daemon::started()` 사용, 대기는 `fixture::wait_for`)
  - `watch_goes_live_with_snapshot_and_layout`: 실제 데몬에 연결 → `State`의 phase가 `Live`이고 `layout_json.is_some()`.
  - `watch_retries_after_connect_failure`: 첫 호출은 `Err(ClientError::Unavailable)`, 둘째부터 연결하는 Connector, `retry_delay` 50ms → `Reconnecting` 다음 `Live`를 받고, Connector 호출 수는 2.
  - `watch_reconnect_skips_the_delay`: `retry_delay` 60초 + 첫 연결 실패 → `reconnect()` 뒤 2초 안에 `Live`.
  - `watch_refresh_returns_after_ls`: live 뒤 `refresh(id)`가 `Ok(())`. 없는 id도 `Ok(())`다(목록에서 빠질 뿐).
  - `watch_close_joins_threads_while_waiting`: `retry_delay` 60초 + 계속 실패하는 Connector → `close()`가 1초 안에 돌아오고, 그 뒤 listener 호출 수가 늘지 않는다.
  - `watch_close_closes_live_client`: live 뒤 `close()` → 받아 둔 `client()`의 다음 `call`이 실패.
  - `watch_survives_daemon_stop`: live 뒤 데몬을 멈춤 → `Reconnecting`을 받는다. 멈춤 도우미는 `fixture.rs`의 비공개 `stop(pid)`를 `pub(super)`로 열어 쓴다.

- [ ] **Step 2: 실패 확인** — Run: `cargo test -p krill-client --test client watch` → 컴파일 실패

- [ ] **Step 3: 위 Interfaces와 루프 설명대로 `Watch` 구현**

- [ ] **Step 4: 통과 확인** — `cargo test -p krill-client` 전체 통과, clippy 경고 없음

- [ ] **Step 5: 커밋** — `feat(client): 기기 연결 구동기 Watch 추가`

### Task 3: 브리지 `MachineWatch`

**Files:**
- Create: `crates/krill-bridge/src/api/watch.rs`
- Modify: `crates/krill-bridge/src/api.rs` (`pub mod watch;`)
- Modify: `crates/krill-bridge/src/api/session.rs` (연결 부분 분리, `close_on_drop`)
- Regenerate: `crates/krill-bridge/src/frb_generated.rs`, `app/lib/src/rust/**` (`app/tool/codegen.sh`)

**Interfaces:**
- Consumes: 작업 2의 `Watch`, `WatchUpdate`, `WatchOptions`, `Connector`
- Produces:
  - `session.rs`: `pub(crate) fn open_client(app_dir: &str, machine_id: &str, daemon_exe: Option<&str>) -> Result<Client>`. 지금 `connect()` 본문을 옮긴다. `connect()`는 이 함수를 쓴다. `Session`에 `close_on_drop: bool` 필드를 더한다. `connect()`가 만든 Session은 `true`, watch가 빌려준 Session은 `false`다.
  - `watch.rs`(frb에 노출):
    - `pub fn watch_machine(app_dir: String, machine_id: String, daemon_exe: Option<String>, retry_delay_ms: u32) -> MachineWatch`. `#[frb(sync)]`이고 아직 연결하지 않는다.
    - `#[frb(opaque)] pub struct MachineWatch`
    - `pub fn start(&self, sink: StreamSink<WatchUpdate>) -> Result<()>`
    - `#[frb(sync)] pub fn session(&self) -> Option<Session>`
    - `#[frb(sync)] pub fn reconnect(&self)`
    - `pub async fn refresh_term(&self, id: u32) -> Result<()>`. `spawn_blocking_with`를 쓴다.
    - `#[frb(sync)] pub fn accept_layout(&self, json: String)`
    - `#[frb(sync)] pub fn close(&self)`
    - `pub enum WatchUpdate { State(WatchSnapshot), Event(String), Reconnected }`
    - `pub struct WatchSnapshot { pub generation: u64, pub phase: WatchPhase, pub terms: Vec<WatchTerm>, pub layout_json: Option<String>, pub last_error: Option<String> }`
    - `pub enum WatchPhase { Connecting, Live, Reconnecting }`
    - `pub struct WatchTerm { pub id: u32, pub label: Option<String>, pub agent: Option<String>, pub cwd: Option<String>, pub state: String, pub status: Option<String>, pub status_seq: u64, pub cols: u16, pub rows: u16, pub size_mode: String, pub restore_at_ms: Option<i64>, pub exit_code: Option<i32>, pub exit_signal: Option<i32>, pub prompt: Option<WatchPrompt>, pub status_changed_at_ms: Option<i64> }`. 문자열 필드는 `serde` 직렬화 이름을 그대로 쓴다(`"running"`, `"blocked"`, `"phone_driving"` 등). `agent`는 `info.agent`가 없으면 `info.session.agent`를 쓴다. 지금 Dart `TermInfo.fromJson`과 같은 규칙이다.
    - `pub struct WatchPrompt { pub kind: String, pub title: String, pub body: Vec<String>, pub options: Vec<WatchPromptOption>, pub fingerprint: String }`, `pub struct WatchPromptOption { pub index: u32, pub label: String }`
  - 레이아웃은 이번 단계에서 JSON 문자열로 넘긴다. Dart의 기존 `Layout.fromJson`을 그대로 쓰고, 타입화는 `protocol.dart`를 없애는 다음 단계에서 한다.

- [ ] **Step 1: 실패하는 테스트 작성** (`watch.rs`의 `#[cfg(test)]`, 기존 `multiplex_tests`처럼 unix 소켓 가짜 서버 사용)
  - `borrowed_session_does_not_close_the_watch_client`: watch가 빌려준 Session을 drop한 뒤에도 `client().call`이 성공한다.
  - `owned_session_still_closes_on_drop`: `connect()`로 만든 Session은 drop하면 닫힌다(기존 동작 유지).
  - `watch_term_maps_agent_from_session_and_serde_names`: `TermInfo{agent:None, session:Some(agent codex), status:Some(Blocked), size:phone_driving}` → `agent==Some("codex")`, `status==Some("blocked")`, `size_mode=="phone_driving"`.

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-bridge watch` → 컴파일 실패

- [ ] **Step 3: 구현하고 `app/tool/codegen.sh` 실행**

- [ ] **Step 4: 통과 확인** — `cargo test -p krill-bridge` 전체 통과. `cd app && flutter analyze`에서 생성 코드 오류가 없다(Dart 사용처는 아직 그대로).

- [ ] **Step 5: 커밋** — `feat(bridge): MachineWatch를 Flutter에 노출`

### Task 4: Dart `MachineState` 어댑터

**Files:**
- Modify: `app/lib/model/machine_state.dart` (상태 로직 삭제, 어댑터로 교체)
- Modify: `app/lib/mobile/fleet.dart:30-36`, `app/lib/desktop/machine_switcher.dart:130-136` (생성 인자만 바꿈)
- Modify(테스트 가짜): `app/test/desktop/desktop_fixture.dart`, `app/test/editor/intel/desktop_intel_session_test.dart`, `app/test/editor/mobile/fake_editor_daemon.dart`, `app/test/inbox/inbox_badge_test.dart`, `app/test/mobile/chat_test.dart`, `app/test/mobile/inbox_screen_test.dart`, `app/test/mobile/session_list_test.dart`, `app/test/mobile/terminal_settings_test.dart`
- Rewrite: `app/test/model/machine_state_test.dart` (어댑터 테스트. `group_order_and_idle_excluded_shells`는 그대로 둔다)
- Create: `app/test/support/fake_machine_watch.dart`

**Interfaces:**
- Consumes: 작업 3의 frb 생성 Dart API(`MachineWatch`, `watchMachine`, `WatchUpdate_State/Event/Reconnected`, `WatchSnapshot`, `WatchTerm`, `WatchPhase`)
- Produces:
  - `MachineState({required MachineWatch Function() watch})`. 공개 getter와 메서드는 지금과 같다. `retryDelay` 인자는 없앤다. 지연은 `watchMachine(retryDelayMs:)`로 넘긴다(Fleet 30000, 데스크톱 1000).
  - `TermInfo.fromWatch(WatchTerm term)`을 `app/lib/model/protocol.dart`에 둔다. 바꾸는 사용처는 이 생성자 하나뿐이다.
  - `FakeMachineWatch implements MachineWatch`: `void emit(WatchUpdate update)`, `Session? session`, `List<int> refreshed`, `List<String> acceptedLayouts`, `bool closed`.

어댑터 동작:
- `start()`는 `watch()`를 만들고 `start()` 스트림을 구독한다.
- `State`를 받으면 `phase`, `terms`, `layout`(`layoutJson`이 있을 때 `Layout.fromJson`), `lastError`를 바꾸고 알린다.
- 터미널은 이전 `WatchTerm`과 `==`이면 기존 `TermInfo` 객체를 재사용한다.
- `generation`이 바뀌었을 때만 `watch.session()`을 다시 받는다. 이전 Session 핸들은 dispose한다.
- `Live`가 되면 `InboxBadge`를 만들고, `Live`가 아니게 되면 dispose한다.
- `Event(line)`은 `jsonDecode`해서 `rawEvents`로 보낸다. 디코드에 실패하면 `lastError`만 바꾼다. `Reconnected`는 `reconnected`로 보낸다.
- `call()`은 지금처럼 live Session으로 부르고, `RpcFailure.parse`로 오류를 바꾼다.
- `refreshTerm(id)`는 live가 아니면 `RpcFailure(-32004,'unavailable')`를 던지고, live면 `watch.refreshTerm(id:)`를 부른다(오류는 `RpcFailure.parse`).
- `acceptLayout(layout)`은 rev를 확인해 Dart에 바로 반영하고, `watch.acceptLayout(json: jsonEncode(layout.toJson()))`를 부른다.
- `reconnect()`는 `watch.reconnect()`, `dispose()`는 `watch.close()`를 부르고 구독, 컨트롤러, 배지, Session 핸들을 정리한다.

- [ ] **Step 1: 실패하는 어댑터 테스트 작성** (`machine_state_test.dart`, `FakeMachineWatch` 사용)
  - `state_update_fills_terms_layout_and_phase`: `Live` 스냅샷(터미널 1·2, layout rev 3) → `phase==live`, `terms.keys==[1,2]`, `layout.rev==3`.
  - `unchanged_terms_keep_identity`: 같은 터미널 2와 바뀐 터미널 1로 두 번째 스냅샷 → `terms[2]`가 `same(이전)`이다.
  - `session_is_fetched_once_per_generation`: 같은 generation 스냅샷 2회 → `watch.session()` 호출 1회, `state.session`이 `same`. generation이 바뀌면 2회.
  - `raw_events_and_reconnected_are_forwarded`: `Event('{"type":"inbox","id":1}')` → `rawEvents`가 `{'type':'inbox','id':1}`을 받는다. `Reconnected` → `reconnected`가 한 번 알린다.
  - `inbox_badge_follows_live_phase`: `Live` → `inboxBadge != null`, `Reconnecting` → `null`.
  - `refresh_term_when_offline_throws_unavailable`: `Connecting` 상태에서 `refreshTerm(1)` → `RpcFailure` code -32004.
  - `dispose_closes_the_watch`: `dispose()` → `fake.closed==true`.
- [ ] **Step 2: 실패 확인** — `cd app && flutter test test/model/machine_state_test.dart` → 컴파일 실패
- [ ] **Step 3: 어댑터 구현, `fleet.dart`·`machine_switcher.dart` 생성 인자 교체, 테스트 가짜들의 `super(open: ...)`를 `super(watch: ...)`로 교체.** `inbox_badge_test`의 `_Session` 기반 Fleet 테스트는 `FakeMachineWatch.emit`으로 `State(Live)`, `Event(inbox)`, `Reconnected`를 보내도록 바꾸고, 단언은 그대로 둔다.
- [ ] **Step 4: 통과 확인** — `cd app && flutter analyze` 문제 0개, `flutter test` 전체 통과(개수 기록)
- [ ] **Step 5: 커밋** — `refactor(app): MachineState를 Rust MachineWatch 어댑터로 전환`

### Task 5: 전체 검사, 실제 앱 확인, 메모리 측정, 기록

**Files:**
- Modify: `docs/krill/status.md`

- [ ] **Step 1: 전체 검사** — `scripts/check-rust.sh` 통과, `cargo build --release` 경고 0, `cd app && flutter analyze && flutter test` 통과. 통과한 테스트 개수를 기록한다.
- [ ] **Step 2: Android 확인(krill-api36)** — 격리 환경(`KRILL_HOME`, `KRILL_SESSION`을 임시 경로로 지정)의 데몬에 페어링한다. 확인할 것: 세션 목록 표시, 데몬 재시작 뒤 연결 줄이 재연결을 거쳐 live로 돌아오는지, 앱을 백그라운드로 보냈다가 돌아올 때 재연결되는지, 터미널 열기.
- [ ] **Step 3: macOS Flutter 데스크톱 확인** — 같은 격리 환경에서 세션 목록, 탭과 분할 레이아웃 변경, 터미널 붙이기(Session이 바뀌지 않으면 다시 붙지 않는지), 데몬 재시작 뒤 재연결을 확인한다.
- [ ] **Step 4: 메모리 측정** — `main`(724f7266) 빌드와 이 브랜치 빌드를 각각 5회 잰다. 시나리오는 기기 1대, 터미널 10개, 세션 목록 화면, 유휴 상태이고, `adb shell dumpsys meminfo <패키지>` TOTAL PSS를 읽는다. 중앙값 증가가 +5 MiB 이하면 통과다. iOS 시뮬레이터와 macOS(`footprint`)는 재서 기록만 한다.
- [ ] **Step 5: 기록과 커밋** — `docs/krill/status.md`에 변경 내용, 테스트 개수, 측정값(5회 원값과 중앙값)을 적는다. 커밋 메시지는 `docs(krill): MachineWatch 이전 상태와 메모리 측정 기록`.
