# krill GUI 계획 4 — Android 푸시 게이트웨이와 데몬 발송 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 응답 필요(blocked)나 끝남(done)이 되면, 페어링한 Android 폰에 krill 푸시 게이트웨이를 거쳐 알림이 가게 한다. FCM 키는 게이트웨이에만 둔다.

**Architecture:**
- **게이트웨이:** Cloudflare Worker(`gateway/push/`)에 D1을 둔다.
- **등록:** 폰은 FCM 토큰과 데몬의 서명 공개키를 게이트웨이에 등록하고 불투명한 `handle`을 받는다. 폰은 그 `handle`만 원격 RPC로 데몬에 넘긴다.
- **발송:** 데몬은 상태가 바뀔 때 Ed25519로 서명한 발송 요청을 게이트웨이에 보낸다. 게이트웨이는 `handle`에 묶인 데몬 키로만 서명을 검증한 뒤 FCM HTTP v1에 data 전용 메시지를 보낸다.
- **알림 문구:** 폰 앱(계획 6)이 data의 `kind`로 현지화된 알림 문구를 만든다. 그래서 게이트웨이에는 문구도, 에이전트 출력도 지나가지 않는다.

**Tech Stack:**
- 게이트웨이: TypeScript, Cloudflare Workers, D1, `wrangler`, Vitest(`@cloudflare/vitest-pool-workers`)
- 데몬: Rust 1.96.1, `ed25519-dalek`(서명), `ureq`(native-tls, HTTPS 한 번 보내기)

**Spec:** [docs/superpowers/specs/2026-12-09-krill-gui-design.md](../specs/2026-12-09-krill-gui-design.md) — 목표 7, "Android 푸시(게이트웨이)", 사용자 결정의 "푸시"·"푸시 경로". 원격 연결은 [계획 1](2026-12-09-krill-gui-1-remote.md)(main `cf8f366`)이 만든 것을 쓴다.

## Global Constraints

- FCM 서비스 계정 키는 게이트웨이의 Worker secret에만 둔다. 데몬, 앱, 저장소에 넣지 않는다(spec).
- 게이트웨이가 받는 발송 요청에는 `kind`(`blocked` | `done` | `test`)와 터미널 id만 있다. 에이전트 출력, 질문 내용, 터미널 제목은 보내지 않는다(spec).
  - 메모(봇 기반): 터미널이 없는 Inbox 알림을 보내려면 `kind`에 `"inbox"`를, 본문에 Inbox 항목 id인 `item` 필드를 더해야 한다. 데몬 쪽 출처는 [봇 기반 계획 Task 10](2026-12-09-krill-bots-foundation.md)의 `Event::Inbox`다.
- 게이트웨이는 `handle`에 묶인 데몬 키로 서명된 요청만 받는다. 시각 허용 범위는 ±300초이고, 같은 nonce는 10분 안에 다시 받지 않는다.
- 발송 상한:
  - `handle`당 1시간 30건, 데몬 키당 1시간 120건
  - 데몬 쪽에서도 같은 터미널·같은 `kind`는 30초에 한 번만 보낸다
- 그 기기가 지금 원격으로 붙어 있으면 푸시를 보내지 않는다. 앱이 화면 안에서 알린다.
- 데몬에는 상주 스레드를 늘리지 않는다. 발송은 상태 변화 때 짧은 스레드 하나가 보내고 끝난다. 게이트웨이 주소를 설정하지 않으면 아무것도 보내지 않는다.
- APNs는 이번에 만들지 않는다. 다만 `handle` 등록에 `platform` 필드(`android`만 허용)를 두어 나중에 붙일 자리를 남긴다.
- 새 외부 크레이트와 npm 패키지는 버전을 고정한다. `cargo deny check`가 실패하면 멈추고 사용자에게 묻는다. `ureq`의 TLS 의존성이 막히면 대안(시스템 `curl` 실행)을 보고한다.
- 새 SQLite 마이그레이션 번호는 병합 시점 main의 최고 번호 다음이다. 계획 3이 5를 썼으므로 6이다(main `6f9d151` 기준).
- 코드 규칙은 CLAUDE.md를 따른다. 게이트웨이 코드에도 영어 주석을 쓴다. 커밋 형식은 `영역(범위): 한국어 요약`이다.

## 사용자가 직접 할 일 (이 계획 실행 중 안내)

- Firebase 프로젝트를 만들고 Android 앱(패키지 `dev.krill.app`)을 등록한다.
- 서비스 계정 JSON을 받아 `wrangler secret put FCM_SERVICE_ACCOUNT`로 넣는다.
- Cloudflare에 로그인한 상태에서 `wrangler deploy`를 실행한다.

