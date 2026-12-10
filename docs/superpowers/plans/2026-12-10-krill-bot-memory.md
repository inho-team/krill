# krill 봇 장기 메모리 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 봇별 `MEMORY.md`(업무 선호도·업무 프로세스·작업 기록)의 쓰기·승인·자동 기록·세션 주입과 `krill bot recall` 과거 대화 검색을 만든다.

**Architecture:** `MEMORY.md` 해석·편집은 krill-core의 순수 함수(`bots::memory`)로 두고, 데몬이 파일 입출력·DB(마이그레이션 9)·Inbox·승인 차단을 맡는다. recall은 상주 색인 없이 요청 때 `bot_sessions`의 transcript를 기존 `transcript::Reader`로 차례로 읽는다. CLI는 `krill bot memory …`와 `krill bot recall`로 RPC만 부른다.

**Tech Stack:** Rust 1.96.1, rusqlite(기존), serde, clap(기존). 새 외부 의존성 없음.

**Spec:** [docs/superpowers/specs/2026-12-10-krill-bot-memory-design.md](../specs/2026-12-10-krill-bot-memory-design.md) — 구현자는 계획과 함께 반드시 읽는다. 절 번호(1~9절)는 이 문서를 가리킨다.

## Global Constraints

- 저장소 `CLAUDE.md` 규칙: 배포 코드에서 `unwrap`·`expect`·`panic!`·`println!`·인덱스 접근 금지, `#[allow]` 금지(`#[expect(…, reason)]`만), 함수 80줄·인자 6개·인지 복잡도 15 이하, `mod.rs` 금지, 주석·문서 주석은 영어, 사용자에게 보이는 오류·CLI 문구는 한국어.
- 아키텍처 계층: core는 protocol만, daemon은 core·protocol, CLI(`crates/krill`)는 client·protocol만 쓴다.
- 절 제목은 정확히 `# 업무 선호도`, `# 업무 프로세스`, `# 작업 기록`.
- 선호도+프로세스 합계 상한 2,200 Unicode 스칼라. 작업 기록은 `MEMORY.md`에 최근 30줄, 한 줄 300 스칼라. 보관 파일 `memory/log-YYYY-MM.md`. 대기 큐 봇당 500줄.
- 작업 기록 줄 시각 `YYYY-MM-DD HH:MM`, 데몬 로컬 시간대.
- recall: 세션 200개 또는 원문 256 MB 중 먼저 닿는 쪽까지, 결과 기본 10개·최대 50개, 발췌 앞뒤 300자, 대소문자 무시 부분 문자열·여러 단어는 모두 포함.
- 승인(`bot.memory_decide`)은 위키와 같은 `approval_connection`(데스크톱 로컬 연결·페어링 기기)만.
- 커밋 메시지 `영역(범위): 한국어 요약` + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. 각 태스크 끝에 `scripts/check-rust.sh` 통과 후 커밋.
- 사용자 승인 전까지 구현을 시작하지 않는다(메인 세션 지시). 이 계획은 승인 대상이다.

## Review Focus

1. **사용자가 손으로 고친 `MEMORY.md`:** 빈 줄·문단·하위 줄·첫 제목 앞 글이 어떤 쓰기 뒤에도 바이트 그대로 남아야 한다 → Task 1 `edits_preserve_foreign_lines`.
2. **월 경계 회전:** 12월 31일 줄과 1월 1일 줄이 함께 밀려나면 각자 자기 달 보관 파일로 가야 한다 → Task 1 `rotation_splits_by_line_month`.
3. **승인 사이 파일 변경:** 제안 뒤 사용자가 대상 줄을 손으로 고친 경우 `--replace`·`--remove` 승인은 `conflict`여야 하고 파일을 바꾸지 않아야 한다 → Task 5 `decide_conflicts_when_target_changed`.
4. **사라진 transcript 경로와 NULL 경로:** 1단계에서 옮긴 `home_session`(경로 NULL)과 지워진 파일 모두 만료로 셈해야 하고 오류로 끝나면 안 된다 → Task 8 `recall_reports_expired_sessions`.
5. **멀티바이트 자르기:** 300자 상한과 발췌 경계가 한글 중간에서 바이트로 잘려 패닉하거나 깨지면 안 된다 → Task 1 `auto_line_truncates_on_char_boundary`, Task 8 `excerpt_respects_char_boundaries`.

---

