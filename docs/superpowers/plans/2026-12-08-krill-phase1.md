# krill 1단계(데몬·holder·CLI) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS·Linux에서 터미널을 살려 두고 에이전트 상태를 아는 krill 데몬, 그 데몬과 별도 프로세스로 PTY를 소유하는 holder, 데몬에 붙는 `krill` CLI를 만든다.

**Architecture:** herdr-core v0.1.23의 holder·프레임·Unix 플랫폼·터미널/상태 로직을 프로젝트 lint와 크레이트 계층에 맞게 선별 이식한다. holder는 `krill-daemon` 실행 파일의 `hold` 하위 모드(별도 프로세스)이고, 데몬은 고정 서비스 하나·잠금 하나로 세대를 1개로 유지한다. 화면은 VT 해석 없이 제한된 원시 출력 꼬리 + 실시간 스트림으로 다시 붙인다.

**Tech Stack:** Rust 1.96.1(edition 2024), `serde`/`serde_json`, `clap`, `tokio`(current-thread), `nix`/`rustix`(Unix FFI 대체), launchd LaunchAgent, systemd user 서비스.

**Spec:** `docs/superpowers/specs/2026-12-08-krill-phase1-design.md`

**실측 근거:** 원본 `hc`(맥미니, 셸 10개, 꼬리 찬 상태) core + holder footprint 73.76 MB로 75 MB 기준 PASS(Dispatch `ctx_b3dfab618fd1`). 이 중 49.38 MB는 core가 libghostty-vt 화면 이력을 유지하는 데 썼다. 이 계획은 VT를 쓰지 않으므로 그 몫이 빠진다(holder 20.79 MB는 꼬리 10 MiB 포함).

**이식 출처:** `~/orca/external/herdr-core` 태그 v0.1.23(`d21484342a1431b018f41e753b328ad049983649`). 아래 "출처"는 `crates/herdr-core/` 기준 경로다. 이식 감사(Dispatch `ctx_4d431dc1b39c`)의 분류를 따른다.

## Global Constraints

- 모든 코드는 루트 `CLAUDE.md` 규칙을 따른다: `Cargo.toml` lint 전부 deny, 예외는 가장 좁은 범위의 `#[expect(lint, reason = "...")]`, `#[allow]` 금지, `mod.rs` 금지(`foo.rs` + `foo/`), 함수 80줄·인자 6개·중첩 4단계 이하, 배포 코드에서 `unwrap`/`expect`/`panic!`/`println!`/인덱스 접근 금지, 주석은 영어.
- 새 크레이트는 `crates/<name>/` + `architecture.toml [crates]` 등록 + `[lints] workspace = true`. 계층: `krill-protocol`=protocol, `krill-core`=core, `krill-daemon`=daemon, `krill-client`=client, `krill`=frontend.
- 모든 커밋 전에 `scripts/check-rust.sh` 통과(`cargo fmt`, `clippy -D warnings`, `cargo doc`, `cargo test`, `cargo deny`). `Cargo.lock` 커밋.
- 외부 crate는 crates.io만, `deny.toml` 라이선스 허용 목록 안. git 의존성·와일드카드 버전 금지. Zig·libghostty-vt를 쓰지 않는다.
- `unsafe`는 `krill-core`의 `platform/unix.rs`(와 필요 시 `krill-daemon`의 `platform/macos.rs`)에서만 `#![expect(unsafe_code, reason = "...")]`로 연다. 가능한 호출은 `nix`/`rustix`의 안전한 API로 바꾼다.
- OS 분기(`#[cfg]`)는 `platform.rs` 뒤에만 둔다. Windows는 같은 인터페이스의 스텁이 `Error::Unsupported`를 돌려주고, CI(macOS·Windows)에서 빌드·테스트가 통과해야 한다. Unix 전용 테스트는 `#[cfg(unix)]` 테스트 파일에 둔다.
- herdr-core에서 옮긴 파일 첫머리에 `// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/<path>, Apache-2.0.` 주석을 단다. 저장소 루트 `THIRD_PARTY.md`에 herdr-core의 출처·해시·Apache-2.0 전문 위치를 적는다.
- 환경 변수 접두사 `KRILL_`. 격리 세션은 `KRILL_SESSION=<name>`(기본 `default`), 데이터 루트는 `KRILL_HOME`(기본 `~/.krill`). 세션 경로: `<KRILL_HOME>/sessions/<session>/`(`core.sock`, `core.lock`, `start.lock`, `holders/<build>-<pid>.sock`, `state.json`).
- 메모리 상한: 출력 꼬리 터미널당 1 MiB(`TAIL_BYTES = 1 << 20`), 뷰어 미전송 큐 4 MiB(`MAX_PENDING`), holder→core 백로그 8 MiB, 프레임 페이로드 최대 16 MiB.
- 테스트 데몬·holder는 항상 임시 `KRILL_HOME`과 고유 `KRILL_SESSION`으로 띄우고, 테스트 끝에 자기 PID만 정리한다. 실서비스(LaunchAgent)를 테스트에서 건드리지 않는다.
- 커밋 메시지 `영역(범위): 한국어 요약`(예 `feat(protocol): …`), 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 빌드·테스트는 맥미니(`~/orca/projects/krill`)에서 한다. 이 맥북은 `~/.cargo/registry`가 연결 안 된 외장 볼륨을 가리켜 외부 crate 빌드가 실패한다(사용자 설정, 바꾸지 않는다).

## Review Focus

