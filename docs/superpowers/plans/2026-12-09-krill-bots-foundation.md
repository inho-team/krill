# krill 봇 기반 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 봇·비서·전역 티켓·krill 일정·예약 작업·사용자 Inbox를 데몬 장부(SQLite)와 RPC·CLI로 만들고, 비서의 Look around가 다른 봇을 깨우게 한다.

**Architecture:** 저장과 순수 규칙(스케줄 계산, 깨울 대상, 홉)은 `krill-core`에, 타이머·세션 띄우기·홈 파일은 `krill-daemon`에, 메서드와 페이로드는 `krill-protocol`에, 명령은 `krill` CLI에 둔다. 데몬이 에이전트를 띄워야 할 때는 같은 디렉터리의 `krill agent launch`를 하위 프로세스로 실행한다. 봇에게 가는 말은 기존 `messages`와 깨우기 엔진을 쓰되, 봇 Home Chat에는 pointer 대신 본문을 넣는다.

**Tech Stack:** Rust 1.96.1, rusqlite(bundled), serde, clap, 새 의존성 `jiff`(시간대·DST 계산, MIT/Unlicense)

**Spec:** [docs/superpowers/specs/2026-12-09-krill-bots-foundation-design.md](../specs/2026-12-09-krill-bots-foundation-design.md)

## Global Constraints

- 코드 규칙은 `CLAUDE.md`를 따른다. 배포 코드에 `unwrap`·`expect`·`panic!`·`println!`·인덱스 접근 금지, 함수 80줄·인자 6개·중첩 4단계·인지 복잡도 15 이하, `mod.rs` 금지, 주석은 영어, `#[allow]` 금지.
- 각 태스크의 커밋 전에 `scripts/check-rust.sh`를 통과시킨다. 커밋 메시지는 `영역(범위): 한국어 요약`이고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.
- 계층 표(`architecture.toml`)는 바꾸지 않는다. 새 크레이트는 만들지 않는다.
- 새 외부 의존성은 `jiff` 하나다. 버전은 구현 시점 최신 안정판을 `=x.y.z`로 고정하고 `cargo deny check`를 통과시킨다.
- 타임스탬프 열은 기존 규칙대로 Unix 밀리초다. 일정·예약 시각은 UTC로 저장하고 사용자 시간대는 `<KRILL_HOME>/config.toml [user] timezone`, 없으면 시스템 시간대다.
- 봇 홈은 `~/krill/bots/<name>/`이다. 테스트는 `KRILL_BOTS_DIR` 환경변수로 이 뿌리를 바꾼다.
- 봇 에이전트는 Claude·Codex만 받는다. 홉 한도는 4다. 예약 작업 동시 실행 기본값은 2, 무활동 한도는 30분, done/idle 뒤 종료 유예는 30초, 연속 실패 3회면 작업을 끈다. 타이머는 한 번에 최대 15분만 잔다.
- 비서 기본 작업: `look-around` `every 60m`(조용한 시간 23:00–07:00 건너뜀), `briefing` 매일 08:30.
- 사용자에게 직접 알림(`notify`)은 비서 Home Chat과 예약 작업 세션만 보낼 수 있다.
- GUI 화면과 게이트웨이 `kind: "inbox"` 확장은 이 계획 밖이다. 이 계획은 데몬 이벤트(`Event::Inbox` 등)까지 낸다.

## Review Focus

1. **잠에서 깬 직후:** 맥이 6시간 잔 뒤 깨면 `every 60m` 작업은 한 번만 돌고 나머지 5회는 `missed`다. → Task 4 `missed_runs_merge_into_one`, Task 11 `wake_after_sleep_runs_once`.
2. **봇 이름으로 경로 탈출:** `../x`, `a/b`, 빈 이름, 64자 초과, 대문자는 거절한다. → Task 1 `rejects_unsafe_bot_names`.
3. **꺼진 Home Chat에 메시지가 동시에 둘:** 다시 띄우는 것은 한 번뿐이고 두 메시지 모두 새 세션에 들어간다. → Task 8 `concurrent_messages_relaunch_once`.
4. **데몬 재시작 중 예약 작업:** `running`으로 남은 `job_runs`는 시작할 때 `failed`로 닫고 같은 회차를 다시 돌리지 않는다. → Task 11 `restart_closes_orphaned_runs`.
5. **DST가 바뀌는 날의 매일 08:30:** 서울처럼 DST 없는 곳과 뉴욕의 DST 전환일 모두 현지 08:30에 한 번 돈다. → Task 4 `daily_time_survives_dst`.

---

### Task 1: 스키마 6과 봇 장부

**Files:**
- Modify: `crates/krill-core/src/store/migrations.rs` (MIGRATIONS에 `(6, BOTS_SCHEMA)` 추가)
- Create: `crates/krill-core/src/bots.rs`, `crates/krill-core/src/bots/registry.rs`
- Modify: `crates/krill-core/src/lib.rs` (`pub mod bots;`)
- Test: `crates/krill-core/src/bots/registry.rs` 안 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces:
  - `BOTS_SCHEMA`: 테이블 `bots`, `tickets`, `ticket_watchers`, `ticket_events`, `ticket_runs`, `agenda`, `agenda_reminders`, `jobs`, `job_runs`, `inbox`. `messages`에 `hop INTEGER NOT NULL DEFAULT 0`, `wake INTEGER NOT NULL DEFAULT 1 CHECK (wake IN (0,1))` 추가. `bots`에 `CREATE UNIQUE INDEX bots_one_secretary ON bots(role) WHERE role = 'secretary' AND archived_at IS NULL`. 열은 설계 문서 1·4·5·6절과 8절 Inbox를 따른다(`STRICT`).
  - `pub enum BotRole { Secretary, Member }`, `pub enum BotAgent { Claude, Codex }`(둘 다 `as_str`/`FromStr`)
  - `pub struct Bot { id: i64, name: String, display_name: String, role: BotRole, agent: BotAgent, model: Option<String>, home: PathBuf, home_terminal: Option<i64>, home_session: Option<String>, env: Option<Vec<(String, String)>>, created_at: i64, archived_at: Option<i64> }`
  - `pub fn validate_name(name: &str) -> Result<(), StoreError>`
  - `pub fn create(tx, new: &NewBot<'_>, now: i64) -> Result<Bot, StoreError>`; `NewBot { name, display_name, role, agent, model, home, env }`
  - `pub fn get(tx, name: &str) -> Result<Option<Bot>, StoreError>`, `pub fn list(tx, include_archived: bool) -> Result<Vec<Bot>, StoreError>`, `pub fn secretary(tx) -> Result<Option<Bot>, StoreError>`
  - `pub fn update(tx, name: &str, patch: &BotPatch<'_>) -> Result<Bot, StoreError>`; `BotPatch { display_name, agent, model, env }` 모두 `Option`
  - `pub fn set_home_terminal(tx, name: &str, terminal: Option<i64>) -> Result<(), StoreError>`, `pub fn set_home_session(tx, name: &str, session: Option<&str>) -> Result<(), StoreError>`
  - `pub fn by_home_terminal(tx, terminal: i64) -> Result<Option<Bot>, StoreError>`
  - `pub fn archive(tx, name: &str, now: i64) -> Result<(), StoreError>`
  - 오류 코드(`StoreError::Orchestration { code, .. }`): `bot_name_invalid`, `bot_exists`, `bot_not_found`, `secretary_exists`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn rejects_unsafe_bot_names() {
    for name in ["", "../x", "a/b", "A", "x y", &"a".repeat(65)] {
        assert!(validate_name(name).is_err(), "{name}");
    }
    assert!(validate_name("secretary").is_ok());
    assert!(validate_name("web-2").is_ok());
}