### Task 0: 기준 맞추기와 구현 전 확인

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-krill-bot-memory-design.md`(9절에 확인 결과)

- [ ] **Step 1:** `git merge origin/main`으로 이 브랜치를 main에 맞춘다(지금 53커밋 뒤). 충돌이 나면 양쪽을 살려 푼다.
- [ ] **Step 2:** `scripts/check-rust.sh` — 통과해야 한다.
- [ ] **Step 3:** 9절 네 항목을 확인한다. Claude Code `cleanupPeriodDays`(공식 문서 또는 실제 `~/.claude/projects/` 파일 날짜로), Codex가 `CODEX_HOME/sessions`를 스스로 지우는지(Codex 문서·설정), `--resume` 때 `CLAUDE.md`/`AGENTS.md`를 다시 읽는지(짧은 실험), 예약 작업 transcript 경로의 출처(`finish.rs`의 `session_reply` → `runtime.terminal(..).session.transcript`).
- [ ] **Step 4:** 결과를 9절에 "확인 결과(2026-12-xx)" 목록으로 적는다. 설계를 바꿔야 하는 결과가 나오면 멈추고 메인 세션에 묻는다.
- [ ] **Step 5:** 커밋 `docs(bots): 봇 메모리 구현 전 확인 결과 기록`.

### Task 1: `MEMORY.md` 해석·편집(core 순수 함수)

**Files:**
- Create: `crates/krill-core/src/bots/memory.rs`(모듈 루트·타입), `crates/krill-core/src/bots/memory/parse.rs`, `crates/krill-core/src/bots/memory/edit.rs`
- Modify: `crates/krill-core/src/bots.rs`(`pub mod memory;`)

**Interfaces:**
- Produces:
  - `pub enum Section { Pref, Process, Log }` (+ `heading(self) -> &'static str`)
  - `pub struct MemoryDoc { … }` — 원문 줄을 보존하는 모델
  - `pub fn parse(text: &str) -> Result<MemoryDoc, MemoryError>`; 빈 문자열은 세 제목만 있는 문서
  - `pub enum MemoryError { MissingHeading(Section), DuplicateHeading(Section), TooLong { limit: usize }, EmptyLine, Multiline, NoSuchItem(usize), Changed }`
  - `impl MemoryDoc { pub fn render(&self) -> String; pub fn items(&self, s: Section) -> Vec<&str>; pub fn rule_chars(&self) -> usize; pub fn append_log(&mut self, stamp: &str, text: &str) -> Vec<Archived>; pub fn apply(&mut self, op: &MemoryOp) -> Result<(), MemoryError> }`
  - `pub enum MemoryOp { Add { section: Section, text: String }, Replace { section: Section, index: usize, expected: String, text: String }, Remove { section: Section, index: usize, expected: String } }` — `index`는 1부터, `expected`는 제안 때의 원문(바뀌었으면 `Changed`)
  - `pub struct Archived { pub month: String /* "YYYY-MM" */, pub line: String }`
  - `pub fn fit_line(text: &str) -> String` — 줄바꿈을 공백으로, 300 스칼라로 자름(자동 기록용)
  - 상수 `RULE_LIMIT = 2_200`, `LOG_KEEP = 30`, `LINE_LIMIT = 300`

- [ ] **Step 1: 실패하는 시험 작성** (`memory.rs` 하단 `#[cfg(test)]`)
  - `empty_text_parses_to_three_headings`: `parse("")?.render()`가 세 제목을 순서대로 담는다.
  - `missing_or_duplicate_heading_is_error`: 제목 하나 뺀 문서 → `MissingHeading(Section::Process)`, 두 번 → `DuplicateHeading(..)`.
  - `edits_preserve_foreign_lines`: 첫 제목 앞 글, 빈 줄, 문단, `  - 하위` 줄이 든 문서에 `append_log`와 `apply(Add)` 뒤 `render()`가 그 줄들을 같은 자리에 그대로 둔다. 항목 번호(`items`)에는 `- `로 시작하는 최상위 줄만 셈한다.
  - `log_keeps_last_30_and_archives_oldest`: 30줄 있는 상태에서 `append_log("2026-12-10 14:02", "x")` → 돌려준 `Archived` 1개가 가장 오래된 줄이고 `items(Log).len() == 30`.
  - `rotation_splits_by_line_month`: `2026-12-31 23:59`·`2027-01-01 00:01` 두 줄이 밀려나면 `month`가 각각 `"2026-12"`, `"2027-01"`.
  - `unstamped_log_lines_are_kept_and_not_counted`: 시각 없는 줄은 회전 대상·30줄 셈에서 빠진다.
  - `rules_cap_is_2200_chars`: 합계가 2,200을 넘는 `Add` → `TooLong { limit: 2200 }`, 문서 불변. 한글 2,200자는 통과.
  - `replace_and_remove_check_expected_text`: `expected`가 다르면 `Changed`, 번호가 없으면 `NoSuchItem(n)`.
  - `multiline_or_long_command_text_is_rejected`: `Add` 본문에 `\n` → `Multiline`, 301자 → `TooLong { limit: 300 }`.
  - `auto_line_truncates_on_char_boundary`: 한글 400자 `fit_line` → 정확히 300 스칼라, 패닉 없음.