1. **분리 중 터미널 질의:** 아무 뷰어도 없을 때 프로그램이 `ESC[6n`(커서 위치)·`ESC[c`(DA1)를 보내면 응답이 없어 시작이 멈출 수 있다(Codex·Claude TUI 시작 시). 기대: 뷰어가 없으면 holder가 최소 응답(`ESC[1;1R`, `ESC[?62c`)을 돌려주고, 뷰어가 있으면 뷰어가 답한다. → Task 7 테스트 `query_without_viewer_gets_minimal_reply`.
2. **다시 붙을 때 전체 화면 TUI:** 1 MiB 꼬리가 alternate screen 진입을 잘라 먹으면 화면이 깨진다. 기대: attach 직후 데몬이 PTY 크기를 (rows-1)→rows로 바꿔 SIGWINCH로 다시 그리게 하고, 꼬리 재생은 깨끗한 경계(ESC 시퀀스 중간이 아님)에서 시작한다. → Task 4 `trim_never_starts_inside_escape`, Task 9 `attach_nudges_resize_after_replay`.
3. **OSC가 읽기 경계에서 쪼개짐/꼬리에서 밀려남:** 기대: 조각난 7501도 한 번만 인식되고, 최신 상태는 꼬리와 별도로 보존돼 데몬 교체 뒤에도 남는다. → Task 3 `split_across_chunks_parses_once`, Task 8 `status_survives_core_restart_after_tail_overflow`.
4. **마지막 터미널 종료와 새 spawn 경합:** 기대: 빈 holder는 예약된 spawn이 없을 때만 종료하고, 경합한 spawn은 새 holder로 가거나 성공한다(유실 없음). → Task 7 `empty_holder_exits_only_without_pending_spawn`.
5. **오래된 확인(seen)이 새 done을 지움:** 기대: seen은 보고 sequence에 귀속돼, 확인 이후 온 done은 다시 Done으로 보인다. → Task 5 `stale_ack_does_not_clear_newer_done`.

---

### Task 1: 작업 공간과 프레임 프로토콜(`krill-protocol`)

**Files:**
- Create: `crates/krill-protocol/Cargo.toml`, `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/wire.rs`, `crates/krill-protocol/src/rpc.rs`, `crates/krill-protocol/src/hello.rs`, `crates/krill-protocol/tests/wire.rs`
- Create: `THIRD_PARTY.md`
- Modify: `architecture.toml` (`[crates]`에 `krill-protocol = "protocol"`)
- 출처: `src/wire.rs`, `src/rpc.rs`

**Interfaces:**
- Produces:
  - `wire::{HEADER: usize = 9, MAX_PAYLOAD: usize = 16 << 20, WINDOW: usize = 256 * 1024, MAX_PENDING: usize = 4 << 20}`
  - `wire::Kind { Data = 0, Credit = 1, Close = 2, Resize = 3 }` (`TryFrom<u8>`)
  - `wire::Frame { channel: u32, kind: Kind, payload: Vec<u8> }`
  - `wire::encode(frame: &Frame) -> Result<Vec<u8>, WireError>` (형식 `[channel u32 LE][kind u8][len u32 LE][payload]`)
  - `wire::FrameReader::new() -> Self`, `push(&mut self, bytes: &[u8])`, `next(&mut self) -> Result<Option<Frame>, WireError>`
  - `wire::WireError { TooLarge { len: usize }, UnknownKind(u8) }` (`thiserror` 없이 수동 `Display`/`Error`)
  - `rpc::Request { id: u64, method: String, params: serde_json::Value }`, `rpc::Response { id: u64, result: Result<serde_json::Value, RpcError> }`, `rpc::RpcError { code: i32, message: String }`
  - `hello::Hello { protocol: u32, build_id: String, methods: Vec<String> }`, `hello::PROTOCOL: u32 = 1`, `hello::check(client: &Hello, server: &Hello) -> Result<(), Mismatch>`

- [ ] **Step 1:** `THIRD_PARTY.md`(herdr-core 출처·해시·Apache-2.0)와 빈 `krill-protocol` 크레이트를 만들고 `architecture.toml`에 등록한다. Run `scripts/check-rust.sh` → `check-rust: OK`.
- [ ] **Step 2: 실패하는 테스트 작성** `tests/wire.rs`: `roundtrip_every_kind`(4종 encode→push→next 동일), `split_header_and_payload_across_pushes`(1바이트씩 push해도 한 프레임), `oversize_len_is_rejected`(len = `MAX_PAYLOAD + 1` 헤더 → `WireError::TooLarge`), `unknown_kind_is_rejected`(kind 9 → `UnknownKind(9)`), `hello_check_rejects_protocol_mismatch`.
- [ ] **Step 3:** `cargo test -p krill-protocol` → 컴파일 실패/FAIL 확인.
- [ ] **Step 4:** 위 시그니처를 구현한다. `FrameReader`는 내부 `Vec<u8>` 버퍼에서 헤더를 `get(..)`/`split_at`으로 읽는다(인덱스 접근 금지).
- [ ] **Step 5:** `cargo test -p krill-protocol` PASS, `scripts/check-rust.sh` OK.
- [ ] **Step 6: Commit** `feat(protocol): 프레임·RPC·hello 와이어 타입 추가`

### Task 2: holder 프로토콜(`krill-protocol::holder`)

**Files:**
- Create: `crates/krill-protocol/src/holder.rs`, `crates/krill-protocol/tests/holder.rs`
- 출처: `src/holder_proto.rs`

**Interfaces:**
- Consumes: Task 1 `WireError`.
- Produces:
  - `holder::VERSION: u32 = 1`
  - `holder::Msg` enum — core→holder: `Hello(CoreHello)`, `Spawn(SpawnReq)`, `Input { term: u32, bytes: Vec<u8> }`, `Resize { term: u32, cols: u16, rows: u16 }`, `Signal { term: u32, signal: i32 }`, `Release { term: u32 }`, `Goodbye`, `Drain`; holder→core: `Welcome(HolderWelcome)`, `Tail { term: u32, offset: u64, bytes: Vec<u8> }`, `Output { term: u32, offset: u64, bytes: Vec<u8> }`, `Spawned { term: u32, pid: u32 }`, `SpawnFailed { term: u32, error: String }`, `Exited { term: u32, code: Option<i32>, signal: Option<i32> }`, `Status { term: u32, report: Vec<u8> }`(holder가 본 원시 OSC 7501 본문)
  - 와이어: `[kind u8][terminal u32 LE][len u32 LE][payload]`, 제어 페이로드는 JSON, 터미널 바이트는 원시. kind 값은 herdr-core와 같게(HELLO=1 … DRAIN=9, WELCOME=101 … EXITED=106), `Status`=107.
  - `holder::encode(msg: &Msg) -> Result<Vec<u8>, WireError>`, `holder::Reader`(Task 1 `FrameReader`와 같은 push/next API, `next -> Result<Option<Msg>, WireError>`)
  - `CoreHello { version: u32, build_id: String, generation: u64 }`, `HolderWelcome { version: u32, build_id: String, pid: u32, draining: bool, terms: Vec<HeldTerm> }`, `HeldTerm { term: u32, pid: u32, cols: u16, rows: u16, offset: u64, exited: bool }`, `SpawnReq { term: u32, argv: Vec<String>, cwd: PathBuf, env: Vec<(String, String)>, cols: u16, rows: u16 }`

