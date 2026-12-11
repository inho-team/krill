# krill 앱 Inbox 승인·위키·소스 컨트롤 화면 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 데스크톱·폰 앱에서 Inbox 항목을 보고 위키 묶음·봇 메모리 제안·orchestration 결정을 승인·거절·답하고, 위키를 찾아보고 넣고, space마다 git 소스 컨트롤(stage부터 PR·cherry-pick까지)을 쓰게 한다.

**Architecture:** 앱은 기존 일반 JSON RPC(`MachineState.call`)와 `machine.rawEvents`만 쓴다. 기능별 폴더(`app/lib/inbox/`, `app/lib/wiki/`, `app/lib/scm/`)에 `ChangeNotifier` 모델과 데스크톱·폰 공용 위젯을 두고, 데스크톱은 작업 열을 대체하는 Inbox 뷰와 넓힌 Changes 패널·편집기 탭으로, 폰은 M1에서 push하는 화면으로 묶는다. 데몬은 `WireInboxItem.wiki_batch` 필드와 새 Inbox 항목 푸시(`inbox` 종류)만 더하고, 게이트웨이는 `inbox` 종류를 받는다.

**Tech Stack:** Flutter(`material_ui`), 기존 frb 브리지, Rust 1.96.1 workspace(데몬·프로토콜), Cloudflare Workers 게이트웨이(TypeScript, vitest), Android Kotlin `MethodChannel`.

**Spec:** `docs/superpowers/specs/2026-12-10-krill-gui-approvals-design.md`

## 선행 조건 (구현 시작 전)

- `feat/bot-memory`가 main에 병합돼 있다(`bots.memory_show`·`bots.memory_decide`, Inbox 종류 `bot_memory`·`bot_memory_broken`).
- `feat/orch-tiers`가 main에 병합돼 있고 **`orch.decision_show {id}`를 포함한다**(orch-tiers 작업 11, 묶음 4). Inbox 종류 `decision`, `WireInboxItem.decision_id`, 푸시 종류 `decision`(term `d<id>`)도 거기서 들어온다.
- 위 둘이 들어간 main에서 `feat/gui-approvals`를 다시 베이스로 맞춘 뒤 작업 1을 시작한다. 실행: 작업마다 Codex 워커가 구현하고, 이 계획을 쓴 Claude 세션이 작업마다 리뷰한다(메인 세션 결정).
- 작업 1을 시작하기 전에, 병합된 main에서 다음 이름이 이 계획과 같은지 확인하고 다르면 계획의 이름을 main에 맞춘다: `WireProposal` 필드(`id`, `section`, `op`, `target_text`, `text`, `status`, `reason`), `MemoryShowResult{bot, text, pending, broken}`, `MemoryDecide.decisions`의 직렬화 모양, `orch.decision_show` 결과의 필드, `DecisionAnswer{request_id, id, recommended, picks}`, 게이트웨이 `PushKind`의 `decision`.

## Global Constraints

- 새 Dart·Rust·npm 의존성을 더하지 않는다. Android 공유 받기는 Manifest intent-filter + Kotlin `MethodChannel`.
- 앱은 새 브리지 API를 만들지 않는다. RPC는 `MachineState.call(method, params)`, 이벤트는 `machine.rawEvents`를 `type`으로 거른다.
- 화면은 열 때만 만든다. 상주하는 것은 머신 연결마다 Inbox 배지 `int` 하나와 그 `inbox` 이벤트 필터 하나뿐이다. 화면을 닫으면 구독·타이머·목록을 버린다.
- 변경 RPC의 멱등 키: 사용자 동작 하나에 `request_id` 하나. 전송 실패 뒤 재전송은 같은 id, 사용자가 다시 누르면 새 id. 봇·위키·Inbox RPC는 `key: {caller: {terminal: 0}, request_id}`, git·결정은 `request_id` 필드.
- 데몬 오류 코드 문자열은 `RpcFailure.message`의 맨 앞(`:` 앞)에 온다. 그 문자열로 문구를 고른다.
- 승인 거절 문구(`wiki_forbidden`, `bot_memory_forbidden`): ko "이 연결에서는 승인할 수 없어요. Krill 앱이나 페어링한 기기에서 열어 주세요" / en "This connection can't approve. Open it in the Krill app or on a paired device." `decision_forbidden`은 일반 오류 문구.
- 위키 넣기 상한: `MAX_RAW_BYTES` 12,000,000바이트. 위키 검색 `limit: 30`, 입력 250 ms 멈춤 뒤 호출. Inbox 배지 재계산은 마지막 `inbox` 이벤트 500 ms 뒤 한 번. 데스크톱 Inbox 두 열 기준: 목록 320 px + 상세 최소 360 px. 소스 컨트롤 최근 커밋 10개, 기록 탭 50개씩 페이지.
- DESIGN.md: 모바일 하단 탭 바 없음, 포인터 대상 ≥ `KrillSizes.pointerMin`(24), 터치 ≥ `KrillSizes.touchMin`(48), 상태는 색+모양, 한국어 ~해요체, 블러·장식 애니메이션 금지. 새 토큰 금지(필요하면 멈추고 메인 세션에 묻는다).
- 용어: 승인 Approve, 거절 Reject, 빼기 Exclude, 적용 Apply, 스테이지 Stage, 커밋 Commit, 푸시 Push, 소스 컨트롤 Source control. l10n 키 접두사 `inbox_`, `review_`, `wiki_`, `scm_`, `share_`(en·ko 둘 다).
- 폰에서 push·cherry-pick·revert·checkout·sequence abort는 확인 대화상자를 거친다.
- 비목표: 티켓·작업·봇 관리 화면, 위키 렌더링·편집, 데스크톱 위키 파일 넣기, iOS 공유 확장, hunk stage, pull·merge·rebase·discard, iOS 푸시.
- 규칙: `flutter analyze` 경고 0, `flutter test` 통과, Dart·Rust 주석 영어. Rust를 고친 작업은 `scripts/check-rust.sh` 통과. 커밋은 `feat(app): …`, `feat(daemon): …`, `feat(gateway): …`, `docs(…): …` + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 앱 l10n을 고친 작업은 `cd app && flutter gen-l10n`을 함께 돌린다.