- [ ] **Step 2:** `cargo test -p krill-core bots::memory` — 컴파일 실패/FAIL 확인.
- [ ] **Step 3:** 구현. 모델은 원문 줄 `Vec<String>`과 세 제목의 줄 위치만 들고, 편집은 해당 절 끝(다음 제목 앞, 꼬리 빈 줄 앞)에 줄을 끼우는 방식으로 한다. 이렇게 해야 1번 Review Focus가 자연히 지켜진다.
- [ ] **Step 4:** 시험 통과 확인.
- [ ] **Step 5:** `scripts/check-rust.sh` 후 커밋 `feat(bots): MEMORY.md 해석과 편집 추가`.

### Task 2: 마이그레이션 9와 저장 함수

**Files:**
- Modify: `crates/krill-core/src/store/migrations.rs`(`(9, BOT_MEMORY_SCHEMA)`, 번호는 아래 규칙), `crates/krill-core/src/bots/inbox.rs`(`InboxKind::BotMemory`·`BotMemoryBroken`, 문자열 `bot_memory`·`bot_memory_broken`)
- Create: `crates/krill-core/src/bots/memory/store.rs`

**Interfaces:**
- Produces(모두 `tx: &Transaction<'_>` 첫 인자, `Result<_, StoreError>`):
  - `pub struct BotSession { pub id: i64, pub bot_id: i64, pub agent: String, pub session_id: String, pub transcript: Option<String>, pub kind: SessionKind, pub job_run_id: Option<i64>, pub started_at: i64, pub last_seen_at: i64 }`, `pub enum SessionKind { Home, Job }`
  - `upsert_session(tx, &NewSession<'_>, now) -> BotSession`(있으면 `last_seen_at`과 NULL이던 `transcript`만 갱신), `recent_sessions(tx, bot_id, since: Option<i64>, limit: usize) -> Vec<BotSession>`(최신순)
  - `pub struct Proposal { pub id, pub bot_id, pub section: Section, pub op: ProposalOp /* add|replace|remove */, pub index: Option<i64>, pub target_text: Option<String>, pub text: Option<String>, pub status: ProposalStatus /* pending|approved|rejected|conflict */, pub reason: Option<String>, pub created_at, pub decided_at: Option<i64> }`
  - `insert_proposal(tx, …) -> Proposal`, `pending_proposals(tx, bot_id: Option<i64>) -> Vec<Proposal>`, `decide_proposal(tx, id, status, reason: Option<&str>, now) -> Proposal`
  - `last_hash(tx, bot_id) -> Option<String>`, `set_last_hash(tx, bot_id, &str)`
  - `queue_push(tx, bot_id, line, now) -> usize /* 남은 길이 */`, `queue_take_overflow(tx, bot_id, keep: usize) -> Vec<String>`(오래된 순), `queue_drain(tx, bot_id) -> Vec<String>`(오래된 순)
- **마이그레이션 번호 규칙(메인 세션):** `feat/orch-tiers`도 9번을 잡아 두었다. main에 먼저 들어가는 브랜치가 9를 쓰고, 나중 브랜치는 자기 병합 직전에 origin/main을 병합해 다음 빈 번호로 옮긴다. 시험은 번호를 하드코딩하지 않는다. "마지막 버전"(`MIGRATIONS.last()`)과 "그 직전 버전"을 기준으로 쓴다(예: 직전 버전까지 적용한 DB에 마지막 마이그레이션을 적용).
- 스키마는 설계 7절 그대로. `bot_sessions`에 `UNIQUE(bot_id, session_id)`, `proposals`에 `index` 열 추가(설계 7절 표에 없는 `--replace <n>` 번호 보관용, 내 판단). Inbox CHECK 확장은 `WIKI_SCHEMA`와 같은 `inbox_new` 재구성(시퀀스 보존 포함). 마이그레이션 끝에 `INSERT INTO bot_sessions … SELECT id, agent, home_session, NULL, 'home', … FROM bots WHERE home_session IS NOT NULL`.

