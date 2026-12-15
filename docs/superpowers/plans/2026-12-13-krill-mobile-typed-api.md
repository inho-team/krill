# 모바일 데몬 호출 타입화 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 모바일 경로의 데몬 호출을 `Session.call(method, json)` 대신 타입 있는 frb 함수로 바꾸고, Dart의 해당 JSON 조립·해석 코드를 없앤다.

**Architecture:** `krill-bridge`의 `Session`에 메서드별 `async` 함수를 붙인다. 공용 도우미 하나가 `krill-protocol` 매개변수를 직렬화해 보내고, 결과를 protocol 타입으로 받아 브리지 전용 `…View` 타입으로 바꾼다. Dart는 `MachineState.rpc((s) => s.gitStatus(...))`로 부르고, 테스트는 `noSuchMethod`로 응답을 꾸미는 가짜 `Session`을 쓴다.

**Tech Stack:** Rust 1.100.1, flutter_rust_bridge 2.13.0, Flutter/Dart, serde.

**Spec:** `docs/superpowers/specs/2026-12-13-krill-mobile-typed-api-design.md`. 메서드별 호출 위치, 매개변수, 읽는 결과 필드, protocol 타입 위치는 스펙의 "부록: 호출부 조사"에 있다. 각 작업은 부록을 기준으로 필드를 정하고, 줄 번호는 다시 확인한다.

## Global Constraints

- 작업 위치: 워크트리 `~/orca/workspaces/melody/mobile-typed-api`, 브랜치 `feat/mobile-typed-api`. `~/orca/projects/melody`는 건드리지 않는다.
- 와이어 형식을 바꾸지 않는다. 데몬·CLI·이전 앱이 보내고 받는 JSON은 그대로다.
- 범위는 호출부 단위다. 데스크톱 전용 파일이 직접 부르는 호출(`desktop/side_panel.dart`의 `git.status`·`git.diff`, `git_gutter.dart`의 `git.diff`, `comments.dart`의 `chat.reply`, `desktop/shell.dart`의 `term.size.reclaim`, `lsp.*`, `edit.apply`, `layout.*`, `search.*` 등)는 JSON으로 둔다. 그 경로가 쓰는 Dart 해석 코드는 지우지 않는다.
- 오류는 `rpc:<code>:<message>`(선택적 `\ndata:<json>` 줄) 형식을 유지한다. 메서드별 시간 제한(`rpc_timeout`)도 `Session::call`과 같다.
- 변환 규칙:
  - u64 → `i64`(Dart `int`). 범위를 넘으면 오류이고, 0 같은 값으로 바꾸지 않는다.
  - `char` → `String`.
  - 화면이 읽지 않는 `PathBuf`는 넘기지 않는다.
  - 태그 enum은 데이터 있는 Rust enum으로 둔다.
- 관대함:
  - 모르는 필드는 무시한다(`deny_unknown_fields`를 쓰지 않는다).
  - 지금 Dart가 기본값이나 null로 넘기는 빠진 필드와 모르는 enum 값은 `#[serde(default)]`·`Option`·`Unknown` variant로 받는다.
  - 지금도 실패하는 경우는 오류로 돌려준다.
- 브리지 결과 타입 이름은 `<이름>View`로 끝낸다(예: `GitStatusView`). Dart 기존 클래스(`GitEntry`, `InboxItem`, `DocOpenResult` 등)와 이름이 부딪히지 않게 하기 위해서다.
- Rust 규칙:
  - 공개 항목에는 영어 문서 주석을 단다. 배포 코드에서 `unwrap`·`expect`·인덱스 접근을 쓰지 않는다.
  - 함수는 80줄 이하로 둔다. `mod.rs`를 쓰지 않고 `foo.rs` + `foo/` 형식으로 둔다.
- frb 생성 코드는 `cd app && tool/codegen.sh`로만 만든다. 각 작업 끝에 생성 결과를 커밋하고, 다시 생성했을 때 `git diff --exit-code`가 깨끗해야 한다.
- krill 데몬·CLI를 직접 띄울 때는 `KRILL_HOME`(짧은 `/tmp` 경로)과 `KRILL_SESSION`을 반드시 지정한다. `~/.krill/sessions/default`는 건드리지 않는다.
- 커밋 메시지는 `영역(범위): 한국어 요약` 형식이고, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 단다.
- 각 작업이 끝나면 다음을 통과해야 한다.
  - `cargo test -p krill-bridge`(Rust를 바꾼 경우 `cargo clippy -p <크레이트> --all-targets -- -D warnings`도)
  - `cd app && flutter analyze && flutter test`
  - 시험 시간이 부하 때문에 실패하면 단독으로 다시 돌려 확인하고 보고한다.

## Review Focus

1. **데몬이 i64 범위를 넘는 u64를 보낸다**(예: 채팅 cursor). 화면은 0이나 잘린 값이 아니라 오류를 받아야 한다. → 작업 1 `int_rejects_values_above_i64`.
2. **새 데몬이 모르는 enum 값을 보낸다**(채팅 item `type`, git job outcome `kind`). 지금 Dart는 이런 값을 건너뛰므로 화면이 깨지지 않아야 한다. → 작업 1 `chat_history_keeps_unknown_item_types`, 작업 4 `job_outcome_unknown_kind`.
3. **호출 도중 연결이 끊겨 `-32004`가 난다.** `callOnce`가 같은 `request_id`로 한 번만 다시 보내야 한다. → 작업 2 `call_once_retries_unavailable_with_same_key`.
4. **`git.stage`·`git.unstage`가 결과로 `null`을 준다.** 오류 없이 끝나야 한다. → 작업 4 `stage_accepts_null_result`.
5. **타입 이벤트를 추가한 뒤에도 데스크톱 `rawEvents` 소비자가 `doc`·`git_changed`를 포함한 모든 이벤트를 정확히 한 번씩 받는다.** → 작업 7 `raw_events_still_carry_typed_kinds_once`.

