# krill GUI 계획 3 — 레이아웃·응답 카드·Chat·Files 데몬 RPC 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 앱(계획 5·6)이 그릴 데이터를 데몬 RPC로 낸다. 대상은 다음 넷이다.
- 모든 기기가 같이 보는 space·탭·분할 레이아웃
- 에이전트 세션 정보와 응답 카드
- Chat UI용 대화 스트림
- Files·Changes용 git 상태와 diff

**Architecture:**
- **레이아웃:** JSON 문서 하나를 SQLite에 두고, 버전 번호(`rev`)를 확인한 뒤 통째로 바꾼다.
- **세션 정보:** 훅 CLI가 버리던 payload에서 세션 id·transcript 경로를 꺼내 새 RPC로 보낸다. 데몬은 이를 터미널 레코드에 둔다.
- **응답 카드 선택지:** blocked일 때 데몬이 화면(`screen::replay`)에서 번호 붙은 선택지 줄을 읽어 만든다. 답은 그 번호 키를 PTY에 넣는다.
- **대화 스트림:** 구독이 있을 때만 transcript JSONL을 줄 단위로 읽어 정규화한 대화 이벤트를 채널로 보낸다.
- **git:** 기존 `git.rs` 실행기로 `status`·`diff`를 요청 때만 돌린다.

**Tech Stack:** Rust 1.96.1, 기존 `rusqlite`·`vt100`·`serde_json`, 기존 git 실행기(`krill-core/src/git.rs`, `capture::run`).

**Spec:** [docs/superpowers/specs/2026-12-09-krill-gui-design.md](../specs/2026-12-09-krill-gui-design.md) — 목표 2·4, "space와 레이아웃", "응답 카드", "Chat UI 데이터", "D3 Files·Changes". DESIGN.md D1(사이드바·탭·페인, 응답 필요 묶음), D3, M1·M2(prompt-card, 답장 칸).

## Global Constraints

- 상주 루프를 늘리지 않는다. transcript는 구독이 열려 있을 때만 읽고, git은 RPC가 올 때만 실행한다. 파일 감시자를 두지 않는다.
- 공유하는 런타임 사실(레이아웃 구조, 에이전트 세션, 응답 카드)은 데몬에 둔다. 색·선택·포커스·줌·패널 열림은 앱이 갖는다(CLAUDE.md, spec).
- space는 폴더 하나(저장소 또는 worktree)에 대응한다(spec).
- 응답 카드의 선택지를 화면에서 확실히 읽지 못하면 선택지를 비운다. 앱은 그때 "터미널에서 답하기"만 보인다(spec).
- 원시 훅 JSON과 transcript 원문을 저장·로그로 남기지 않는다. 필요한 필드만 꺼내고, 문자열마다 상한을 둔다.
- 이 계획의 RPC 오류 코드(-32009, -32012, -32013, -32014)가 main에서 이미 다른 뜻으로 쓰이고 있으면, 비어 있는 다음 번호를 쓰고 `api.rs`에 상수로 둔다. 오류 이름 문자열은 계획대로 둔다.
- 새 SQLite 마이그레이션은 현재 최고 번호(4) 다음인 5다. 병합 시점에 main이 앞서 있으면 번호를 올린다.
- 코드 규칙은 CLAUDE.md를 따른다. `scripts/check-rust.sh`를 통과하고, 커밋 형식은 `영역(범위): 한국어 요약`이다.

## Review Focus

1. **동시 레이아웃 편집:** 두 기기가 같은 `rev`로 레이아웃을 바꾸면 두 번째는 거절되고, 둘 다 새 이벤트를 받아야 한다. Task 1 `stale_rev_is_rejected_and_event_sent`가 고정한다.
2. **Codex의 `transcript_path`가 null:** 세션 id로 그 Codex 홈의 rollout 파일을 찾아야 한다. Task 2 `codex_transcript_resolved_from_session_id`가 고정한다.
3. **처음 보는 대화 상자:** 화면 형식이 바뀐 에이전트 버전이라 선택지를 못 읽으면 `options`가 비어야 한다(엉뚱한 키를 보내지 않는다). Task 3 `unrecognized_dialog_has_no_options`가 고정한다.
4. **transcript 파일 이상:** 1 MiB를 넘는 줄, 깨진 JSON 줄, 파일이 줄어듦(새 세션으로 교체)이 있어도 구독이 죽지 않아야 한다. 건너뛰거나 `reset` 이벤트로 처음부터 다시 보낸다. Task 4 `oversized_and_broken_lines_are_skipped`, Task 5 `truncated_file_sends_reset`이 고정한다.
5. **git 경계:** git 저장소가 아닌 경로는 명확한 오류, 1 MiB를 넘는 diff는 잘리고 `truncated: true`, 이름에 공백·한글이 있는 파일도 그대로 나와야 한다. Task 6 테스트가 고정한다.