## Review Focus

- **연결이 끊긴 순간 누른 승인:** 전송이 실패해 다시 보낼 때 같은 `request_id`여야 위키가 두 번 적용되지 않는다. → 작업 3 `retry_reuses_request_id_new_tap_gets_new_id`, 작업 7 `apply_retry_after_disconnect_sends_same_key`.
- **상세를 보는 사이 다른 기기가 먼저 처리:** 묶음·결정이 이미 처리됐으면 다시 보내지 않고 읽기 전용 결과로 바뀐다. → 작업 7 `already_applied_batch_is_read_only`, 작업 9 `answered_decision_locks_items`, 작업 6 `inbox_event_refreshes_open_detail`.
- **오프라인 머신이 섞인 폰 Inbox:** 연결 안 된 머신 때문에 다른 머신 목록이 비거나 오류로 덮이면 안 된다. → 작업 15 `offline_machine_shows_single_row_others_listed`.
- **푸시를 눌렀는데 그 머신이 아직 연결 중:** 연결을 기다렸다가 상세를 연다. 항목이 이미 끝났으면 Inbox 목록을 연다. → 작업 15 `decision_tap_waits_for_machine_then_opens_detail`, `tap_for_done_item_opens_list`.
- **한글·공백 경로와 여러 파일 패치:** 파일 경계가 사라지지 않고 경로가 그대로 보인다. → 작업 4 `splits_multi_file_patch_with_hangul_paths`.

---

## 파일 구조

| 파일 | 맡는 일 |
| --- | --- |
| `crates/krill-protocol/src/bots.rs` | `WireInboxItem.wiki_batch` |
| `crates/krill-daemon/src/bots/convert.rs`, `server/methods/bots/inbox.rs`, `crates/krill-core/src/wiki/ledger.rs` | 목록·상세에서 묶음 id 채우기 |
| `crates/krill-daemon/src/push.rs` + Inbox 생성 지점 | `Kind::Inbox` 푸시 |
| `gateway/push/src/{index,fcm}.ts`, `gateway/push/test/` | `inbox` 종류 |
| `app/lib/model/action_key.dart` | `request_id` 만들기·재사용 |
| `app/lib/model/rpc_text.dart` | 오류 코드 → l10n 문구 |
| `app/lib/model/event_filter.dart` | `rawEvents` 종류 거르기 |
| `app/lib/widgets/patch_view.dart` | unified 패치 보기 |
| `app/lib/inbox/inbox_badge.dart` | 머신별 열린 항목 수 |
| `app/lib/inbox/inbox_model.dart`, `inbox_list.dart`, `inbox_detail.dart`, `review_frame.dart` | 목록·일반 상세·검토 틀 |
| `app/lib/inbox/wiki_batch_review.dart`, `bot_memory_review.dart`, `decision_review.dart` | 검토 상세 셋 |
| `app/lib/inbox/inbox_view.dart` | 데스크톱 Inbox 뷰([Inbox \| 위키]) |
| `app/lib/inbox/inbox_screen.dart` | 폰 Inbox 화면 |
| `app/lib/wiki/wiki_model.dart`, `wiki_browser.dart`, `wiki_add_sheet.dart`, `share_intake.dart` | 위키 갈래, 넣기, Android 공유 |
| `app/lib/scm/scm_model.dart` | 소스 컨트롤 상태·동작·버튼 허용 |
| `app/lib/scm/scm_panel.dart`, `branch_picker.dart`, `pr_sheet.dart` | 소스 컨트롤 본문(데스크톱 패널·폰 화면 공용) |
| `app/lib/scm/git_log_view.dart` | 커밋 기록·상세(데스크톱 탭, 폰 화면) |
| `app/lib/editor/mobile/changes_screen.dart`(계획 7) | 폰 소스 컨트롤 화면으로 확장 |

시험은 `app/test/{model,widgets,inbox,wiki,scm,desktop,mobile,push}/` 아래에 둔다. 위젯 시험은 가짜 `JsonRpc`(메서드·인자 기록 + 미리 정한 응답)와 가짜 이벤트 `StreamController<JsonObject>`를 쓴다. 공용 가짜는 작업 3에서 `app/test/support/fake_rpc.dart`로 만든다.

---

### 작업 1: Inbox 항목의 위키 묶음 id

**Files:**
- Modify: `crates/krill-protocol/src/bots.rs`(`WireInboxItem`), `crates/krill-core/src/wiki/ledger.rs`, `crates/krill-daemon/src/bots/convert.rs`, `crates/krill-daemon/src/server/methods/bots/inbox.rs`
- Test: `crates/krill-protocol/src/bots.rs` 시험 모듈, `crates/krill-daemon/tests/rpc/wiki.rs`

**Interfaces:**
- Produces: `WireInboxItem.wiki_batch: Option<i64>` — `#[serde(default, skip_serializing_if = "Option::is_none")]`. `bots.inbox_list`·`inbox_show`·`inbox_done` 결과의 `wiki_batch` 종류 항목에 채워진다.
- Produces(core): `pub fn batches_by_inbox(tx: &Transaction<'_>, inbox_ids: &[i64]) -> Result<BTreeMap<i64, i64>, StoreError>`(inbox id → batch id, 쿼리 한 번).

- [ ] **Step 1: 실패하는 시험 작성**
  - protocol `inbox_item_wiki_batch_is_optional`: `wiki_batch` 없는 JSON이 `None`으로 읽히고, `None`을 쓰면 키가 없다. `Some(7)`은 `"wiki_batch":7`.
  - daemon `inbox_list_carries_wiki_batch`: 묶음 두 개를 propose(하나는 reject) → `bots.inbox_list {include_done: true}`의 두 `wiki_batch` 항목이 각자 묶음 id, 다른 종류 항목은 키 없음. `inbox_show`도 같은 값.