---

### Task 1: Rust 기반과 채팅·터미널·푸시 함수

**Files:**
- Create: `crates/krill-bridge/src/api/rpc.rs`(공용 도우미)
- Create: `crates/krill-bridge/src/api/rpc/convert.rs`(숫자·문자 변환)
- Create: `crates/krill-bridge/src/api/chat.rs`, `crates/krill-bridge/src/api/term_size.rs`, `crates/krill-bridge/src/api/push.rs`
- Modify: `crates/krill-bridge/src/api.rs`(모듈 등록), `crates/krill-bridge/src/api/session.rs`(`rpc_timeout`·`rpc_error`·`transport_unconfirmed`를 `pub(crate)`로)
- Modify: `crates/krill-protocol/src/{agent,size,push}.rs`(결과 타입에 `Deserialize`가 없을 때만 추가)
- Test: `crates/krill-bridge/tests/bridge/typed_chat.rs`(`tests/bridge.rs`에 `mod typed_chat;` 추가), 단위 테스트는 각 모듈의 `#[cfg(test)]`
- Generated: `app/lib/src/rust/**`, `crates/krill-bridge/src/frb_generated.rs`

**Interfaces:**
- Produces(Rust, 크레이트 내부):
  - `pub(crate) async fn typed_call<P: Serialize, R: DeserializeOwned + Send + 'static>(session: &Session, method: &'static str, params: &P) -> anyhow::Result<R>`
    - `Session::call`과 같은 `spawn_blocking_with`, `rpc_timeout`, `rpc_error`를 쓴다.
    - 결과 역직렬화에 실패하면 `anyhow!("decode:{method}:{error}")`를 돌려준다. 이 오류는 `rpc:` 형식이 아니므로 Dart에서는 `AnyhowException`으로 남는다.
  - `pub(crate) async fn typed_call_unit<P: Serialize>(session: &Session, method: &'static str, params: &P) -> anyhow::Result<()>`: 결과가 무엇이든(`null`·`{}`) 성공으로 본다.
  - `pub(crate) fn int(value: u64, field: &'static str) -> anyhow::Result<i64>`: 범위를 넘으면 `anyhow!("range:{field}:{value}")`.
  - `Session`에 `pub(crate) fn client(&self) -> &Arc<Client>`를 추가한다.
- Produces(frb, Dart 이름은 camelCase):
  - `Session::chat_history(&self, id: u32, before: Option<i64>, session: Option<String>) -> Result<ChatPageView>`
    - `ChatPageView { entries: Vec<ChatRowView>, before: Option<i64>, resume: Option<i64>, session: Option<String> }`
    - `ChatRowView { cursor: i64, item: ChatItemView, truncated: bool }`
    - `ChatItemView`는 enum이다. 부록의 item 필드(role, text, summary, name)를 variant별로 담고, 모르는 `type`은 `Unknown { kind: String }`로 받는다.
  - `Session::chat_reply(&self, id: u32, text: String, confirm: bool) -> Result<ChatReplyView { confirmed: bool }>`
  - `Session::prompt_answer(&self, id: u32, index: u32, expect: String) -> Result<()>`. `expect`의 실제 타입은 `PromptAnswerParams`를 따른다.
  - `Session::send_bytes(&self, id: u32, bytes: Vec<u8>) -> Result<()>`: base64 인코딩은 Rust가 한다. 지금 Dart가 쓰는 인코딩 방식을 확인해 같게 맞춘다.
  - `Session::term_size_reclaim(&self, id: u32) -> Result<()>`
  - `Session::term_size_policy(&self, id: Option<u32>) -> Result<SizePolicyView { restore_after_minutes: Option<u32> }>`: 결과의 `effective`를 읽는다.
  - `Session::term_size_set_policy(&self, id: Option<u32>, policy: Option<SizePolicyView>) -> Result<()>`: `policy: None`은 지금처럼 JSON `null`로 보낸다(정책 지우기).
  - `Session::push_info(&self) -> Result<PushInfoView { gateway, signing_key }>`
  - `Session::push_register(&self, handle: String) -> Result<()>`, `Session::push_unregister(&self) -> Result<()>`
  - `Session::push_view(&self, screen: Option<PushScreenView>) -> Result<()>`: `PushScreenView`는 protocol `PushScreen`의 variant를 그대로 옮긴 enum이다.
- frb가 다른 파일의 `impl Session` 블록을 인식하지 못하면, 같은 이름의 자유 함수로 바꾼다(`pub async fn chat_history(session: &Session, …)`). 이후 작업도 같은 형태를 따른다. 어느 쪽을 택했는지 보고한다.