실행자는 이 단계 전까지 모든 것을 로컬 테스트로 끝낸다. 위 단계는 명령과 순서만 정리해 보고한다.

## Review Focus

1. **남의 handle로 발송 시도:** 다른 데몬 키로 서명했거나 서명이 틀리면 403이어야 하고, FCM 호출이 없어야 한다. Task 1 `send_with_other_daemon_key_is_forbidden`이 고정한다.
2. **같은 요청 재전송:** 같은 nonce를 다시 보내면 409, 300초 밖 시각이면 401이어야 한다. Task 1 `replayed_nonce_rejected`, `stale_timestamp_rejected`가 고정한다.
3. **FCM이 토큰을 무효로 응답:** `UNREGISTERED`·404면 게이트웨이가 handle을 지우고, 데몬은 다음 발송의 410 응답으로 그 기기의 handle을 비워야 한다. Task 1 `unregistered_token_deletes_handle`, Task 3 `gone_handle_is_cleared`가 고정한다.
4. **상태가 빠르게 오감:** working↔blocked가 몇 초 안에 여러 번 바뀌어도 같은 터미널·같은 kind 푸시는 30초에 한 번이어야 한다. Task 3 `repeated_blocked_is_debounced`가 고정한다.
5. **게이트웨이 장애:** 연결 실패나 5xx에도 데몬의 상태 처리가 막히거나 늦어지면 안 된다. 발송은 별도 짧은 스레드이고 시간 제한은 5초다. Task 3 `gateway_down_does_not_block_status`가 고정한다.

---

### Task 1: 게이트웨이 Worker

**Files:**
- Create: `gateway/push/package.json`, `gateway/push/package-lock.json`, `gateway/push/wrangler.toml`, `gateway/push/tsconfig.json`, `gateway/push/vitest.config.ts`, `gateway/push/migrations/0001_init.sql`, `gateway/push/src/index.ts`(라우팅), `gateway/push/src/verify.ts`(서명·시각·nonce), `gateway/push/src/fcm.ts`(OAuth 토큰과 발송), `gateway/push/src/limits.ts`, `gateway/push/test/gateway.test.ts`, `gateway/push/README.md`
- Modify: `.gitignore`(`gateway/push/node_modules/`, `.wrangler/`), `.github/workflows/`에 게이트웨이 테스트 작업 하나(`npm ci && npm test`, ubuntu)

**Interfaces:**
- Produces (HTTP, JSON):
  - `POST /v1/handles`
    - 요청: `{ platform: "android", token: string, daemon_key: string }`. `daemon_key`는 Ed25519 공개키 base64url 32바이트
    - 응답 201: `{ handle: string }`(128비트 base64url)
    - 같은 `token`+`daemon_key`면 기존 handle을 돌려준다. 오류는 400.
  - `DELETE /v1/handles/:handle` → 204. handle 자체가 bearer다.
  - `POST /v1/send`
    - 헤더: `X-Krill-Key`(데몬 공개키), `X-Krill-Time`(Unix 초), `X-Krill-Nonce`(16바이트 base64url), `X-Krill-Signature`
    - 서명 대상: `"krill-push-v1\n" + time + "\n" + nonce + "\n" + sha256_hex(body)`
    - 본문: `{ handle: string, kind: "blocked"|"done"|"test", term: string }`. `term`은 64자 이하, `[A-Za-z0-9_-]`
    - 응답:
      - 202 발송 요청됨
      - 401 서명·시각 오류
      - 403 handle이 이 키에 묶이지 않음
      - 404 handle 없음
      - 409 nonce 재사용
      - 410 FCM이 토큰 무효를 응답해 handle을 지움
      - 429 상한 초과
- FCM 메시지: `{"message":{"token":…,"android":{"priority":"high"},"data":{"v":"1","kind":…,"term":…,"daemon":<daemon_key 앞 8자>}}}`. `notification` 필드는 쓰지 않는다.
- D1 스키마(`0001_init.sql`):
  - `handles(handle TEXT PRIMARY KEY, platform TEXT NOT NULL, token TEXT NOT NULL, daemon_key TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(token, daemon_key))`
  - `nonces(nonce TEXT PRIMARY KEY, seen_at INTEGER NOT NULL)`
  - `counters(key TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL)`
- OAuth: 서비스 계정 JSON(secret `FCM_SERVICE_ACCOUNT`)으로 RS256 JWT를 만들어 `https://oauth2.googleapis.com/token`에서 access token을 받는다. 그 isolate 메모리에 만료 1분 전까지 보관한다.

