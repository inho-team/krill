# 완료 근거 표시 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** orchestration 작업과 티켓의 완료마다 "어떻게 확인됐나"(`evidence`)를 저장하고 CLI·데스크톱에 보인다.

**Architecture:** 상태와 별개의 `evidence` 열을 `tasks`·`tickets`에 더한다(마이그레이션 13). 값은 완료로 바뀌는 순간 데몬이 정하고, 완료가 아니게 되면 지운다. 공용 enum은 `krill-protocol::evidence`에 두고 `krill-ai`·데몬·CLI·데스크톱이 함께 쓴다.

**Tech Stack:** Rust 1.100.1, rusqlite(SQLite STRICT), serde, clap, gpui.

**Spec:** `docs/superpowers/specs/2026-12-15-krill-completion-evidence-design.md`

## Global Constraints

- 값과 화면 문구: `verified`=검증됨/Verified, `reported`=보고만 됨/Reported only, `coordinator`=코디네이터 완료/Coordinator, `user`=사용자 확인/Confirmed by you, NULL=확인 정보 없음/No evidence.
- 작업에 쓰는 값은 `verified`·`reported`·`coordinator`, 티켓에 쓰는 값은 `verified`·`reported`·`user`다.
- 근거 없는 완료를 막지 않는다. 기존 행은 NULL로 둔다.
- 와이어 필드는 `Option`이며 `None`이면 직렬화하지 않는다(이전 클라이언트 호환).
- 새 의존성 없음. 상주 메모리·백그라운드 작업을 늘리지 않는다.
- 코드 주석은 영어, 문서·커밋은 한국어(`영역(범위): 요약`). `#[allow]`·`unwrap`(배포 코드)·인덱스 접근 금지.
- 끝나면 `scripts/check-rust.sh`와 `cargo build --release`를 통과시키고 `docs/krill/status.md`에 기록한다.

## Review Focus

1. 울타리 작업이 검증에서 한 번 튕긴 뒤(bounce) 다시 `worker_done`으로 통과한 경우 → `verified`여야 한다(Task 2 시험).
2. 울타리 없는 takeover 작업이 성공한 경우 → `reported`(Task 2 시험).
3. 완료된 티켓을 다시 열었다가 사용자가 다시 `done`으로 바꾼 경우 → 이전 `reported`가 남지 않고 `user`(Task 3 시험).
4. 연결된 run에 취소된 작업만 있는 경우 → 상속하지 않고 `reported`(Task 3 시험).
5. 이전 데몬이 보낸 `evidence` 없는 티켓 JSON을 새 데스크톱이 읽는 경우 → 역직렬화 성공, 꼬리표는 "확인 정보 없음"(Task 1 시험).

---

### Task 1: 프로토콜 타입

**Files:**
- Create: `crates/krill-protocol/src/evidence.rs`
- Modify: `crates/krill-protocol/src/lib.rs`(`pub mod evidence;`), `crates/krill-protocol/src/bots.rs`

**Interfaces:**
- Produces:
  - `pub enum Evidence { Verified, Reported, Coordinator, User }` — `Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize`, `#[serde(rename_all = "snake_case")]`
  - `impl Evidence { pub const fn as_str(self) -> &'static str }`, `impl FromStr for Evidence { type Err = (); }`
  - `WireTicket`에 `#[serde(default, skip_serializing_if = "Option::is_none")] pub evidence: Option<Evidence>` (마지막 필드)
  - `pub const TICKET_CONFIRM: &str = "bots.ticket_confirm";`
  - `pub struct TicketConfirm { pub key: RequestKey, pub id: i64 }` (`Clone, Debug, Deserialize, PartialEq, Serialize`)