- [ ] **Step 2:** `cargo test -p krill-protocol inbox_item_wiki_batch && cargo test -p krill-daemon --test rpc inbox_list_carries_wiki_batch` → FAIL
- [ ] **Step 3:** 구현. `wire_inbox_item`에 `wiki_batch: Option<i64>` 인자를 더하고, 목록은 `batches_by_inbox`로 한 번에 채운다(항목마다 조회 금지).
- [ ] **Step 4:** 같은 명령 → PASS, `scripts/check-rust.sh` → OK
- [ ] **Step 5:** 커밋 `feat(daemon): Inbox 항목에 위키 묶음 id 추가`

### 작업 2: 새 Inbox 항목 푸시와 게이트웨이 `inbox` 종류

**Files:**
- Modify: `crates/krill-daemon/src/push.rs`, Inbox 항목을 새로 만드는 데몬 지점(`bots/clock.rs`, `bots/jobs/finish.rs`, `server/methods/bots.rs`, `server/methods/bots/tickets.rs`, `server/methods/wiki/batch.rs`, 봇 메모리의 항목 생성 지점), `gateway/push/src/index.ts`, `gateway/push/src/fcm.ts`, `app/lib/push/push_service.dart`
- Test: `crates/krill-daemon/tests/push.rs`, `gateway/push/test/`(기존 vitest 파일에 추가), `app/test/push/push_test.dart`

**Interfaces:**
- Produces(daemon): `Kind::Inbox`(직렬화 `"inbox"`). `pub(crate) fn schedule_inbox(self: &Arc<Self>, item: i64)` — term `i<item>`, 디바운스 키는 항목 id. 기존 `Notice = (u32, Kind)`는 `enum NoticeKey { Term(u32, Kind), Inbox(i64) }` 같은 키로 넓힌다(이름은 구현자).
- 생성 지점 구분: 새 항목을 만든 쪽만 `schedule_inbox`를 부른다. `DomainEvent::Inbox`(생성·갱신 공용)에 묶지 않는다. 멱등 Receipt가 저장 결과를 다시 돌려주는 경로에서는 부르지 않는다. `InboxKind::Decision`은 부르지 않는다(orch-tiers가 `decision`으로 보냄).
- Produces(gateway): `PushKind = "blocked" | "done" | "test" | "decision" | "inbox"`(decision은 orch-tiers가 이미 넣었으면 그대로).
- Produces(app): `notificationText('inbox', ko)` = "검토할 항목이 있어요", en "Something to review"; `'decision'` = "결정이 필요해요" / "Decision needed"(orch-tiers 문구가 이미 있으면 그것을 유지).

- [ ] **Step 1: 실패하는 시험 작성**(`tests/push.rs`의 `Gateway` 가짜 사용)
  - `new_inbox_item_sends_inbox_push`: `bots.notify`(비서 터미널) → 게이트웨이 요청 1개, `kind == "inbox"`, `term == "i<id>"`.
  - `inbox_update_and_done_send_no_push`: 봇 메모리 제안 두 번(두 번째는 같은 항목 갱신) → 요청 1개, 이어 `bots.inbox_done` → 추가 요청 없음(`QUIET`).
  - `replayed_request_sends_no_second_push`: 같은 `request_id`로 `bots.notify` 두 번 → 요청 1개.
  - `restart_does_not_repush_existing_items`: 항목 하나 만든 뒤 데몬을 다시 시작해 게이트웨이를 붙임 → 요청 0개.
  - `decision_item_is_not_pushed_as_inbox`: `orch.decide` → `kind == "decision"` 요청 1개, `inbox` 요청 없음.
  - gateway `accepts_inbox_kind`, `rejects_unknown_kind`(기존이 있으면 유지).
  - app `notification_text_for_inbox_and_decision`.
- [ ] **Step 2:** `cargo test -p krill-daemon --test push`, `cd gateway/push && npm test`, `cd app && flutter test test/push` → FAIL
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 같은 명령 → PASS, `scripts/check-rust.sh` → OK. 게이트웨이는 **배포하지 않는다**(작업 19).
- [ ] **Step 5:** 커밋 `feat(daemon): 새 Inbox 항목 푸시와 게이트웨이 inbox 종류 추가`

### 작업 3: 앱 공통 — 요청 키, 오류 문구, 이벤트 필터

**Files:**
- Create: `app/lib/model/action_key.dart`, `app/lib/model/rpc_text.dart`, `app/lib/model/event_filter.dart`, `app/test/support/fake_rpc.dart`
- Modify: `app/lib/l10n/app_en.arb`, `app_ko.arb`
- Test: `app/test/model/action_key_test.dart`, `rpc_text_test.dart`, `event_filter_test.dart`

**Interfaces:**
- Produces: `class ActionKey { ActionKey(); final String requestId; JsonObject wireKey(); }` — `wireKey()` = `{'caller': {'terminal': 0}, 'request_id': requestId}`. 한 사용자 동작 = 한 `ActionKey`. id는 `Random.secure()` 128비트 hex(`editor/document.dart`의 방식과 같게).
- Produces: `Future<JsonObject> callOnce(JsonRpc call, String method, JsonObject Function(ActionKey) params, {ActionKey? key, int retries = 1})` — `RpcFailure.code == -32004`(연결 없음)일 때만 같은 key로 `retries`번 다시 보낸다.
- Produces: `String? rpcCode(Object error)`(`RpcFailure.message`의 `:` 앞, 공백 제거), `String rpcText(AppLocalizations l10n, Object error)` — 코드별 문구: `wiki_forbidden`·`bot_memory_forbidden`(Global Constraints 문구), `git_busy`, `nothing_to_commit`, `branch_not_pushed`, `operation_in_progress`, `gh_unavailable`, `gh_auth`, `unsupported_forge`, `wiki_batch_pending`; 그 밖은 `data.detail` 또는 원문.
- Produces: `Stream<JsonObject> eventsOf(Stream<JsonObject> raw, Set<String> types)`.
- Produces(test): `class FakeRpc { List<(String, JsonObject)> calls; void reply(String method, Object Function(JsonObject) answer); Future<JsonObject> call(String method, JsonObject params); final StreamController<JsonObject> events; }`.