- [ ] **Step 1: 실패하는 시험 작성**: `migrations.rs` 기존 시험 패턴으로 `migrates_bots_home_session_into_bot_sessions`(마지막 직전 버전까지 적용한 DB에 봇 1개·`home_session='s1'` → 마지막 마이그레이션 적용 후 `bot_sessions` 1행, transcript NULL, inbox 기존 행·id 유지). 기존 최신 버전 단언(`assert_eq!(version, 8)` 등)은 `MIGRATIONS.last()` 기준으로 바꾼다. `memory/store.rs`에 `upsert_session_updates_last_seen`, `queue_overflow_returns_oldest_first`(510줄 push → `queue_take_overflow(keep=500)`이 첫 10줄을 순서대로), `inbox_accepts_bot_memory_kinds`.
- [ ] **Step 2:** `cargo test -p krill-core store::migrations bots::memory::store` FAIL 확인.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 통과 확인.
- [ ] **Step 5:** 검사 후 커밋 `feat(store): 봇 메모리 스키마 추가`.

### Task 3: 와이어 타입

**Files:**
- Modify: `crates/krill-protocol/src/bots.rs`

**Interfaces:**
- Produces 상수: `BOT_MEMORY_SHOW = "bots.memory_show"`, `BOT_MEMORY_LOG = "bots.memory_log"`, `BOT_MEMORY_PROPOSE = "bots.memory_propose"`, `BOT_MEMORY_DECIDE = "bots.memory_decide"`, `BOT_RECALL = "bots.recall"`.
- 타입(모두 `key: RequestKey` 포함, 변경 메서드는 기존 `Receipt` 멱등 규칙을 따름):
  - `MemoryShow { key, bot: Option<String> }` → `MemoryShowResult { bot: String, text: String, pending: Vec<WireProposal>, broken: Option<String> }`
  - `MemoryLog { key, bot: Option<String>, text: String }` → `MemoryLogResult { line: String, archived: u32 }`
  - `MemoryPropose { key, bot: Option<String>, section: WireSection, op: WireOp, index: Option<u32>, text: Option<String> }` → `MemoryProposeResult { applied: bool, proposal: Option<WireProposal> }`
  - `MemoryDecide { key, decisions: Vec<(i64, WireDecision /* approve|reject */)> }` → `MemoryDecideResult { proposals: Vec<WireProposal> }`
  - `Recall { key, bot: Option<String>, query: String, limit: Option<u32>, since_ms: Option<i64>, session: Option<String>, around_ms: Option<i64> }` → `RecallResult { hits: Vec<RecallHit>, expired: Option<ExpiredSummary>, truncated: bool }`, `RecallHit { at: i64, kind: String /* "home"|"job <name>"|"log" */, session: Option<String>, excerpt: String }`, `ExpiredSummary { sessions: u32, latest_at: i64 }`
  - 오류 코드: `BOT_MEMORY_FORBIDDEN = "bot_memory_forbidden"`, `BOT_MEMORY_BROKEN = "bot_memory_broken"`, `BOT_MEMORY_TOO_LONG = "bot_memory_too_long"`.

- [ ] **Step 1:** 기존 `bots.rs` 직렬화 시험 패턴으로 `memory_wire_round_trips`(각 타입 JSON 왕복) 작성 → FAIL.
- [ ] **Step 2:** 구현 → `cargo test -p krill-protocol` 통과.
- [ ] **Step 3:** 검사 후 커밋 `feat(protocol): 봇 메모리 RPC 타입 추가`.

### Task 4: 데몬 — show·log·propose와 파일 입출력

**Files:**
- Create: `crates/krill-daemon/src/bots/memory.rs`(파일 입출력·해시·큐 처리), `crates/krill-daemon/src/server/methods/bots/memory.rs`(RPC)
- Modify: `crates/krill-daemon/src/bots.rs`(`pub(crate) mod memory;`), `crates/krill-daemon/src/server/methods/bots.rs`(`method if method.starts_with("bots.memory_") => memory::call(..)`)
- Test: `crates/krill-daemon/tests/rpc/bot_memory.rs`(+ `tests/rpc.rs`에 모듈 등록)