- [ ] **Step 1: 실패하는 시험 작성** — `evidence.rs` 안 `#[cfg(test)]`:
  - `evidence_names_round_trip`: 네 값 모두 `as_str`·`parse`·`serde_json::to_value`가 `"verified"`, `"reported"`, `"coordinator"`, `"user"`와 맞고, `"done".parse::<Evidence>()`는 `Err`.
  - `bots.rs` 시험 `ticket_without_evidence_deserializes`: `evidence` 키 없는 WireTicket JSON이 `evidence: None`으로 읽히고, 다시 직렬화해도 `evidence` 키가 없다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol evidence` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위 Interfaces대로. 각 항목에 문서 주석.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol` PASS. 이 시점에 `WireTicket {..}`를 만드는 곳(데몬 `convert.rs`, 데스크톱 시험 헬퍼)이 컴파일 실패하면 `evidence: None`을 넣어 둔다(Task 4·6에서 채움).
- [ ] **Step 5: 커밋** — `feat(protocol): 완료 근거 타입과 티켓 확인 요청`

### Task 2: 마이그레이션과 orchestration 작업 근거

**Files:**
- Modify: `crates/krill-core/src/store/migrations.rs`, `crates/krill-ai/src/orch/tasks.rs`, `crates/krill-ai/src/orch/dispatches.rs`
- Test: `crates/krill-core/src/store/migrations.rs` 시험 모듈, `crates/krill-ai/src/orch/dispatches/tests.rs`, `crates/krill-ai/src/orch/tasks.rs` 시험 모듈

**Interfaces:**
- Consumes: `krill_protocol::evidence::Evidence`
- Produces:
  - 마이그레이션 `(13, COMPLETION_EVIDENCE_SCHEMA)`:
    ```sql
    ALTER TABLE tasks ADD COLUMN evidence TEXT
        CHECK (evidence IN ('verified', 'reported', 'coordinator'));
    ALTER TABLE tickets ADD COLUMN evidence TEXT
        CHECK (evidence IN ('verified', 'reported', 'user'));
    ```
  - `Task`에 `#[serde(skip_serializing_if = "Option::is_none")] pub evidence: Option<Evidence>`; `COLUMNS` 끝에 `evidence`.
  - `pub(super) fn set_status(tx, current: &Task, target: TaskStatus, note: Option<&str>, evidence: Option<Evidence>, now: i64) -> Result<Task, StoreError>` — UPDATE가 `evidence = CASE WHEN ?2 = 'completed' THEN ?evidence ELSE NULL END`를 쓴다. 기존 호출처는 모두 `None`을 넘긴다.
  - `tasks::update`의 수동 `Ready → Completed`는 `Some(Evidence::Coordinator)`.
  - `dispatches::finish`: 성공이면 `dispatch.status == "verifying"`(호출 시점의 dispatch, 갱신 전)일 때 `Some(Verified)`, 아니면 `Some(Reported)`. 실패면 `None`.

