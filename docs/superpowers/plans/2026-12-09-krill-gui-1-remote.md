# krill GUI 계획 1 — 원격 연결(페어링·암호화·WebSocket) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 페어링한 기기가 WebSocket과 종단 간 암호화로 데몬의 기존 RPC와 터미널 스트림을 그대로 쓰게 한다.

**Architecture:** 암호화는 Noise `IK` 패턴(`snow`)으로 한다. 기기는 QR로 데몬 공개키를 미리 알고, 데몬은 첫 메시지에서 기기 공개키를 받아 기기 목록과 맞춘다. 데몬은 원격 연결마다 펌프 스레드 하나가 WebSocket과 암호를 풀어 `UnixStream::pair()`의 한쪽에 바이트를 넣는다. 다른 쪽은 기존 `server::start_connection`에 넘긴다. 그래서 `connection.rs`·`worker.rs`·`writer.rs`는 바뀌지 않는다. client는 같은 바이트 파이프를 `Socket::Remote`로 감싸 기존 `Connection`을 그대로 쓴다. Windows에서도 원격 연결이 동작한다.

**Tech Stack:** Rust 1.96.1, 표준 스레드·블로킹 I/O(tokio 없음), `snow`(Noise), `tungstenite`(동기 WebSocket), `if-addrs`(주소 후보), `qrcode`(CLI QR), 기존 `rusqlite`.

**Spec:** [docs/superpowers/specs/2026-12-09-krill-gui-design.md](../specs/2026-12-09-krill-gui-design.md) — "원격 연결", "원격 입구", "페어링과 암호화", "client 크레이트", 비목표의 "공인 인터넷 노출", "버전".

이 계획은 GUI 설계를 나눈 7개 계획 중 첫째다. 나머지 순서는 다음과 같다. 2 화면 스냅샷·크기 소유, 3 레이아웃·응답 카드·Chat·Files RPC, 4 푸시 게이트웨이, 5 Flutter 앱 기반·데스크톱, 6 모바일, 7 Windows 앱·인수 측정.

## Global Constraints

- 크레이트 계층을 지킨다. 암호·URI·핸드셰이크 메시지 형식은 `krill-protocol`에 둔다(I/O 없음). 기기 목록은 `krill-core`, 리스너는 `krill-daemon`, 원격 전송은 `krill-client`, 명령은 `krill`에 둔다.
- 외부 의존성은 `=` 고정 버전으로 넣는다. `cargo deny check`가 통과해야 한다. 허용 목록 밖 라이선스가 나오면 멈추고 사용자에게 묻는다.
- 원격 리스너는 기본 꺼짐이다. 켜는 명령은 `krill remote enable [--listen <addr>]`이고 기본 주소는 `0.0.0.0:7731`이다(이 계획에서 정한 값).
- 공인 인터넷 노출은 지원하지 않는다. 그래도 인증 전 연결 수 상한, 페어링 시도 제한, 재전송 방지는 넣는다(spec 비목표).
- 사용자 한 명이므로 페어링한 기기는 모든 메서드를 쓴다(spec).
- 앱과 데몬의 버전이 맞지 않으면 기존 `hello` 검사로 연결을 거절한다. 하위 호환은 두지 않는다(spec "버전").
- 상주 루프를 늘리지 않는다. 리스너가 꺼져 있으면 스레드가 0개다. 켜져 있으면 accept 스레드 1개와 원격 연결마다 펌프 스레드 1개를 둔다.
- 코드 규칙은 CLAUDE.md를 따른다. 영어 주석, `unwrap`·`expect`·인덱스 접근 금지(테스트 제외), 함수 80줄 이하, `scripts/check-rust.sh` 통과.
- 커밋 메시지는 `영역(범위): 한국어 요약` 형식으로 쓰고 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.

## Review Focus