- [ ] **Step 1: 실패하는 시험 작성** — `retry_reuses_request_id_new_tap_gets_new_id`(첫 호출 -32004 → 두 번째 호출 같은 `request_id`; 새 `callOnce`는 다른 id), `no_retry_on_other_errors`, `maps_code_prefix_to_text`(`RpcFailure(-32003, 'git_busy')` → 한국어 문구, 모르는 코드는 `data.detail`), `filters_events_by_type`.
- [ ] **Step 2:** `cd app && flutter test test/model` → FAIL
- [ ] **Step 3:** 구현, `flutter gen-l10n`.
- [ ] **Step 4:** `flutter analyze && flutter test` → PASS
- [ ] **Step 5:** 커밋 `feat(app): 요청 키·오류 문구·이벤트 필터 추가`

### 작업 4: PatchView

**Files:**
- Create: `app/lib/widgets/patch_view.dart`
- Test: `app/test/widgets/patch_view_test.dart`

**Interfaces:**
- Consumes: `parseUnifiedDiff`, `PatchHunk`, `PatchLine`(`app/lib/editor/unified_diff.dart`).
- Produces: `class PatchFile { final String path; final List<PatchHunk> hunks; final bool binary; }`, `List<PatchFile> splitPatch(String unified)` — `diff --git a/<x> b/<y>` 머리마다 나누고 `+++ b/`(없으면 `--- a/`) 경로를 쓴다. 머리 없는 단일 파일 diff는 `path: ''` 파일 하나.
- Produces: `class PatchView extends StatelessWidget { const PatchView({required String patch, bool truncated = false, bool wrap = false}); }` — `ListView.builder`로 줄만 만든다. 배경 `KrillEditorColors.diffAdded`·`diffRemoved`, 줄 앞 `+`·`−`, 파일 머리 행, hunk 머리 행(`@@ …`). `truncated`면 끝에 `d3_list_truncated` 줄. `wrap: true`(폰)면 줄을 접는다.

- [ ] **Step 1: 실패하는 시험 작성** — `splits_multi_file_patch_with_hangul_paths`(`docs/한글 파일.md`와 `src/a b.rs` 두 파일 → 경로 그대로, hunk 수 일치), `single_file_diff_without_header`, `binary_file_marks_binary`(`Binary files … differ`), `builds_only_visible_lines`(5,000줄 패치에서 첫 프레임에 만든 줄 행 수 < 200), `shows_truncated_note`.
- [ ] **Step 2:** `flutter test test/widgets/patch_view_test.dart` → FAIL
- [ ] **Step 3:** 구현
- [ ] **Step 4:** `flutter analyze && flutter test` → PASS
- [ ] **Step 5:** 커밋 `feat(app): 패치 보기 위젯 추가`

### 작업 5: Inbox 배지

**Files:**
- Create: `app/lib/inbox/inbox_badge.dart`
- Modify: `app/lib/model/machine_state.dart`(배지 소유), `app/lib/mobile/fleet.dart`(합계)
- Test: `app/test/inbox/inbox_badge_test.dart`

**Interfaces:**
- Produces: `class InboxBadge extends ChangeNotifier { InboxBadge(JsonRpc call, Stream<JsonObject> raw, Stream<void> reconnected); int get open; void dispose(); }` — 만들 때와 `reconnected` 때 즉시, `inbox` 이벤트는 마지막 것 500 ms 뒤 한 번 `bots.inbox_list {include_done: false}`를 불러 `items.length`만 남긴다. 실패(봇 기능 없는 데몬 포함)는 `open = 0`.
- Produces: `MachineState.inboxBadge`(live가 될 때 만들고 `dispose`에서 버림), `Fleet.openInboxCount`(모든 머신 합).

- [ ] **Step 1: 실패하는 시험 작성** — `counts_open_items_on_start`, `debounces_burst_of_inbox_events`(fake async: 이벤트 5개 → 500 ms 뒤 호출 1번), `keeps_no_item_list`(배지 객체에 목록 필드 없음 — 공개 API가 `open`뿐인지 확인), `failure_counts_zero`, `fleet_sums_machines`.
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 → **Step 4:** `flutter analyze && flutter test` PASS
- [ ] **Step 5:** 커밋 `feat(app): Inbox 배지 수 추가`

### 작업 6: Inbox 목록·일반 상세·검토 틀

**Files:**
- Create: `app/lib/inbox/inbox_model.dart`, `inbox_list.dart`, `inbox_detail.dart`, `review_frame.dart`
- Test: `app/test/inbox/inbox_list_test.dart`

**Interfaces:**
- Produces: `class InboxItem { id, kind, title, body, ticketId, jobId, bot, createdAt, doneAt, wikiBatch, decisionId; bool get needsReview; static InboxItem fromJson(JsonObject) }` — `needsReview`는 종류가 `wiki_batch`·`bot_memory`·`decision`이고 `doneAt == null`.
- Produces: `class InboxModel extends ChangeNotifier { InboxModel(JsonRpc call, Stream<JsonObject> raw); List<InboxItem> items; bool showDone; Future<void> reload(); Future<void> done(InboxItem); void dispose(); }` — `inbox` 이벤트마다 `reload`.
- Produces: `InboxList({required InboxModel model, required ValueChanged<InboxItem> onOpen, String Function(InboxItem)? machineLabel})`, `InboxDetail({required InboxItem item, required JsonRpc call, required Stream<JsonObject> raw})` — 종류로 작업 7·8·9의 상세를 고르고, 그 밖은 일반 상세(제목·본문·관련 번호·[완료]). 대기 `wiki_batch`에는 [완료]가 없다.
- Produces: `ReviewFrame({required Widget header, required List<Widget> items, Widget? secondary, required Widget primary, Widget? banner})` — 아래 행동 줄 고정, `secondary`(거절) 왼쪽·`primary` 오른쪽.

