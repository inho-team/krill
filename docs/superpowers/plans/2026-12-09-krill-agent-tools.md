# krill 에이전트 도구(cli·orchestration·browser use·computer use) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 `krill` CLI로 터미널을 읽고 기다리고, worktree에 워커를 띄워 메시지로 협업하고, 브라우저와 macOS 앱을 조작하게 한다.

**Architecture:** 데몬 RPC를 넓히고(protocol → core → daemon → client → CLI), 상태는 세션별 SQLite 하나에 둔다. 외부 도구(`git`, `agent-browser`, computer use helper)는 요청 때만 실행하고 유휴 시 끈다. 대기와 깨우기는 이벤트·Condvar 기반이며 상주 폴링 루프가 없다.

**Tech Stack:** Rust 1.96.1, 기존 크레이트 + `rusqlite`(bundled). Swift 6(computer use helper, macOS만).

**Spec:** `docs/superpowers/specs/2026-12-09-krill-agent-tools-design.md`

## Global Constraints

- 1단계 계획(`2026-12-08-krill-phase1.md`)의 Global Constraints를 모두 따른다(lint, 계층, `mod.rs` 금지, 배포 코드의 `unwrap`·인덱스 접근 금지, 영어 주석, `check-rust.sh` 통과 후 커밋, 커밋 형식과 `Co-Authored-By` 줄).
- 새 RPC 이름은 `term.*`, `repo.*`, `worktree.*`, `orch.*`, `browser.*`, `computer.*`이고 `api::METHODS`에 추가한다. `hello::PROTOCOL`은 올리지 않는다(메서드 목록으로 협상한다).
- OS 분기는 각 크레이트의 `platform.rs` 뒤에만 둔다. Windows에서 browser는 동작해도 되지만 테스트하지 않고, computer는 `computer_unsupported`를 돌려준다.
- 외부 도구를 실행하는 테스트는 기본으로 건너뛴다. 실제 도구 테스트는 `KRILL_TEST_GIT=1`(git은 CI에 있으므로 기본 실행해도 된다), `KRILL_TEST_BROWSER=1`, `KRILL_TEST_COMPUTER=1`로 켠다.
- 사용자 전역 파일에 쓰는 코드는 `~/.claude.json` trust 키 하나뿐이다. 테스트는 `HOME`을 임시 경로로 바꿔 실행한다.
- 오류 코드 문자열은 `krill_protocol::errors`의 상수로만 쓴다.

## Review Focus

1. **권한 대화상자에 pointer가 들어감:** Blocked이거나 1.5초 안에 사람 입력이 있으면 쓰지 않는다. → Task 8 `pointer_held_while_blocked`, `pointer_held_after_human_input`.
2. **중복 전달과 중복 시작:** 같은 request id로 재시도하면 같은 결과를 돌려주고, 부작용은 한 번만 일어난다. → Task 7 `receipt_replays_same_result`, Task 9 `worker_start_retry_spawns_once`.
3. **유휴 프로세스 잔존:** 세션 정리와 helper 유휴 종료. → Task 11 `orphan_sessions_closed_on_start`, Task 13 `helper_exits_after_idle`.
4. **helper 상대 검증:** krill 데몬이 아닌 프로세스의 접속을 거부한다. → Task 12 수동 검증 항목.
5. **`~/.claude.json` 보존:** trust 키 외 내용이 그대로다. → Task 6 `claude_trust_preserves_other_keys`.

---

### Task 1: 공통 오류·출력 계약

**Files:**
- Create: `crates/krill-protocol/src/errors.rs`
- Modify: `crates/krill-protocol/src/rpc.rs`(`RpcError.data: Option<Value>`, `#[serde(default, skip_serializing_if)]`), `crates/krill-protocol/src/lib.rs`
- Modify: `crates/krill/src/output.rs`, `crates/krill/src/commands.rs`(오류 출력)

**Interfaces:**
- `errors::{NOT_FOUND, TIMEOUT, TERMINAL_REQUIRED, SELECTOR_AMBIGUOUS, REQUEST_CONFLICT, WORKER_IDENTITY_CHANGED, BROWSER_UNAVAILABLE, BROWSER_ERROR, BROWSER_STALE_REF, BROWSER_DIALOG_OPEN, COMPUTER_UNSUPPORTED, COMPUTER_ERROR, GIT_FAILED, INVALID_PARAMS}: &str`
- `RpcError::with_next(code: i32, message: &str, next: &str) -> RpcError`
- CLI: `output::ok(result: &impl Serialize, as_json)`, `output::fail(error: &Error, as_json)`. JSON 형식은 spec의 "`--json` 출력".