1. **데몬 재시작 뒤 재연결:** 데몬을 재시작해도 이미 페어링한 기기가 같은 키로 다시 붙어야 한다. 데몬 신원 키를 파일에 보관한다. Task 4의 `paired_device_reconnects_after_daemon_restart`가 고정한다.
2. **연결 중 해제:** attach 스트림을 받는 도중에 기기를 해제하면 1초 안에 그 연결이 끊겨야 한다. Task 4의 `revoke_cuts_live_attach`가 고정한다.
3. **페어링 코드 재사용·만료·대입:** 쓴 코드, 만료된 코드, 틀린 비밀 5회 시도는 거절해야 한다. 5회 실패한 코드는 맞는 비밀로도 거절한다. Task 2의 `offer_*` 테스트와 Task 4의 `pair_with_used_offer_fails`가 고정한다.
4. **큰 메시지:** 64 KiB를 넘는 RPC 응답과 스트림 데이터가 조각나 암호화된 뒤에도 그대로 도착해야 한다. Task 1의 `seal_open_roundtrip_large`와 Task 4의 `large_response_over_remote`가 고정한다.
5. **네트워크 끊김:** TCP가 끊기면 client 호출은 오류를 돌려줘야 하고, 데몬의 펌프와 연결 스레드는 정리돼야 한다. Task 4의 `dropped_tcp_releases_connection`이 `remote.status`의 `connections`가 0으로 돌아오는지 확인한다.

---

### Task 1: 프로토콜 — 페어링 URI, Noise 핸드셰이크 메시지, 보안 채널

**Files:**
- Create: `crates/krill-protocol/src/remote.rs`, `crates/krill-protocol/src/remote/offer.rs`, `crates/krill-protocol/src/remote/secure.rs`
- Modify: `crates/krill-protocol/src/lib.rs`(`pub mod remote;`), `crates/krill-protocol/Cargo.toml`(`snow`, `base64` 추가), `Cargo.lock`
- Test: `crates/krill-protocol/tests/remote.rs`

**Interfaces:**
- Produces (`krill_protocol::remote`):
  - `pub const NOISE_PATTERN: &str = "Noise_IK_25519_ChaChaPoly_BLAKE2s";`
  - `pub const MAX_PLAINTEXT: usize = 65_519;`(Noise 메시지 65,535바이트에서 태그 16바이트를 뺀 값)
  - `pub const DEFAULT_PORT: u16 = 7731;`, `pub const OFFER_TTL_SECS: u64 = 300;`, `pub const MAX_OFFER_FAILURES: u32 = 5;`
  - `pub struct KeyPair { pub public: [u8; 32], pub private: [u8; 32] }` 와 `KeyPair::generate() -> Result<KeyPair, RemoteError>`
  - `pub struct PairOffer { pub addresses: Vec<String>, pub daemon_key: [u8; 32], pub secret: [u8; 32], pub expires_at: u64 }`
    - `to_uri(&self) -> String`: `krill://pair?v=1&a=<주소,쉼표구분>&k=<base64url>&s=<base64url>&e=<unix초>`
    - `PairOffer::parse(uri: &str) -> Result<PairOffer, RemoteError>`
  - `#[serde(tag = "mode", rename_all = "snake_case")] pub enum Intro { Pair { secret: String, device_name: String }, Resume }`: 첫 핸드셰이크 메시지 payload(JSON), `secret`는 base64url
  - `#[serde(tag = "result", rename_all = "snake_case")] pub enum IntroReply { Accepted { device_id: String }, Rejected { reason: String } }`: 둘째 메시지 payload(JSON)
  - `pub fn initiate(daemon_key: &[u8; 32], device: &KeyPair, intro: &Intro) -> Result<(Initiator, Vec<u8>), RemoteError>` → 첫 메시지
  - `Initiator::finish(self, reply: &[u8]) -> Result<(SecureChannel, IntroReply), RemoteError>`
  - `pub fn respond(daemon: &KeyPair, first: &[u8]) -> Result<(Responder, [u8; 32], Intro), RemoteError>` → (상태, 기기 공개키, intro)
  - `Responder::finish(self, reply: &IntroReply) -> Result<(SecureChannel, Vec<u8>), RemoteError>` → (채널, 둘째 메시지)
  - `SecureChannel::seal(&mut self, plain: &[u8]) -> Result<Vec<Vec<u8>>, RemoteError>`: `MAX_PLAINTEXT` 단위로 나눠 각각 암호화한다
  - `SecureChannel::open(&mut self, message: &[u8]) -> Result<Vec<u8>, RemoteError>`
  - `pub enum RemoteError { InvalidUri(String), Crypto, Payload(String) }`(`Display`·`Error` 구현)

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/remote.rs`)
  - `offer_uri_roundtrip`: 주소 `["192.168.0.5:7731", "100.64.1.2:7731"]`로 만든 offer에서 `parse(to_uri())`가 원본과 같다.
  - `offer_parse_rejects_bad_version`: `v=2`이면 `InvalidUri`.
  - `offer_parse_rejects_short_key`: 31바이트 `k`이면 `InvalidUri`.
  - `handshake_pairs_and_exchanges`: 데몬·기기 `KeyPair::generate()`를 만들고, `initiate` → `respond`로 얻은 기기 공개키가 `device.public`와 같고 `Intro::Pair`가 그대로 도착하는지 확인한다. 이어 `Responder::finish(Accepted{device_id:"d1"})` → `Initiator::finish` 뒤 양방향 `seal`/`open`이 `b"hello"`를 돌려준다.
  - `handshake_with_wrong_daemon_key_fails`: 기기가 다른 데몬 공개키로 `initiate`하면 `respond`가 `Crypto`.
  - `seal_open_roundtrip_large`: 200,000바이트 평문을 `seal`하면 4개 메시지가 나오고, 순서대로 `open`해 이어 붙이면 원본과 같다.
  - `open_rejects_tampered_and_replayed`: 바꾼 바이트는 `Crypto`. 같은 메시지를 두 번 `open`하면 두 번째가 `Crypto`(nonce 증가).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-protocol --test remote` → 컴파일 실패(`remote` 없음).