- [ ] **Step 1: 실패하는 시험 작성** — `review_kinds_show_needs_you_mark`, `show_done_reloads_with_include_done`, `done_calls_inbox_done_with_key`, `pending_wiki_batch_has_no_done_button`, `inbox_event_refreshes_open_detail`(열린 상세 항목에 `inbox` 이벤트 → 다시 읽어 `doneAt`이 생기면 읽기 전용), `dispose_cancels_subscription`.
- [ ] **Step 2–4:** FAIL → 구현(l10n 포함) → `flutter analyze && flutter test` PASS
- [ ] **Step 5:** 커밋 `feat(app): Inbox 목록과 상세 틀 추가`

### 작업 7: 위키 묶음 검토

**Files:**
- Create: `app/lib/inbox/wiki_batch_review.dart`
- Test: `app/test/inbox/wiki_batch_review_test.dart`

**Interfaces:**
- Consumes: `ReviewFrame`, `PatchView`, `callOnce`, `ActionKey`, `rpcText`.
- Produces: `WikiBatchReview({required int batch, required JsonRpc call, required Stream<JsonObject> raw})`. 읽기 `wiki.batch_show {id}`. 적용 `wiki.batch_apply {key, id, exclude: [path…]}`, 거절 `wiki.batch_reject {key, id}`(확인 대화상자 뒤). 적용 뒤 결과 띠(`applied`·`excluded`·`conflict`)를 보이고 `wiki.batch_show`를 다시 읽는다. `wiki` 이벤트(`batch` 같음)에 다시 읽는다.
- 문구: 주 버튼 "N건 적용하기 / Apply N", 모두 뺐을 때 "모두 뺐어요. 거절할까요?", 충돌 "그사이 파일이 바뀌어 적용하지 않았어요. 다음 정리 때 다시 제안돼요", 거절 확인 "묶음 전체를 버려요. 근거 노트도 다시 제안되지 않아요".

- [ ] **Step 1: 실패하는 시험 작성** — `exclude_matches_unchecked_paths`(3개 중 `pages/b.md` 해제 → `exclude == ['pages/b.md']`), `all_excluded_disables_apply`, `reject_requires_confirmation`, `apply_retry_after_disconnect_sends_same_key`, `already_applied_batch_is_read_only`(`status: applied` → 체크·버튼 없음, 변경마다 결정 표시), `conflict_result_shows_note`, `forbidden_shows_approval_connection_text`, `diffs_expanded_when_three_or_fewer`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 위키 묶음 검토 화면 추가`

### 작업 8: 봇 메모리 검토

**Files:**
- Create: `app/lib/inbox/bot_memory_review.dart`
- Test: `app/test/inbox/bot_memory_review_test.dart`

**Interfaces:**
- Produces: `BotMemoryReview({required JsonRpc call, required Stream<JsonObject> raw, String? brokenBot})`. 읽기: `bots.bot_list` → 보관 안 된 봇마다 `bots.memory_show {key, bot}` → `pending`이 있는 봇만 봇별 묶음. 결정: 제안마다 [승인]·[거절](기본 없음), "모두 승인"은 선택만, 주 버튼 "결정 보내기(N건)" → `bots.memory_decide {key, decisions}`(고른 것만). 결과의 `conflict`는 `reason` 표시. `broken`이 있는 봇은 "MEMORY.md 형식이 깨져 승인할 수 없어요: <broken>"을 보이고 그 봇 선택을 끈다. `bot_memory_broken` 항목 상세는 `brokenBot`으로 같은 문구만 보인다.

- [ ] **Step 1: 실패하는 시험 작성** — `only_picked_proposals_are_sent`, `approve_all_selects_without_sending`, `broken_bot_disables_choices`, `conflict_reason_shown`, `queries_each_active_bot_once`(봇 3개 중 보관 1 → `memory_show` 2번), `replace_shows_old_and_new_text`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 봇 메모리 제안 검토 화면 추가`

### 작업 9: orchestration 결정 답하기

**Files:**
- Create: `app/lib/inbox/decision_review.dart`
- Test: `app/test/inbox/decision_review_test.dart`

**Interfaces:**
- Produces: `DecisionReview({required int decision, required JsonRpc call, required Stream<JsonObject> raw})`. 읽기 `orch.decision_show {id}`. 항목마다 선택지(라벨 + `tradeoff`, 추천 표시)와 "직접 입력"(선택지 0개면 입력만). 보내기 `orch.decision_answer {request_id, id, picks: [{type: choice, item, key} | {type: text, item, text}]}`(고른 항목만). "추천대로 답하기"는 `{request_id, id, recommended: true}`. 남은 항목 수 "N개 남았어요. 지금 보낸 답은 저장돼요". `answered`·`cancelled`는 읽기 전용.

- [ ] **Step 1: 실패하는 시험 작성** — `recommended_disabled_lists_items_without_recommendation`(항목 2번 추천 없음 → 버튼 꺼짐, "2" 표시), `partial_answer_shows_remaining`, `text_pick_for_optionless_item`, `answered_decision_locks_items`, `decision_closed_error_reloads`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): orchestration 결정 답하기 화면 추가`

### 작업 10: 위키 갈래

**Files:**
- Create: `app/lib/wiki/wiki_model.dart`, `wiki_browser.dart`, `wiki_add_sheet.dart`
- Test: `app/test/wiki/wiki_browser_test.dart`

**Interfaces:**
- Produces: `class WikiModel extends ChangeNotifier { WikiModel(JsonRpc call, Stream<JsonObject> raw); List<WikiPage> pages; int? pendingBatch; List<WikiHit> hits; String query; void search(String q); Future<String> show(String path); void dispose(); }` — 검색 250 ms 멈춤 뒤 `wiki.search {query, limit: 30}`, 빈 질의는 목록. `wiki` 이벤트에 `wiki.list` 다시.
- Produces: `WikiBrowser({required WikiModel model, required ValueChanged<int> onReviewBatch, bool phone = false})` — 대기 묶음 띠, 목록·검색 결과, 페이지 보기(앞머리는 접힌 한 줄, 본문 고정폭 SelectableText).
- Produces: `Future<void> showWikiAddSheet(BuildContext, {required JsonRpc call, WikiDraft? initial})`, `class WikiDraft { kind /* text|url|file */, name, text, url, bytes }` — `wiki.add {key, kind, name, text|url|content_b64}`. 성공 문구 "넣었어요. 오늘 정리 때 반영돼요".

- [ ] **Step 1: 실패하는 시험 작성** — `search_debounces_250ms`, `empty_query_shows_list`, `pending_banner_opens_review`, `front_matter_collapsed`, `add_memo_sends_text_kind`, `add_link_sends_url_kind`, `wiki_event_reloads_list`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 위키 목록·검색·넣기 추가`