- [ ] **Step 1: 실패하는 테스트** `roundtrip_every_message`(모든 variant), `large_output_stays_raw`(1 MiB Output 페이로드가 JSON이 아님을 길이로 확인: 인코딩 길이 = 9 + 바이트 수 + 오프셋 8), `unknown_kind_rejected`.
- [ ] **Step 2:** FAIL 확인 → 구현 → PASS. `large_enum_variant` lint는 큰 variant를 `Box`로 감싸 해결한다.
- [ ] **Step 3: Commit** `feat(protocol): holder 프로토콜 메시지 추가`

### Task 3: OSC 7501 스트리밍 파서(`krill-core::status::osc`)

**Files:**
- Create: `crates/krill-core/Cargo.toml`, `crates/krill-core/src/lib.rs`, `crates/krill-core/src/status.rs`, `crates/krill-core/src/status/osc.rs`, `crates/krill-core/tests/osc.rs`
- Modify: `architecture.toml` (`krill-core = "core"`)
- 출처 형식: herdr-core `schema/README.md` status 절, pinned Ghostty `program_status.zig`(형식만, 코드 복사 없음)

**Interfaces:**
- Produces:
  - `status::ReportedState { Working, Blocked, Done, Idle, Error, Clear }`
  - `status::BlockedKind { Permission, Question, Auth }`
  - `status::Report { state: ReportedState, id: Option<String>, app: Option<String>, kind: Option<BlockedKind>, progress: Option<u8>, title: Option<String>, msg: Option<String> }`
  - `status::osc::Scanner::new() -> Self`, `feed(&mut self, bytes: &[u8]) -> Vec<Report>` — 출력 바이트를 그대로 흘려보내며 `ESC ] 7501 ; <fields> (BEL | ESC \)`만 뽑는다. 본문 최대 4,096바이트, 넘으면 그 시퀀스를 버린다. 필드는 `:`로 구분된 `key=value`, `title`/`msg`는 base64 UTF-8, `progress`는 0~100(working·blocked에서만), `kind`는 blocked에서만. `state=?`(지원 질의)는 Report로 내지 않는다.
  - `status::osc::parse_body(body: &[u8]) -> Option<Report>` (holder가 보낸 `Msg::Status` 본문과 훅 RPC 공용)

- [ ] **Step 1: 실패하는 테스트** `parses_bel_and_st_terminators`, `split_across_chunks_parses_once`(시퀀스를 1바이트씩 feed → 정확히 1개), `ignores_other_osc_numbers`(`ESC]0;title BEL`), `oversized_body_is_dropped_and_scanner_recovers`(4,097바이트 본문 뒤 정상 시퀀스 1개는 인식), `base64_title_decoded`, `progress_out_of_range_dropped`, `missing_state_dropped`, `kind_only_on_blocked`.
- [ ] **Step 2:** FAIL → 구현(상태 기계: Ground/Esc/OscNum/Body/BodyEsc) → PASS. base64는 `base64` crate(MIT/Apache-2.0).
- [ ] **Step 3: Commit** `feat(core): OSC 7501 상태 파서 추가`

### Task 4: 출력 꼬리 버퍼(`krill-core::tail`)

**Files:**
- Create: `crates/krill-core/src/tail.rs`, `crates/krill-core/tests/tail.rs`
- 출처: `src/holder.rs` (`TAIL_BYTES`, `raw_offset`), `src/relay.rs`(시퀀스 경계 개념만)

**Interfaces:**
- Produces:
  - `tail::TAIL_BYTES: usize = 1 << 20`
  - `tail::Tail::new(capacity: usize) -> Self`, `append(&mut self, bytes: &[u8])`, `end_offset(&self) -> u64`, `since(&self, offset: u64) -> TailSlice`
  - `tail::TailSlice { start: u64, bytes: Vec<u8>, lost: bool }` — `offset`이 이미 잘려 나간 경우 `lost = true`, `start`는 남은 첫 깨끗한 경계.
  - 깨끗한 경계 규칙: 잘린 뒤 첫 바이트가 ESC 시퀀스(CSI/OSC/DCS) 중간이면 그 시퀀스 끝 다음으로 시작점을 옮긴다. UTF-8 연속 바이트로 시작하지 않는다.

- [ ] **Step 1: 실패하는 테스트** `keeps_last_capacity_bytes`, `since_current_offset_is_empty`, `since_trimmed_offset_reports_lost`, `trim_never_starts_inside_escape`(CSI가 잘림 경계를 걸치게 만든 뒤 `bytes`가 ESC 시퀀스 중간 바이트로 시작하지 않음), `trim_never_starts_inside_utf8`, `memory_stays_bounded`(10 MiB append 뒤 내부 용량 ≤ 2 × capacity).
- [ ] **Step 2:** FAIL → 구현(`VecDeque<u8>` + 시작 오프셋) → PASS.
- [ ] **Step 3: Commit** `feat(core): 제한된 출력 꼬리 버퍼 추가`

### Task 5: 에이전트 상태 장부와 seen(`krill-core::status::book`)

**Files:**
- Create: `crates/krill-core/src/status/book.rs`, `crates/krill-core/tests/status_book.rs`
- 출처: `src/status.rs`, `src/terminals.rs`(상태 레코드 부분)