- [ ] **Step 1: 실패하는 시험 작성**
  - migrations: `migrates_v12_tasks_and_tickets_to_evidence` — 12까지 적용하고 완료 task·done 티켓을 넣은 뒤 최신까지 올리면 두 행의 `evidence`가 NULL이고, `UPDATE tasks SET evidence = 'user'`는 CHECK 위반이다.
  - dispatches: `fenced_success_is_verified`(울타리 있는 dispatch를 verifying → `conclude_verify(Passed)` → task `evidence == Some(Verified)`), `bounced_then_passed_is_verified`(첫 검증 실패로 bounce → 다시 worker_done → Passed → `Verified`), `unfenced_success_is_reported`(`settle` 성공 → `Some(Reported)`), `takeover_success_without_fence_is_reported`, `failed_task_has_no_evidence`.
  - tasks: `coordinator_completion_is_marked`(`update(.., Some(Completed), ..)` → `Some(Coordinator)`).
  - 기존 `latest version` 단언이 13을 가리키도록 갱신.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core migrations`, `cargo test -p krill-ai orch` → 실패.
- [ ] **Step 3: 구현** — 위 Interfaces대로. 검증 시험 헬퍼는 `dispatches/tests.rs`의 기존 verifying 시험 셋업을 재사용한다.
- [ ] **Step 4: 통과 확인** — 두 명령 PASS, `cargo test -p krill-daemon orch` PASS(직렬화 스냅샷이 있으면 `evidence` 포함으로 갱신).
- [ ] **Step 5: 커밋** — `feat(orch): 작업 완료 근거 기록`

### Task 3: 티켓 근거, run 상속, 확인

**Files:**
- Modify: `crates/krill-ai/src/bots/tickets.rs`

**Interfaces:**
- Consumes: Task 2의 `tickets.evidence` 열, `ticket_runs`, `tasks.evidence`
- Produces:
  - `Ticket`에 `pub evidence: Option<Evidence>`; 행 읽기 열 목록 끝에 `evidence`.
  - `update`: 상태가 `Done`으로 **바뀔 때** 근거를 정한다 — 행위자가 `Party::Me`면 `User`; 봇이면 `inherited(tx, id)?`가 참일 때 `Verified`, 아니면 `Reported`. `Done`이 아니게 되면 NULL. 상태가 그대로면 근거도 그대로.
  - `fn inherited(tx, ticket_id: i64) -> Result<bool, StoreError>` — 연결 run이 하나 이상, 그 run들의 `status <> 'cancelled'` 작업이 하나 이상, 그 작업이 모두 `status = 'completed' AND evidence = 'verified'`.
  - `pub fn confirm(tx, id: i64, actor: &Party, now: i64) -> Result<Change, StoreError>` — `Party::Me`만(아니면 `ticket_forbidden`), `Done`만(아니면 `ticket_invalid` "only a done ticket can be confirmed"), 이미 `User`면 `ticket_invalid` "already confirmed". `evidence = 'user'`로 바꾸고 `EventKind::Edit` 본문 `evidence:user` 기록, `updated_at` 갱신. 반환은 `update`와 같은 `Change`.

- [ ] **Step 1: 실패하는 시험 작성** — `bot_done_is_reported`, `user_done_is_user`, `reopen_clears_evidence`, `reopen_then_user_done_is_user`, `bot_done_with_verified_run_is_verified`, `bot_done_with_unverified_task_is_reported`, `bot_done_with_only_cancelled_tasks_is_reported`, `confirm_sets_user_and_records_event`, `confirm_rejects_bot`, `confirm_rejects_open_ticket`, `confirm_rejects_already_confirmed`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-ai tickets` → 실패.
- [ ] **Step 3: 구현** — 위 Interfaces대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-ai` PASS.
- [ ] **Step 5: 커밋** — `feat(bots): 티켓 완료 근거와 사용자 확인`

### Task 4: 데몬 RPC

**Files:**
- Modify: `crates/krill-daemon/src/bots/convert.rs`, `crates/krill-daemon/src/server/methods/bots/tickets.rs`, `crates/krill-daemon/src/server/methods.rs`
- Test: `crates/krill-daemon/tests/rpc/bots.rs`

**Interfaces:**
- Consumes: Task 1 `TicketConfirm`, `TICKET_CONFIRM`; Task 3 `tickets::confirm`
- Produces: `bots.ticket_confirm` → `TicketResult`(다른 티켓 변경과 같은 `mutate` 경로, `DomainEvent::Ticket` 발행). `wire_ticket`이 `evidence`를 채운다.

- [ ] **Step 1: 실패하는 시험 작성** — `ticket_done_by_user_reports_user_evidence`(RPC 응답 `ticket.evidence == "user"`), `ticket_confirm_from_bot_terminal_is_forbidden`, `ticket_confirm_after_bot_done`(봇 Home Chat 터미널로 done → `"reported"`, 사용자로 confirm → `"user"`).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc ticket_` → 실패.
- [ ] **Step 3: 구현** — `call`에 분기, `methods.rs`의 bots 메서드 목록에 `TICKET_CONFIRM` 추가, `confirm` 핸들러는 `comment`와 같은 모양.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): 티켓 확인 RPC와 근거 전달`

### Task 5: CLI

**Files:**
- Modify: `crates/krill/src/commands/ticket.rs`

**Interfaces:**
- Consumes: Task 1 타입, Task 4 RPC
- Produces: `krill ticket confirm <id>`(about: "봇이 끝낸 티켓을 직접 확인합니다."). `ticket show`에 `evidence=<값|->` 줄, `ticket list`에 `근거` 열(상태 다음). 값은 영문 이름(`verified` 등), 없으면 `-`. `orch task-list`는 이미 JSON을 그대로 내보내므로 바꾸지 않는다.

- [ ] **Step 1: 실패하는 시험 작성** — 기존 CLI 시험 방식대로(파일 안 시험 또는 `crates/krill/tests`) `confirm`이 `TicketConfirm` 요청을 만들고, 목록 머리줄이 `번호\t상태\t근거\t우선순위\t담당\t마감\t제목`인지 확인.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill ticket` → 실패.
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — PASS.
- [ ] **Step 5: 커밋** — `feat(cli): 티켓 근거 표시와 확인 명령`