- [ ] **Step 1: 변환·도우미 단위 테스트를 쓴다.** 위치는 `rpc/convert.rs`와 `rpc.rs`의 `#[cfg(test)]`다.
  - `int_rejects_values_above_i64`: `int(u64::MAX, "cursor")`가 오류이고, 메시지가 `range:cursor:`로 시작한다. `int(42, "x")`는 `Ok(42)`다.
  - `typed_call_unit_accepts_null_and_object`: 가짜 소켓 서버(`session.rs` `multiplex_tests`의 패턴)가 `null`과 `{}`를 돌려줄 때 둘 다 `Ok(())`다.
  - `typed_call_keeps_rpc_error_format`: 서버가 `{"code":-32004,"message":"unavailable"}`를 돌려주면 오류 문자열이 `rpc:-32004:unavailable`이다.
  - `typed_call_reports_decode_failure`: 결과가 필요한 필드를 빠뜨리면 오류가 `decode:<method>:`로 시작한다.
- [ ] **Step 2: 실행해 실패를 확인한다.** Run: `cargo test -p krill-bridge --lib rpc`. Expected: 컴파일 실패(정의 없음).
- [ ] **Step 3: `rpc.rs`·`rpc/convert.rs`를 구현하고, `session.rs`의 도우미를 `pub(crate)`로 연다.**
- [ ] **Step 4: 실행해 통과를 확인한다.** Run: 같은 명령. Expected: 4개 통과.
- [ ] **Step 5: 실제 데몬 통합 테스트를 쓴다.** 위치는 `tests/bridge/typed_chat.rs`이고, `tests/bridge.rs`의 `isolated`·`local` 도우미를 `pub(crate)`로 열어 쓴다.
  - `term_size_policy_round_trips`: `term_size_set_policy(None, Some(SizePolicyView{restore_after_minutes: Some(7)}))` 뒤에 `term_size_policy(None)`가 `Some(7)`이다. `policy: None`으로 지우면 기본값으로 돌아온다(값은 데몬 기본을 확인해 단언).
  - `send_bytes_reaches_terminal`: `run`으로 만든 `cat` 터미널에 `send_bytes(id, b"hi\n")`를 보내면 `term.read`에 `hi`가 나온다.
  - `chat_history_on_plain_terminal_is_typed`: 에이전트가 아닌 터미널의 `chat_history`가 지금 JSON 경로와 같은 결과(빈 목록 또는 같은 code의 오류)를 준다. 기대값은 `rpc(…, "chat.history", …)`로 같은 요청을 보내 비교한다.
- [ ] **Step 6: 실패를 확인한 뒤 `chat.rs`·`term_size.rs`·`push.rs`를 구현한다.** protocol 결과 타입에 `Deserialize`가 없으면 추가한다.
- [ ] **Step 7: 변환 단위 테스트를 쓴다.** `chat_history_keeps_unknown_item_types`: protocol JSON 고정 문자열에서 알 수 없는 item `type`이 `ChatItemView::Unknown`이 되고, 나머지 항목은 그대로 남는다. protocol 쪽 `ChatItem`이 모르는 태그를 이미 거부한다면, 브리지가 항목 단위로 `serde_json::Value`를 먼저 받아 variant를 가린다.
- [ ] **Step 8: 검사를 돌린다.** `cargo test -p krill-bridge`, `cargo clippy -p krill-bridge -p krill-protocol --all-targets -- -D warnings`, `cd app && tool/codegen.sh && flutter analyze`.
- [ ] **Step 9: 커밋한다.** `feat(bridge): 채팅·터미널 크기·푸시 호출을 타입 함수로 노출`

### Task 2: Dart 기반과 채팅·터미널·푸시 호출부

**Files:**
- Modify: `app/lib/model/machine_state.dart`(`rpc<T>`), `app/lib/model/action_key.dart`(`callOnce<T>`)
- Modify: `app/lib/mobile/fleet.dart`(`Fleet.call`을 쓰던 `send`·`term.size.reclaim` 경로를 `Fleet.rpc<T>`로)
- Modify: `app/lib/mobile/chat_history.dart`, `chat_screen.dart`, `paste_send.dart`, `session_row.dart`, `terminal_screen.dart`, `terminal_settings.dart`, `app/lib/mobile/policy_sheet.dart`, `app/lib/push/push_service.dart`, `app/lib/push/viewing.dart`, `app/lib/editor/mobile/line_comment_sheet.dart`
- Create: `app/test/support/fake_session.dart`
- Modify tests: `app/test/mobile/{chat,session_list,terminal_settings}_test.dart`, `app/test/push/{push,push_viewing}_test.dart`, `app/test/model/machine_state_test.dart`, `app/test/editor/mobile/line_comment_test.dart`