**Interfaces:**
- Consumes: Task 3 `Report`, `ReportedState`.
- Produces:
  - `status::AgentState { Working, Blocked, Done, Idle }` (사용자 표시용 네 상태)
  - `status::book::Book::default()`, `report(&mut self, term: u32, report: Report) -> Option<StatusEvent>`, `ack(&mut self, term: u32, seq: u64) -> Option<StatusEvent>`, `exited(&mut self, term: u32) -> Option<StatusEvent>`, `get(&self, term: u32) -> Option<&TermStatus>`, `snapshot(&self) -> Vec<(u32, TermStatus)>`
  - `TermStatus { reported: ReportedState, seq: u64, seen_seq: u64, kind: Option<BlockedKind>, app: Option<String>, display: Option<AgentState> }`
  - `StatusEvent { term: u32, seq: u64, display: Option<AgentState> }`
  - 매핑(계약): working→Working, blocked→Blocked, error→Blocked(kind 없음), done→Done(단 `seen_seq >= seq`이면 Idle), idle→Idle, clear→상태 없음(`display: None`). 프로세스 종료→상태 제거. 루트(`id` 없음) 보고만 터미널 상태로 쓰고 자식 `id` 보고는 1단계에서 무시한다. `seq`는 보고마다 1씩 증가하는 터미널별 번호이며 같은 단어가 반복돼도 증가한다.
  - `ack(term, seq)`는 `seen_seq = max(seen_seq, seq)`; 표시가 바뀔 때만 이벤트.

- [ ] **Step 1: 실패하는 테스트** `maps_each_reported_word`, `done_becomes_idle_after_ack`, `stale_ack_does_not_clear_newer_done`(done seq1 → ack(1) → working seq2 → done seq3 → ack(1) 후 여전히 Done), `exit_clears_status`, `child_id_reports_ignored`, `repeated_word_emits_no_duplicate_event_but_bumps_seq`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(core): 에이전트 상태 장부와 seen 처리 추가`

### Task 6: Unix PTY 플랫폼(`krill-core::platform`)

**Files:**
- Create: `crates/krill-core/src/platform.rs`, `crates/krill-core/src/platform/unix.rs`, `crates/krill-core/src/platform/windows.rs`, `crates/krill-core/tests/pty_unix.rs`
- 출처: `src/platform/unix.rs`(openpty·세션/프로세스 그룹·termios·signal·reap), `src/platform/unix_login.rs`, `src/locale.rs`, `src/sweep.rs`(그룹 종료 원칙)

**Interfaces:**
- Produces (`platform.rs`가 `#[cfg]`로 고르는 단일 인터페이스):
  - `platform::Pty::spawn(req: &SpawnSpec) -> Result<(Pty, Child), PlatformError>` — 새 세션·제어 터미널, 프로세스 그룹 리더, `cwd`·`env` 적용, locale 없으면 `LANG=en_US.UTF-8`.
  - `SpawnSpec { argv: Vec<String>, cwd: PathBuf, env: Vec<(String, String)>, cols: u16, rows: u16 }`
  - `Pty::reader(&self) -> Result<PtyReader, PlatformError>`(blocking `Read`), `Pty::write_all(&self, bytes: &[u8]) -> Result<(), PlatformError>`, `Pty::resize(&self, cols: u16, rows: u16) -> Result<(), PlatformError>`
  - `Child { pid: u32 }`, `Child::signal_group(&self, signal: i32) -> Result<(), PlatformError>`, `Child::try_wait(&self) -> Result<Option<ExitInfo>, PlatformError>`, `ExitInfo { code: Option<i32>, signal: Option<i32> }`
  - `PlatformError { Unsupported, Io(std::io::Error), Sys(String) }`
  - `windows.rs`: 같은 시그니처가 모두 `Err(PlatformError::Unsupported)`.
- `nix`(MIT)의 `pty::openpty`, `unistd::{setsid, fork 대신 std::process::Command + pre_exec}`, `sys::termios`, `sys::signal::killpg`를 쓴다. `pre_exec`와 `TIOCSCTTY` ioctl만 `unsafe`로 남기고 `// SAFETY:`를 단다.

- [ ] **Step 1: 실패하는 테스트**(`#![cfg(unix)]`) `spawn_echo_reads_output`(`/bin/sh -c 'printf hi'` → 출력에 `hi`, `try_wait` → code 0), `resize_is_seen_by_child`(`stty size` 출력이 `30 100`), `signal_group_kills_grandchildren`(`sh -c 'sleep 100 & sleep 100'`에 SIGTERM → 둘 다 종료), `cwd_and_env_applied`, `isatty_in_child`(`[ -t 0 ] && echo tty`).
- [ ] **Step 2:** FAIL → 구현 → PASS(맥미니에서 실행, Linux에서도 실행).
- [ ] **Step 3:** Windows 빌드 확인은 CI에 맡긴다: `cargo check --target x86_64-pc-windows-msvc`가 로컬에 타깃이 있으면 실행, 없으면 커밋 뒤 CI 결과 확인.
- [ ] **Step 4: Commit** `feat(core): Unix PTY 플랫폼 계층 추가`

### Task 7: holder 프로세스 로직(`krill-core::holder`)

**Files:**
- Create: `crates/krill-core/src/holder.rs`, `crates/krill-core/src/holder/term.rs`, `crates/krill-core/src/holder/query.rs`, `crates/krill-core/tests/holder.rs`
- 출처: `src/holder.rs`