#[test]
fn only_one_live_secretary() -> Result<(), StoreError> {
    let mut store = test_store()?;
    store.write(|tx| create(tx, &secretary("s1"), 1).map(drop))?;
    let second = store.write(|tx| create(tx, &secretary("s2"), 2).map(drop));
    assert_code(second, "secretary_exists");
    store.write(|tx| archive(tx, "s1", 3))?;
    store.write(|tx| create(tx, &secretary("s2"), 4).map(drop))?;
    Ok(())
}

#[test]
fn home_terminal_round_trips() -> Result<(), StoreError> {
    let mut store = test_store()?;
    store.write(|tx| create(tx, &member("web"), 1).map(drop))?;
    store.write(|tx| set_home_terminal(tx, "web", Some(7)))?;
    let bot = store.tx(|tx| by_home_terminal(tx, 7))?;
    assert_eq!(bot.map(|b| b.name), Some("web".into()));
    Ok(())
}

#[test]
fn migration_six_upgrades_v5_messages() -> Result<(), StoreError> {
    // Open a v5 database with one message, apply migrations, and read hop = 0, wake = 1.
}
```

`test_store()`는 임시 디렉터리의 `Store::open`, `secretary`/`member`는 `NewBot` 생성 도우미, `assert_code`는 오류 코드 비교 도우미다(테스트 모듈 안에 둔다).

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core bots::registry` → 컴파일 실패(`validate_name` 없음)
- [ ] **Step 3: 구현** — 이름 규칙은 `^[a-z0-9][a-z0-9-]{0,63}$`. `env`는 JSON 배열 `[[k,v],…]`로 저장한다. 유일성 위반은 `rusqlite` 제약 오류를 코드로 바꾼다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core bots::registry` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 봇 장부와 스키마 6 추가`

### Task 2: 티켓 장부와 깨울 대상 규칙

**Files:**
- Create: `crates/krill-core/src/bots/tickets.rs`
- Test: 같은 파일 `mod tests`

**Interfaces:**
- Consumes: Task 1 스키마, `registry::get`
- Produces:
  - `pub enum TicketStatus { Open, InProgress, Blocked, Done, Cancelled }`, `pub enum Priority { Low, Normal, High }`
  - `pub enum Party { Me, Bot(String) }` (`"me"` ↔ `Me`, 그 밖은 봇 이름; `FromStr`/`Display`)
  - `pub struct Ticket { id, title, body, status, assignee: Option<Party>, created_by: Party, due_at: Option<i64>, priority, blocked_reason: Option<String>, watchers: Vec<Party>, created_at, updated_at, closed_at: Option<i64> }`
  - `pub struct TicketEvent { id, ticket_id, at, actor: Party, kind: EventKind, body: Option<String>, from: Option<String>, to: Option<String> }`, `pub enum EventKind { Comment, Status, Assign, Watch, Edit }`
  - `pub fn create(tx, new: &NewTicket<'_>, actor: &Party, now) -> Result<Change, StoreError>`
  - `pub fn update(tx, id, patch: &TicketPatch<'_>, actor: &Party, now) -> Result<Change, StoreError>` (status·blocked_reason·title·body·due_at·priority)
  - `pub fn assign(tx, id, to: Option<&Party>, actor, now) -> Result<Change, StoreError>`, `watch`/`unwatch(tx, id, who: &Party, actor, now)`, `comment(tx, id, body: &str, actor, now) -> Result<Change, StoreError>`, `link_run(tx, id, run_id)`
  - `pub fn get(tx, id) -> Result<Option<Ticket>, StoreError>`, `list(tx, filter: &TicketFilter<'_>) -> Result<Vec<Ticket>, StoreError>`, `events(tx, id) -> Result<Vec<TicketEvent>, StoreError>`
  - `pub struct Change { ticket: Ticket, event: TicketEvent, wake: Vec<WakeTarget> }`, `pub struct WakeTarget { who: Party, reason: WakeReason }`, `pub enum WakeReason { Assigned, Comment, Mentioned, Blocked, Done, HandedToMe }`
  - `pub fn wake_targets(before: Option<&Ticket>, after: &Ticket, event: &TicketEvent) -> Vec<WakeTarget>` (순수 함수, `Change.wake`를 만든다)
  - 오류 코드: `ticket_not_found`, `ticket_forbidden`, `blocked_reason_required`, `ticket_invalid`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn watcher_cannot_change_status() { /* actor = 참조 봇, update status → ticket_forbidden */ }

#[test]
fn blocked_requires_reason() { /* status Blocked, reason None → blocked_reason_required */ }

#[test]
fn assignment_wakes_new_assignee_only() {
    // before: assignee web, watchers [qa]; after: assignee api
    assert_eq!(targets, vec![WakeTarget { who: bot("api"), reason: WakeReason::Assigned }]);
}

#[test]
fn comment_wakes_assignee_and_mentioned_watchers_not_author() {
    // assignee web, watchers [qa, docs], actor docs, body "@qa 확인 부탁"
    // → web(Comment), qa(Mentioned); docs는 작성자라 제외
}

#[test]
fn blocked_and_done_wake_watchers_and_me() {
    // watchers [qa, me]; status → Blocked: qa(Blocked), me(Blocked)
}

#[test]
fn handing_to_me_targets_me() { /* assign to Me → me(HandedToMe) */ }