- [ ] **Step 3: 구현** — 위 시그니처대로 쓴다. 의존성은 `snow`의 기본 resolver(RustCrypto)를 쓰고, base64는 `URL_SAFE_NO_PAD`로 쓴다. `Intro`·`IntroReply`는 `serde_json`으로 직렬화한다. 비밀 키를 담는 타입에는 `Debug`를 구현하지 않는다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-protocol --test remote` → PASS. `cargo deny check` → PASS.
- [ ] **Step 5: 커밋** — `feat(protocol): 원격 페어링 URI와 Noise 보안 채널 추가`

---

### Task 2: core — 기기 목록, 페어링 코드, 데몬 신원 키

**Files:**
- Create: `crates/krill-core/src/remote.rs`
- Modify: `crates/krill-core/src/lib.rs`, `crates/krill-core/src/store/migrations.rs`(마이그레이션 3), `crates/krill-protocol/src/paths.rs`(경로 추가)
- Test: `crates/krill-core/tests/remote.rs`

**Interfaces:**
- Consumes: `krill_protocol::remote::{KeyPair, OFFER_TTL_SECS, MAX_OFFER_FAILURES}`, `Store`
- Produces:
  - `SessionPaths::remote_dir() -> PathBuf`(`<root>/remote`), `SessionPaths::remote_identity() -> PathBuf`(`<root>/remote/identity`), `SessionPaths::remote_config() -> PathBuf`(`<root>/remote/config.toml`)
  - `pub fn load_or_create_identity(path: &Path) -> io::Result<KeyPair>`: 없으면 만든다. 파일은 64바이트(공개 32 + 비공개 32), 권한 0600, 디렉터리는 0700
  - 마이그레이션 3:
    - `devices(id TEXT PRIMARY KEY, name TEXT NOT NULL, public_key BLOB NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER, revoked_at INTEGER)`
    - `pair_offers(secret_hash BLOB PRIMARY KEY, expires_at INTEGER NOT NULL, used_at INTEGER, failures INTEGER NOT NULL DEFAULT 0)`
  - `pub struct Device { pub id: String, pub name: String, pub public_key: [u8; 32], pub created_at: u64, pub last_seen_at: Option<u64> }`
  - `pub enum Redeem { Paired(Device), Rejected(&'static str) }`. 거절 사유는 `"unknown_offer" | "expired" | "used" | "locked"`
  - `impl Store`:
    - `create_offer(&self, secret: &[u8; 32], now: u64) -> Result<u64, StoreError>` → 만료 시각
    - `redeem_offer(&self, secret: &[u8; 32], public_key: &[u8; 32], name: &str, now: u64) -> Result<Redeem, StoreError>`
    - `record_offer_failure(&self, now: u64) -> Result<(), StoreError>`: 만료되지 않은 미사용 offer 전부의 `failures`를 1 올린다
    - `device_by_key(&self, key: &[u8; 32]) -> Result<Option<Device>, StoreError>`(해제된 기기 제외)
    - `devices(&self) -> Result<Vec<Device>, StoreError>`
    - `revoke_device(&self, id: &str, now: u64) -> Result<bool, StoreError>`
    - `touch_device(&self, id: &str, now: u64) -> Result<(), StoreError>`
  - 비밀은 SHA-256 해시로만 저장한다. 기기 id는 `d_` + 공개키 SHA-256 앞 12 hex다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `identity_is_created_once_with_private_mode`: 두 번 불러도 같은 키, 파일 모드 0o600.
  - `offer_redeems_once`: `create_offer` 뒤 `redeem_offer`가 `Paired`, 같은 비밀로 다시 하면 `Rejected("used")`.
  - `offer_expires`: `now + OFFER_TTL_SECS + 1`에서 `Rejected("expired")`.
  - `offer_locks_after_failures`: `record_offer_failure` 5회 뒤 맞는 비밀도 `Rejected("locked")`.
  - `same_key_repairs_to_same_device`: 같은 공개키로 다시 페어링하면 같은 `id`, `revoked_at`가 NULL로 돌아온다.
  - `revoked_device_is_not_found`: `revoke_device` 뒤 `device_by_key`가 `None`.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test remote` → 컴파일 실패.
- [ ] **Step 3: 구현** — `migrations.rs`의 `MIGRATIONS`에 `(3, REMOTE_SCHEMA)`를 더한다. `redeem_offer`는 트랜잭션 하나에서 offer 조회, 상태 판정, `used_at` 기록, 기기 upsert를 한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core` → PASS(기존 마이그레이션 테스트 포함).
- [ ] **Step 5: 커밋** — `feat(core): 원격 기기 목록과 페어링 코드 저장`

---

### Task 3: client — 원격 전송(`Socket::Remote`)과 페어링 호출

**Files:**
- Create: `crates/krill-client/src/remote.rs`(연결·핸드셰이크), `crates/krill-client/src/remote/pipe.rs`(프로세스 안 양방향 바이트 파이프), `crates/krill-client/src/remote/pump.rs`(WebSocket ↔ 파이프 펌프)
- Modify: `crates/krill-client/src/platform.rs`(`Socket`을 `LocalSocket`으로 이름 변경), `crates/krill-client/src/connection.rs`(새 `Socket` enum 사용), `crates/krill-client/src/connect.rs`, `crates/krill-client/src/error.rs`, `crates/krill-client/src/lib.rs`, `crates/krill-client/Cargo.toml`(`tungstenite`)
- Test: `crates/krill-client/tests/remote.rs`

**Interfaces:**
- Consumes: Task 1의 `initiate`, `Initiator::finish`, `SecureChannel`, `PairOffer`, `Intro`, `IntroReply`, `KeyPair`
- Produces:
  - `pub(crate) enum Socket { Local(platform::LocalSocket), Remote(remote::Pipe) }`: `Read`, `Write`, `try_clone`, `shutdown`, `set_write_timeout`를 위임한다. Windows에서는 `Local`이 uninhabited라 `Remote`만 쓰인다.
  - `pub struct RemoteTarget { pub addresses: Vec<String>, pub daemon_key: [u8; 32], pub device: KeyPair, pub connect_timeout: Duration }`
  - `pub struct Paired { pub device_id: String, pub target: RemoteTarget }`
  - `Client::connect_remote(target: &RemoteTarget) -> Result<Client, ClientError>`: 주소를 순서대로 시도한다. `ws://<addr>/krill`, `Intro::Resume`, 이어 기존 `HELLO`.
  - `Client::pair(offer: &PairOffer, device_name: &str, device: KeyPair, connect_timeout: Duration) -> Result<Paired, ClientError>`: `Intro::Pair`로 핸드셰이크한 뒤 연결을 닫고 `Paired`를 돌려준다.
  - `ClientError`에 `Rejected(String)`(데몬의 `IntroReply::Rejected` 사유)과 `Remote(String)`(WebSocket·암호 오류)을 더한다.
  - 펌프 스레드 이름: `krill-remote-pump`. WebSocket 읽기 시간 제한은 20 ms다. 그 사이에 파이프의 나가는 바이트를 `seal`해 보낸다.

- [ ] **Step 1: 실패하는 테스트 작성** — 테스트 안에 가짜 데몬을 둔다. `tungstenite::accept`와 `krill_protocol::remote::respond`로 `Resume`을 받아들인 뒤, 받은 평문 바이트를 그대로 돌려주는 에코 서버다.
  - `remote_pipe_echoes_frames`: client 내부 `Socket::Remote`로 `wire::encode` 프레임 3개(마지막은 100 KiB)를 쓰고 같은 바이트를 읽는다. 크레이트 안 `#[cfg(test)]` 모듈이나 `pub(crate)` 테스트 훅을 쓴다.
  - `connect_tries_next_address`: 첫 주소 `127.0.0.1:1`(거부), 둘째가 에코 서버면 연결된다.
  - `pair_returns_rejection_reason`: 가짜 데몬이 `Rejected{reason:"used"}`를 보내면 `ClientError::Rejected("used")`.
  - `server_close_surfaces_error`: 가짜 데몬이 TCP를 닫으면 대기 중인 `call`이 `Io`나 `Remote` 오류로 2초 안에 끝난다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-client --test remote` → 컴파일 실패.
- [ ] **Step 3: 구현** — `Pipe`는 `Arc<(Mutex<State>, Condvar)>` 두 방향 버퍼로 만든다. 읽기는 데이터가 오거나 닫힐 때까지 기다리고, 닫힌 뒤에는 `Ok(0)`이다. 버퍼마다 4 MiB(`wire::MAX_PENDING`) 상한을 둔다. 쓰기가 상한에 걸리면 기다린다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-client` → PASS(기존 로컬 테스트 포함). `cargo build -p krill-client --target x86_64-pc-windows-msvc`는 CI에서 확인한다(로컬 타깃이 없으면 건너뛴다).
- [ ] **Step 5: 커밋** — `feat(client): 원격 전송과 페어링 호출 추가`

---

### Task 4: daemon — 원격 리스너, 인증, 브리지, RPC

**Files:**
- Create: `crates/krill-daemon/src/remote.rs`(설정·시작·정지), `crates/krill-daemon/src/remote/listener.rs`(accept와 제한), `crates/krill-daemon/src/remote/session.rs`(핸드셰이크·인증), `crates/krill-daemon/src/remote/bridge.rs`(WebSocket ↔ `UnixStream` 펌프)
- Modify: `crates/krill-protocol/src/api.rs`(상수·타입), `crates/krill-daemon/src/server.rs`(`Server`에 `remote` 필드, `start_connection` 재사용), `crates/krill-daemon/src/server/methods.rs`(디스패치), `crates/krill-daemon/Cargo.toml`(`tungstenite`, `if-addrs`, `toml`)
- Test: `crates/krill-daemon/tests/remote.rs`

**Interfaces:**
- Consumes: Task 1의 `respond`·`Responder`·`SecureChannel`, Task 2의 `Store` 기기 API와 `load_or_create_identity`, Task 3의 `Client::pair`·`Client::connect_remote`(테스트용), 기존 `server::start_connection(socket: Stream, server: Arc<Server>)`
- Produces (`krill_protocol::api`):
  - `REMOTE_STATUS = "remote.status"`, `REMOTE_ENABLE = "remote.enable"`, `REMOTE_DISABLE = "remote.disable"`, `REMOTE_PAIR_OFFER = "remote.pairOffer"`, `REMOTE_DEVICES = "remote.devices"`, `REMOTE_REVOKE = "remote.revoke"`. 모두 `METHODS`에 넣는다.
  - `RemoteStatusResult { enabled: bool, listen: Option<String>, connections: u32, devices: u32 }`
  - `RemoteEnableParams { listen: Option<String> }`(없으면 `0.0.0.0:7731`)
  - `RemotePairOfferResult { uri: String, addresses: Vec<String>, expires_at: u64 }`
  - `RemoteDevice { id: String, name: String, created_at: u64, last_seen_at: Option<u64>, connected: bool }`, `RemoteDevicesResult { devices: Vec<RemoteDevice> }`
  - `RemoteRevokeParams { id: String }` → `Empty`. 모르는 id면 `-32602`.
- 동작:
  - `<root>/remote/config.toml`(`listen = "<addr>"`)이 있으면 `serve`가 시작할 때 리스너를 켠다. `remote.enable`은 파일을 쓰고 바로 켜며, `remote.disable`은 파일을 지우고 리스너와 원격 연결을 모두 닫는다.
  - 핸드셰이크 중 연결은 최대 8개다. 넘으면 바로 닫는다. 핸드셰이크 시간 제한은 10초다. WebSocket 경로가 `/krill`이 아니면 HTTP 404를 돌려준다.
  - 인증:
    - `Intro::Pair`: `redeem_offer`. 실패하면 `record_offer_failure` 후 `Rejected{reason}`.
    - `Intro::Resume`: `device_by_key`. 없으면 `Rejected{reason:"unknown_device"}`.
    - 성공하면 `touch_device` 후 `Accepted`를 보낸다. `Pair`면 연결을 닫고, `Resume`이면 브리지를 시작한다.
  - 브리지: `UnixStream::pair()`로 한쪽을 `start_connection`에 넘긴다. 펌프 스레드 하나가 `rustix::event::poll`로 TCP와 `UnixStream` fd를 함께 기다린다. 원격 연결 레지스트리(`device_id → Vec<shutdown handle>`)에 등록하고, `remote.revoke`가 그 기기의 연결을 모두 `shutdown(Both)`한다.
  - 주소 후보: `if-addrs`에서 루프백과 링크 로컬을 뺀 주소에 리스너 포트를 붙인다. 리스너가 꺼져 있으면 `remote.pairOffer`는 `-32000 "remote_disabled"`.

- [ ] **Step 1: 실패하는 테스트 작성** — `tests/rpc.rs`의 `Daemon` 픽스처 방식(`/tmp/kremote-<pid>-<n>`)으로 데몬을 띄우고 로컬 client로 `remote.enable{listen:"127.0.0.1:0"}`를 부른다. 실제 포트는 `remote.status.listen`에서 읽는다.
  - `pair_then_resume_lists_terminals`: `remote.pairOffer` → `Client::pair` → `Client::connect_remote` → `LS` 결과가 로컬 client의 `LS`와 같다.
  - `pair_with_used_offer_fails`: 같은 URI로 두 번째 `pair`가 `ClientError::Rejected("used")`.
  - `unknown_device_is_rejected`: 페어링하지 않은 키로 `connect_remote`하면 `Rejected("unknown_device")`.
  - `large_response_over_remote`: 300 KiB를 출력한 터미널의 `TERM_READ` 결과가 로컬 결과와 같다.
  - `revoke_cuts_live_attach`: 원격 `ATTACH` 스트림을 열어 둔 채 로컬에서 `remote.revoke`를 부르면, 원격 스트림 읽기가 1초 안에 끝난다.
  - `paired_device_reconnects_after_daemon_restart`: `daemon.stop` 뒤 다시 시작해도(설정 파일로 리스너가 다시 켜짐) 같은 키로 `connect_remote`가 성공한다.
  - `dropped_tcp_releases_connection`: 원격 연결의 TCP를 강제로 끊으면 2초 안에 `remote.status.connections == 0`.
  - `handshake_slots_are_limited`: TCP만 열고 아무것도 보내지 않는 연결 8개가 있어도 9번째 연결은 바로 닫힌다. 10초 뒤에는 새 연결이 다시 된다(시간 제한은 테스트에서 `KRILL_REMOTE_HANDSHAKE_MS=300`으로 줄인다).
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test remote` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위 동작대로 쓴다. 펌프는 `wire::MAX_PENDING`을 넘는 쓰기 대기가 생기면 연결을 닫는다. 리스너가 꺼지면 accept 스레드도 끝나야 한다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-daemon` → PASS. `scripts/check-rust.sh` → PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): 원격 WebSocket 리스너와 기기 인증 추가`

---

### Task 5: CLI — `krill remote`와 문서

**Files:**
- Create: `crates/krill/src/commands/remote.rs`, `docs/krill/remote.md`
- Modify: `crates/krill/src/commands.rs`(`Command::Remote`), `crates/krill/Cargo.toml`(`qrcode`), `docs/krill/install.md`(원격 문서 링크 한 줄)
- Test: `crates/krill/tests/cli/remote.rs`(`tests/cli.rs`에 모듈 등록)

**Interfaces:**
- Consumes: Task 4의 RPC 상수와 결과 타입
- Produces:
  - `krill remote enable [--listen <addr>]`: 켜진 주소를 출력한다.
  - `krill remote disable`
  - `krill remote status`
  - `krill remote pair`: 터미널에 유니코드 QR(`qrcode`의 `Dense1x2` 렌더)과 URI, 만료 시각을 출력한다. `--json`이면 `RemotePairOfferResult`를 그대로 낸다.
  - `krill remote devices`: id, 이름, 마지막 접속, 연결 여부 표
  - `krill remote revoke <id>`
  - clap `about`은 한국어로 쓴다(기존 관례).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `remote_pair_requires_enable`: 켜기 전 `krill remote pair`는 0이 아닌 코드로 끝나고 `remote_disabled`를 알린다.
  - `remote_enable_pair_json`: `enable --listen 127.0.0.1:0` 뒤 `pair --json`의 `uri`가 `krill://pair?v=1&`로 시작하고 `expires_at`이 지금부터 약 300초 뒤다.
  - `remote_devices_and_revoke`: 테스트에서 `Client::pair`로 기기 하나를 등록한다. 그러면 `devices --json`에 1개가 나오고, `revoke <id>` 뒤에는 0개다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli remote` → FAIL.
- [ ] **Step 3: 구현** — `commands/repo.rs` 방식(`Client::connect(&options()?)`, `call`, `output::ok/line`)을 따른다.
- [ ] **Step 4: 문서** — `docs/krill/remote.md`에 다음을 쓴다. 켜기, 페어링, 기기 해제, "공인 인터넷에 노출하지 말고 같은 네트워크나 VPN에서 쓴다"는 안내, 기본 포트 7731. `/Users/` 경로를 쓰지 않는다.
- [ ] **Step 5: 통과 확인** — `cargo test -p krill` → PASS. `scripts/check-rust.sh` → PASS.
- [ ] **Step 6: 커밋** — `feat(cli): krill remote 명령과 원격 연결 문서 추가`

---

### Task 6: 맥미니 실측 확인

**Files:** 없음(확인만)

- [ ] **Step 1:** 맥미니에 `install.sh --adhoc`로 설치하고 `krill remote enable`을 실행한다.
- [ ] **Step 2:** 맥북에서 Task 4 테스트의 흐름을 작은 예제로 돌린다. `cargo run -p krill-client --example remote_ls -- <uri>`처럼 `crates/krill-client/examples/remote_ls.rs`를 만들어 테일넷 주소로 페어링하고 `ls`를 부른다. 예제는 Task 3 커밋에 넣어도 된다.
- [ ] **Step 3:** 맥미니에서 `krill doctor --memory`로 리스너를 켰을 때와 원격 연결 1개가 있을 때 데몬 footprint를 기록한다. 증가량을 PR 설명에 적는다.
- [ ] **Step 4:** `krill remote revoke`로 예제 기기를 지우고 `krill remote disable`로 끈다.