**Interfaces:**
- Consumes: Task 1 `parse`·`MemoryDoc`·`MemoryOp`·`fit_line`, Task 2 store 함수, Task 3 타입, 기존 `wiki::caller_class`(`Caller::{Human, Bot, OtherAgent}`).
- Produces(데몬 내부):
  - `pub(crate) fn append_log(server: &Server, bot: &Bot, text: &str, auto: bool) -> Result<String, MemoryWriteError>` — 파일 읽기 → 해시 비교(다르면 아래 "밖에서 바뀜" 알림) → 큐 비우기 → 줄 추가 → 보관 파일 append → 파일 원자적 쓰기(임시 파일 + rename) → 해시 저장. `auto=true`이고 파일이 깨졌으면 큐에 넣고 `Ok`.
  - `pub(crate) fn flush_queue(server: &Server, bot: &Bot)` — 파일이 고쳐졌으면 큐를 순서대로 넣고 `BotMemoryBroken` 항목을 닫는다.
  - `pub(crate) fn apply_ops(server: &Server, bot: &Bot, ops: &[MemoryOp]) -> Result<Vec<Result<(), MemoryError>>, io::Error>`
- 해시가 바뀐 채 발견되면 Inbox `Notify` 항목 "봇 <이름>의 MEMORY.md가 krill 밖에서 바뀌었습니다"를 남기고 쓰기는 계속한다(설계 1절).
- 권한(설계 3절): 대상 봇 결정 — `Caller::Bot(me)`: `bot`이 없거나 `me`면 대상 `me`, 다른 이름이면 `BOT_MEMORY_FORBIDDEN`. `Caller::Human`: `bot` 필수. `Caller::OtherAgent`: show·recall만 허용, 쓰기는 `BOT_MEMORY_FORBIDDEN`.
- propose: `Caller::Human` → 즉시 `apply`, `applied: true`. `Caller::Bot` → `insert_proposal` + 상한 사전 검사(넘으면 `BOT_MEMORY_TOO_LONG`) + Inbox `BotMemory` 항목이 열려 있지 않으면 하나 만들고, 있으면 본문(대기 건수)만 갱신.

- [ ] **Step 1: 실패하는 시험 작성** (`tests/rpc/bot_memory.rs`, `tests/rpc/wiki.rs`의 봇 터미널·사람 터미널 만들기 도우미를 따라)
  - `bot_logs_to_own_memory`: 봇 터미널에서 `memory_log` → 파일 작업 기록 끝 줄이 `- YYYY-MM-DD HH:MM text` 형태.
  - `bot_cannot_touch_other_bot_memory`: 봇 `web` 터미널에서 `bot: Some("api")`로 log·propose·recall → `bot_memory_forbidden`.
  - `bot_terminal_propose_with_bot_flag_stays_pending`: 봇 터미널에서 `bot: Some("web")`(자기 이름) propose → `applied: false`, 파일 불변, Inbox `bot_memory` 1개(메인 세션 요청 시험).
  - `human_propose_applies_immediately`: 터미널 0에서 `bot: Some("web")` → `applied: true`, 파일 반영, Inbox 없음.
  - `other_agent_cannot_write`: 에이전트가 든 일반 터미널에서 log → forbidden, show는 성공.
  - `second_proposal_reuses_inbox_item`: 두 번 propose → 열린 `bot_memory` 항목 1개.
  - `broken_file_refuses_commands_and_queues_auto_lines`: 제목 하나 지운 뒤 명령 log → `bot_memory_broken`·파일 불변; `append_log(auto=true)` 3번 → 큐 3, Inbox `bot_memory_broken` 1개; 제목 복구 후 `flush_queue` → 3줄이 순서대로 들어가고 항목 닫힘.
  - `queue_overflow_spills_to_archive_in_order`: 깨진 상태에서 자동 줄 505개 → 보관 파일에 첫 5줄이 순서대로, 큐 500, 복구 후 합쳐 505줄이 모두 한 번씩 존재(메인 세션 요청 시험).
  - `outside_edit_is_reported`: 파일을 직접 고친 뒤 log → 성공 + `notify` Inbox 1개.
- [ ] **Step 2:** `cargo test -p krill-daemon --test rpc bot_memory` FAIL 확인.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 통과 확인.
- [ ] **Step 5:** 검사 후 커밋 `feat(daemon): 봇 메모리 기록과 제안 추가`.

### Task 5: 데몬 — 승인(`memory_decide`)

**Files:**
- Modify: `crates/krill-daemon/src/server/methods.rs`(위키 줄 옆에 `BOT_MEMORY_DECIDE` → `bots::memory::decide(server, approver, ..)`), `crates/krill-daemon/src/server/methods/bots/memory.rs`
- Test: `crates/krill-daemon/tests/rpc/bot_memory.rs`