- [ ] 옛 응답(`data` 없음)도 역직렬화되는 테스트를 쓴다.
- [ ] `--json` 실패 출력이 stdout 한 줄 `{"ok":false,...}`이고 종료 코드 1인지 CLI 테스트를 쓴다.
- [ ] 구현하고 `scripts/check-rust.sh`를 통과시킨 뒤 커밋한다: `feat(protocol): 문자열 오류 코드와 json 응답 형식 추가`.

### Task 2: `terminal` 명령 그룹과 별칭

**Files:**
- Create: `crates/krill/src/commands/terminal.rs`
- Modify: `crates/krill/src/commands.rs`

**Interfaces:**
- `krill terminal {list,show,send,create,close,rm,attach,status,events}`. 지금의 평평한 명령은 `#[command(hide = true)]` 별칭으로 남긴다.
- `--terminal <id>`를 생략하면 `KRILL_TERMINAL_ID`, 둘 다 없으면 `terminal_required`.
- `terminal show`는 `TermInfo` 하나를 출력한다.

- [ ] 별칭과 새 이름이 같은 RPC를 부르는지 파싱 테스트를 쓴다.
- [ ] 구현, 검사, 커밋: `feat(cli): terminal 명령 그룹 추가`.

### Task 3: `term.read`

**Files:**
- Create: `crates/krill-core/src/text.rs`(ANSI 제거·줄 분할)
- Modify: `crates/krill-protocol/src/api.rs`(`TERM_READ`, `TermReadParams { id, cursor: Option<u64>, limit: Option<u32> }`, `TermReadResult { state, lines: Vec<String>, next_cursor: u64, oldest_cursor: u64, truncated: bool, limited: bool }`)
- Modify: `crates/krill-daemon/src/server/methods.rs`, `crates/krill-daemon/src/runtime.rs`(꼬리 스냅샷 읽기 함수)
- Modify: `crates/krill/src/commands/terminal.rs`(`read`, `--cursor`, `--limit`)

**동작:** 기본 120줄, 최대 2000줄. cursor가 꼬리 시작보다 앞이면 `truncated: true`로 꼬리 시작부터 준다. CSI·OSC·DCS를 지우고 `\r\n`/`\r`을 정리한다. 줄 중간에서 끝나면 마지막 불완전 줄은 `next_cursor`에 포함하지 않는다.

- [ ] `text.rs` 단위 테스트: 색 코드, OSC 7501, 커서 이동, 조각난 이스케이프, UTF-8 경계.
- [ ] 데몬 통합 테스트: `printf` 출력 후 read, cursor로 이어 읽기.
- [ ] 구현, 검사, 커밋: `feat(daemon): terminal read 추가`.

### Task 4: `term.wait`와 사람 입력 시각

**Files:**
- Modify: `crates/krill-protocol/src/api.rs`(`TERM_WAIT`, `TermWaitParams { id, r#for: WaitFor, timeout_ms: Option<u64> }`, `WaitFor { Exit, Idle }`, `TermWaitResult { satisfied, state, agent: Option<AgentState>, exit_code: Option<i32> }`)
- Modify: `crates/krill-daemon/src/runtime.rs`, `runtime/state.rs`(`last_human_input: Option<Instant>`), `viewers.rs`(뷰어 입력 시 갱신), `server/methods.rs`
- Modify: `crates/krill-client/src/connect.rs`(`call_with_timeout` 사용 확인)
- Modify: `crates/krill/src/commands/terminal.rs`(`wait --for exit|idle --timeout-ms`)

**동작:** 이벤트 구독으로 기다린다. Blocked면 바로 `satisfied:false`. timeout이면 `timeout` 오류. CLI는 이 호출의 timeout을 `timeout_ms + 5000`으로 잡는다. `terminal send`(SEND RPC)와 attach 입력이 `last_human_input`을 갱신한다. orchestration pointer는 내부 함수로 쓰므로 갱신하지 않는다.

- [ ] 테스트: 종료하는 프로그램에 `wait --for exit`, OSC로 idle을 보내는 가짜 에이전트에 `wait --for idle`, blocked 즉시 반환, timeout.
- [ ] 구현, 검사, 커밋: `feat(daemon): terminal wait와 사람 입력 시각 추가`.

### Task 5: `krill.db` 저장소 기반

**Files:**
- Create: `crates/krill-core/src/store.rs`, `crates/krill-core/src/store/migrations.rs`
- Modify: `crates/krill-core/Cargo.toml`(`rusqlite = { version = "=<최신>", features = ["bundled"] }`), `Cargo.lock`, 필요하면 `deny.toml`
- Modify: `crates/krill-protocol/src/paths.rs`(`SessionPaths::db()`)
- Create: `crates/krill-daemon/src/store_handle.rs`(지연 열기, 5분 유휴 닫기)