**Interfaces:**
- Consumes: Task 1의 frb 함수(`Session.chatHistory`, `chatReply`, `promptAnswer`, `sendBytes`, `termSizeReclaim`, `termSizePolicy`, `termSizeSetPolicy`, `pushInfo`, `pushRegister`, `pushUnregister`, `pushView`).
- Produces:
  - `MachineState.rpc<T>(Future<T> Function(Session session) body) → Future<T>`
    - live가 아니거나 dispose 뒤면 `RpcFailure(-32004, 'unavailable')`를 던진다.
    - `AnyhowException` 가운데 `RpcFailure.parse`로 해석되는 것은 `RpcFailure`로 바꾸고, 나머지는 그대로 던진다.
  - `typedef SessionRpc = Future<T> Function<T>(Future<T> Function(Session) body);`
  - `Future<T> callOnce<T>(SessionRpc rpc, Future<T> Function(Session session, ActionKey key) body, {ActionKey? key, int retries = 1})`: 기존 JSON `callOnce`는 데스크톱 경로가 쓰는 동안 남긴다.
  - `Fleet.rpc<T>(String machineId, Future<T> Function(Session) body)`: 지금 `Fleet.call`과 같은 기기 선택 규칙을 따른다.
  - `FakeSession implements Session`(`test/support/fake_session.dart`):
    - `reply(Symbol member, Object? Function(Invocation call) answer)`로 응답을 정한다.
    - 불린 호출은 `calls: List<Invocation>`에 기록한다.
    - 정하지 않은 멤버를 부르면 `StateError('No reply for $member')`를 던진다.
    - answer가 `Exception`을 돌려주면 그것을 던진다.
    - `noSuchMethod`로 구현한다.

- [ ] **Step 1: 테스트를 쓴다.**
  - `machine_state_test.dart`에 `rpc_throws_unavailable_when_not_live`와 `rpc_maps_anyhow_rpc_errors`를 쓴다. 두 번째 시험에서는 `FakeSession`이 `AnyhowException('rpc:-32010:stale')`을 던지면 `RpcFailure(code: -32010)`가 나와야 한다.
  - `action_key_test.dart`(없으면 만든다)에 `call_once_retries_unavailable_with_same_key`를 쓴다. 첫 호출이 `RpcFailure(-32004)`를 던지면 두 번째 호출이 같은 `ActionKey.requestId`를 받고 결과를 돌려준다. `retries: 1`에서 두 번 실패하면 다시 던진다.
- [ ] **Step 2: 실패를 확인한다.** Run: `cd app && flutter test test/model test/action_key_test.dart`. Expected: 컴파일 실패.
- [ ] **Step 3: `MachineState.rpc`, `callOnce<T>`, `Fleet.rpc`, `FakeSession`을 구현한다.**
- [ ] **Step 4: 통과를 확인한다.**
- [ ] **Step 5: 채팅·터미널·푸시 호출부를 바꾼다.**
  - 예: `chat_history.dart`는 `chatHistory`의 `ChatPageView`를 직접 읽는다.
  - 쓰이지 않게 된 `_Page`/`_Row` 해석, `sizePolicyMinutes`/`sizePolicyPayload`, 푸시 JSON 조립을 지운다.
  - 데스크톱 `shell.dart`의 `term.size.reclaim`은 바꾸지 않는다.
- [ ] **Step 6: 위 테스트 파일들의 `_Machine.call` 덮어쓰기와 JSON 응답을 `FakeSession` 응답으로 바꾼다.** 각 테스트가 확인하던 단언은 모두 남긴다. 테스트 수가 줄면 이유를 보고한다.
- [ ] **Step 7: 검사를 돌린다.** `cd app && flutter analyze && flutter test`. Expected: 실패 0.
- [ ] **Step 8: 커밋한다.** `feat(app): 채팅·터미널·푸시 호출을 타입 경로로`

### Task 3: 편집기 문서·모바일 검토(`doc.*`, `fs.read`, `git.diff`)

**Files:**
- Create: `crates/krill-bridge/src/api/doc.rs`
- Modify: `app/lib/editor/rpc.dart`, `app/lib/editor/document.dart`, `app/lib/editor/protocol.dart`, `app/lib/editor/mobile/mobile_doc.dart`, `app/lib/editor/mobile/diff_screen.dart`
- Test: `crates/krill-bridge/tests/bridge/typed_doc.rs`, `app/test/editor/{document,save,editor_view,multi_cursor_document}_test.dart`, `app/test/editor/mobile/{diff_screen,file_screen,changes_screen}_test.dart`, `app/test/editor/mobile/fake_editor_daemon.dart`

**Interfaces:**
- Consumes: Task 1의 `typed_call`, `typed_call_unit`, `int`. Task 2의 `SessionRpc`, `FakeSession`.
- Produces(frb):
  - `Session::doc_open(&self, path: String) -> Result<DocOpenView>`
    - 필드: path, version: i64, text, disk_hash, disk_changed, dirty, lease: Option<HolderView{conn, device}>, you, read_only
    - Rust에서 필수인 `path`·`disk_changed`는 Dart에서 non-null이 된다. 지금 Dart의 null 처리는 지운다.
  - `Session::doc_close(&self, path: String) -> Result<()>`
  - `Session::doc_lease(&self, request_id: String, path: String) -> Result<DocLeaseView>`
  - `Session::doc_change(&self, request_id: String, path: String, version: i64, changes: Vec<TextChangeView>) -> Result<DocVersionView>`
  - `Session::doc_save(&self, request_id: String, path: String, base_hash: Option<String>, expect_missing: bool) -> Result<HashView>`
  - `Session::doc_revert(&self, request_id: String, path: String) -> Result<DocTextView>`
  - `Session::fs_read(&self, path: String) -> Result<FsReadView { text, hash }>`
  - `Session::git_diff(&self, path: String, file: String, staged: bool) -> Result<GitDiffView { text, binary, truncated }>`
  - 필드 구성은 부록의 `doc.*` 줄과 `editor/protocol.dart`가 지금 읽는 필드를 따른다. Rust의 `key`는 Dart `ActionKey`와 같은 `RequestKey { caller: 터미널 0, request_id }`로 만든다.