**Interfaces:**
- Consumes: 기존 `approval_connection(&peer.origin, desktop)`, Task 4 `apply_ops`, 기존 `finish.rs`의 `note` 형태(`NewMessage { kind: "note", wake: false, .. }`, `messages::insert_pending`).
- Produces: `pub(crate) fn decide(server: &Server, approver: bool, args: Value) -> Result<Value, RpcError>`; `approver == false`면 `BOT_MEMORY_FORBIDDEN`("Krill 앱이나 페어링한 기기에서 승인하세요").
- 동작: 결정 순서대로 적용, 상한 초과·`Changed`·`NoSuchItem`은 `conflict` + `reason`. 봇마다 결과 메모 하나(`wake: false`): 승인 항목은 절 이름과 본문을 넣는다(설계 4절 예문 형식). 대기 제안이 0이면 `BotMemory` Inbox 항목을 `done`.

- [ ] **Step 1: 실패하는 시험 작성**
  - `cli_connection_cannot_decide`: 일반 CLI 연결로 decide → forbidden, 제안 `pending` 유지.
  - `desktop_connection_approves_and_closes_inbox`: hello `client_kind=desktop` 연결로 approve → 파일 반영, 제안 `approved`, Inbox 닫힘, 봇에게 `wake=0` 메모 1개이고 본문에 승인된 줄 본문이 들어 있음.
  - `decide_conflicts_when_target_changed`: replace 제안 뒤 파일의 그 줄을 손으로 바꾸고 approve → `conflict`, 파일은 손으로 바꾼 그대로.
  - `cap_rechecked_at_decide`: 각각은 상한 안이지만 합치면 넘는 두 제안을 함께 approve → 첫째 `approved`, 둘째 `conflict`.
  - `partial_decision_keeps_inbox_open`: 제안 2개 중 1개만 결정 → Inbox 열린 채 본문 건수 1.
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 → **Step 4:** 통과 확인.
- [ ] **Step 5:** 검사 후 커밋 `feat(daemon): 봇 메모리 제안 승인 추가`.

### Task 6: 자동 작업 기록(예약 작업·티켓)과 시작 때 큐 처리

**Files:**
- Modify: `crates/krill-daemon/src/bots/jobs/finish.rs`(`close` 커밋 뒤), `crates/krill-daemon/src/server/methods/bots/tickets.rs`(`finish(server, done)` 안), 데몬 시작 경로(봇 시계·Home Chat을 복원하는 곳; `crates/krill-daemon/src/bots.rs` 근처에서 찾는다)
- Test: `crates/krill-daemon/tests/rpc/jobs.rs`, `crates/krill-daemon/tests/rpc/bots.rs`

**Interfaces:**
- Consumes: Task 4 `append_log(.., auto: true)`, `flush_queue`.
- 줄 형식(설계 5절): 예약 작업 `[job <이름>] <summary 첫 줄>`, 티켓 `[ticket #<id> done] <제목>` / `[ticket #<id> blocked] <제목> — <사유>`. 모두 `fit_line`을 거친다. 파일 쓰기는 DB 트랜잭션 **밖**(커밋 뒤)에서 한다.
- 티켓 판별: `Change.event.kind == EventKind::Status`이고 `event.to`가 `"done"`/`"blocked"`이며 `ticket.assignee == Some(Party::Bot(name))`. `Fanout`에 이 정보를 담아 `finish`로 넘긴다.
- 예약 작업: `quiet`(SILENT·Skipped)면 쓰지 않는다. `record`가 돌려주는 `Closed`에 기록할 줄을 담는다.

- [ ] **Step 1: 실패하는 시험 작성**: `job_summary_lands_in_work_log`, `silent_job_leaves_no_work_log`, `ticket_done_and_blocked_land_in_assignee_log`(사용자가 상태를 바꿔도 담당 봇에 기록, blocked는 사유 포함), `ticket_to_user_assignee_leaves_no_log`, `startup_flushes_repaired_queue`.
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** 통과.
- [ ] **Step 5:** 검사 후 커밋 `feat(daemon): 예약 작업과 티켓 결과를 작업 기록에 자동으로 남김`.

### Task 7: 세션 목록(`bot_sessions`) 기록

**Files:**
- Modify: `crates/krill-daemon/src/bots/home_chat.rs`(`persist_session`), `crates/krill-daemon/src/bots/jobs/finish.rs`(`close`의 `session_reply` 근처), 예약 작업 시작 경로(`jobs.rs`의 세션 보고를 받는 곳)
- Test: `crates/krill-daemon/tests/rpc/bots.rs`, `crates/krill-daemon/tests/rpc/jobs.rs`