---

### Task 1: 레이아웃 문서 — 프로토콜, 저장, RPC, 이벤트

**Files:**
- Create: `crates/krill-protocol/src/layout.rs`, `crates/krill-core/src/store/layout.rs`, `crates/krill-daemon/src/server/methods/layout.rs`
- Modify: `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/api.rs`(`METHODS`, `Event::Layout`), `crates/krill-core/src/store.rs`, `crates/krill-core/src/store/migrations.rs`(5), `crates/krill-daemon/src/server/methods.rs`, `crates/krill-daemon/src/runtime/subscriptions.rs`(`RuntimeEvent::Layout { rev: u64 }`), `crates/krill-daemon/src/events.rs`, 그리고 `RuntimeEvent`를 exhaustive match하는 `orch/scheduler.rs`·`runtime/terminal_wait.rs`
- Test: `crates/krill-protocol/tests/layout.rs`, `crates/krill-daemon/tests/rpc/layout.rs`

**Interfaces:**
- Produces (`krill_protocol::layout`):
  - `LAYOUT_GET = "layout.get"`, `LAYOUT_SET = "layout.set"`
  - `pub struct Layout { pub rev: u64, pub spaces: Vec<Space> }`
  - `pub struct Space { pub id: String, pub name: String, pub path: String, pub worktree: Option<i64>, pub tabs: Vec<Tab> }`
  - `pub struct Tab { pub id: String, pub title: Option<String>, pub root: Node }`
  - `#[serde(tag = "type", rename_all = "snake_case")] pub enum Node { Pane { term: Option<TermId> }, Split { dir: SplitDir, ratio: f32, a: Box<Node>, b: Box<Node> } }`. `SplitDir`는 `Row | Column`
  - `pub const MAX_SPACES: usize = 64; pub const MAX_TABS: usize = 32; pub const MAX_PANES: usize = 16;`(탭당)
  - `Layout::validate(&self) -> Result<(), LayoutError>`: 상한, id 중복, `ratio`는 0.1~0.9, 이름은 1~80자, 트리 깊이 8 이하를 검사한다
  - `LayoutSetParams { expect_rev: u64, spaces: Vec<Space> }` → `Layout`(새 `rev`). 다르면 `-32009 "stale_rev"`, 검증 실패면 `-32602`
  - `Event::Layout { rev: u64 }`
- 저장: 마이그레이션 5 `layout(id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL, doc TEXT NOT NULL) STRICT`. 행이 없으면 `rev 0`, 빈 spaces다.
  - `Store::layout(&self) -> Result<Layout, StoreError>`
  - `Store::set_layout(&self, expect_rev: u64, spaces: &[Space]) -> Result<Result<Layout, u64>, StoreError>`: 안쪽 `Err`는 현재 rev
- 종료된 터미널을 가리키는 `Pane`은 그대로 둔다(앱이 "끝남"으로 그린다).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `layout_validate_limits`(protocol): 65번째 space, 17번째 pane, 비율 0.95, 중복 id가 각각 오류다.
  - `layout_roundtrip_json`(protocol): `Split{Row,0.5,Pane,Split{Column,..}}`가 JSON 왕복 뒤 같다.
  - `empty_layout_is_rev_zero`(daemon): 새 데몬의 `layout.get`이 `rev: 0`, 빈 목록이다.
  - `set_then_get_persists_across_restart`(daemon): `set` 뒤 데몬을 재시작해도 `get`이 같고 `rev: 1`이다.
  - `stale_rev_is_rejected_and_event_sent`(daemon): client A·B가 `rev 0`으로 `set`하면 B는 `-32009`다. `events.subscribe`로 `{"type":"layout","rev":1}`가 한 번 온다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol --test layout`, `cargo test -p krill-daemon --test rpc layout` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다. 저장은 `store.write`(IMMEDIATE) 트랜잭션 안에서 rev를 비교하고 올린다.
- [ ] **Step 4: 통과 확인** — 위 두 명령과 `cargo test -p krill-daemon` → PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): 공유 레이아웃 문서 RPC 추가`