- Produces(Dart):
  - `EditorRpc`에 `SessionRpc get rpc;`를 추가한다. `call`은 데스크톱 전용 경로를 위해 남긴다.
  - `MachineEditorRpc`와 `MobileEditorRpc`가 이를 구현한다.

- [ ] **Step 1: Rust 통합 테스트를 쓴다.**
  - `doc_open_change_save_round_trip`: 격리 데몬에서 파일을 열고 `doc_change`로 한 글자를 넣은 뒤 `doc_save`한다. 디스크 내용이 바뀌고, `version`이 1 늘어난다.
  - `doc_change_stale_version_keeps_rpc_code`: 낡은 version으로 보내면 오류 문자열이 지금 JSON 경로와 같은 `rpc:<code>:`다. 기대 code는 같은 요청을 `rpc(…)`로 보내 얻는다.
- [ ] **Step 2: 실패를 확인한 뒤 `doc.rs`를 구현한다. 통과를 확인한다.**
- [ ] **Step 3: Dart `EditorDocument`의 `doc.*`·`fs.read` 호출과 `diff_screen.dart`의 `git.diff`·`fs.read`를 타입 경로로 바꾼다.**
  - 쓰이지 않게 된 `DocOpenResult.fromJson`, `DocLeaseResult.fromJson`, `Holder.fromJson`을 지운다.
  - 데스크톱 `lease_banner.dart` 등이 `Holder`를 타입으로 쓰면 `HolderView`로 바꾼다. 이는 공용 타입 교체이고 데스크톱 전용 호출 변경이 아니다.
- [ ] **Step 4: 위 Dart 테스트의 JSON 가짜를 `FakeSession`으로 바꾼다.** `FakeEditorDaemon`은 `rpc`로 `FakeSession`을 넘긴다. 문서 편집·저장·충돌·리스 시험의 단언은 모두 남긴다.
- [ ] **Step 5: 검사를 돌린다.** `cargo test -p krill-bridge`, clippy, `tool/codegen.sh`, `flutter analyze`, `flutter test`.
- [ ] **Step 6: 커밋한다.** `feat(bridge): 편집기 문서와 모바일 검토 호출을 타입 함수로`

### Task 4: SCM Rust 함수(`git.*`)

**Files:**
- Create: `crates/krill-bridge/src/api/git.rs`(필요하면 `git/` 하위 모듈로 나눈다)
- Modify: `crates/krill-protocol/src/git.rs`(필요한 `Deserialize`만 추가)
- Test: `crates/krill-bridge/tests/bridge/typed_git.rs`, `git.rs`의 `#[cfg(test)]`

**Interfaces:**
- Consumes: Task 1 도우미.
- Produces(frb). 모든 함수가 `path: String`(저장소 경로)을 첫 인자로 받는다. 쓰기 함수는 `request_id: String`을 받는다.
  - `git_status(path) -> GitStatusView`
    - 필드: root, branch, ahead, behind, entries: Vec<GitEntryView{path, index: String, worktree: String}>, truncated, operation, conflicts
  - `git_log(path, limit: u32, rev: Option<String>, skip: u32) -> GitLogView { commits: Vec<GitCommitView{hash, short, subject, author, time: i64}> }`
  - `git_branches(path) -> GitBranchesView { current, local: Vec<LocalBranchView{name, upstream, worktree}>, remote: Vec<String> }`
  - `git_pr(path) -> GitPrView { pr: Option<PullRequestView{number: i64, url, state, draft, head}> }`
  - `git_show_commit(path, commit) -> GitShowView { commit, body, patch, truncated }`
  - `git_stage(path, files: Vec<String>, request_id) -> ()`, `git_unstage(...) -> ()`
  - `git_checkout(path, branch, create: bool, start: Option<String>, request_id) -> CheckoutView { warning, saved_ref }`
  - `git_cherry_pick(path, commits: Vec<String>, request_id) -> PickOutcomeView`, `git_revert(...)`도 같다.
  - `git_sequence(path, action: String, request_id) -> PickOutcomeView`
  - `git_commit(path, message, request_id) -> JobStartedView { job: i64 }`, `git_push(path, request_id)`, `git_pr_create(path, title, body, base: Option<String>, draft: bool, request_id)`도 같은 결과다.
  - `git_job(path, job: i64) -> GitJobView { root, running, kind, outcome: Option<JobOutcomeView> }`
    - `JobOutcomeView`는 protocol `JobOutcome`의 variant(커밋·푸시(PushOutcome 필드 펼침)·PR·실패{code, message})에 `Unknown { kind: String }`을 더한 enum이다.
  - `PickOutcomeView`도 protocol `PickOutcome`의 variant에 `Unknown { kind }`을 더한다.
  - 정확한 필드는 부록과 protocol 정의를 따른다.

- [ ] **Step 1: 단위 테스트를 쓴다.**
  - `stage_accepts_null_result`: 결과 `null`을 `()`로 받는다. Task 1의 가짜 서버 패턴을 쓴다.
  - `job_outcome_unknown_kind`: `{"kind":"future_thing"}` outcome이 `JobOutcomeView::Unknown{kind:"future_thing"}`이 된다.
  - `git_entry_chars_become_strings`: `index: 'M'`이 `"M"`이 된다.