#[test]
fn reopen_from_done_is_allowed() { /* Done → Open OK, closed_at 지움 */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core bots::tickets` → 컴파일 실패
- [ ] **Step 3: 구현** — 권한: 사용자(`Me`)는 모두 허용, 담당자는 상태·편집, 참조자와 그 밖의 봇은 댓글만(비서는 담당자 지정·참조자 변경도 허용). `@멘션`은 `@([a-z0-9-]+)` 중 참조자·담당자만 대상으로 한다. 작성자 자신은 깨우지 않는다. 모든 변경은 `ticket_events`에 한 행을 남기고 `updated_at`을 바꾼다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core bots::tickets` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 전역 티켓과 깨울 대상 규칙 추가`

### Task 3: 일정·Inbox 장부

**Files:**
- Create: `crates/krill-core/src/bots/agenda.rs`, `crates/krill-core/src/bots/inbox.rs`
- Test: 각 파일 `mod tests`

**Interfaces:**
- Consumes: Task 1 스키마, Task 2 `tickets`(마감 합치기)
- Produces:
  - `pub enum AgendaKind { Event, Deadline, Reminder }`
  - `pub struct AgendaItem { id: Option<i64>, title, kind, starts_at, ends_at: Option<i64>, all_day: bool, reminders: Vec<i64>, ticket_id: Option<i64>, note: Option<String>, created_by: Party, source: String }` (`id: None`은 티켓 마감에서 합친 항목)
  - `pub fn add(tx, new: &NewAgenda<'_>, now) -> Result<AgendaItem, StoreError>`, `update`, `remove(tx, id)`, `get(tx, id)`
  - `pub fn range(tx, from: i64, to: i64) -> Result<Vec<AgendaItem>, StoreError>` (티켓 `due_at`을 `Deadline`으로 합쳐 시작 시각 순)
  - `pub fn due_reminders(tx, through: i64) -> Result<Vec<(i64 /*reminder id*/, AgendaItem)>, StoreError>`, `pub fn mark_reminded(tx, reminder_id, now)`, `pub fn next_reminder_at(tx) -> Result<Option<i64>, StoreError>`
  - `pub enum InboxKind { Notify, TicketBlocked, TicketToMe, Reminder, JobFailed, JobDisabled, JobBlocked, HopRefused, EnvMissing }`
  - `pub struct InboxItem { id, kind, title, body, ticket_id, job_id, agenda_id, message_id, bot: Option<String>, created_at, done_at: Option<i64> }`
  - `pub fn push(tx, new: &NewInbox<'_>, now) -> Result<InboxItem, StoreError>`, `list(tx, include_done: bool)`, `get`, `done(tx, id, now)`
  - 오류 코드: `agenda_not_found`, `agenda_invalid`, `inbox_not_found`

- [ ] **Step 1: 실패하는 테스트 작성** — `range_merges_ticket_deadlines`(티켓 `due_at`이 범위 안이면 `Deadline`, `id: None`으로 나온다), `reminders_fire_once`(`due_reminders` → `mark_reminded` → 다시 조회하면 빈 목록), `next_reminder_is_earliest_unsent`, `inbox_done_hides_item`(`list(false)`에서 빠지고 `list(true)`에 남는다), `ends_before_start_is_invalid`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core bots::agenda bots::inbox` → 컴파일 실패
- [ ] **Step 3: 구현** — `agenda_reminders(id, agenda_id, at, sent_at)`. 상대 리마인더(`-15m`)는 CLI가 절대 시각으로 바꿔 보낸다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(core): krill 일정과 사용자 Inbox 장부 추가`

### Task 4: 스케줄 계산과 예약 작업 장부

**Files:**
- Create: `crates/krill-core/src/bots/schedule.rs`, `crates/krill-core/src/bots/jobs.rs`
- Modify: `crates/krill-core/Cargo.toml` (`jiff = "=x.y.z"`)
- Test: 각 파일 `mod tests`

**Interfaces:**
- Consumes: Task 1 스키마
- Produces:
  - `pub enum Schedule { Every(Duration), Cron(CronSpec), At(i64), In(Duration) }`, `pub fn parse(text: &str, now: i64) -> Result<Schedule, StoreError>` (`every 30m`, `every 2h`, 5필드 cron, ISO 8601 시각, `in 30m`; `In`은 파싱 때 `At(now + d)`로 바꾼다)
  - `pub fn next_after(schedule: &Schedule, after: i64, tz: &jiff::tz::TimeZone) -> Option<i64>` (1회성이 지났으면 `None`)
  - `pub fn grace(schedule: &Schedule, after: i64, tz) -> Duration` (주기의 절반, 최소 2분 최대 2시간, 1회성 2분)
  - `pub enum Due { NotYet(i64), Run { missed: u32 }, Skip { missed: u32 } }`, `pub fn due(schedule, next_run_at: i64, now: i64, catch_up: bool, tz) -> Due`
  - `pub struct Job { id, bot, name, schedule_text, prompt, cwd: Option<String>, enabled, next_run_at: Option<i64>, last_run_at, last_status: Option<RunStatus>, failure_streak: u32, catch_up: bool, notify: Notify, created_by: Party }`, `pub enum RunStatus { Ok, Failed, Skipped, Missed, Running }`, `pub enum Notify { Always, OnFailure, Never }`
  - `pub fn create(tx, new: &NewJob<'_>, now, tz) -> Result<Job, StoreError>`, `get`, `list(tx, bot: Option<&str>)`, `set_enabled(tx, id, bool)`, `remove(tx, id)`, `pause_all(tx)`
  - `pub fn claim_due(tx, now, tz) -> Result<Vec<Claim>, StoreError>`: 기한이 된 작업마다 `next_run_at`을 다음 회차로 **먼저** 저장하고 `job_runs`에 `running` 행을 만든다. `Claim { job: Job, run_id: i64, missed: u32 }`. 놓친 회차는 `job_runs`에 `missed` 행 하나로 기록한다(`summary`에 횟수).
  - `pub fn finish_run(tx, run_id, status: RunStatus, summary: Option<&str>, now) -> Result<Finish, StoreError>`, `Finish { failure_streak: u32, disabled: bool }` (3회면 `enabled = 0`)
  - `pub fn running(tx) -> Result<Vec<(i64 /*run*/, i64 /*job*/, Option<i64> /*terminal*/)>, StoreError>`, `set_run_terminal(tx, run_id, terminal)`
  - `pub fn next_due_at(tx) -> Result<Option<i64>, StoreError>`
  - 오류 코드: `schedule_invalid`, `job_not_found`, `job_forbidden`

- [ ] **Step 1: 실패하는 테스트 작성**

```rust
#[test]
fn parses_supported_forms() {
    for text in ["every 30m", "every 2h", "30 8 * * *", "2026-12-10T09:00:00+09:00", "in 30m"] {
        assert!(parse(text, NOW).is_ok(), "{text}");
    }
    assert!(parse("every 0m", NOW).is_err());
    assert!(parse("61 * * * *", NOW).is_err());
}

#[test]
fn missed_runs_merge_into_one() {
    // every 60m, next_run_at = t0, now = t0 + 6h, catch_up = true
    assert_eq!(due(&every_60m(), T0, T0 + 6 * HOUR, true, &utc()), Due::Run { missed: 5 });
    assert_eq!(due(&every_60m(), T0, T0 + 6 * HOUR, false, &utc()), Due::Skip { missed: 6 });
}

#[test]
fn within_grace_runs_without_missed() {
    assert_eq!(due(&every_60m(), T0, T0 + 20 * MIN, true, &utc()), Due::Run { missed: 0 });
}

#[test]
fn daily_time_survives_dst() {
    // "30 8 * * *" in America/New_York across 2026-03-08 and 2026-11-01:
    // next_after returns 08:30 local each day (13:30Z before, 12:30Z after spring forward).
    // Asia/Seoul: always 23:30Z previous day.
}

#[test]
fn claim_advances_before_run_and_is_single() -> Result<(), StoreError> {
    // claim_due twice at the same now → second returns empty.
}

#[test]
fn third_failure_disables_job() -> Result<(), StoreError> { /* finish_run Failed x3 → disabled */ }
```

- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core bots::schedule bots::jobs` → 컴파일 실패
- [ ] **Step 3: 구현** — cron은 직접 파싱한다(분·시·일·월·요일, `*`, 목록 `,`, 범위 `-`, 간격 `/`; 일과 요일이 둘 다 지정되면 OR). 다음 시각은 사용자 시간대의 벽시계로 1분씩이 아니라 필드 단위로 올려 찾고, `jiff`로 UTC로 바꾼다. 없는 현지 시각(봄 전환)은 그 뒤 첫 유효 시각, 두 번 있는 시각(가을)은 앞쪽을 쓴다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `cargo deny check` 통과.
- [ ] **Step 5: 커밋** — `feat(core): 예약 작업 스케줄 계산과 장부 추가`

### Task 5: 봇 주소·홉·깨우지 않는 메모

**Files:**
- Modify: `crates/krill-core/src/orch/messages.rs` (Address, NewMessage, 새 함수)
- Create: `crates/krill-core/src/bots/hop.rs`
- Test: `messages.rs` `mod tests`, `hop.rs` `mod tests`

**Interfaces:**
- Consumes: Task 1 `registry::get`, `bots.home_terminal`
- Produces:
  - `Address::Bot(String)` 추가. `Address`는 `Copy`를 잃고 `Clone`만 남는다(호출부를 `.clone()`/참조로 고친다). 표기 `bot:<name>`. `resolve`는 `bots.home_terminal`을 돌려주고, 없으면 `Ok((None, None))`이다.
  - `NewMessage`에 `hop: u32`, `wake: bool` 필드 추가.
  - `pub fn insert_pending(tx, message: &NewMessage<'_>, now) -> Result<i64, StoreError>`: 받는 봇의 Home Chat이 없어도 저장한다(`recipient_terminal_id`를 `NULL` 허용으로 바꾸지 않고 `0`으로 저장한 뒤 Home Chat이 뜨면 `rebind_bot_mail`로 옮긴다).
  - `pub fn rebind_bot_mail(tx, bot: &str, terminal: i64) -> Result<u64, StoreError>`
  - `pub fn quiet_notes(tx, terminal: i64) -> Result<Vec<Message>, StoreError>`, `pub fn mark_read(tx, sequences: &[i64]) -> Result<(), StoreError>`
  - `pointer_state`는 `wake = 0` 메시지를 세지 않는다.
  - `hop.rs`: `pub const HOP_LIMIT: u32 = 4;` `pub fn next_hop(tx, sender_terminal: Option<i64>) -> Result<u32, StoreError>` (사람·CLI 직접 호출은 0, 봇 터미널이면 그 터미널에 마지막으로 전달된 메시지의 `hop + 1`), `pub fn admit(hop: u32) -> bool`
- [ ] **Step 1: 실패하는 테스트 작성** — `bot_address_round_trips`(`"bot:web".parse()` ↔ Display), `mail_to_bot_without_home_is_kept_and_rebound`(insert_pending → rebind → `check`로 읽힘), `quiet_notes_do_not_raise_pointer`(`wake=false`만 있으면 `pointer_state.unread == 0`), `hop_increments_from_last_delivered`(봇 터미널에 hop 2 메시지 전달 기록 후 `next_hop == 3`), `human_hop_is_zero`, `admit_rejects_over_limit`(`admit(5) == false`, `admit(4) == true`).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core orch::messages bots::hop` → 컴파일 실패
- [ ] **Step 3: 구현** — 기존 orchestration 호출부(`krill-daemon/src/server/methods/orch/*`)가 새 필드에 `hop: 0, wake: true`를 넘기도록 고친다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core && cargo test -p krill-daemon` → PASS
- [ ] **Step 5: 커밋** — `feat(core): 봇 주소와 메시지 홉 기록 추가`

### Task 6: 프로토콜 메서드·페이로드·이벤트

**Files:**
- Create: `crates/krill-protocol/src/bots.rs`
- Modify: `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/api.rs` (`Event`에 variant 추가), `crates/krill-protocol/src/errors.rs`(새 코드 상수)
- Test: `crates/krill-protocol/src/bots.rs` `mod tests`

**Interfaces:**
- Produces (메서드 상수, 모두 `"bots."` 접두사):
  - 봇: `BOT_CREATE`, `BOT_LIST`, `BOT_SHOW`, `BOT_SET`, `BOT_ARCHIVE`, `BOT_OPEN`, `BOT_SEND`
  - 티켓: `TICKET_CREATE`, `TICKET_LIST`, `TICKET_SHOW`, `TICKET_UPDATE`, `TICKET_ASSIGN`, `TICKET_WATCH`, `TICKET_UNWATCH`, `TICKET_COMMENT`, `TICKET_LINK_RUN`
  - 일정: `AGENDA_ADD`, `AGENDA_LIST`, `AGENDA_SHOW`, `AGENDA_UPDATE`, `AGENDA_RM`
  - 작업: `JOB_CREATE`, `JOB_LIST`, `JOB_SHOW`, `JOB_PAUSE`, `JOB_RESUME`, `JOB_RUN`, `JOB_RM`, `JOB_RUNS`, `JOB_PAUSE_ALL`
  - Inbox·알림: `INBOX_LIST`, `INBOX_SHOW`, `INBOX_DONE`, `INBOX_RESEND`, `NOTIFY`
  - 모든 변경 요청은 기존 `orch::RequestKey`(caller 터미널 0 = 사람)를 첫 필드 `key`로 받는다. 응답 마지막 필드는 기존 관례대로 `next: Option<String>`.
  - `api::Event`에 `Ticket { id: i64 }`, `Inbox { id: i64 }`, `Job { id: i64, run: i64, status: String }`, `Bot { name: String }` 추가.
  - 오류 코드 상수: Task 1–5의 코드 문자열을 `errors.rs`에 모은다.
- [ ] **Step 1: 실패하는 테스트 작성** — `payloads_round_trip_json`(각 요청 구조체 하나씩 `serde_json` 왕복), `event_variants_serialize_with_kind_tag`(기존 `Event` 직렬화 형식과 같은 태그 규칙).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol bots` → 컴파일 실패
- [ ] **Step 3: 구현** — 필드는 Task 1–4의 core 타입과 같은 이름을 쓰되 와이어에서는 enum을 소문자 문자열로 직렬화한다(`in_progress`, `on_failure` 등).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(protocol): 봇·티켓·일정·작업 RPC 추가`

### Task 7: 봇 홈 파일과 봇 RPC

**Files:**
- Create: `crates/krill-daemon/src/bots.rs`, `crates/krill-daemon/src/bots/home.rs`, `crates/krill-daemon/src/server/methods/bots.rs`
- Create: `assets/bots/secretary-SOUL.md`, `assets/bots/member-SOUL.md`, `assets/bots/rules.md`, `assets/bots/secretary-rules.md`
- Modify: `crates/krill-daemon/src/server/methods.rs` (`call`에 `krill_protocol::bots::*` 분기), `crates/krill-daemon/src/lib.rs`
- Test: `crates/krill-daemon/src/bots/home.rs` `mod tests`, `crates/krill-daemon/tests/bots.rs`(새 통합 테스트, 기존 `tests/` 픽스처 사용)

**Interfaces:**
- Consumes: Task 1 `registry`, Task 6 페이로드
- Produces:
  - `pub(crate) fn bots_root() -> io::Result<PathBuf>` (`KRILL_BOTS_DIR` 또는 `~/krill/bots`)
  - `pub(crate) fn ensure_home(bot: &Bot) -> io::Result<()>`: 없으면 `SOUL.md`(역할별 asset 복사), 빈 `MEMORY.md`, `skills/`를 만든다. `USER.md`는 만들지 않는다(사용자 정보는 [위키 설계](../specs/2026-12-09-krill-wiki-design.md)의 `pages/profile.md`가 맡는다). 있는 파일은 건드리지 않는다.
  - `pub(crate) fn write_instructions(bot: &Bot) -> io::Result<()>`: `CLAUDE.md`와 `AGENTS.md`를 같은 내용으로 다시 쓴다. 순서: 첫 줄 `<!-- krill이 만든 파일입니다. 고치지 마세요. SOUL.md를 고치세요. -->` → 신원(이름·역할) → `SOUL.md` 본문 → `rules.md`(티켓·Inbox·홉 규칙과 `krill ticket …` 명령 요약) → 비서면 `secretary-rules.md`.
  - RPC: `BOT_CREATE`(비서를 만들면 Task 12의 기본 작업도 만든다 — Task 12가 그 함수를 채운다), `BOT_LIST`, `BOT_SHOW`, `BOT_SET`, `BOT_ARCHIVE`, `BOT_OPEN`(Task 8의 `ensure_home_chat` 호출 결과 터미널 id 반환)
- [ ] **Step 1: 실패하는 테스트 작성** — `ensure_home_creates_files_once`(두 번 불러도 사용자가 고친 `SOUL.md`가 남음), `instructions_include_soul_and_role_rules`(비서는 secretary-rules 절 포함, 일반 봇은 미포함), `bot_create_list_show_over_rpc`(통합: 데몬 픽스처에서 생성 → 목록 → 상세).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon bots` → 실패
- [ ] **Step 3: 구현** — asset은 `include_str!`로 넣는다. `rules.md`·`secretary-rules.md` 문안은 설계 문서 3·4·7절의 규칙을 영어 명령형으로 옮긴다(에이전트가 읽는 문서).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 봇 홈 파일과 봇 RPC 추가`

### Task 8: 데몬 런처와 Home Chat 전달

**Files:**
- Create: `crates/krill-daemon/src/bots/launcher.rs`, `crates/krill-daemon/src/bots/home_chat.rs`
- Modify: `crates/krill-daemon/src/orch.rs` (`Mailbox`에 `compose`), `crates/krill-daemon/src/orch/scheduler.rs` (`attempt`가 `compose` 결과를 쓰기), `crates/krill-daemon/src/server/methods/orch.rs` (`DatabaseMailbox::compose`)
- Modify: `crates/krill/src/commands/agent.rs` (`Launch`에 `--label <L>`, `--resume <SESSION>`, `--json` 결과는 기존 `show_result`)
- Test: `crates/krill-daemon/src/bots/launcher.rs` `mod tests`, `crates/krill-daemon/tests/bots.rs`, `crates/krill/tests/cli.rs`

**Interfaces:**
- Consumes: Task 1 `registry`, Task 5 `Address::Bot`·`insert_pending`·`rebind_bot_mail`·`quiet_notes`·`next_hop`
- Produces:
  - CLI: `krill agent launch --agent claude --cwd <home> --label bot:web --resume <id> --prompt-file <f>`. Claude는 `--resume <id>`를 에이전트 인자 앞에 붙이고, Codex는 실행 파일 바로 뒤에 `resume <id>`를 넣는다(구현 때 `codex resume --help`로 위치를 확인하고 테스트에 고정).
  - `pub(crate) struct LaunchSpec { agent: BotAgent, cwd: PathBuf, label: String, resume: Option<String>, prompt: Option<String>, model: Option<String>, extra_env: Vec<(String, String)> }`
  - `pub(crate) fn launch(spec: &LaunchSpec, env: &[(String, String)]) -> Result<i64 /*terminal*/, LaunchError>`: `current_exe()`와 같은 디렉터리의 `krill`(Windows는 `krill.exe`)을 `env_clear()` 후 `env`+`extra_env`로 실행하고 `--json` 결과의 `id`를 읽는다. 프롬프트는 임시 파일로 넘기고 끝나면 지운다. 제한 시간 30초.
  - `pub(crate) enum LaunchError { EnvMissing, Spawn(io::Error), Failed(String) }`
  - `pub(crate) fn ensure_home_chat(server: &Server, bot: &str) -> Result<i64, RpcError>`: Home Chat 터미널이 살아 있으면 그 id, 아니면 `ensure_home`·`write_instructions`(Task 7)로 생성 파일을 새로 쓴 뒤 `home_session`으로 이어 띄우고(`--resume`), 이어가기에 실패하면 새로 띄운다. 띄운 뒤 `set_home_terminal`·`rebind_bot_mail`을 하고 `Event::Bot`을 낸다. 봇마다 `Mutex`로 한 번에 하나만 띄운다(single-flight).
  - `pub(crate) fn persist_session(server: &Server, terminal: TermId)`: 런타임의 `TermInfo.session.session_id`가 봇 Home Chat이면 `set_home_session`. `ensure_home_chat`과 전달 직전에 부른다.
  - `Mailbox::compose(&self, terminal: TermId, through: u64) -> io::Result<Option<String>>`: 터미널이 봇 Home Chat이면 `Some(본문)`. 본문 = (깨우지 않는 메모가 있으면) `"[since last time]\n" + 메모들` + 각 미읽음 메시지의 `"[from <sender> · ticket #<id>]\n<body>"`(티켓 없으면 `[from <sender>]`). 붙인 메모는 `mark_read`. 아니면 `None` → 기존 `pointer_text`.
  - `RPC BOT_SEND { key, bot, body }`: `next_hop`으로 홉을 정하고 한도를 넘으면 Inbox `HopRefused`. 아니면 `insert_pending` → `ensure_home_chat` → `WakeEngine::notify`. 보낸 이가 일반 봇이고 받는 이가 비서가 아니면 `bot_send_forbidden`(4번 문서 전까지).
- [ ] **Step 1: 실패하는 테스트 작성**
  - `launch_requires_env_snapshot`: `env`가 비면 `LaunchError::EnvMissing`
  - `compose_prefixes_quiet_notes_and_sender_lines`: 메모 1개 + 메시지 2개 → 기대 문자열 정확 비교
  - `concurrent_messages_relaunch_once`(통합): 가짜 `krill` 스크립트(`KRILL_TEST_LAUNCHER`로 바꿀 수 있게 `launcher`가 경로를 받음)가 호출 횟수를 파일에 남기고, `BOT_SEND` 두 개를 동시에 보내면 호출이 1회
  - `member_cannot_message_member`: `bot_send_forbidden`
  - `hop_over_limit_goes_to_inbox`
  - CLI: `agent_launch_resume_places_flag`(Claude argv에 `--resume X`, Codex argv에 `resume X`)
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon bots && cargo test -p krill --test cli agent_launch_resume` → 실패
- [ ] **Step 3: 구현** — `scheduler.rs`의 `attempt`에서 `pointer_text` 대신 `compose`가 `Some`이면 그 텍스트를 브래킷 붙여넣기(`\x1b[200~…\x1b[201~`)로 쓰고, 기존과 같이 500 ms 뒤 `\r`을 보낸다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 봇 Home Chat 전달과 데몬 런처 추가`

### Task 9: 티켓 RPC와 깨우기 팬아웃

**Files:**
- Create: `crates/krill-daemon/src/server/methods/bots/tickets.rs`
- Modify: `crates/krill-daemon/src/server/methods/bots.rs`
- Test: `crates/krill-daemon/tests/bots.rs`

**Interfaces:**
- Consumes: Task 2 `Change.wake`, Task 3 `inbox::push`, Task 5 `next_hop`/`admit`, Task 8 `ensure_home_chat`·`WakeEngine::notify`
- Produces:
  - `pub(crate) fn actor_of(server: &Server, caller: TermId) -> Result<Party, RpcError>`: 0이면 `Me`, 봇 Home Chat이면 그 봇, `KRILL_JOB_ID` 세션이면 그 작업의 봇(`job_runs.terminal`로 찾음), 그 밖의 터미널은 `Me`
  - 티켓 RPC 9개. 변경 뒤 `Change.wake`마다: `Party::Bot`이면 홉 검사 후 메시지(`kind: "ticket"`, `payload: {"ticket": id, "reason": …}`) 저장과 깨우기, 한도 초과면 Inbox `HopRefused`. `Party::Me`면 Inbox(`TicketBlocked`/`TicketToMe`). 참조 봇의 비깨움 변경은 `wake=false` 메모로 저장. 끝에 `Event::Ticket`.
- [ ] **Step 1: 실패하는 테스트 작성** — `assigning_ticket_wakes_assignee_home_chat`(가짜 런처, 담당자 Home Chat 입력에 `[from me · ticket #1]`), `blocked_ticket_for_me_creates_inbox`, `watcher_gets_quiet_note_for_plain_edit`, `bot_comment_chain_stops_at_hop_limit`(봇 A·B가 번갈아 댓글 → 5번째 깨우기가 Inbox로), `ticket_event_emitted`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test bots ticket` → 실패
- [ ] **Step 3: 구현** — 깨우기와 Inbox 쓰기는 티켓 변경과 같은 `store.write` 트랜잭션 안에서 저장하고, 트랜잭션이 끝난 뒤 `notify`·이벤트를 보낸다(기존 orchestration과 같은 순서).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 티켓 RPC와 담당자·참조자 깨우기 추가`

### Task 10: 데몬 시계, 일정·Inbox·notify RPC

**Files:**
- Create: `crates/krill-daemon/src/bots/clock.rs`, `crates/krill-daemon/src/server/methods/bots/agenda.rs`, `crates/krill-daemon/src/server/methods/bots/inbox.rs`
- Modify: `crates/krill-daemon/src/server.rs` (`Server`에 `clock: Clock`), `crates/krill-daemon/src/server/methods/bots.rs`
- Test: `crates/krill-daemon/src/bots/clock.rs` `mod tests`, `crates/krill-daemon/tests/bots.rs`

**Interfaces:**
- Consumes: Task 3 `next_reminder_at`·`due_reminders`·`mark_reminded`·`inbox::push`, Task 4 `next_due_at`
- Produces:
  - `pub(crate) struct Clock`: `new(store, on_due: Arc<dyn Fn(i64) + Send + Sync>)`, `pub(crate) fn rearm(&self)`, `pub(crate) fn shutdown(&self)`. 스레드는 다음 기한(`min(next_reminder_at, next_due_at)`)이 있을 때만 존재하고, `min(기한 - now, 15분)`만큼 `WakeReader::wait_timeout`으로 잔 뒤 벽시계(`SystemTime`)로 다시 비교한다. 기한이 없으면 스레드를 끝낸다. 데몬 시작 때 한 번 `rearm`.
  - `pub(crate) fn sleep_for(next_due: Option<i64>, now: i64) -> Option<Duration>` (순수, 테스트 대상)
  - 일정 RPC 5개(변경 뒤 `rearm`), Inbox RPC 4개(`INBOX_RESEND`는 `HopRefused` 항목의 원 메시지를 홉 0으로 다시 보내고 항목을 `done`), `NOTIFY`(호출자가 비서 Home Chat 또는 작업 세션이 아니면 `notify_forbidden`; Inbox `Notify` 항목 + `Event::Inbox`)
  - 리마인더 처리: 기한이 된 리마인더마다 Inbox `Reminder` + `Event::Inbox`, `mark_reminded`
- [ ] **Step 1: 실패하는 테스트 작성** — `sleep_is_capped_at_fifteen_minutes`(`sleep_for(Some(now + 3h), now) == Some(15m)`), `no_due_means_no_thread`(`sleep_for(None, _) == None`), `reminder_creates_inbox_once`(통합: 1초 뒤 리마인더 → 2초 안에 Inbox 1개, 더 기다려도 1개), `member_notify_is_forbidden`, `resend_restarts_hop_at_zero`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon clock && cargo test -p krill-daemon --test bots agenda inbox notify` → 실패
- [ ] **Step 3: 구현** — `on_due`는 Task 11의 작업 실행기도 호출한다(Task 11이 콜백 내용을 채운다). 기존 `crate::platform::WakeReader`를 재사용한다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 데몬 시계와 일정·Inbox·notify RPC 추가`

### Task 11: 예약 작업 실행기

**Files:**
- Create: `crates/krill-daemon/src/bots/jobs.rs`, `crates/krill-daemon/src/server/methods/bots/jobs.rs`
- Modify: `crates/krill-daemon/src/bots/clock.rs` (`on_due`에서 `jobs::run_due` 호출), `crates/krill-daemon/src/server.rs`(시작 때 `jobs::recover`)
- Test: `crates/krill-daemon/src/bots/jobs.rs` `mod tests`, `crates/krill-daemon/tests/bots.rs`

**Interfaces:**
- Consumes: Task 4 `claim_due`·`finish_run`·`running`·`set_run_terminal`, Task 8 `launcher::launch`, Task 10 `Clock`
- Produces:
  - `pub(crate) const JOB_PREAMBLE: &str = "This is a scheduled krill job. When you finish, write a one-paragraph summary as your final message and stop. If there is nothing worth reporting, reply with exactly [SILENT].\n\n";`
  - `pub(crate) fn run_due(server: &Server, now: i64)`: `claim_due` → 동시 실행 상한(`config.toml [jobs] max_parallel`, 기본 2)을 넘는 claim은 다음 빈자리 대기열에 둔다 → 이전 실행이 아직 `running`이면 `Skipped`로 끝낸다 → `launch`(label `job:<bot>:<name>`, `extra_env: [("KRILL_JOB_ID", id)]`, cwd = 작업 `cwd`를 worktree 선택자로 풀거나 봇 홈) → `set_run_terminal`.
  - `pub(crate) struct Watch`: 실행 중인 작업 터미널의 상태 이벤트를 구독한다. 실행 중인 작업이 있을 때만 구독한다. done/idle이 된 뒤 30초면 SIGTERM, blocked면 Inbox `JobBlocked`(끄지 않음), 30분 동안 출력·상태 변화가 없으면 SIGTERM 후 `Failed`.
  - 종료 처리: transcript의 마지막 assistant 메시지(`krill_core::transcript`)를 요약으로 저장. `[SILENT]`이면 기록만. 아니면 봇 Home Chat에 `wake=false` 메모, `notify` 설정에 따라 Inbox(`JobFailed`/`Notify`). `Finish.disabled`면 Inbox `JobDisabled`. `LaunchError::EnvMissing`이면 Inbox `EnvMissing` + `Failed`. 끝에 `Event::Job`.
  - `pub(crate) fn recover(server: &Server)`: 시작 때 `running` 행 중 터미널이 없거나 끝난 것을 `Failed`("daemon restarted")로 닫는다.
  - 작업 RPC 9개. `JOB_CREATE`는 호출 세션에 `KRILL_JOB_ID`가 있으면 `job_forbidden`(재귀 방지), 일반 봇은 자기 작업만, 비서와 사람은 모든 봇. 변경 뒤 `clock.rearm()`.
- [ ] **Step 1: 실패하는 테스트 작성**
  - `wake_after_sleep_runs_once`: `next_run_at`을 6시간 전으로 둔 `every 60m` 작업 → `run_due` 한 번 → 런처 호출 1회, `job_runs`에 `missed`(5) 1행 + `running` 1행
  - `previous_run_still_running_is_skipped`
  - `parallel_limit_queues_extra_runs`(상한 1, 기한 작업 2개 → 런처 1회, 첫 실행이 끝나면 두 번째 실행)
  - `silent_result_is_not_posted`
  - `restart_closes_orphaned_runs`
  - `job_session_cannot_create_jobs`
  - `done_status_terminates_after_grace`(가짜 상태 보고 done → 30초 유예는 테스트용 주입값 1초로)
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon jobs && cargo test -p krill-daemon --test bots job` → 실패
- [ ] **Step 3: 구현** — 유예·무활동 시간은 `JobTimings { grace, inactivity }`로 받아 테스트에서 줄인다(배포 기본값은 Global Constraints).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 예약 작업 실행기 추가`

### Task 12: 비서 Look around와 브리핑

**Files:**
- Create: `crates/krill-daemon/src/bots/look_around.rs`
- Modify: `crates/krill-daemon/src/bots/jobs.rs`(실행 전 훅), `crates/krill-daemon/src/server/methods/bots.rs`(`BOT_CREATE`가 비서면 기본 작업 생성)
- Test: `crates/krill-daemon/src/bots/look_around.rs` `mod tests`, `crates/krill-daemon/tests/bots.rs`

**Interfaces:**
- Consumes: Task 2 `tickets::list`, Task 3 `agenda::range`, Task 4 `jobs`, Task 11 `run_due`
- Produces:
  - `pub(crate) fn default_jobs(secretary: &str) -> [NewJob<'static>; 2]`: `look-around`(`every 60m`, prompt `"Read look-around.md in your home folder and act on it."`, notify `on_failure`), `briefing`(`30 8 * * *`, prompt `"Read look-around.md in your home folder and write today's briefing for the user with krill notify."`, notify `never`)
  - `pub(crate) struct Material { unassigned: Vec<Ticket>, stale: Vec<Ticket>, blocked: Vec<Ticket>, agenda: Vec<AgendaItem>, bots: Vec<BotState>, job_results: Vec<JobRunSummary>, changed: Vec<Ticket> }`
  - `pub(crate) fn gather(tx, since: i64, now: i64, tz) -> Result<Material, StoreError>` (stale = `in_progress`이고 `updated_at < now - 24h`, agenda = 오늘과 내일, changed = `since` 이후)
  - `pub(crate) fn render(material: &Material) -> String` (Markdown, 절 제목 고정: `## Unassigned tickets`, `## Stalled tickets`, `## Blocked tickets`, `## Agenda`, `## Bots`, `## Job results`, `## Changed tickets`)
  - `pub(crate) fn digest(material: &Material) -> [u8; 32]` (`changed`와 시각 의존 값을 뺀 정렬된 id·상태로 sha256)
  - `pub(crate) fn should_skip(kind: LookKind, digest, last_digest: Option<[u8;32]>, next_agenda_at: Option<i64>, now, quiet: QuietHours, tz) -> bool` (`look-around`만: 조용한 시간이거나, digest가 같고 2시간 안 일정이 없으면 건너뜀. `briefing`은 항상 false)
  - 마지막 digest는 DB가 아니라 비서 홈의 `.look-around.digest` 파일에 둔다(내 판단: 스키마를 늘리지 않음).
- [ ] **Step 1: 실패하는 테스트 작성** — `gather_classifies_tickets`, `render_has_fixed_sections`, `same_digest_without_agenda_skips`, `upcoming_agenda_prevents_skip`, `quiet_hours_skip_look_around_not_briefing`, `creating_secretary_adds_two_jobs`(통합).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon look_around && cargo test -p krill-daemon --test bots secretary` → 실패
- [ ] **Step 3: 구현** — 비서 작업이 claim되면 `launch` 전에 `gather` → `should_skip`이면 `Skipped`로 끝낸다. 아니면 `look-around.md`와 digest 파일을 쓰고 띄운다. 조용한 시간은 `config.toml [user] quiet_hours = "23:00-07:00"`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(daemon): 비서 Look around와 브리핑 추가`

### Task 13: `krill bot` 명령과 환경 스냅샷

**Files:**
- Create: `crates/krill/src/commands/bot.rs`
- Modify: `crates/krill/src/commands.rs` (`Command::Bot`), `crates/krill/src/commands/run.rs` (`environment()`를 `pub(super)`로)
- Test: `crates/krill/tests/cli.rs`

**Interfaces:**
- Consumes: Task 6 페이로드, Task 7·8 RPC
- Produces:
  - `krill bot create <name> [--agent claude|codex] [--role member|secretary] [--display-name] [--model] [--soul-file <path>]` → 생성 때 `environment()` 스냅샷을 `env`로 보낸다. `--soul-file`이 있으면 `SOUL.md`를 그 내용으로 바꾼다(데몬이 아니라 CLI가 홈 경로에 쓴다 — `BOT_SHOW`의 `home`을 씀).
  - `krill bot list`, `show <name>`, `set <name> [--display-name] [--agent] [--model] [--refresh-env]`, `archive <name>`, `open <name>`(스냅샷도 새로 보냄, 터미널 id 출력), `send <name> <text>`
  - 비서가 없을 때 `bot list` 끝에 `Next: krill bot create secretary --role secretary`
- [ ] **Step 1: 실패하는 테스트 작성** — `bot_create_sends_env_snapshot`(데몬 픽스처에서 `BOT_SHOW` 결과 `env`에 `PATH` 포함), `bot_list_suggests_secretary`, `soul_file_replaces_soul`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli bot_` → 실패
- [ ] **Step 3: 구현** — 기존 orchestration 명령의 `--json`·`Next:` 출력 관례를 따른다.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(cli): krill bot 명령 추가`

### Task 14: `ticket`·`agenda`·`job`·`inbox`·`notify` 명령

**Files:**
- Create: `crates/krill/src/commands/ticket.rs`, `agenda.rs`, `job.rs`, `inbox.rs`, `notify.rs` (모두 `crates/krill/src/commands/` 아래)
- Modify: `crates/krill/src/commands.rs`
- Test: `crates/krill/tests/cli.rs`

**Interfaces:**
- Consumes: Task 6 페이로드, Task 9–11 RPC
- Produces: 설계 문서 4·5·6절과 8절의 명령 표면 그대로. 공통:
  - 호출자 터미널은 `KRILL_TERMINAL_ID`(없으면 0 = 사람). 변경 명령은 `--request-id`를 자동 생성하고 연결 오류 때 같은 id로 한 번 재시도(기존 orchestration 관례).
  - 시각 인자(`--at`, `--due`, `--end`, `--remind`)는 ISO 8601, `today 15:00`, `tomorrow 9am`, 상대값 `-15m`(리마인더만, `--at` 기준)을 받아 사용자 시간대로 해석한다. 파서는 `crates/krill/src/commands/when.rs`에 `pub(super) fn parse_when(text: &str, now: jiff::Zoned) -> Result<i64, Error>`로 둔다(`jiff`를 `krill`에도 추가).
  - `krill ticket list` 기본은 닫히지 않은 티켓, `--mine`은 담당자 `me`.
- [ ] **Step 1: 실패하는 테스트 작성** — `parse_when_forms`(고정 `now`로 네 형식), `ticket_create_assign_comment_flow`(CLI로 만들고 담당 지정·댓글 → `ticket show --json`의 이벤트 3개), `agenda_today_lists_ticket_deadline`, `job_create_from_job_session_fails`(`KRILL_JOB_ID` 설정 → `job_forbidden`), `inbox_done_hides`, `notify_from_shell_is_forbidden`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli ticket_ agenda_ job_ inbox_ notify_ && cargo test -p krill when` → 실패
- [ ] **Step 3: 구현** — 사람이 읽는 출력은 한국어, `--json`은 RPC 결과 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(cli): 티켓·일정·예약 작업·Inbox 명령 추가`

### Task 15: 에이전트 안내, 문서, 실제 스모크

**Files:**
- Create: `skills/krill-bots/SKILL.md`, `docs/krill/bots.md`
- Modify: `crates/krill/src/commands/skills.rs`(번들 목록에 `krill-bots`), `docs/superpowers/plans/2026-12-09-krill-gui-4-push.md`(게이트웨이 `kind`에 `"inbox"`와 `item` 필드를 더해야 한다는 메모 한 줄, 이 계획의 Task 10 `Event::Inbox` 링크)
- Test: 기존 `skills` 테스트(번들 목록), 아래 스모크

- [ ] **Step 1: 실패하는 테스트 작성** — `skills_list_includes_krill_bots`
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli skills_list` → FAIL
- [ ] **Step 3: 구현** — `SKILL.md`는 봇이 쓰는 명령(티켓·일정·작업·notify)과 규칙(참조자는 상태를 바꾸지 않음, 홉, `[SILENT]`)을 영어로. `docs/krill/bots.md`는 사용자용 한국어 안내(비서 만들기, 티켓, 일정, 예약 작업, Inbox, 환경 스냅샷 새로 고침).
- [ ] **Step 4: 통과와 실제 스모크** — `scripts/check-rust.sh` 통과. 그리고 실제 데몬에서:
  1. `krill bot create secretary --role secretary` → `krill job list`에 `look-around`, `briefing`
  2. `krill bot create web` → `krill ticket create --title "스모크" --assignee web` → web Home Chat 터미널이 뜨고 입력에 `[from me · ticket #1]`
  3. `krill agenda add --title 테스트 --at "+2m" --remind -1m` → 1분 뒤 `krill inbox list`에 리마인더
  4. `krill job create --bot web --schedule "in 1m" --prompt "Say hello."` → 1분 뒤 터미널이 떴다가 done 뒤 30초 안에 내려가고 `krill job runs`에 `ok`
  5. 아무 작업·일정이 없을 때 `scripts/measure-memory.sh`의 데몬 footprint가 이 계획 전 빌드와 비교해 1 MB 이내
- [ ] **Step 5: 커밋** — `docs(bots): 봇 안내 스킬과 사용 문서 추가`