- [ ] **Step 1: 실패하는 테스트 작성** (`test/gateway.test.ts`, FCM·OAuth는 `fetchMock`으로 가로챈다)
  - `register_returns_stable_handle`
  - `register_rejects_bad_key_and_platform`(`platform: "ios"`, 31바이트 키)
  - `send_signed_request_calls_fcm_with_data_only`: FCM 요청 본문에 `notification`이 없고 `data.kind`가 맞다
  - `send_with_other_daemon_key_is_forbidden`: 403, FCM 호출 0회
  - `bad_signature_rejected`, `stale_timestamp_rejected`, `replayed_nonce_rejected`
  - `per_handle_limit_returns_429`: 31번째 요청이 429
  - `unregistered_token_deletes_handle`: FCM 404 `UNREGISTERED`면 410이고, 그 뒤 같은 handle은 404
  - `delete_handle`
- [ ] **Step 2: 실패 확인** — `cd gateway/push && npm ci && npm test` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다. 서명 검증은 WebCrypto `Ed25519`를 쓴다. 오래된 `nonces`·`counters` 행은 요청 처리 중에 함께 지운다(Cron 없음).
- [ ] **Step 4: 통과 확인** — `npm test` → PASS, `npx tsc --noEmit` → 오류 없음.
- [ ] **Step 5: README** — `gateway/push/README.md`에 다음을 쓴다: 로컬 테스트, `wrangler d1 create`, 마이그레이션 적용, `wrangler secret put FCM_SERVICE_ACCOUNT`, `wrangler deploy` 순서, 위 HTTP 계약. 키·계정 id는 넣지 않는다.
- [ ] **Step 6: 커밋** — `feat(gateway): Android 푸시 게이트웨이 Worker 추가`

---

### Task 2: 데몬 서명 키와 기기별 handle 저장

**Files:**
- Create: `crates/krill-core/src/push.rs`
- Modify: `crates/krill-core/src/lib.rs`, `crates/krill-core/Cargo.toml`(`ed25519-dalek`), `crates/krill-core/src/store/migrations.rs`(다음 번호: `ALTER TABLE devices ADD COLUMN push_handle TEXT`), `crates/krill-core/src/remote.rs`(Device에 필드), `crates/krill-protocol/src/paths.rs`(`remote_push_key() -> <root>/remote/push_key`)
- Test: `crates/krill-core/tests/push.rs`, 기존 `crates/krill-core/tests/store.rs`(스키마 버전 갱신)

**Interfaces:**
- Produces (`krill_core::push`):
  - `pub struct PushKey`. `Debug` 없음
  - `pub fn load_or_create_push_key(path: &Path) -> io::Result<PushKey>`: 32바이트 시드, 0600
  - `PushKey::public_b64(&self) -> String`
  - `PushKey::sign_request(&self, time: u64, nonce: &[u8; 16], body: &[u8]) -> String`: 게이트웨이와 같은 서명 대상 문자열, base64url 서명
  - `Store::set_push_handle(&self, device_id: &str, handle: Option<&str>) -> Result<bool, StoreError>`
  - `Store::push_handles(&self) -> Result<Vec<(String, String)>, StoreError>`: 해제되지 않은 기기의 (device_id, handle)
  - `Device`에 `pub push_handle: Option<String>`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `push_key_persists_with_private_mode`
  - `signature_verifies_with_public_key`(`ed25519-dalek`의 `VerifyingKey`로 검증)
  - `signature_matches_gateway_vector`: Task 1 테스트에 넣은 고정 시드·시각·nonce·본문의 서명 문자열이 Rust와 TypeScript에서 같다. 같은 벡터를 두 테스트에 상수로 둔다.
  - `handle_set_and_cleared`
  - `revoked_device_handle_not_listed`
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-core --test push` → FAIL.
- [ ] **Step 3: 구현** — 위 인터페이스대로 쓴다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill-core` → PASS, `cargo deny check` → PASS.
- [ ] **Step 5: 커밋** — `feat(core): 푸시 서명 키와 기기별 handle 저장`

---

### Task 3: 데몬 — push RPC와 상태 변화 발송

**Files:**
- Create: `crates/krill-protocol/src/push.rs`, `crates/krill-daemon/src/push.rs`
- Modify: `crates/krill-protocol/src/lib.rs`, `crates/krill-protocol/src/api.rs`(`METHODS`), `crates/krill-daemon/Cargo.toml`(`ureq`), `crates/krill-daemon/src/remote.rs`(설정 `push_gateway`, 연결된 기기 id 조회), 원격 연결 표시에 기기 id 싣기(계획 1의 local-only 판정 표시 확장), `crates/krill-daemon/src/server/methods.rs`, `crates/krill-daemon/src/runtime/state.rs` 또는 이벤트 구독 지점(상태 변화 훅)
- Test: `crates/krill-daemon/tests/push.rs`