---

### Task 2: 훅 payload에서 에이전트 세션 정보 받기

**Files:**
- Create: `crates/krill-protocol/src/agent.rs`, `crates/krill-daemon/src/runtime/agent_session.rs`
- Modify: `crates/krill/src/commands/hook.rs`, `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/api.rs`(`TermInfo.session`, `Event::Agent`, `METHODS`), `crates/krill-daemon/src/runtime/terminals.rs`(`Record.session`), `crates/krill-daemon/src/runtime.rs`, `crates/krill-daemon/src/server/methods.rs`, `subscriptions.rs`·`events.rs`(새 변형)
- Test: `crates/krill/tests/cli/agents.rs`(기존 파일에 추가), `crates/krill-daemon/tests/rpc/agent.rs`

**Interfaces:**
- Produces (`krill_protocol::agent`):
  - `AGENT_SESSION_REPORT = "agent.session.report"`
  - `pub struct AgentSession { pub agent: AgentKind, pub session_id: String, pub transcript: Option<String>, pub codex_home: Option<String> }`. 문자열마다 1024바이트 상한, `session_id`는 `[A-Za-z0-9_-]{1,128}`만 받는다
  - `AgentSessionReportParams { id: TermId, session: AgentSession }` → `Empty`
  - `TermInfo`에 `#[serde(default)] pub session: Option<AgentSession>`를 더한다
  - `Event::Agent { id: TermId }`(세션 또는 응답 카드가 바뀜)
- 동작:
  - `krill hook <Event>`는 지금처럼 상태를 보낸 뒤, payload JSON에서 `session_id`·`transcript_path`를 꺼낸다. Codex면 환경 변수 `CODEX_HOME`도 더해, 값이 직전과 다를 때만 `agent.session.report`를 보낸다. 직전 값은 보내지 않고 데몬이 같은 값이면 무시하는 것으로 충분하다. 시간 예산은 기존 1250 ms 안이다.
  - payload 파싱에 실패하면 지금처럼 상태만 보낸다.
  - 데몬은 `transcript`가 없고 `agent == Codex`이면, `codex_home/sessions/` 아래(최대 깊이 4, 최대 파일 5000개)에서 이름이 `rollout-`로 시작하고 `session_id`를 포함하는 `.jsonl`을 찾아 채운다.
  - `Record.session`은 저장 상태에 남는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `hook_reports_claude_session`(cli): `session_id: "abc"`, `transcript_path: "/tmp/x.jsonl"`인 `UserPromptSubmit` payload 뒤 `krill ls --json`의 그 터미널 `session`이 `{agent: claude, session_id: "abc", transcript: "/tmp/x.jsonl"}`이다.
  - `hook_with_bad_json_still_reports_state`(cli): payload가 `not json`이어도 상태는 working이다.
  - `codex_transcript_resolved_from_session_id`(daemon): 임시 `codex_home/sessions/2026/12/09/rollout-2026-12-09T00-00-00-s1.jsonl`을 만들고 `transcript: None, session_id: "s1"`로 보고하면, `ls`의 `transcript`가 그 경로다.
  - `invalid_session_id_rejected`(daemon): `session_id: "../x"`는 `-32602`.
  - `session_change_emits_agent_event`(daemon): 보고 뒤 `{"type":"agent","id":..}` 이벤트가 온다. 같은 값을 다시 보내면 이벤트가 없다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli hook_` 와 `cargo test -p krill-daemon --test rpc agent` → FAIL.
- [ ] **Step 3: 구현** — 위 동작대로 쓴다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill && cargo test -p krill-daemon` → PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): 훅에서 에이전트 세션 정보를 받아 터미널에 기록`

---

### Task 3: 응답 카드 — 화면에서 선택지 읽기와 답하기

**Files:**
- Create: `crates/krill-core/src/prompt.rs`, `crates/krill-core/tests/prompt.rs`, `crates/krill-core/tests/fixtures/prompt/`(실제 화면을 가린 텍스트 사본)
- Modify: `crates/krill-protocol/src/agent.rs`(타입·RPC), `crates/krill-protocol/src/api.rs`(`TermInfo.prompt`), `crates/krill-daemon/src/runtime/agent_session.rs`, `crates/krill-daemon/src/server/methods.rs`
- Test: `crates/krill-core/tests/prompt.rs`, `crates/krill-daemon/tests/rpc/agent.rs`

**Interfaces:**
- Produces:
  - `pub struct Prompt { pub kind: PromptKind, pub title: String, pub body: Vec<String>, pub options: Vec<PromptOption> }`. `PromptKind`는 `Permission | Question`, `body`는 최대 12줄·줄당 200자
  - `pub struct PromptOption { pub index: u8, pub label: String }`
  - `krill_core::prompt::read(agent: AgentKind, screen: &str) -> Option<Prompt>`: 화면 맨 아래 30줄에서 대화 상자를 찾는다. 선택지는 `^\s*(❯|›|>)?\s*(\d)\.\s+(.+)$` 꼴이 1부터 연속으로 2~9개일 때만 인정하고, 아니면 `options`를 비운다.
  - `TermInfo`에 `#[serde(default)] pub prompt: Option<Prompt>`를 더한다.
  - `PROMPT_ANSWER = "prompt.answer"`: `{ id, index: u8, expect: String }`(`expect`는 앱이 본 `label`). 현재 화면에서 다시 읽은 같은 번호의 `label`이 `expect`와 다르면 `-32012 "prompt_changed"`. 맞으면 그 숫자 키 한 글자를 PTY에 보낸다.