- [ ] **Step 2: 통합 테스트를 쓴다.** `git_status_and_stage_round_trip`: 격리 데몬에서 임시 git 저장소에 파일을 만든다. `git_status`에 그 파일이 보이고, `git_stage` 뒤 `index`가 바뀐다. `git_commit` 뒤 `git_job`이 끝난 outcome을 준다(시간 한도 안에서 기다린다).
- [ ] **Step 3: 실패를 확인한 뒤 구현하고, 통과를 확인한다.**
- [ ] **Step 4: 검사를 돌린다.** `cargo test -p krill-bridge`, clippy, `tool/codegen.sh`. Dart 호출부는 Task 5에서 바꾸므로 `flutter analyze`만 통과하면 된다.
- [ ] **Step 5: 커밋한다.** `feat(bridge): git 호출을 타입 함수로 노출`

### Task 5: SCM Dart 호출부

**Files:**
- Modify: `app/lib/scm/scm_model.dart`, `app/lib/scm/git_log_view.dart`, `app/lib/scm/branch_picker.dart`, `app/lib/scm/pr_sheet.dart`(호출이 있으면), `app/lib/editor/mobile/changes_screen.dart`
- Test: `app/test/scm/{scm_model,scm_panel,git_log_view}_test.dart`, `app/test/mobile/scm_screen_test.dart`, `app/test/editor/mobile/changes_screen_test.dart`, `app/test/desktop/side_panel_test.dart`(공용 `ScmModel` 영향분만)

**Interfaces:**
- Consumes: Task 4의 `git*` 함수와 `…View` 타입. Task 2의 `callOnce<T>`·`FakeSession`.
- Produces: `ScmModel`은 생성자에서 JSON `call` 대신 `SessionRpc`를 받는다. 공개 getter의 이름과 의미는 그대로 두고, 값의 타입만 `…View` 기반으로 바뀔 수 있다. 데스크톱 `side_panel.dart`의 자체 `git.status`·`git.diff` JSON 호출은 바꾸지 않는다.

- [ ] **Step 1: 테스트의 JSON 가짜를 `FakeSession`으로 바꾼다.** 기존 단언(상태 표시, 스테이지 재시도, 체크아웃 경고, 체리픽 충돌, 커밋 job 진행·실패 알림, 브랜치 목록, 로그 페이지)을 모두 유지한다. 바꾼 테스트를 실행해 컴파일 실패를 확인한다.
- [ ] **Step 2: `scm_model.dart` 등을 타입 경로로 바꾼다.** 쓰이지 않게 된 맵 접근 도우미와 `changes_screen.dart`의 `GitEntry.fromJson`을 지운다(데스크톱 JSON 경로가 쓰면 남긴다).
- [ ] **Step 3: 검사를 돌린다.** `flutter analyze && flutter test`. Expected: 실패 0. 데스크톱 SCM 패널 시험도 통과해야 한다.
- [ ] **Step 4: 커밋한다.** `feat(app): SCM 호출을 타입 경로로`

### Task 6: Inbox·결정·위키(`bots.*`, `orch.decision_*`, `wiki.*`)

**Files:**
- Modify: `crates/krill-protocol/src/orch.rs`(결정 결과 타입 추가), `crates/krill-ai/src/orch/decisions.rs`(`json!` 대신 그 타입으로 응답)
- Create: `crates/krill-bridge/src/api/inbox.rs`, `crates/krill-bridge/src/api/wiki.rs`
- Modify: `app/lib/inbox/{inbox_model,inbox_badge,inbox_detail,bot_memory_review,decision_review,wiki_batch_review}.dart`, `app/lib/wiki/{wiki_model,wiki_add_sheet}.dart`, `app/lib/model/machine_state.dart`(배지 경로)
- Test: `crates/krill-ai` 결정 테스트, `crates/krill-bridge/tests/bridge/typed_inbox.rs`, `app/test/inbox/*`, `app/test/wiki/*`, `app/test/mobile/inbox_screen_test.dart`

**Interfaces:**
- Produces(protocol):
  - `DecisionShowResult { decision: DecisionView }`
  - `DecisionView { id, title, status, version, inbox_id, items: Vec<DecisionItem>, answers: BTreeMap<u32, DecisionAnswerValue> }`
  - 필드 이름·순서·직렬화 형식은 지금 `json!` 출력과 같아야 한다. `answers`의 키는 문자열로 직렬화된다.
  - 둘 다 `Serialize + Deserialize`이다. `orch.decision_answer`도 같은 `DecisionShowResult`를 돌려준다.