**Interfaces:**
- Consumes: Task 2 `PushKey`·`Store` handle API, 계획 1의 원격 연결 레지스트리
- Produces (`krill_protocol::push`):
  - `PUSH_INFO = "push.info"` → `{ signing_key: String, gateway: Option<String> }`. 원격·로컬 모두 허용
  - `PUSH_REGISTER = "push.register"`: `{ handle: String }`(최대 64자) → `Empty`. 호출한 원격 기기에 묶는다. 로컬 연결이면 `-32000 "remote_only"`
  - `PUSH_UNREGISTER = "push.unregister"` → `Empty`(호출한 원격 기기)
  - `PUSH_TEST = "push.test"` → `{ status: u16 }`. 호출한 원격 기기에 `kind: test`를 보내고 게이트웨이 HTTP 상태를 돌려준다. 게이트웨이가 없으면 `-32000 "push_disabled"`
  - `PUSH_GATEWAY_SET = "push.gateway.set"`: `{ url: Option<String> }`(`https://`만 허용) → `Empty`. 로컬 전용이고, `remote/config.toml`의 `push_gateway`에 저장한다
- 동작:
  - 터미널 상태가 `blocked` 또는 `done`으로 바뀌면 발송 대상을 고른다. 대상은 handle이 있고, 지금 원격으로 붙어 있지 않은 기기다. 같은 (터미널, kind)를 30초 안에 이미 보냈으면 건너뛴다.
  - 대상이 있으면 `krill-push` 이름의 짧은 스레드 하나가 순서대로 `POST /v1/send`(시간 제한 5초)를 보낸 뒤 끝난다.
  - 응답이 410이면 그 기기의 handle을 비운다.
  - 기기를 해제하면 handle도 함께 비운다.

- [ ] **Step 1: 실패하는 테스트 작성** — 테스트 안에 HTTP 서버 하나를 두고 받은 요청을 기록한다. HTTPS 대신 `http://127.0.0.1`을 허용하는 테스트 전용 환경 변수 `KRILL_PUSH_ALLOW_HTTP=1`을 쓴다(디버그 빌드에서만 읽음). 원격 기기는 계획 1의 `Client::pair`로 만든다.
  - `register_requires_remote_connection`: 로컬 client의 `push.register`는 `remote_only`.
  - `blocked_sends_signed_request_when_device_offline`: 기기가 원격 연결을 끊은 뒤 `status.report state=blocked`를 보내면 2초 안에 서버가 요청 하나를 받는다. 본문이 `{handle, kind:"blocked", term}`이고 서명이 `push.info.signing_key`로 검증된다.
  - `connected_device_gets_no_push`: 원격 연결 중이면 요청이 없다.
  - `repeated_blocked_is_debounced`: 10초 안에 blocked→working→blocked면 요청이 1개다.
  - `gone_handle_is_cleared`: 서버가 410을 주면 다음 `remote.devices`에서 그 기기의 handle이 없다(`RemoteDevice`에 `push: bool` 필드를 더한다).
  - `gateway_down_does_not_block_status`: 서버가 응답하지 않아도 `status.report` RPC가 200 ms 안에 끝난다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill-daemon --test push` → FAIL.
- [ ] **Step 3: 구현** — 위 동작대로 쓴다.
- [ ] **Step 4: 통과 확인** — `cargo test --workspace && scripts/check-rust.sh` → PASS.
- [ ] **Step 5: 커밋** — `feat(daemon): 상태 변화 푸시 발송과 push RPC 추가`

---

### Task 4: CLI와 문서

**Files:**
- Modify: `crates/krill/src/commands/remote.rs`, `docs/krill/remote.md`
- Test: `crates/krill/tests/cli/remote.rs`

**Interfaces:**
- Produces:
  - `krill remote push-gateway <url>`, `krill remote push-gateway --clear`
  - `krill remote status`에 푸시 게이트웨이 주소를 표시한다.
  - `krill remote devices`에 기기마다 푸시 등록 여부 열을 표시한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `push_gateway_set_and_clear`: 설정 뒤 `status --json`에 주소가 있고, `--clear` 뒤 없다.
  - `push_gateway_rejects_http`: `http://` 주소는 0이 아닌 코드로 끝난다.
- [ ] **Step 2: 실패 확인** — `cargo test -p krill --test cli push_gateway` → FAIL.
- [ ] **Step 3: 구현과 문서** — 명령을 구현한다. `docs/krill/remote.md`에 "Android 푸시" 절을 더한다. 게이트웨이 배포는 `gateway/push/README.md`를 가리키고, 게이트웨이를 거치는 정보는 kind와 터미널 id뿐이라고 적는다.
- [ ] **Step 4: 통과 확인** — `cargo test -p krill && scripts/check-rust.sh` → PASS.
- [ ] **Step 5: 커밋** — `feat(cli): 푸시 게이트웨이 설정 명령과 문서 추가`