**Interfaces:**
- `store::Store::open(path) -> Result<Store, StoreError>`: WAL, `cache_size=-2048`, `busy_timeout=5000`, `foreign_keys=ON`, 마이그레이션 적용.
- `Store::tx<T>(&mut self, f: impl FnOnce(&Transaction) -> Result<T, StoreError>) -> Result<T, StoreError>`
- 마이그레이션 1: `repos`, `worktrees`, `runs`, `tasks`, `dispatches`, `messages`, `receipts`. 컬럼은 spec 기준으로 빌더가 정한다.
- 데몬: `StoreHandle::with<T>(&self, f) -> Result<T, ...>`. 처음 호출 때 열고, 마지막 사용 뒤 5분이 지나면 다음 호출이나 정리 시점에 닫는다. 별도 스레드를 두지 않는다.

- [ ] `cargo deny check`로 `rusqlite`·`libsqlite3-sys` 라이선스를 확인한다. 허용 목록 밖이면 멈추고 보고한다.
- [ ] 테스트: 빈 DB 마이그레이션, 재오픈 시 버전 유지, 트랜잭션 롤백.
- [ ] 구현, 검사, 커밋: `feat(core): SQLite 저장소와 첫 마이그레이션 추가`.

### Task 6: repo·worktree

**Files:**
- Create: `crates/krill-core/src/git.rs`(git CLI 실행·출력 파싱), `crates/krill-core/src/worktree.rs`(이름·경로·선택자 규칙, DB 접근)
- Modify: `crates/krill-protocol/src/api.rs`(`REPO_ADD/LIST/SHOW/SET_BASE`, `WORKTREE_CREATE/LIST/SHOW/RM/SET`, 타입)
- Modify: 데몬 `server/methods.rs`(`methods/` 하위 모듈로 나눠도 된다)
- Create: `crates/krill/src/commands/repo.rs`, `crates/krill/src/commands/worktree.rs`, `crates/krill/src/agents/trust.rs`

**동작:**
- 경로 `~/krill/worktrees/<repo>/<name>`(`KRILL_WORKTREES`로 바꿀 수 있다. 테스트용). 브랜치 = name, 충돌 시 `-2`부터 접미사.
- base 해석: `--base`, 그다음 `origin/<기본>`, 그다음 로컬 기본. 생성 전 `git fetch origin <기본>`(실패는 경고).
- `worktree current`는 CLI가 cwd로 해석해 `path:` 선택자로 보낸다.
- `rm`은 `git worktree remove`(+`--force`), `--delete-branch`면 `git branch -D`. `current` 선택자를 거부한다.
- setup: `krill.toml`의 `[worktree] setup`을 새 터미널(label `setup`, cwd=worktree)에서 `sh -c`로 실행한다.
- trust(CLI 쪽, `agents/trust.rs`): Claude는 `~/.claude.json`을 읽어 `projects[path].hasTrustDialogAccepted = true`만 설정하고 임시 파일 + rename으로 쓴다. 파일이 없으면 만들지 않고 건너뛴다. Codex는 krill 전용 `CODEX_HOME/config.toml`에 trust 줄을 추가한다(이미 있으면 그대로 둔다).
- `TermInfo.worktree`: 터미널 생성 시 cwd가 worktree 안이면 그 id를 기록한다.

- [ ] 테스트(임시 git 저장소): 생성·이름 충돌·base 대체·선택자 모호·rm 거부·삭제.
- [ ] 테스트: `claude_trust_preserves_other_keys`(임의 키와 숫자 형식이 바뀌지 않는다), Codex trust 중복 방지.
- [ ] 구현, 검사, 커밋: `feat(core): repo·worktree 명령 추가`, `feat(cli): worktree trust 사전 설정 추가`.

### Task 7: `agent launch`와 멱등 receipt

**Files:**
- Create: `crates/krill/src/commands/agent.rs`
- Modify: `crates/krill/src/agents.rs`(프롬프트·모델 인자)
- Modify: `crates/krill-protocol/src/api.rs`(`RunParams`에 `agent: Option<AgentKind>`, `request_id: Option<String>`)
- Create: `crates/krill-core/src/receipts.rs`