### Task 6: 데스크톱 티켓 탭

**Files:**
- Modify: `crates/krill-desktop/src/tickets_panel.rs`, `crates/krill-desktop/src/panel/side_view.rs`, `crates/krill-desktop/src/panel/tickets.rs`, `crates/krill-desktop/src/text/panel.rs`

**Interfaces:**
- Consumes: Task 1 타입, Task 4 RPC
- Produces:
  - `pub fn evidence_badge(ticket: &WireTicket) -> Option<(&'static str, u32)>` — `Done`일 때만: `Verified`→(검증됨, `theme::GREEN` 계열), `Reported`→(보고만 됨, `theme::AMBER`), `User`→(사용자 확인, `theme::MUTED`), `None`→(확인 정보 없음, `theme::MUTED`). 그 밖의 상태는 `None`.
  - `pub fn can_confirm(ticket: &WireTicket) -> bool` — `Done`이고 `evidence != Some(User)`.
  - 텍스트 상수 `EVIDENCE_VERIFIED`, `EVIDENCE_REPORTED`, `EVIDENCE_USER`, `EVIDENCE_NONE`, `CONFIRM`(확인함/Confirm), `fn ticket_confirmed(id) -> String`("티켓을 확인했어요 · #N" / "Confirmed ticket · #N").
  - `side_view::ticket_row`가 꼬리표를 우선순위 표시 옆에 그리고, `can_confirm`이면 「확인함」 버튼을 둔다. 누르면 `panel/tickets.rs`의 `confirm_ticket(id, cx)`가 `TICKET_CONFIRM`을 보내고, 성공하면 토스트 후 `load_tickets`, 실패하면 `git_panel::error_text`로 알린다(`create_ticket`과 같은 모양).

- [ ] **Step 1: 실패하는 시험 작성** — `tickets_panel.rs` 시험: `evidence_badge_only_for_done`, `evidence_badge_labels`(네 경우), `can_confirm_rules`. 시험 헬퍼 `ticket(..)`에 `evidence` 인자를 더한다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-desktop tickets_panel` → 실패.
- [ ] **Step 3: 구현** — 색은 `theme.rs`에 있는 상수만 쓴다(GREEN 계열이 없으면 BLUE).
- [ ] **Step 4: 통과 확인** — PASS. 격리 데몬(`KRILL_HOME`·`KRILL_SESSION`·`HOME`·`KRILL_BOTS_DIR`·`KRILL_WIKI_DIR`을 /tmp로)으로 앱을 띄우고 CLI로 봇 done 티켓을 만든 뒤 꼬리표와 「확인함」 동작을 확인한다.
- [ ] **Step 5: 커밋** — `feat(desktop): 티켓 완료 근거 꼬리표와 확인 버튼`

### Task 7: 전체 검사와 기록

**Files:**
- Modify: `docs/krill/status.md`

- [ ] **Step 1:** `scripts/check-rust.sh` 실행(nohup 없이). 기대: 모든 단계 통과, 실패 0.
- [ ] **Step 2:** `cargo build --release` — 경고 0.
- [ ] **Step 3:** `status.md`에 "2026-12-15 완료 근거 표시" 절 추가: 바뀐 점, 검사 결과와 시험 개수, 앱 확인 표, 한계(일반 터미널 에이전트도 `user`).
- [ ] **Step 4: 커밋** — `docs(krill): 완료 근거 표시 상태 기록`