### 작업 11: 데스크톱 Inbox 뷰 연결

**Files:**
- Create: `app/lib/inbox/inbox_view.dart`
- Modify: `app/lib/desktop/sidebar.dart`(머리의 Inbox 버튼), `app/lib/desktop/rail.dart`(위쪽 버튼), `app/lib/desktop/shell.dart`(`_workColumn`/`_workArea`: Inbox 열림 상태, Sheet를 `Offstage`로 유지, space 전환 시 닫기, `_paletteEntries`에 "Inbox 열기"·"위키 열기")
- Test: `app/test/desktop/inbox_view_test.dart`, `app/test/desktop/shell_test.dart`

**Interfaces:**
- Consumes: 작업 5–10.
- Produces: `InboxView({required MachineState machine, required VoidCallback onClose, InboxTab initial = InboxTab.inbox, int? openItem})`, `enum InboxTab { inbox, wiki }`. 넓이 ≥ 680(320 + 360)이면 두 열, 아니면 한 열 번갈아. Esc·×로 닫기.
- Produces(shell): `void openInbox({InboxTab tab = InboxTab.inbox, int? item})`.

- [ ] **Step 1: 실패하는 시험 작성** — `sidebar_button_shows_badge_and_opens_view`, `terminal_sheet_kept_offstage_while_inbox_open`(Sheet의 State가 같은 객체로 남음), `escape_returns_to_sheet`, `space_switch_closes_inbox`, `palette_has_inbox_and_wiki_entries`, `narrow_window_uses_single_column`, `rail_button_opens_view`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 데스크톱 Inbox 뷰 연결`

### 작업 12: 소스 컨트롤 모델

**Files:**
- Create: `app/lib/scm/scm_model.dart`
- Test: `app/test/scm/scm_model_test.dart`

**Interfaces:**
- Produces: `class ScmModel extends ChangeNotifier { ScmModel({required JsonRpc call, required Stream<JsonObject> raw, required String path}); JsonObject? status; JsonObject? pr; List<JsonObject> recent; int? runningJob; ScmActions get allowed; Future<void> reload(); Future<void> stage(List<String>); Future<void> unstage(List<String>); Future<void> commit(String message); Future<void> push(); Future<void> checkout(String branch, {bool create = false, String? start}); Future<void> pick(List<String> commits, {required bool revert}); Future<void> sequence(String action /* continue|skip|abort */); Future<void> createPr({required String title, String body = '', String? base, bool draft = false}); Stream<ScmNotice> get notices; void dispose(); }`
- `class ScmActions { bool commit, push, checkout, pick, prCreate, sequence; }` — git 설계 "진행 중인 작업" 표: cherry-pick·revert 중이면 `commit/push/checkout/pick/prCreate = false`, `sequence = true`; merge·rebase 중이면 `sequence = false`이고 나머지 쓰기 false(stage·unstage는 언제나 가능). 스테이지가 비면 `commit = false`, `ahead == 0`이고 upstream이 있으면 `push = false`, `branch == null`(detached)이면 `push = false`.
- 작업형(commit·push·pr_create): `{job}`을 받아 `runningJob`에 두고, `git_job` 이벤트(같은 root)나 `reconnected` 뒤 `git.job {path, job}`으로 결과를 받아 `ScmNotice`를 낸다. 푸시 실패 메시지가 `rejected:`로 시작하면 `ScmNotice.pushRejected(message)`.
- 이벤트: `git_changed`·`git_job` 중 `root == status.root`만.
- 모든 쓰기에 `request_id`(작업 3 `ActionKey`).

- [ ] **Step 1: 실패하는 시험 작성** — `cherry_pick_in_progress_allows_only_sequence_and_stage`, `merge_in_progress_disables_sequence`, `empty_stage_disables_commit`, `commit_job_result_arrives_by_event`, `job_result_read_after_reconnect`, `push_rejected_notice`, `ignores_events_for_other_roots`, `retry_uses_same_request_id`, `pr_loaded_once_on_open`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 소스 컨트롤 모델 추가`

### 작업 13: 데스크톱 소스 컨트롤 패널

**Files:**
- Create: `app/lib/scm/scm_panel.dart`, `branch_picker.dart`, `pr_sheet.dart`
- Modify: `app/lib/desktop/side_panel.dart`(changes 본문을 `ScmPanel`로), `app/lib/desktop/tab_row.dart`(`DesktopPanelKind.changes` 표시 이름 "소스 컨트롤 / Source control"), `app/lib/desktop/shell.dart`(`onOpenChange` 유지, `GitLogTab` 열기 콜백)
- Test: `app/test/scm/scm_panel_test.dart`, `app/test/desktop/side_panel_test.dart`(기존 시험 갱신)