- Produces(frb). `request_id: String`은 Task 3과 같은 `RequestKey` 규칙을 따른다.
  - `inbox_list(include_done: bool) -> InboxListView { items: Vec<InboxItemView> }`
  - `inbox_show(request_id, id: i64) -> InboxItemView`, `inbox_done(request_id, id: i64) -> InboxItemView`
  - `memory_show(request_id, bot: String) -> MemoryView { broken, pending: Vec<ProposalView> }`
  - `bot_list(include_archived: bool) -> Vec<BotView{name, archived_at}>`
  - `memory_decide(request_id, decisions: Vec<MemoryDecisionView{id: i64, pick: String}>) -> Vec<ProposalView>`
    - protocol의 튜플 Vec은 Rust가 만든다. `pick`의 실제 값 집합은 `WireDecision`을 따른다.
  - `decision_show(id: i64) -> DecisionView(브리지판)`
  - `decision_answer(id: i64, request_id, expected_version: i64, answer: DecisionAnswerInput) -> DecisionView`
    - `DecisionAnswerInput`은 enum이다: `Recommended`, `RecommendedItems { items }`, `Picks { picks: Vec<DecisionPickView> }`. 지금 Dart가 보내는 세 가지 모양을 그대로 옮긴다.
  - `wiki_batch_show(id: i64) -> WikiBatchView`
  - `wiki_batch_apply(request_id, id: i64, exclude: Vec<String>) -> WikiBatchResultView`, `wiki_batch_reject(...)`
  - `wiki_list() -> WikiListView { pages, pending_batch }`
  - `wiki_search(query, limit: u32) -> Vec<WikiHitView>`
  - `wiki_show(path, hash_only: bool) -> WikiShowView { content: Option<String> }`: Dart는 null을 처리해야 한다. 지금 non-null로 캐스팅하던 곳이다.
  - `wiki_add(request_id, input: WikiAddInput) -> ()`: `WikiAddInput`은 enum이다. `File { name, content: Vec<u8> }`, `Url { url }`, `Text { name, text }`, 즉 지금 Dart가 보내는 세 가지 모양이다.

- [ ] **Step 1: `krill-ai` 테스트를 쓴다.** `decision_show_json_is_unchanged`: 결정 하나를 만든 뒤 `orch.decision_show` 응답 JSON이 바꾸기 전 출력과 같다. 바꾸기 전에 지금 코드로 응답을 찍어 고정 문자열로 넣는다. `decision_answer`도 같다.
- [ ] **Step 2: protocol 타입을 추가하고 `decisions.rs`를 바꾼다. 테스트 통과를 확인한다.**
- [ ] **Step 3: 브리지 통합 테스트를 쓴다.** `typed_inbox.rs`:
  - `inbox_list_and_done_round_trip`: 격리 데몬에 Inbox 항목을 만든다. 생성 방법은 기존 `krill-daemon` 테스트의 방식을 찾아 쓴다.
  - `decision_show_and_answer_typed`
  - `wiki_batch_show_apply_typed`
- [ ] **Step 4: 실패를 확인한 뒤 `inbox.rs`·`wiki.rs`를 구현하고 통과를 확인한다.**
- [ ] **Step 5: Dart 호출부와 테스트를 바꾼다.** 쓰이지 않게 된 `InboxItem.fromJson`, `WikiPage.fromJson`, `WikiHit.fromJson`과 맵 접근을 지운다. Inbox 배지 수 세기는 `inbox_list`의 `items.length`를 쓴다.
- [ ] **Step 6: 검사를 돌린다.** `cargo test -p krill-ai -p krill-bridge -p krill-daemon`, clippy, `tool/codegen.sh`, `flutter analyze && flutter test`.
- [ ] **Step 7: 커밋한다.** protocol·ai 변경과 브리지·앱 변경을 나눈다.
  - `feat(orch): 결정 응답에 프로토콜 타입 사용`
  - `feat(bridge): Inbox·결정·위키 호출을 타입 경로로`

### Task 7: 스트림(채팅 구독, 타입 이벤트)

**Files:**
- Modify: `crates/krill-bridge/src/api/chat.rs`(구독), `crates/krill-bridge/src/api/watch.rs`(`WatchUpdate::Event` 모양 변경과 `WatchEvent`)
- Modify: `app/lib/model/machine_state.dart`(`events` 스트림, `docEvents`), `app/lib/mobile/chat_history.dart`(구독), 공용·모바일 이벤트 소비자(`scm/scm_model.dart`, `scm/git_log_view.dart`, `inbox/*`, `wiki/*`, `editor/mobile/mobile_doc.dart`, `editor/mobile/diagnostics_feed.dart`)
- Test: `crates/krill-bridge/tests/bridge/typed_chat.rs`(구독), `crates/krill-client`가 아닌 브리지 쪽 `watch.rs` 단위 테스트, `app/test/model/machine_state_test.dart`, `app/test/support/fake_machine_watch.dart`, 영향받는 Dart 테스트

**Interfaces:**
- Produces(frb):
  - `Session::chat_subscribe(&self, id: u32, cursor: Option<i64>, sink: StreamSink<ChatUpdateView>) -> Result<()>`
    - `ChatUpdateView`는 enum이다: `Entry(ChatRowView)`, `Reset`, `CaughtUp`.
    - 스트림은 Dart가 구독을 취소하거나 세션이 닫히면 끝난다. 읽기 스레드 정리는 MachineWatch의 `close` 방식(일회성 스레드에서 join, UI 스레드를 막지 않음)을 따른다.
  - 기존 `Session::chat`과 `Subscription`은 다른 사용처가 없으면 지운다. 사용처를 grep으로 확인해 보고한다.
  - `WatchUpdate::Event { raw: String, typed: Option<WatchEvent> }`
  - `WatchEvent`는 enum이다.
    - `Doc { path, version: i64, … }`: `DocEvent.fromJson`이 읽던 필드다.
    - `GitChanged { root }`, `GitJob { root, job: i64 }`
    - `Inbox { id: Option<i64> }`, `Wiki { batch: Option<i64> }`
    - `Lsp { params_json: String }`
  - protocol `Event`로 해석에 실패한 줄은 `typed: None`으로 보내고 원본은 그대로 보낸다.