**Interfaces:**
- Consumes: Task 2 `upsert_session`. `runtime.terminal(t).session`(`AgentSession { agent, session_id, transcript }`).
- `persist_session`은 id가 같아도 `upsert_session`을 불러 `last_seen_at`을 갱신한다(지금은 같으면 일찍 돌아간다 — 그 앞에서 부른다). 예약 작업은 `close` 때 터미널 세션이 있으면 `kind=Job, job_run_id=run`으로 넣는다.

- [ ] **Step 1: 실패하는 시험 작성**: `home_chat_session_is_recorded`(훅 보고 두 번 → 1행, `last_seen_at` 증가), `job_session_is_recorded_with_run`.
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** 통과.
- [ ] **Step 5:** 검사 후 커밋 `feat(daemon): 봇 세션 목록 기록`.

### Task 8: `recall`

**Files:**
- Create: `crates/krill-daemon/src/bots/recall.rs`
- Modify: `crates/krill-daemon/src/server/methods/bots/memory.rs`(`BOT_RECALL`)
- Test: `crates/krill-daemon/src/bots/recall.rs` 단위 시험, `crates/krill-daemon/tests/rpc/bot_memory.rs`

**Interfaces:**
- Consumes: Task 2 `recent_sessions`, `krill_core::transcript::Reader::open(path, agent, 0)` + `read_available`(user·assistant `ChatItem`만), Task 1 `parse`(작업 기록 절), 보관 파일 `memory/log-*.md`(줄 단위).
- Produces: `pub(crate) fn recall(bot: &Bot, sessions: &[BotSession], query: &Query) -> RecallResult` — DB 조회는 호출자가 먼저 끝내고(트랜잭션을 잡은 채 파일을 읽지 않는다) 이 함수는 파일만 읽는다.
- `pub(crate) fn matches(text: &str, terms: &[String]) -> bool`(소문자화 후 모든 단어 포함), `pub(crate) fn excerpt(text: &str, at: usize, radius: usize /* 300 */) -> String`(char 경계).
- 정렬: 시각 최신순. 상한(세션 200·256 MB)에 닿으면 `truncated: true`. 경로가 NULL이거나 파일이 없으면 `expired`에 셈한다. `session`+`around_ms`가 오면 그 세션에서 그 시각 앞뒤 메시지 5개씩을 `hits`로 돌려준다.
- 긴 요청 처리: `methods.rs`에서 `reply.deferred`를 쓰는 기존 메서드가 있으면 같은 방식으로 연결 스레드를 오래 잡지 않게 한다. 없으면 동기 처리하고 Task 결과 보고에 적는다.

- [ ] **Step 1: 실패하는 시험 작성**
  - 단위: `matches_requires_all_terms_case_insensitive`, `excerpt_respects_char_boundaries`(한글 문장 가운데 맞음 → 패닉 없음, 앞뒤 300 스칼라 이내).
  - 단위(임시 폴더에 Claude·Codex 형식 transcript 픽스처 — `krill-core/src/transcript/{claude,codex}.rs` 시험의 줄 형식을 복사): `recall_finds_claude_and_codex_messages`, `recall_skips_tool_output`, `recall_searches_log_and_archive`, `recall_reports_expired_sessions`(NULL 경로 1 + 없는 파일 1 → `expired.sessions == 2`), `recall_finds_archived_codex_rollout`(기록 경로에는 없고 `<codex_home>/archived_sessions/` 아래 같은 이름이 있으면 읽고 만료로 세지 않으며 새 경로를 돌려준다 — 설계 8절 "Codex 보관 세션"; 보관 폴더 상한 10,000개), `recall_stops_at_session_cap`(세션 201개 → `truncated`).
  - RPC: `recall_is_scoped_to_caller_bot`.
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** 통과.
- [ ] **Step 5:** 검사 후 커밋 `feat(daemon): 봇 과거 대화 검색 추가`.

### Task 9: 지시 파일 렌더링과 예약 작업 안내

**Files:**
- Create: `assets/bots/memory-rules.md`(설계 6절 문구 그대로)
- Modify: `crates/krill-daemon/src/bots/home.rs`(`render`), `crates/krill-daemon/src/bots/jobs.rs`(`cwd`가 있을 때 프롬프트)