**Interfaces:**
- Consumes: Task 2 `holder::Msg`, Task 3 `osc::Scanner`, Task 4 `Tail`, Task 6 `Pty`/`Child`.
- Produces:
  - `holder::run(listener: UnixListener, cfg: HolderConfig) -> Result<HolderExit, HolderError>` — 연결은 한 번에 core 하나(새 `Hello`가 이전 연결을 대체), core 끊김 뒤 유예 `cfg.grace`(기본 3초) 동안 재연결을 기다린다.
  - `HolderConfig { build_id: String, grace: Duration, restart_core: Option<PathBuf> }` — `restart_core`가 있으면 유예가 지나도 core가 없을 때 그 실행 파일을 `serve`로 띄운다(1회 백오프 1초, 최대 5초).
  - `HolderExit { Empty, Released }`
  - 터미널마다: reader 스레드가 PTY 출력을 `Tail`에 넣고 core로 `Output` 전송, 동시에 `Scanner`로 7501을 뽑아 `Status` 전송·최신 원시 보고를 터미널 레코드에 보관(꼬리와 별도). 입력은 터미널별 writer 스레드(멈춘 프로그램이 다른 터미널을 막지 않음). core가 느리면 백로그 8 MiB에서 reader가 대기.
  - `Welcome`에 `HeldTerm`들과 각 터미널의 최신 원시 상태를 함께 보낸다(`Status`를 Welcome 직후 재전송).
  - **빈 holder 종료(설계 목표 3 보강):** 살아 있는 터미널 0개 **그리고** 처리 중 `Spawn` 0개이면 연결 여부와 상관없이 소켓 파일을 지우고 `HolderExit::Empty`로 끝난다. 판정과 `Spawn` 접수는 같은 잠금 아래에서 한다. 종료 직전에 연결된 core에 `Goodbye`를 보낸다.
  - `Drain` 수신 뒤에는 새 `Spawn`에 `SpawnFailed { error: "draining" }`.
  - **질의 응답(`query.rs`):** 연결된 core가 "뷰어 없음"이라고 알린 터미널(core가 `Msg::Resize` 대신 쓰지 않도록 별도 `Msg::Viewers { term, count }`를 Task 2에 추가)에 대해 `ESC[6n` → `ESC[1;1R`, `ESC[c`/`ESC[0c` → `ESC[?62c`로 답한다. 뷰어가 있으면 답하지 않는다.

- [ ] **Step 1:** Task 2에 `Msg::Viewers { term: u32, count: u32 }`(kind 10)를 추가하고 roundtrip 테스트를 늘린 뒤 PASS.
- [ ] **Step 2: 실패하는 테스트**(`#![cfg(unix)]`, 임시 디렉터리 소켓, holder는 스레드로 실행) `spawn_output_and_exit_flow`, `tail_replayed_on_reconnect`(연결 끊고 다시 Hello → Welcome의 offset과 Tail 일치, 프로그램 PID 동일), `status_kept_outside_tail`(7501 보고 뒤 2 MiB 출력 → 재연결 Welcome 직후 Status 재전송), `empty_holder_exits_only_without_pending_spawn`(마지막 터미널 종료와 같은 순간 Spawn을 보내면 Spawn이 `Spawned`로 성공하고 holder가 남는다 — 유실·hang 없음; 터미널 0 + 처리 중 spawn 0이면 1초 안에 `Empty`로 끝나고 소켓 파일이 없다), `draining_refuses_new_spawn`, `query_without_viewer_gets_minimal_reply`(`printf '\033[6n'; read -t 2 r; echo "$r"` 형태로 `1;1R`을 확인), `query_with_viewer_is_not_answered`, `slow_core_does_not_block_other_terminals`.
- [ ] **Step 3:** FAIL → 구현 → PASS.
- [ ] **Step 4: Commit** `feat(core): holder 프로세스 로직 이식`

### Task 8: 데몬 런타임 — 경로·잠금·holder 채택(`krill-daemon`)

**Files:**
- Create: `crates/krill-daemon/Cargo.toml`, `crates/krill-daemon/src/main.rs`, `crates/krill-daemon/src/paths.rs`, `crates/krill-daemon/src/lock.rs`, `crates/krill-daemon/src/runtime.rs`, `crates/krill-daemon/src/runtime/terminals.rs`, `crates/krill-daemon/src/runtime/persistence.rs`, `crates/krill-daemon/tests/runtime.rs`
- Modify: `architecture.toml` (`krill-daemon = "daemon"`)
- 출처: `src/paths.rs`, `src/client.rs`(잠금·기동 부분), `src/server.rs`(잠금), `src/runtime.rs`, `src/runtime/persistence.rs`, `src/runtime/holder_log.rs`, `src/terminals.rs`

**Interfaces:**
- Consumes: Task 2, Task 5 `Book`, Task 7 `holder::run`.
- Produces:
  - 실행 파일 `krill-daemon` 하위 명령: `serve`(core), `hold --socket <path>`(holder 모드, Task 7 `holder::run`).
  - `paths::SessionPaths::resolve() -> Result<SessionPaths, PathsError>` (`KRILL_HOME`, `KRILL_SESSION` 반영; 필드 `root, core_sock, core_lock, start_lock, holders_dir, state_file`), 디렉터리 권한 0700, 소켓 0600.
  - `lock::CoreLock::acquire(path: &Path, wait: Duration) -> Result<CoreLock, LockError>` — 배타 `flock`. 이전 core가 연결을 닫은 뒤에도 잠금을 놓을 때까지 기다린다(세대 1개 보장).
  - `runtime::Runtime::start(paths: SessionPaths, build_id: String) -> Result<Runtime, RuntimeError>` — `holders/*.sock`을 찾아 모두 연결·채택, build가 다른 holder에는 `Drain`, 새 터미널은 현재 build holder(없으면 `hold`로 detached 기동)로 보낸다.
  - `Runtime::spawn(&mut self, req: RunRequest) -> Result<TermId, RuntimeError>`, `input`, `resize`, `signal`, `release`, `list() -> Vec<TermInfo>`, `subscribe_output(term) -> OutputSub`, `holders() -> Vec<HolderInfo>`
  - `TermInfo { id: TermId, pid: u32, label: Option<String>, cols: u16, rows: u16, state: TermState, status: Option<AgentState>, holder_pid: u32, holder_build: String }`, `TermId(u32)`(영속, 재시작해도 같은 값), `HolderInfo { pid: u32, build_id: String, draining: bool, terms: u32 }`
  - `persistence`: `state.json`에 터미널 레코드(ID·라벨·종료 기록)와 다음 ID를 원자 저장(임시 파일 + rename).
- 정상 종료된 터미널 기록은 재시작 뒤에도 `list`에 `Exited`로 남는다.