**동작:**
- `krill agent launch --agent claude|codex [--worktree sel] [--prompt|--prompt-file] [--model]`. CLI가 argv를 준비하고 프롬프트를 마지막 인자로 붙여 `run`을 부른다.
- `krill agent installed`는 PATH에 claude·codex가 있는지 출력한다.
- receipt: `(caller, request_id)`가 있으면 payload 해시를 비교해 같으면 저장된 결과를, 다르면 `request_conflict`를 돌려준다. `run`·`worktree.create`·이후 orchestration 변경 명령이 쓴다.

- [ ] 테스트: `receipt_replays_same_result`, `receipt_conflict_on_different_payload`, 같은 request id로 `run` 두 번 → 터미널 1개.
- [ ] 구현, 검사, 커밋: `feat(cli): agent launch와 요청 멱등 처리 추가`.

### Task 8: orchestration 저장과 깨우기 엔진

**Files:**
- Create: `crates/krill-core/src/orch.rs`, `orch/messages.rs`, `orch/tasks.rs`, `orch/delivery.rs`(보류 판정 순수 함수), `orch/preamble.rs`
- Create: `crates/krill-daemon/src/orch.rs`(전달 시도, 보류 타이머, waiter)

**Interfaces:**
- `delivery::decide(term: &TermSnapshot, now: Instant) -> Decision { Deliver, Hold(HoldReason) }`. `HoldReason { Exited, Blocked, HumanInput, NotAgent, Waiting }`.
- 데몬: 메시지 저장 → `try_deliver(to)`. 보류면 대기 목록에 넣고, 상태 이벤트(`Event::Status`, `Event::Exited`)나 2초 타이머로 재시도한다. 타이머 스레드는 대기 목록이 비면 끝난다.
- pointer: spec 문구를 쓰고 500 ms 뒤 `\r`. 읽지 않은 pointer가 이미 있으면 다시 넣지 않는다.
- waiter: `Mutex<HashMap<TermId, Vec<Arc<WaitSlot>>>>` + Condvar. waiter가 있으면 pointer 대신 깨운다.

- [ ] `delivery.rs` 표 테스트: 각 HoldReason, Working인 claude는 Deliver.
- [ ] 데몬 테스트(가짜 에이전트 = OSC 7501을 내는 스크립트): `pointer_held_while_blocked`, `pointer_held_after_human_input`, `pointer_delivered_when_idle_after_hold`, `pointer_not_duplicated`.
- [ ] 구현, 검사, 커밋: `feat(core): orchestration 메시지 저장과 깨우기 추가`.

### Task 9: orchestration RPC와 CLI

**Files:**
- Modify: `crates/krill-protocol/src/api.rs`(`ORCH_*` 메서드와 타입)
- Create: 데몬 `server/methods/orch.rs`
- Create: `crates/krill/src/commands/orchestration.rs`(+ 하위 모듈)

**명령:** spec의 MVP 목록. `worker-start`는 CLI가 (1) `orch.worker_prepare`로 run·task·dispatch와 preamble을 받고 (2) worktree를 정하고 (3) 에이전트 argv를 준비해 (4) `orch.worker_spawn`으로 띄운다. (1)과 (4)는 같은 request id를 쓴다.
- `worker_done` 수신 시 task 완료, 후속 task ready 승격, 코디네이터에게 메시지, `--keep-open`이 없으면 120초 뒤 워커 터미널 SIGTERM.
- 신원: 보고 터미널 = dispatch 워커 터미널이고 holder pid가 같아야 한다.
- `check --wait`는 기본 120초, stderr keepalive 15초.
- 출력: `next` 필드를 마지막에 둔다.

- [ ] 통합 테스트(가짜 에이전트 둘): worker-start → 워커가 `send --type question` → 코디네이터에 pointer → `check` → `reply` → 워커 `check` → `worker_done` → task completed, 후속 task ready.
- [ ] `worker_start_retry_spawns_once`, `report_from_other_terminal_rejected`, 데몬 재시작 후 메시지 유지.
- [ ] 구현, 검사, 커밋: `feat(cli): orchestration 명령 추가`.

### Task 10: 에이전트용 skill 문서

**Files:**
- Create: `skills/krill-cli/SKILL.md`, `skills/krill-orchestration/SKILL.md`
- Create: `crates/krill/src/commands/skills.rs`(`krill skills install`, `list`)

- [ ] 문서는 영어(에이전트용 계약)로 쓰고 명령·출력·오류 코드를 실제 구현에 맞춘다.
- [ ] `install`은 덮어쓰기 전에 차이가 있으면 알리고 `--force`가 있어야 바꾼다.
- [ ] 커밋: `docs(skills): krill 에이전트 안내 추가`.

### Task 11: browser use