- 동작:
  - 상태가 `blocked`가 되면 데몬이 0.3초 뒤 한 번 화면을 읽어 `prompt`를 채우고 `Event::Agent`를 보낸다. 기존 컨트롤 스레드의 시간 제한 대기를 쓰고, 새 스레드는 만들지 않는다.
  - `blocked`를 벗어나면 `prompt`를 지운다.

- [ ] **Step 1: 실제 화면 수집** — 맥미니에 설치된 Claude Code와 Codex로 권한 요청 화면을 띄운다. 예를 들어 임시 폴더에서 `krill run --agent claude`로 "rm 실행" 같은 권한이 필요한 요청을 보낸다. `krill term read --source screen`으로 화면 텍스트를 저장한다.
  - 경로·사용자 이름·토큰은 가린다.
  - 파일 이름에 에이전트와 버전을 넣는다(`claude-<버전>-permission.txt`, `codex-<버전>-approval.txt`).
  - 질문형(선택지 질문)도 한 건씩 받는다. 얻지 못하면 못 얻었다고 보고에 적는다.
- [ ] **Step 2: 실패하는 테스트 작성**
  - `claude_permission_options_parsed` / `codex_approval_options_parsed`: 수집한 사본에서 선택지 수와 라벨이 화면과 같다.
  - `unrecognized_dialog_has_no_options`: 번호가 2부터 시작하거나 끊긴 목록, 번호 없는 목록이면 `options`가 비어 있다.
  - `answer_sends_digit_when_label_matches`(daemon): 가짜 대화 상자를 출력하는 셸 스크립트 터미널을 쓴다. `blocked`로 보고한 뒤 `prompt.answer{index:2, expect:<라벨>}`을 보내면 스크립트가 `2`를 받는다.
  - `answer_rejects_changed_prompt`(daemon): `expect`가 다르면 `-32012`이고 아무 키도 보내지 않는다.
- [ ] **Step 3: 실패 확인** — `cargo test -p krill-core --test prompt` → FAIL.
- [ ] **Step 4: 구현** — 위 동작대로 쓴다.
- [ ] **Step 5: 통과 확인** — `cargo test -p krill-core && cargo test -p krill-daemon` → PASS.
- [ ] **Step 6: 커밋** — `feat(daemon): 응답 카드 선택지 읽기와 prompt.answer 추가`

---

### Task 4: transcript 해석기(Claude·Codex)

**Files:**
- Create: `crates/krill-core/src/transcript.rs`, `crates/krill-core/src/transcript/claude.rs`, `crates/krill-core/src/transcript/codex.rs`, `crates/krill-core/tests/transcript.rs`, `crates/krill-core/tests/fixtures/transcript/`(가린 실제 줄 사본)
- Modify: `crates/krill-core/src/lib.rs`, `crates/krill-protocol/src/agent.rs`(와이어 타입)

**Interfaces:**
- Produces (`krill_protocol::agent`):
  - `#[serde(tag = "type", rename_all = "snake_case")] pub enum ChatItem { Message { role: ChatRole, text: String }, ToolCall { name: String, summary: String }, ToolResult { name: Option<String>, summary: String, error: bool } }`
  - `ChatRole`는 `User | Assistant`
  - `pub struct ChatEntry { pub cursor: u64, pub at: Option<String>, pub item: ChatItem }`(`cursor`는 그 줄 다음 바이트 오프셋, `at`은 원문 타임스탬프 문자열)