- [ ] **Step 1: 실패하는 테스트**(테스트는 `env!("CARGO_BIN_EXE_krill-daemon")`로 실제 바이너리를 임시 `KRILL_HOME`에 띄운다) `second_core_waits_for_lock`(core A가 잠금을 쥔 동안 core B는 serve하지 않음, A 종료 뒤 B 시작), `core_crash_adopts_terminals_same_pid`(core에 SIGKILL → 새 core가 같은 TermId·PID·출력 오프셋), `planned_restart_keeps_terminals`, `upgrade_rolls_new_terms_to_new_holder_and_old_drains`(build_id를 바꿔 재시작 → 새 터미널은 새 holder, 옛 holder는 마지막 터미널 종료 후 PID·소켓 없음), `spawn_ack_lost_does_not_duplicate`(Spawned 전 core 종료 → 재시작 뒤 터미널 1개), `exited_record_survives_restart`, `status_survives_core_restart_after_tail_overflow`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(daemon): 세션 경로·core 잠금·holder 채택 런타임 추가`

### Task 9: 데몬 RPC 서버·뷰어·이벤트

**Files:**
- Create: `crates/krill-daemon/src/server.rs`, `crates/krill-daemon/src/server/methods.rs`, `crates/krill-daemon/src/viewers.rs`, `crates/krill-daemon/src/events.rs`, `crates/krill-daemon/tests/rpc.rs`
- Modify: `crates/krill-protocol/src/lib.rs`(`api.rs` 추가: 메서드 이름과 params/result 타입)
- 출처: `src/server.rs`, `src/api.rs`, `src/api/run.rs`, `src/api/types.rs`, `src/viewers.rs`, `src/events.rs`

**Interfaces:**
- Consumes: Task 1 프레임·RPC·Hello, Task 8 `Runtime`.
- Produces (`krill-protocol::api`, 채널 0 JSON-RPC):
  - `run { argv, cwd, env, label?, cols, rows } -> { id }`
  - `ls {} -> { terms: Vec<TermInfo> }` (`TermInfo`는 Task 8 정의를 protocol로 옮긴다)
  - `send { id, bytes_b64 } -> {}`, `kill { id, signal? } -> {}`, `rm { id } -> {}`(Exited 기록 삭제)
  - `attach { id, cols, rows } -> { channel, tail_start, lost }` — 이후 그 채널로 `Data`(출력)·`Credit`·`Resize`·`Close`. 붙을 때 꼬리를 먼저 보내고 실시간으로 잇는다(유실·중복 없음), 그다음 크기를 `rows-1`→`rows`로 바꿔 다시 그리기를 유도한다. attach하면 그 터미널의 최신 status seq로 `ack`한다.
  - `status { id? } -> { terms: Vec<(TermId, Option<AgentState>, u64 /*seq*/)> }`, `ack { id, seq } -> {}`
  - `status.report { id, body } -> {}` — 훅이 보내는 OSC 7501 본문(`osc::parse_body`), holder 경로와 같은 `Book::report`로 들어간다.
  - `events.subscribe { } -> { channel }` — 그 채널로 JSON 줄 이벤트 `{"type":"status",…}`·`{"type":"exited",…}`·`{"type":"created",…}`. 느린 구독자는 큐 1,000개를 넘으면 `{"type":"missed"}` 하나와 스냅샷을 받는다.
  - `daemon.info {} -> { build_id, pid, generations: { core: u32, holders: Vec<HolderInfo> } }`, `daemon.stop { } -> {}`
  - 연결 직후 양쪽이 `Hello`를 교환, protocol 불일치면 오류 문구에 "krill CLI와 데몬 버전이 다릅니다" 대신 영어 오류 코드 `protocol_mismatch`를 돌려주고 CLI가 한국어로 안내한다.

- [ ] **Step 1: 실패하는 테스트** `run_ls_send_roundtrip`, `attach_replays_tail_then_live_without_gap`(출력 중인 터미널에 붙어 오프셋 연속), `attach_nudges_resize_after_replay`, `attach_acks_done_to_idle`, `status_report_rpc_updates_book`, `events_arrive_in_order_after_snapshot`, `slow_subscriber_gets_missed_and_snapshot`, `viewer_count_sent_to_holder`(attach/detach 시 holder `Viewers` 수 변화), `protocol_mismatch_rejected`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(daemon): RPC 서버·attach 뷰어·상태 이벤트 추가`

### Task 10: 클라이언트 라이브러리(`krill-client`)

**Files:**
- Create: `crates/krill-client/Cargo.toml`, `crates/krill-client/src/lib.rs`, `crates/krill-client/src/connect.rs`, `crates/krill-client/src/attach.rs`, `crates/krill-client/tests/client.rs`
- Modify: `architecture.toml` (`krill-client = "client"`)
- 출처: `src/client.rs`(연결 부분), `src/attach.rs`(스트림 부분)

**Interfaces:**
- Consumes: Task 1, Task 9 `api`.
- Produces:
  - `connect::Client::connect(opts: &ConnectOptions) -> Result<Client, ClientError>` — `core.sock`에 붙고 Hello 교환. 데몬이 없고 `opts.autostart`면 `start.lock`을 잡고 `opts.daemon_exe serve`를 detached로 띄운 뒤 최대 5초 재시도.
  - `ConnectOptions { paths: SessionPaths(프로토콜 쪽 경로 타입을 protocol로 옮김), daemon_exe: PathBuf, autostart: bool }`
  - `Client::call<P: Serialize, R: DeserializeOwned>(&mut self, method: &str, params: &P) -> Result<R, ClientError>`
  - `attach::Stream::open(client: &mut Client, id: TermId, cols: u16, rows: u16) -> Result<Stream, ClientError>`, `Stream::read(&mut self) -> Result<StreamEvent, ClientError>`(`Output(Vec<u8>)`/`Closed(String)`), `write_input(&mut self, bytes: &[u8])`, `resize(&mut self, cols, rows)`, credit 자동 반환.