**Files:**
- Create: `crates/krill-core/src/browser.rs`(명령 → batch 토큰, 환경 격리, 출력 파싱, 오류 변환)
- Create: 데몬 `browser.rs`(실행, 버전 확인, timeout·연속 실패, 시작 시 고아 정리, `rm` 시 정리)
- Modify: protocol(`BROWSER_EXEC { terminal, commands: Vec<Vec<String>>, timeout_ms }` → `{ results: Vec<Value> }`), `BROWSER_CLOSE`
- Create: `crates/krill/src/commands/browser.rs`

**동작:** spec의 "4. browser use". 스크린샷 경로는 CLI가 `--path`를 정해 토큰으로 넘긴다. `fill --value-stdin`은 CLI가 stdin을 읽어 토큰에 넣는다(argv 대신 batch JSON으로 가므로 노출되지 않는다).

- [ ] 단위 테스트: 토큰 변환, 환경 변수 격리(`AGENT_BROWSER_*` 제거), 오류 분류, `lifecycle` 필드 무시.
- [ ] 가짜 `agent-browser` 스크립트(PATH 앞에 둠)로 데몬 테스트: 버전 불일치, timeout 3회 뒤 close, `orphan_sessions_closed_on_start`.
- [ ] `KRILL_TEST_BROWSER=1` 통합 테스트: 실제 agent-browser로 `data:` URL을 열고 snapshot·click.
- [ ] 구현, 검사, 커밋: `feat(daemon): browser use 추가`.

### Task 12: computer use helper 포크(Swift)

**Files:**
- Create: `native/computer-use-macos/`(orca 원본에서 복사 후 수정), `native/computer-use-macos/Info.plist.in`
- Modify: `THIRD_PARTY.md`(orca MIT 고지와 출처 해시)
- Modify: `scripts/install.sh`(Swift 빌드, `.app` 조립, `krill-dev` 서명, `~/.krill/apps/` 설치. Swift가 없으면 건너뜀), `docs/krill/install.md`

**변경:** spec의 "5. computer use"의 helper 항목(번들 ID, 권한 UI 제거, 상대 검증 교체, 120초 유휴 종료).

- [ ] `swift build -c release`와 `swift test`가 통과한다.
- [ ] 수동 검증(사용자에게 먼저 알린다): `--permission-status`, krill 데몬이 아닌 프로세스(예: `nc -U`)로 접속하면 거부.
- [ ] 커밋: `feat(computer): macOS helper 포크와 설치 추가`.

### Task 13: computer use 데몬·CLI

**Files:**
- Create: `crates/krill-protocol/src/computer.rs`(helper 줄 JSON 요청·응답 타입, `COMPUTER_CALL` RPC)
- Create: 데몬 `computer.rs` + `platform/macos` 기동(`open -g -n -a`), 소켓·토큰 디렉터리, 연결 재사용, 120초 유휴 시 `terminate`
- Create: `crates/krill/src/commands/computer.rs`(MVP 명령, 스크린샷 파일 저장, `wait` 폴링, `permissions`)

- [ ] 단위 테스트: 요청 직렬화가 orca 프로토콜과 같은 형태, 앱 선택자 파싱.
- [ ] 가짜 helper(줄 JSON 에코 서버)로 데몬 테스트: `helper_exits_after_idle`, 연결 끊김 후 재기동.
- [ ] Windows에서 `computer_unsupported`.
- [ ] `KRILL_TEST_COMPUTER=1` 수동 스모크: TextEdit에 `type-text`, `get-app-state`.
- [ ] 구현, 검사, 커밋: `feat(computer): computer use 명령 추가`.

### Task 14: 메모리 재측정과 스모크

- [ ] `scripts/measure-memory.sh`를 1단계 조건(터미널 10개)으로 돌린다. DB 닫힘·열림 두 상태를 기록하고 1단계 대비 +5 MB 이하인지 확인한다.
- [ ] 실제 Claude 코디네이터 + Codex 워커로 orchestration 스모크를 1회 하고, browser·computer 스모크를 각 1회 한다(사용자에게 먼저 알린다).
- [ ] 결과 요약을 `docs/krill/`에 적고 커밋한다: `docs(krill): 에이전트 도구 측정과 스모크 결과`.

## 병행과 배정

- 순서: 1 → 2 → (3, 4) → 5 → 6 → 7 → 8 → 9 → 10. 11은 1 뒤, 12는 언제든, 13은 1·12 뒤에 시작할 수 있다.
- 같은 파일(`api.rs`, `methods.rs`, `commands.rs`)을 동시에 고치는 작업은 순서대로 통합한다. 병행 작업은 새 모듈 파일 위주로 나누고, 공용 파일의 등록 줄만 통합할 때 합친다.