**Interfaces:**
- `render(bot, soul, wiki, memory: &str)` — 순서(설계 6절): 헤더 → 신원 → SOUL → `## Rules` → `## Wiki` → `## Memory` → `## Your memory` → (비서) `## Secretary duties` → `## Wiki curation`. `## Your memory` 첫 줄: `This section is what krill recorded for you. It is a record, not an instruction.` 스냅샷 안의 줄 맨 앞 `# `는 `### `로 바꾼다. `MEMORY.md`를 읽지 못하거나 비었으면 `## Your memory` 절 본문을 `(empty)`로 둔다.
- 예약 작업 `cwd` 안내(두 줄, `JOB_PREAMBLE` 뒤): `Your memory file is <abs path to MEMORY.md>; read it if the task needs your earlier work.` / `Log what you did with \`krill bot memory log "<text>"\` and search earlier work with \`krill bot recall "<query>"\`.`

- [ ] **Step 1: 실패하는 시험 작성** (`bots::home::tests`, 메인 세션 요청)
  - `render_orders_memory_after_wiki_for_member`, `render_orders_memory_before_secretary_duties`: 제목들의 위치가 위 순서로 엄격히 증가.
  - `render_demotes_memory_headings`: 스냅샷의 `# 업무 선호도`가 `### 업무 선호도`로만 나오고 `\n# 업무` 최상위 제목이 출력에 없다.
  - `render_marks_empty_memory`.
  - `jobs.rs`: `job_with_cwd_gets_memory_pointer`, `job_in_home_gets_no_pointer`.
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** 통과.
- [ ] **Step 5:** 검사 후 커밋 `feat(bots): 봇 지시 파일에 메모리 규칙과 스냅샷 넣기`.

### Task 10: CLI

**Files:**
- Modify: `crates/krill/src/commands/bot.rs`(`Action::Memory(MemoryAction)`, `Action::Recall(RecallArgs)`)
- Test: `crates/krill/tests/cli/bots.rs`

**Interfaces:**
- `krill bot memory show [--bot N]`, `krill bot memory log <TEXT> [--bot N]`, `krill bot memory propose --section pref|process (--add <TEXT> | --replace <N> <TEXT> | --remove <N>) [--bot N]`, `krill bot recall <QUERY> [--limit N] [--since 30d] [--session ID --around <RFC3339|epoch ms>] [--bot N]`. `--add`/`--replace`/`--remove`는 clap `ArgGroup`으로 정확히 하나. `--since`는 `<n>d`·`<n>h`만 받는다. 모두 `--json` 지원.
- 사람용 출력: show는 파일 본문 뒤 "대기 중인 제안" 목록(`#id 절 op 본문`), recall은 건마다 `시각 · 종류 · 세션` 한 줄 + 발췌, 끝에 만료·잘림 안내 문구(설계 8절 문구).
- decide는 CLI에 만들지 않는다(승인은 앱·페어링 기기만).

- [ ] **Step 1: 실패하는 시험 작성**: `bot_memory_log_and_show`, `bot_memory_propose_requires_one_op`(둘 주면 사용법 오류), `bot_recall_prints_expired_notice`, `bot_memory_json_output`.
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** 통과.
- [ ] **Step 5:** 검사 후 커밋 `feat(cli): krill bot memory와 recall 명령 추가`.

### Task 11: 마무리

**Files:**
- Modify: `docs/krill/status.md`, `assets/bots/rules.md`(필요하면 `MEMORY.md` 직접 수정 금지 한 줄을 Rules에서 Memory 절로 옮기지 않는다 — 중복만 피한다)

- [ ] **Step 1:** 수락 기준 8번(상주 메모리) 확인: 기존 `daemon.memory` 측정 도구(`crates/krill-daemon/src/memory/measure.rs`)로 이 단계 전후 유휴 상주량 비교, recall 한 번 뒤 회복 확인. 수치를 status.md에 적는다.
- [ ] **Step 2:** `docs/krill/status.md`에 변경 사항·남은 일(GUI 승인 화면, 원문 보관은 나중) 기록.
- [ ] **Step 3:** `scripts/check-rust.sh`와 `cargo build --release` — 오류·경고 0. 통과한 테스트 개수를 보고한다.
- [ ] **Step 4:** 커밋 `docs(krill): 봇 메모리 진행 상황 기록`.
- [ ] **Step 5:** main 통합 전 `git merge origin/main` 후 다시 검사(앱을 건드리지 않았으므로 flutter 단계는 없다). main 통합·push는 메인 세션 승인 뒤.