- Produces (`krill_core::transcript`):
  - `pub const MAX_LINE: usize = 1 << 20; pub const MAX_TEXT: usize = 16 * 1024; pub const MAX_SUMMARY: usize = 300;`
  - `pub fn parse_line(agent: AgentKind, line: &[u8]) -> Vec<ChatItem>`: 한 줄이 여러 항목을 낼 수 있다(어시스턴트 메시지의 텍스트 + 도구 호출). 모르는 줄이면 빈 벡터
  - `pub struct Reader { … }`
    - `Reader::open(path: &Path, agent: AgentKind, from: u64) -> io::Result<Reader>`
    - `Reader::read_available(&mut self, limit: usize) -> io::Result<ReadOutcome>`
    - `pub enum ReadOutcome { Entries(Vec<ChatEntry>), Reset }`. 파일 길이가 커서보다 작으면 `Reset`
  - 텍스트는 `MAX_TEXT`, 요약은 `MAX_SUMMARY`로 자른다. 도구 요약은 Bash면 명령, 파일 도구면 경로, 그 밖에는 도구 이름이다.

- [ ] **Step 1: 실제 줄 수집** — 맥미니에서 Task 3에 쓴 세션의 Claude transcript(`~/.claude/projects/…/<session>.jsonl`)와 Codex rollout 파일에서 종류별 줄을 2~3개씩 고른다. 사용자 메시지, 어시스턴트 텍스트, 도구 호출, 도구 결과, 메타 줄이 대상이다. 경로·이름·토큰·내용은 가린 사본으로 fixtures에 둔다. 사본마다 에이전트 버전을 적는다.
- [ ] **Step 2: 실패하는 테스트 작성**
  - `claude_lines_map_to_items` / `codex_lines_map_to_items`: fixture 줄마다 기대 `ChatItem` 목록을 단정한다.
  - `unknown_lines_are_ignored`: 메타 줄과 모르는 `type`은 빈 벡터다.
  - `oversized_and_broken_lines_are_skipped`: 1 MiB를 넘는 줄과 깨진 JSON 줄 사이의 정상 줄 두 개가 나오고, 커서가 계속 앞으로 간다.
  - `reader_resumes_from_cursor`: 처음 3개를 읽은 커서로 다시 열면 4번째부터 나온다.
  - `reader_detects_truncation`: 파일을 더 짧게 다시 쓰면 `Reset`.
  - `partial_last_line_waits`: 개행 없는 마지막 줄은 다음 읽기까지 내지 않는다.
- [ ] **Step 3: 실패 확인** — `cargo test -p krill-core --test transcript` → FAIL.
- [ ] **Step 4: 구현** — 위 인터페이스대로 쓴다.
- [ ] **Step 5: 통과 확인** — 같은 명령 → PASS.
- [ ] **Step 6: 커밋** — `feat(core): Claude·Codex transcript 해석기 추가`

---

### Task 5: Chat 구독과 답장 RPC

**Files:**
- Create: `crates/krill-daemon/src/chat.rs`
- Modify: `crates/krill-protocol/src/agent.rs`, `crates/krill-protocol/src/api.rs`(`METHODS`), `crates/krill-daemon/src/server/methods.rs`(`open_channel`에 chat 추가), `crates/krill-daemon/src/server/streams.rs`(채널 종류)
- Test: `crates/krill-daemon/tests/rpc/chat.rs`

**Interfaces:**
- Consumes: Task 2 `Record.session`, Task 4 `Reader`·`ChatEntry`
- Produces:
  - `CHAT_SUBSCRIBE = "chat.subscribe"`: `{ id: TermId, cursor: Option<u64> }` → `{ channel: u32, transcript: String }`. 세션 정보가 없으면 `-32013 "no_transcript"`
    - 채널은 NDJSON으로 `{"type":"entry", ...ChatEntry}`, `{"type":"reset"}`, `{"type":"caught_up"}`을 보낸다.
    - `cursor`가 없으면 마지막 200개 항목부터 보내고 `caught_up`을 보낸다.
  - `CHAT_REPLY = "chat.reply"`: `{ id, text: String }`(최대 16 KiB). 텍스트를 bracketed paste(`ESC[200~`…`ESC[201~`)로 감싸 넣은 뒤 `\r`를 보낸다.