**Interfaces:**
- Consumes: `ScmModel`, `PatchView`.
- Produces: `ScmPanel({required ScmModel model, ValueChanged<String>? onOpenFile, VoidCallback? onOpenLog, bool phone = false})` — 진행 중 작업 띠(cherry-pick·revert: [계속][건너뛰기][중단], merge·rebase: "터미널에서 끝내 주세요"), 스테이지됨·변경·충돌 묶음과 체크박스, 메시지 칸 + [커밋], [푸시](upstream 없으면 "origin에 올리기"), PR 링크 또는 [PR 만들기], 최근 커밋 10개 + [기록 열기]. 파일 행은 `onOpenFile`(데스크톱 `DiffTab`, 폰은 작업 16에서 계획 7의 `DiffScreen`).
- Produces: `Future<void> showBranchPicker(BuildContext, ScmModel)` — `git.branches`를 열 때 부름, 검색, 다른 worktree 브랜치는 흐리게·끔, "새 브랜치…". `Future<void> showPrSheet(BuildContext, ScmModel)`.
- 패널을 열 때만 `ScmModel`을 만들고 닫으면 `dispose`.

- [ ] **Step 1: 실패하는 시험 작성** — `checkbox_stages_and_unstages`, `commit_button_disabled_until_staged_and_message`, `operation_banner_actions_call_sequence`, `merge_banner_has_no_actions`, `branch_used_by_other_worktree_disabled`, `pr_link_or_create_button`, `branch_not_pushed_offers_push`, `panel_close_disposes_model`, 기존 `side_panel_test`의 파일 열기 시험 유지.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 데스크톱 소스 컨트롤 패널 추가`

### 작업 14: 커밋 기록 탭

**Files:**
- Create: `app/lib/scm/git_log_view.dart`
- Modify: `app/lib/editor/desktop/editor_tabs.dart`(`class GitLogTab extends EditorTabKind`, path = worktree root), `app/lib/editor/desktop/editor_tab_view.dart`(분기)
- Test: `app/test/scm/git_log_view_test.dart`

**Interfaces:**
- Produces: `GitLogView({required JsonRpc call, required Stream<JsonObject> raw, required String path, ScmModel? model, bool phone = false})` — 목록 `git.log {path, rev?, limit: 50, skip}`(끝에 닿으면 다음 페이지), ref 고르기, 커밋을 누르면 `git.show_commit {path, commit}`의 제목·본문·`PatchView`. 여러 개 고르기(⌘·Shift 클릭, 폰은 길게 눌러 선택 모드) 뒤 [cherry-pick]·[revert] → 확인 "커밋 N개를 현재 브랜치 <이름>에 cherry-pick해요"(revert도 같은 꼴) → `git.cherry_pick`/`git.revert {path, commits, request_id}`. 결과 `conflict`면 콜백 `onConflict`로 소스 컨트롤 패널을 연다.
- Produces: `GitLogTab(String root)`.

- [ ] **Step 1: 실패하는 시험 작성** — `pages_by_50_with_skip`, `select_range_enables_pick_and_revert`, `pick_requires_confirmation_with_branch_name`, `conflict_outcome_opens_scm`, `show_commit_renders_patch_files`, `disabled_during_operation`(model.allowed.pick false면 버튼 꺼짐).
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 커밋 기록 탭 추가`

### 작업 15: 폰 Inbox와 푸시 라우팅

**Files:**
- Create: `app/lib/inbox/inbox_screen.dart`
- Modify: `app/lib/mobile/session_list.dart`(AppBar에 Inbox 버튼, 배지 `fleet.openInboxCount`), `app/lib/mobile/mobile_home.dart`(`_notificationTap`·`_openPendingTap`에 Inbox 대상), `app/lib/push/push_service.dart`(`tapTarget`이 term 종류를 돌려줌)
- Test: `app/test/mobile/inbox_screen_test.dart`, `app/test/push/push_test.dart`

**Interfaces:**
- Produces: `sealed class TapTarget`, `SessionTarget(machine, term)`, `InboxTarget(machine, {int? item, int? decision})`; `Future<TapTarget?> PushService.tapTarget(PushTap)` — term이 숫자면 `SessionTarget`, `i<n>`이면 `InboxTarget(item: n)`, `d<n>`이면 `InboxTarget(decision: n)`.
- Produces: `InboxScreen({required Fleet fleet, InboxTarget? open})` — 머신마다 `bots.inbox_list`를 합친 목록(머신 2개 이상이면 머신 이름), 오프라인 머신은 "연결 안 됨" 행 하나, [Inbox | 위키] 갈래(위키는 머신 2개 이상이면 머신 선택 칩), 상세는 push 화면(한 열, 행동 줄은 안전 영역 안 고정, `PatchView(wrap: true)`). `decision`만 있으면 그 머신 목록에서 `decision_id`가 같은 항목을 찾는다. 항목이 없거나 끝났으면 목록을 연다.
- 머신이 아직 연결 중이면 기존 `_pendingTap`처럼 기다린다.

- [ ] **Step 1: 실패하는 시험 작성** — `appbar_inbox_button_shows_fleet_count`(터치 대상 ≥ 48), `merges_machines_with_labels`, `offline_machine_shows_single_row_others_listed`, `tap_term_kinds_route`(숫자·`i5`·`d3`), `decision_tap_waits_for_machine_then_opens_detail`, `tap_for_done_item_opens_list`, `no_bottom_navigation_bar`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 폰 Inbox 화면과 알림 이동 추가`

### 작업 16: 폰 소스 컨트롤 (계획 7 "변경 사항" 화면 확장)

2026-12-10 수정: 편집기 계획 7(main `f944253e`)이 폰 Chat·터미널 메뉴에 "변경 사항"(`changesMenuItem`, `openChanges`)과 `ChangesScreen`·`DiffScreen`을 넣었다. 새 메뉴·화면을 만들지 않고 이것을 넓힌다(메인 세션 동의).

**Files:**
- Modify: `app/lib/editor/mobile/changes_screen.dart`(본문을 `ScmPanel(phone: true)`로, 파일 탭은 기존 `DiffScreen` push, 커밋 기록 push), 필요하면 `app/lib/scm/scm_panel.dart`(파일 행 탭 콜백에 `GitEntry` 전달)
- Test: 계획 7의 `ChangesScreen` 시험 갱신(파일 탭 → `DiffScreen` 흐름 유지), `app/test/mobile/scm_screen_test.dart`

**Interfaces:**
- Consumes: `ScmModel`, `ScmPanel(phone: true)`, `GitLogView(phone: true)`, 계획 7의 `DiffScreen({fleet, machineId, root, entry, origin})`, `GitEntry`.
- `ChangesScreen`의 생성자와 `openChanges` 시그니처는 바꾸지 않는다(Chat·터미널 메뉴가 그대로 부른다). 화면 제목은 "소스 컨트롤 / Source control"로 바꾼다.
- 폰에서는 push·checkout·cherry-pick·revert·sequence abort 전에 확인 대화상자(`phone: true`일 때 `ScmPanel`·`GitLogView`가 띄움).
- space 묶음 머리 메뉴 진입은 만들지 않는다(`DiffScreen` 줄 댓글에 `origin` 세션이 필요).

- [ ] **Step 1: 실패하는 시험 작성** — `changes_menu_opens_scm_panel`(기존 메뉴 → stage 체크박스·커밋 칸이 보임), `file_tap_opens_plan7_diff_screen`, `phone_confirms_push_checkout_pick_revert_abort`(다섯 동작 모두 확인 전 RPC 없음), `history_opens_git_log_view`. 계획 7의 기존 `ChangesScreen` 시험은 통과를 유지하도록 갱신.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(app): 폰 변경 사항 화면을 소스 컨트롤로 확장`