- Produces(Dart):
  - `MachineState.events → Stream<WatchEvent>`
  - `docEvents`는 `events`에서 만든다.
  - `rawEvents`는 그대로 `Stream<JsonObject>`이고, 리스너가 있을 때만 `raw`를 디코딩한다.

- [ ] **Step 1: 테스트를 쓴다.**
  - Rust `watch_event_parses_known_kinds`: `doc`·`git_changed`·`git_job`·`inbox`·`wiki`·`lsp` 고정 줄이 해당 variant가 되고, `search_hits` 줄은 `typed: None`이다.
  - Dart `raw_events_still_carry_typed_kinds_once`: `FakeMachineWatch`가 `git_changed` 이벤트 하나를 보내면 `rawEvents`와 `events`가 각각 정확히 한 번 받는다.
  - Dart `raw_events_not_decoded_without_listener`: `rawEvents` 리스너가 없을 때 잘못된 JSON `raw`가 와도 `lastError`가 바뀌지 않는다. 대신 `events`는 `typed`로 받는다.
  - Rust 통합 `chat_subscribe_streams_entries`: 기존 채팅 구독 테스트가 있으면 그 시나리오를 타입 스트림으로 옮긴다. 없으면 `CaughtUp`이 오는지까지만 확인한다.
- [ ] **Step 2: 실패를 확인한 뒤 구현하고 통과를 확인한다.**
- [ ] **Step 3: 공용·모바일 소비자를 `events`로 옮긴다.** 데스크톱 전용 소비자(`desktop/shell.dart`, `side_panel.dart`, `editor_tab_view.dart`, `desktop_intel_session.dart`)는 `rawEvents`에 그대로 둔다. `DocEvent.fromJson`과 `eventsOf` 도우미는 남은 사용처가 없으면 지운다.
- [ ] **Step 4: 검사를 돌린다.** `cargo test -p krill-bridge`, clippy, `tool/codegen.sh`, `flutter analyze && flutter test`.
- [ ] **Step 5: 커밋한다.** `feat(bridge): 채팅 구독과 기기 이벤트를 타입으로 전달`

### Task 8: 정리, 전체 검사, 동작 확인, 메모리, 기록

**Files:**
- Modify: 쓰이지 않게 된 Dart 해석 코드(`app/lib/model/protocol.dart`, `app/lib/editor/protocol.dart`의 해당 부분, `test/support/fake_rpc.dart`가 더 쓰이지 않으면 삭제)
- Modify: `docs/krill/status.md`

- [ ] **Step 1: 남은 사용처를 확인한다.** 범위 안 메서드 이름(부록 표)을 `app/lib`에서 `'<method>'` 문자열로 grep한다. 남은 것은 Global Constraints의 데스크톱 전용 호출부뿐이어야 하고, 목록을 보고한다. 사용처가 없는 `fromJson`·도우미를 지운다.
- [ ] **Step 2: 전체 검사를 돌린다.**
  - `scripts/check-rust.sh`: 30분 안에 끝나지 않으면 `cargo test --workspace`를 따로 돌린다.
  - `cargo build --release --locked`: 경고 0건.
  - `cd app && tool/codegen.sh && git diff --exit-code`
  - `flutter analyze`, `flutter test`
  - 실패가 있으면 단독 재실행 결과와 부하 상태를 함께 기록한다.
- [ ] **Step 3: Android 에뮬레이터 `krill-api36`에서 동작을 확인한다.**
  - 준비: 격리 데몬(`KRILL_HOME`·`KRILL_SESSION`을 `/tmp` 아래로 지정, `127.0.0.1` 원격 연결)을 띄우고, Release APK(JDK 21)를 `adb reverse`로 연결한다.
  - 확인할 동작:
    - 채팅 기록·답장·선택지 답
    - 붙여넣기 전송
    - 터미널 크기 정책 변경과 지우기
    - 변경 목록·diff·파일 보기
    - Inbox 목록, 결정 답하기, 위키 묶음 적용, 봇 메모리 결정
    - 푸시 화면 보고(`push.view`가 데몬에 기록되는지)
  - 결과는 항목별로 적고 "실기 미확인"을 표시한다.
- [ ] **Step 4: macOS Flutter 데스크톱에서 동작을 확인한다.** 편집기 열기·편집·저장·충돌, SCM 패널(상태·스테이지·커밋·브랜치·로그), Inbox, 위키 브라우저.
- [ ] **Step 5: 메모리를 잰다.**
  - main `6d214b4b`와 브랜치 Release APK를 번갈아 5회씩 잰다.
  - 조건은 기기 1대, 터미널 10개, 세션 목록 화면, 실행 60초 뒤 유휴 상태다. 값은 `adb shell dumpsys meminfo dev.krill.app`의 TOTAL PSS다.
  - 중앙값 증가가 +5 MiB 이하이면 통과다. iOS 시뮬레이터와 macOS는 기록만 한다.
- [ ] **Step 6: `docs/krill/status.md`에 날짜 절을 추가한다.** 맨 위 "main에 들어간 계획"에는 병합 때 한 줄을 넣는다. 날짜 절에는 다음을 적는다.
  - 바꾼 범위
  - 남은 JSON 경로 목록
  - 검사 수치(통과 개수)
  - 동작 확인 표
  - 메모리 표
  - 미확인 항목(실기, Windows)
- [ ] **Step 7: 커밋한다.** `docs(krill): 모바일 호출 타입화 결과 기록`