- [ ] **Step 1: 실패하는 테스트**(실제 `krill-daemon` 바이너리, 임시 세션) `autostart_starts_one_daemon_under_race`(스레드 4개가 동시에 connect → core PID 1개), `call_returns_typed_result`, `stream_reads_output_and_closes_on_exit`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(client): 데몬 연결·자동 기동·attach 스트림 추가`

### Task 11: `krill` CLI

**Files:**
- Create: `crates/krill/Cargo.toml`, `crates/krill/src/main.rs`, `crates/krill/src/commands.rs`, `crates/krill/src/commands/{run,ls,attach,send,kill,status,events,daemon}.rs`, `crates/krill/src/rawmode.rs`, `crates/krill/tests/cli.rs`
- Modify: `architecture.toml` (`krill = "frontend"`)
- 출처: `src/cli.rs`, `src/cli/{run,output,server}.rs`, `src/attach.rs`(raw mode·detach 키)

**Interfaces:**
- Consumes: Task 10.
- Produces 명령(사용자 문구는 한국어, `--json`은 기계용):
  - `krill run [--label L] [--attach] -- <argv…>`(기본: 만들고 ID 출력, `--attach`면 바로 붙음)
  - `krill ls [--json]`(ID·라벨·PID·상태·holder), `krill attach <id>`(detach 키 `Ctrl-\`, 종료·인터럽트 시 터미널 모드 복원), `krill send <id> <text> [--enter]`, `krill kill <id> [--signal TERM]`, `krill rm <id>`
  - `krill status [<id>] [--json]`, `krill events [--json]`(Ctrl-C까지 줄 단위)
  - `krill daemon info|stop|restart`(restart = stop 후 새 바이너리로 기동, 터미널 유지), `krill doctor`(데몬 세대 수가 1이 아니면 종료 코드 1, holder 세대별 PID·터미널 수 표시)
  - `krill-daemon` 경로: 같은 디렉터리의 `krill-daemon`, 없으면 `KRILL_DAEMON_EXE`.
  - CLI의 출력은 `println!` 금지 lint 때문에 `std::io::Write`로 `stdout().lock()`에 쓴다.
- [ ] **Step 1: 실패하는 테스트**(`assert_cmd` 없이 `std::process::Command`, 임시 세션) `run_then_ls_shows_terminal`, `send_then_attach_sees_output`(attach는 PTY 없는 테스트 환경이므로 `--no-raw` 숨은 옵션 사용), `detach_key_split_across_reads_still_detaches`, `doctor_fails_when_two_cores`(잠금을 우회한 가짜 두 번째 core 소켓을 만들어 탐지 — 탐지 근거: `holders/`와 `core.lock` 보유 PID 목록), `daemon_restart_keeps_terminals`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(cli): krill CLI 명령 추가`

### Task 12: 에이전트 훅 주입(`krill run --agent`)

**Files:**
- Create: `crates/krill/src/agents.rs`, `crates/krill/src/agents/{claude,codex}.rs`, `crates/krill/src/commands/hook.rs`, `crates/krill/tests/agents.rs`
- 근거: Claude `--settings`는 세션 한정 설정으로 사용자 훅에 더해진다(공식 문서, 이식 감사 7번). 훅에는 제어 터미널이 없으므로 OSC를 터미널에 쓰지 않고 `krill hook` → `status.report` RPC로 보낸다. Codex는 krill 전용 `CODEX_HOME`(`<KRILL_HOME>/agents/codex-home`)에 1회 `codex login`, 훅은 그 홈의 `hooks.json`. Codex 이벤트 이름은 orca `src/main/codex/hooks/definitions/codex-hook-definition.ts`의 목록을 따른다.

**Interfaces:**
- Consumes: Task 9 `status.report`, Task 10, Task 11.
- Produces:
  - `krill run --agent claude [-- <extra args>]` → argv `claude --settings <KRILL_HOME>/agents/claude-settings.json …`, env `KRILL_TERMINAL_ID=<id>`(spawn 시 데몬이 넣는다 — `RunRequest`에 `env_term_id: bool`).
  - `krill run --agent codex` → env `CODEX_HOME=<KRILL_HOME>/agents/codex-home`, 그 홈에 `hooks.json` 생성. 홈에 인증이 없으면 실행 전 한국어로 `krill agents login codex` 안내 후 종료 코드 2.
  - `krill agents login codex` → `CODEX_HOME`을 지정해 `codex login` 실행(사용자 대화형).
  - `krill hook <event>` → 이벤트→상태 매핑 후 `status.report { id: $KRILL_TERMINAL_ID, body }`. 매핑(Claude): `UserPromptSubmit`·`PreToolUse`·`PostToolUse`→working, `Notification`(권한 요청)·`PermissionRequest`→blocked kind=permission, `Stop`→done, `SessionStart`→idle. (Codex): `UserPromptSubmit`·`PreToolUse`·`PostToolUse`·`SubagentStart`→working, `PermissionRequest`→blocked kind=permission, `Stop`·`Interrupt`→done, `SessionStart`→idle. `KRILL_TERMINAL_ID`가 없거나 데몬이 없으면 아무 것도 하지 않고 종료 코드 0(에이전트를 막지 않음), 전체 시간 상한 2초.
  - `agents::claude::settings_json(krill_exe: &Path) -> serde_json::Value`, `agents::codex::hooks_json(krill_exe: &Path) -> serde_json::Value` (순수 함수, 테스트 대상)