- 동작:
  - 구독 채널마다 다음 때 `read_available`을 부른다: 그 터미널의 `Status`·`Agent` 이벤트, 크레딧이 돌아올 때, 마지막 읽기 뒤 2초.
  - 2초 재확인은 구독이 열려 있을 때만 연결 워커의 기존 대기 주기에서 처리한다. 새 상주 스레드는 만들지 않는다.
  - 세션의 transcript가 바뀌면(새 세션) `reset` 후 새 파일 처음부터 보낸다.
  - 원격 연결도 같은 채널을 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성** — 테스트는 터미널을 만들고 `agent.session.report`로 임시 JSONL 경로를 등록한다.
  - `subscribe_sends_tail_then_caught_up`: 250줄 파일이면 엔트리 200개 뒤 `caught_up`이 온다.
  - `appended_lines_arrive_after_status_event`: 줄을 덧붙이고 `status.report state=working`을 보내면 1초 안에 새 엔트리가 온다.
  - `appended_lines_arrive_without_events`: 이벤트 없이 덧붙여도 3초 안에 온다.
  - `truncated_file_sends_reset`: 파일을 짧게 다시 쓰면 `reset` 뒤 새 내용이 온다.
  - `reply_wraps_bracketed_paste`: `cat -v`를 실행하는 터미널에 `chat.reply{text:"안녕\n둘째 줄"}`을 보내면 출력에 `^[[200~안녕`과 `^[[201~`가 보인다.
  - `no_session_is_error`: 세션 정보가 없는 터미널은 `-32013`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test rpc chat` → FAIL.
- [ ] **Step 3: 구현** — 위 동작대로 쓴다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon` → PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): Chat 대화 구독과 답장 RPC 추가`

---

### Task 6: Files·Changes — git status와 diff RPC

**Files:**
- Create: `crates/krill-core/src/git/status.rs`, `crates/krill-protocol/src/git.rs`, `crates/krill-daemon/src/server/methods/git.rs`
- Modify: `crates/krill-core/src/git.rs`(모듈 등록, 기존 `run` 재사용), `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/api.rs`(`METHODS`), `crates/krill-daemon/src/server/methods.rs`
- Test: `crates/krill-core/tests/git_status.rs`, `crates/krill-daemon/tests/rpc/git.rs`

**Interfaces:**
- Produces (`krill_protocol::git`):
  - `GIT_STATUS = "git.status"`: `{ path: String }` → `GitStatus { root: String, branch: Option<String>, ahead: u32, behind: u32, entries: Vec<GitEntry>, truncated: bool }`
  - `pub struct GitEntry { pub path: String, pub orig_path: Option<String>, pub index: char, pub worktree: char }`. 항목은 최대 2000개
  - `GIT_DIFF = "git.diff"`: `{ path: String, file: String, staged: bool }` → `{ text: String, truncated: bool, binary: bool }`
  - 저장소가 아니면 `-32014 "not_a_repository"`
- Produces (`krill_core::git`):
  - `status(path: &Path) -> Result<GitStatus, GitError>`: `git status --porcelain=v2 -z --branch --untracked-files=normal`
  - `diff(path: &Path, file: &str, staged: bool) -> Result<GitDiff, GitError>`: `git diff [--cached] --no-color --no-ext-diff -- <file>`. 추적하지 않는 파일은 `--no-index /dev/null <file>`. 출력 상한은 기존 `capture`의 1 MiB이고, 상한에 닿으면 `truncated: true`

- [ ] **Step 1: 실패하는 테스트 작성** — 임시 git 저장소를 만든다(`git init`, 사용자 설정은 `-c`로).
  - `status_lists_modified_staged_untracked_renamed`: 네 상태가 각각 올바른 `index`/`worktree` 글자로 나온다.
  - `status_handles_spaces_and_hangul_names`: `한글 파일.txt`가 그대로 나온다.
  - `status_reports_branch_ahead`: 원격 추적 브랜치보다 한 커밋 앞서면 `ahead: 1`.
  - `diff_untracked_file_shows_additions`, `diff_staged_vs_worktree_differ`
  - `diff_large_file_is_truncated`: 2 MiB 변경이면 `truncated: true`.
  - `binary_diff_flagged`: 바이너리 파일이면 `binary: true`.
  - `not_a_repository_error`(daemon): 임시 빈 폴더면 `-32014`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test git_status` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core && cargo test -p krill-daemon && scripts/check-rust.sh` → PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): Files·Changes용 git status와 diff RPC 추가`