### 작업 17: Android 공유로 위키에 넣기

**Files:**
- Create: `app/lib/wiki/share_intake.dart`
- Modify: `app/android/app/src/main/AndroidManifest.xml`(`ACTION_SEND`, `text/plain`·`*/*` intent-filter), `app/android/app/src/main/kotlin/dev/krill/app/MainActivity.kt`(채널 `dev.krill.app/share`: `initial`·이후 `onNewIntent`로 `{kind, name, text?, bytes?}` 전달, 파일은 content URI를 읽되 12,000,000바이트 초과면 `{kind: 'too_large'}`), `app/lib/mobile/mobile_home.dart`(공유가 오면 위키 넣기 시트)
- Test: `app/test/wiki/share_intake_test.dart`

**Interfaces:**
- Produces: `class ShareIntake { Stream<WikiDraft> get drafts; Future<WikiDraft?> initial(); }` — 한 줄이고 `http://`·`https://`로 시작하면 `url`, 그 밖 텍스트는 `text`, 파일은 `file`(base64). `too_large`는 시트 대신 "12 MB까지 넣을 수 있어요" 스낵바.
- 머신이 2개 이상이면 시트에서 머신을 고른다.

- [ ] **Step 1: 실패하는 시험 작성**(가짜 `MethodChannel`) — `single_https_line_becomes_url`, `multi_line_text_stays_text`, `file_becomes_base64`, `too_large_shows_limit_text`, `picks_machine_when_several`.
- [ ] **Step 2–4:** FAIL → 구현 → PASS. Android 에뮬레이터에서 Chrome 공유 → 시트 → `wiki.add` 성공을 확인(기억: 실기 시험은 에뮬레이터로).
- [ ] **Step 5:** 커밋 `feat(app): Android 공유로 위키에 넣기 추가`

### 작업 18: DESIGN.md·메모리 확인·상태 기록

**Files:**
- Modify: `DESIGN.md`(4절 컴포넌트: inbox-button, inbox-row, review-header·review-actions, change-row, patch-view, source-control-panel, operation-banner — 각 Semantics·Anatomy·States·Token references·State applicability 표), `docs/krill/status.md`, `.omd`의 graph가 DESIGN.md와 함께 컴파일되는 구성이면 같은 변경
- Test: 기존 측정 스크립트(편집기 계획 4의 시작 GC 객체 수 확인)

**Interfaces:**
- 토큰은 기존 이름만: `KrillColors.statusBlocked`, `textMuted`, `borderDefault`, `surfaceChrome`, `KrillEditorColors.diffAdded`·`diffRemoved`, `KrillSizes.rowList`, `panelSide`, `touchMin`, `pointerMin`과 DESIGN.md의 대응 토큰. 맞는 토큰이 없으면 멈추고 메인 세션에 묻는다.

- [ ] **Step 1:** DESIGN.md 컴포넌트 추가.
- [ ] **Step 2:** 격리 macOS Profile 앱을 시작해 VM 서비스 GC 뒤 `InboxView`, `InboxModel`, `WikiBatchReview`, `BotMemoryReview`, `DecisionReview`, `WikiModel`, `PatchView`, `ScmModel`, `ScmPanel`, `GitLogView` 인스턴스가 모두 0개인지 확인. `InboxBadge`는 연결된 머신 수와 같아야 한다.
- [ ] **Step 3:** `scripts/check-rust.sh`, `cargo build --release --locked`, `cd app && flutter analyze && flutter test`, `cd gateway/push && npm test` → 모두 통과. 통과 개수를 `docs/krill/status.md`에 기록.
- [ ] **Step 4:** 에뮬레이터·시뮬레이터로 폰 Inbox·검토·소스 컨트롤 화면을 열어 확인하고 결과를 status에 적는다.
- [ ] **Step 5:** 커밋 `docs(gui): Inbox·소스 컨트롤 컴포넌트와 상태 기록`

### 작업 19: 게이트웨이 배포 (사용자 확인 뒤)

- [ ] **Step 1:** 메인 세션에 배포 확인을 요청한다(사용자 확인은 메인 세션이 받는다). 거절되면 이 작업을 건너뛰고 status에 "inbox 푸시 미배포, Inbox 항목은 정상"을 적는다.
- [ ] **Step 2:** 승인되면 `gateway/push/README.md`의 배포 절차대로 배포한다.
- [ ] **Step 3:** Android 에뮬레이터에서 앱을 백그라운드에 두고 `krill notify`(비서 터미널)를 만들어 알림 "검토할 항목이 있어요" → 누르면 그 항목 상세가 열리는지 확인한다.
- [ ] **Step 4:** status에 결과를 적고 커밋 `docs(gui): inbox 푸시 배포 확인 기록`.