- [ ] **Step 1: 실패하는 테스트** `claude_settings_registers_every_mapped_event`(JSON 경로 `hooks.<Event>[0].hooks[0].command`가 `<krill> hook <Event>`), `codex_hooks_json_has_no_unknown_top_level_fields`, `hook_without_terminal_id_is_noop_exit_0`, `hook_reports_blocked_on_permission_request`(가짜 데몬 세션에 `krill run -- sh` 후 `KRILL_TERMINAL_ID`로 `krill hook PermissionRequest` → `status`가 Blocked), `hook_never_blocks_longer_than_2s_when_daemon_hangs`, `codex_without_login_prints_guidance`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(cli): Claude·Codex 훅 주입과 krill hook 추가`

### Task 13: 서비스·설치·서명·메모리 측정

**Files:**
- Create: `crates/krill-daemon/src/service.rs`, `crates/krill-daemon/src/service/{launchd,systemd}.rs`, `crates/krill-daemon/src/memory.rs`, `crates/krill-daemon/src/memory/{macos,linux}.rs`, `scripts/install.sh`, `scripts/measure-memory.sh`, `docs/krill/install.md`, `crates/krill-daemon/tests/service.rs`
- 출처: `src/platform/macos_launchd.rs`, `src/platform/macos_session.rs`, `src/platform/systemd.rs`(고정 서비스 부분만), `src/restart.rs`

**Interfaces:**
- Produces:
  - `service::launchd::plist(exe: &Path, home: &Path) -> String` — Label `dev.krill.daemon`(고정, 세대 번호 없음), `ProgramArguments [exe, serve]`, `RunAtLoad true`, `KeepAlive { SuccessfulExit: false }`, `LimitLoadToSessionType Aqua`, `ProcessType Interactive`. 설치 위치 `~/Library/LaunchAgents/dev.krill.daemon.plist`.
  - `service::systemd::unit(exe: &Path) -> String` — `krill.service`(user), `ExecStart=<exe> serve`, `Restart=on-failure`, `KillMode=process`(holder가 서비스 재시작 cgroup 정리에 휩쓸리지 않게; 테스트로 확인), 설치 위치 `~/.config/systemd/user/krill.service`, `loginctl enable-linger` 안내.
  - `krill-daemon service install|uninstall|status`.
  - 서비스로 관리될 때 holder의 core 직접 재기동은 끈다(`HolderConfig::restart_core = None` when `KRILL_MANAGED=1`).
  - `memory::sample(pid: u32) -> Result<MemSample, MemError>`, `MemSample { rss_kib: u64, footprint_kib: Option<u64>, pss_kib: Option<u64> }` — macOS는 `proc_pid_rusage`의 `ri_phys_footprint`(또는 `footprint` 명령 파싱), Linux는 `/proc/<pid>/smaps_rollup`의 `Pss`.
  - `krill doctor --memory [--json]` → core·holder별 RSS·footprint/PSS와 합계.
  - `scripts/install.sh`: `cargo build --release --locked` → `~/.krill/bin/{krill,krill-daemon}`에 원자 교체(임시 이름 복사 후 `mv`) → macOS면 `codesign --force -s "krill-dev"`(키체인의 자체 서명 인증서 이름; 없으면 만드는 방법을 `docs/krill/install.md`에 안내하고 종료) → 데몬이 돌고 있으면 `krill daemon restart`.
  - `scripts/measure-memory.sh`: 임시 세션에 셸 10개 → 10초 대기 → 측정(유휴) → 각 터미널에 2 MiB 출력 → 안정 후 측정(꼬리 찬 상태), 각 3회 중앙값, `krill doctor --memory --json` 사용. 출력은 요약 표만.
- [ ] **Step 1: 실패하는 테스트** `plist_has_fixed_label_and_aqua`, `unit_uses_killmode_process`, `memory_sample_self_is_positive`, `doctor_memory_lists_core_and_holders`.
- [ ] **Step 2:** FAIL → 구현 → PASS.
- [ ] **Step 3: Commit** `feat(daemon): 서비스 등록·메모리 측정·설치 스크립트 추가`

### Task 14: 인수 검증(맥미니·Linux·실제 에이전트)

**Files:**
- Create: `docs/krill/phase1-acceptance.md`(결과 요약만, 원시 프로세스 목록·전체 인자·토큰 금지)

- [ ] **Step 1: 맥미니 설치.** 자동 로그인 확인(실측 워커 보고 기준) → 자체 서명 인증서 `krill-dev` 준비 → `scripts/install.sh` → `krill-daemon service install` → `krill doctor`가 core 1, 종료 코드 0.
- [ ] **Step 2: 목표 1~3.** `krill run -- bash` 3개 → `krill attach`·detach → 소스 한 줄 바꿔 `scripts/install.sh`(업그레이드) → 터미널 PID 동일, `krill doctor` core 1, 옛 holder는 마지막 옛 터미널 `kill` 뒤 사라짐. 맥 재로그인 없이 LaunchAgent 재시작(`launchctl kickstart -k`) 뒤에도 터미널 유지.
- [ ] **Step 3: 서명 지속성.** 업그레이드 전후 `codesign -dv`의 Identifier·Authority 동일, 키체인 접근 프롬프트 없음(Claude Code 실행 시 확인).
- [ ] **Step 4: 목표 5.** `scripts/measure-memory.sh` → 꼬리 찬 상태 core + 모든 holder footprint 합계 ≤ 150 MB.
- [ ] **Step 5: Linux.** 사용자 Linux 머신에서 `scripts/check-rust.sh`, Step 2·4(PSS 기준), systemd user 서비스 + linger로 서비스 재시작 뒤 터미널 유지.
- [ ] **Step 6: 실제 에이전트 스모크(실행 전 사용자에게 알림).** 맥미니에서 `krill run --agent claude`와 `krill run --agent codex` 각 1회: 짧은 프롬프트(파일 하나 읽기 → working→done, 권한이 필요한 명령 하나 → blocked). `krill events`로 상태 순서 기록. 다시 붙을 때 TUI 화면이 정상으로 다시 그려지는지(Review Focus 2), 뷰어 없이 시작해도 멈추지 않는지(Review Focus 1) 확인.
- [ ] **Step 7:** CI(macOS·Windows) 녹색 확인. 결과를 `docs/krill/phase1-acceptance.md`에 요약하고 커밋 `docs(krill): 1단계 인수 검증 결과`.

## 실행 순서와 병렬화(OMT)

- 실행 호스트: 맥미니(Mac Mini1). 구현·수정 워커는 Codex(GPT-6.2 Sol, Medium), 메인 세션이 각 Task 뒤 검수·통합.
- 순서: Task 1 → (Task 2, 3, 4 병렬; 파일이 겹치지 않음. `architecture.toml`·`krill-core/Cargo.toml`·`lib.rs` 등록은 Task 3 워커만 고치고, Task 4는 Task 3 병합 뒤 `lib.rs`에 한 줄 추가) → 5 → 6 → 7 → 8 → 9 → 10 → 11 → (12, 13 병렬; 12는 `crates/krill`, 13은 `crates/krill-daemon`·`scripts/`) → 14.
- 각 Task는 자식 워크트리 브랜치에서 하고, 메인 세션이 리뷰 후 main에 병합한다.
