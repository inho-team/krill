# krill 공유 위키(성숙도 4단계) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 여러 krill 호스트가 위키(공용), 서버 정보, 봇 메모리 사본을 함께 가진다. 데몬끼리 직접 연결해 git bundle로 복제하고, 공용 갈래는 정리 담당 호스트 하나만 쓴다.

**Architecture:** 공유 위키는 호스트마다 비공개 git 저장소 하나로 두고, 공용 `main`, 호스트 ref, legacy ref, orphans ref를 나눠 쓴다. 쓰는 쪽은 ref마다 하나로 정한다. 데몬은 원격 리스너에 "호스트 모드"를 더해 받고, 자체 L3 다이얼러로 건다. 동기화는 짧은 요청·응답 세션 한 번이며 bundle은 디스크 임시 파일을 거친다. 계층 규칙은 다음과 같이 나눈다. 와이어 타입은 `krill-protocol`, 호스트 표와 동기화 상태 저장은 `krill-core`, git 명령은 `krill-ide`, 공유 규칙과 파일 형식은 `krill-ai`, 연결·세션·흐름 조립은 `krill-daemon`이 맡는다. `architecture.toml`은 바꾸지 않는다.

**Tech Stack:** Rust 1.100.1 workspace, 시스템 git CLI(이 맥북은 2.54.0), 기존 `snow`·`tungstenite`, SQLite(`rusqlite`). 모바일은 Flutter와 `krill-bridge`(frb)를 쓴다.

**Spec:** `docs/superpowers/specs/2026-12-11-krill-shared-wiki-design.md`(승인됨). 이하 "설계 N절"은 이 문서의 절이다. 단계의 위치는 `docs/krill/maturity/plan.md`의 4단계를 따른다.

## Global Constraints

- 새 외부 크레이트는 더하지 않는다. git CLI와 기존 `tungstenite`·`snow`·`serde`·`toml`·`rusqlite`만 쓴다(설계 "제약").
- `architecture.toml`과 계층 표는 바꾸지 않는다. 다이얼러는 데몬에 둔다(설계 접근 5 L3).
- 코드 규칙은 `CLAUDE.md`를 따른다. `unwrap`·`expect`·`panic!`·인덱스 접근 금지(시험 제외), `#[allow]` 금지, 함수 80줄·인자 6개·인지 복잡도 15 이하, `mod.rs`를 쓰지 않는다. 주석은 영어로 쓴다.
- 상주 프로세스·상주 스레드·주기 깨어남을 새로 만들지 않는다. git은 기존 시간 제한 래퍼(`crates/krill-ide/src/git.rs`, `TIMEOUT` 30초)로만 띄운다. bundle은 통째로 메모리에 올리지 않는다(설계 13절).
- 공유를 켜고 쉬는 동안 데몬 상주 메모리 증가는 **1 MB 미만**이다(설계 목표 8).
- 데몬은 자기가 주인인 ref에만 커밋한다. 다른 ref는 fast-forward로만 옮긴다. 예외는 설계 3절의 epoch 상승 하나다.
- 호스트 연결(`Intro::ResumeHost`)은 일반 RPC로 가지 않는다. 승인 메서드를 부를 수 없다(설계 4절, 실패 조건).
- 시험·측정 세션은 `KRILL_HOME`, `KRILL_SESSION`, `KRILL_WIKI_DIR`, `KRILL_HOSTS_DIR`, `KRILL_BOTS_DIR`를 모두 임시 경로로 준다. 실제 `~/krill/`과 실제 호스트에 걸지 않는다. 공유는 `default` 세션에서만 켠다(설계 1절).
- macOS가 먼저다. 원격·동기화 코드는 `#[cfg(unix)]`로 두고 Windows에서는 동기화를 끈 채 컴파일만 된다. 각 묶음은 `cargo check --target x86_64-pc-windows-msvc`로 확인한다.
- 이 맥북은 다른 워커와 함께 쓰므로 빌드는 `CARGO_BUILD_JOBS=4`로 돌린다.
- 커밋 메시지는 `영역(범위): 한국어 요약` 형식이고 끝에 `Co-Authored-By:` 줄로 모델을 적는다. `Cargo.lock`을 커밋한다.
- 묶음마다 끝날 때 `scripts/check-rust.sh`와 `cargo build --release --locked`를 돌린다. 통과한 시험 개수를 보고하고, `docs/krill/maturity/plan.md` 진행 기록에 한 줄을 남긴다. `docs/krill/status.md`는 코디네이터(메인 세션)가 통합 때 쓴다.
- 데스크톱 화면은 Flutter 데스크톱에 새로 만들지 않는다. `krill-desktop`(gpui)에는 요구사항으로 넘긴다(성숙도 계획의 2026-12-12 결정).
- 모바일의 새 판단·상태는 Rust(`krill-bridge`)에 두고 Dart는 위젯만 맡는다(모바일 Rust 이전 결정).

## 작업 묶음 한눈에

| 묶음 | 이름 | 종류 | 선행 | 주로 고치는 곳 |
| --- | --- | --- | --- | --- |
| 4A | 계약 골격: 와이어 타입, 마이그레이션 12, 모듈 뼈대 | 데몬·엔진 | 없음 | `krill-protocol`, `krill-core/src/store/migrations.rs`, 라우팅 한 줄씩 |
| 4B | 호스트 페어링·인증·다이얼러 | 데몬·엔진 | 4A | `krill-core/src/remote*`, `krill-daemon/src/remote/*`, `share/dial.rs`, CLI `host` |
| 4C | git 동기화 기본기 | 엔진 | 없음 | `krill-ide/src/git/sync.rs`(새 파일) |
| 4D | 공유 모델: 파일 형식, ref 규칙, 보낼 것 계산 | 엔진 | 4A | `krill-ai/src/wiki/share*`(새 파일) |
| 4E | 동기화 세션과 깨우기 | 데몬 | 4B, 4C, 4D | `krill-daemon/src/share/{session,triggers,refresh}.rs`, `bots/clock.rs` |
| 4F | 정리 담당 흐름: 노트 전달, 들이기, 갈래별 묶음, to-host, resolved | 데몬·엔진 | 4C, 4D | `krill-ai/src/wiki/{ledger,batch_file,apply}.rs`, `krill-daemon/src/wiki/curate.rs`, `share/{outbox,ingest,curator_flow}.rs` |
| 4G | 호스트 ref 내용: `host.toml`, `facts.md`, 봇 메모리 내보내기 | 데몬 | 4C, 4D | `share/host_ref.rs`, `bots/memory.rs`(호출 한 줄) |
| 4H | 봇 지침과 검색 | 엔진·데몬 | 4D | `bots/home.rs`, `krill-ai/src/wiki/{search,index}.rs`, `wiki/index_handle.rs` |
| 4I | 사본 직접 편집 전파 | 데몬 | 4E, 4F | `share/edits.rs`, `methods/wiki/edits.rs` |
| 4J | 담당 넘기기와 강제 넘겨받기 | 데몬 | 4E, 4F | `share/curator.rs`, `methods/wiki/curator.rs` |
| 4K | 이관: share init/join/leave | 데몬 | 4E, 4F, 4G | `share/migrate.rs`, `methods/wiki/share.rs`, CLI `wiki share` |
| 4L | 모바일 위키·호스트 화면 | 모바일 | 4A(타입), 4B·4J·4K(실연결) | `app/lib/wiki/*`, `app/lib/inbox/wiki_batch_review.dart`, 설정, `krill-bridge` |
| 4M | 데스크톱 요구사항 전달 | 데스크톱 요구사항(문서) | 4A | `docs/krill/desktop/shared-wiki-requirements.md` |
| 4N | 두 데몬 인수 시험과 메모리 측정 | 데몬·엔진 | 4B–4K | `crates/krill-daemon/tests/share/*`, 측정 기록 |

**진행 순서(병렬 물결):**

1. 1물결: 4A, 4C(파일이 겹치지 않는다)
2. 2물결: 4B, 4D, 4M
3. 3물결: 4E, 4F, 4G, 4H. 4F의 시험은 두 저장소 사이의 로컬 `git fetch` 도우미로 복제를 흉내 내므로 4E를 기다리지 않는다
4. 4물결: 4I, 4J
5. 5물결: 4K(설계 "단계 순서": 이관은 동기화보다 뒤)
6. 6물결: 4L, 4N(설계 "단계 순서": 앱 화면은 마지막)

**겹치는 파일과 정리 규칙:**

- `krill-protocol`의 새 타입, 마이그레이션, 새 모듈 선언(`pub mod`/`mod`)은 4A가 모두 만든다. 이후 묶음은 프로토콜 파일과 `migrations.rs`를 고치지 않는다. 고쳐야 하면 코디네이터에게 먼저 묻는다(성숙도 계획 "계약").
- 각 처리기를 구현하는 묶음은 그때만 해당 메서드를 `krill-protocol/src/api.rs`의 `METHODS`에 등록한다.
- `crates/krill-daemon/src/server/methods.rs`와 `methods/wiki.rs`의 라우팅 줄은 4A가 넣는다. 각 묶음은 자기 처리기 파일 안만 채운다.
- `krill-ai/src/wiki/ledger.rs`는 4F만 고친다. `bots/clock.rs`는 4E만 고친다. `bots/home.rs`는 4H만 고친다. `krill-daemon/src/remote/*`는 4B만 고친다.
- `krill-daemon/src/share.rs`(모듈 루트)의 `ShareService` 필드는 4A가 정한다. 각 묶음은 자기 하위 모듈의 함수만 더한다.

## Review Focus

1. **절전에서 깬 맥북(정리 담당).** 맥북이 잠든 동안 맥미니의 노트가 쌓였다가, 맥북이 깨어나면 시작 동기화가 아닌 "깨어남"으로 돌아온다. 데몬은 재시작하지 않았으므로 시작 때 거는 동기화가 없다. 사용자는 깨어난 뒤 곧 노트가 들어오기를 기대한다. 맥미니 쪽 재시도 타이머(보낼 것이 남은 상대)가 이를 맡으므로, 4E에 "상대가 30분 넘게 꺼졌다 켜져도 다음 재시도 한 번 안에 맞춰진다" 시험을 둔다.
2. **같은 내용의 노트를 두 호스트가 거의 동시에 남김.** 둘은 서로 다른 `(origin_host, origin_id)`로 들어와야 하고, 하나가 다른 하나를 덮어쓰면 안 된다. 4F의 들이기 시험이 이를 고정한다.
3. **동기화 도중 연결이 끊김(조각 일부만 받음).** 임시 파일이 남거나 반쯤 들인 ref가 생기면 안 된다. 다음 세션은 처음부터 다시 받는다. 4E 시험이 이를 고정한다.
4. **사용자가 사본 파일을 편집기로 연 채 동기화가 옴.** 편집이 조용히 덮이면 실패 조건이다. 4I가 "갱신 전 더러움 검사 → 패치 → 그 파일만 갱신 미룸"을 시험한다.
5. **SQLite 표 다시 만들기 마이그레이션.** `wiki_notes`·`wiki_raw`·`wiki_changes`는 CHECK 제약을 바꾸려면 다시 만들어야 하는데, 외래키(`wiki_change_sources`, `wiki_dismissals`)가 걸려 있다. 4A는 v11 DB에 행을 채운 뒤 v12로 올리는 시험으로 행 수·외래키 무결성(`PRAGMA foreign_key_check`)을 확인한다.

---

## 4A. 계약 골격 [데몬·엔진]

**목표:** 이후 묶음이 프로토콜·스키마·모듈 선언 파일을 서로 고치지 않도록, 와이어 타입, 마이그레이션 12, 빈 모듈과 라우팅을 먼저 넣는다. 동작은 바뀌지 않는다. 새 RPC는 처리기가 채워질 때까지 지금의 "알 수 없는 메서드" 오류를 그대로 돌려준다.

**파일:**
- Modify: `crates/krill-protocol/src/remote.rs`, `crates/krill-protocol/src/remote/offer.rs`, `crates/krill-protocol/src/wiki.rs`, `crates/krill-protocol/src/errors.rs`, `crates/krill-protocol/src/api.rs`(이벤트), `crates/krill-protocol/src/lib.rs`
- Create: `crates/krill-protocol/src/sync.rs`, `crates/krill-protocol/src/hosts.rs`
- Modify: `crates/krill-core/src/store/migrations.rs`, `crates/krill-core/src/remote.rs`(모듈 선언)
- Create(빈 모듈, 문서 주석만): `crates/krill-core/src/remote/{hosts,host_sync}.rs`, `crates/krill-ai/src/wiki/share.rs`, `crates/krill-ai/src/wiki/share/{format,rules,plan,names}.rs`, `crates/krill-daemon/src/share.rs`, `crates/krill-daemon/src/share/{dial,session,triggers,refresh,outbox,ingest,curator_flow,host_ref,edits,curator,migrate}.rs`, `crates/krill-daemon/src/server/methods/hosts.rs`, `crates/krill-daemon/src/server/methods/wiki/{curator,share,edits}.rs`
- Modify: `crates/krill-daemon/src/server/methods.rs`, `crates/krill-daemon/src/server/methods/wiki.rs`, `crates/krill-daemon/src/lib.rs`, `crates/krill-daemon/src/server.rs`(`ShareService` 필드)

**프로토콜 추가(모두 덧붙이기다. 비덧붙이기 항목은 표시했다):**

| 위치 | 추가 | 덧붙이기 여부 |
| --- | --- | --- |
| `remote::Intro` | `PairHost { secret: String, host_name: String, addresses: Vec<String> }`, `ResumeHost` | 새 변형. 옛 데몬은 모르는 `mode`라 핸드셰이크를 거절한다(원하는 동작) |
| `remote::IntroReply` | `HostAccepted { host_id: String, host_name: String }` | 새 변형. 기기 쪽은 받지 않는다 |
| `remote::PairOffer` | `role: OfferRole`(`Device`/`Host`). URI의 `r=host`는 호스트용에만 붙고, `r`이 없으면 `Device`다 | **비덧붙이기(의도)**: 옛 파서는 `r`을 모르는 인자로 거절하므로, 옛 앱이 호스트 URI로 기기 등록을 하지 못한다. 기기 URI는 바뀌지 않는다 |
| `sync`(새) | `SyncControl`(태그 `kind`): `Hello(SyncHello)`, `BundleStart { bytes: u64 }`, `BundleEnd { sha256: String }`, `Nothing`, `Done { accepted: Vec<RefTip>, rejected: Vec<RefRejection> }`, `Error { code: String }`. `SyncHello { host_id, refs: Vec<RefTip>, pending_batch: Option<i64> }`, `RefTip { name, commit }`, `RefRejection { name, reason }`. 상수 `SYNC_CHUNK_BYTES = 60 * 1024`, `MAX_SYNC_SESSION_BYTES = 512 * 1024 * 1024`, 프레임 태그 `FRAME_CONTROL = 0`, `FRAME_CHUNK = 1` | 새 모듈 |
| `hosts`(새) | 메서드 `hosts.offer`, `hosts.join`, `hosts.list`, `hosts.remove`와 각 Params/Result. `HostSummary { id, name, curator: bool, listener: ListenerState, last_sync_at: Option<i64>, unreachable_since: Option<i64>, removed: bool }` | 새 모듈 |
| `wiki` | 메서드 `wiki.curator_show`, `wiki.curator_handover`, `wiki.curator_takeover`, `wiki.share_status`, `wiki.share_init`, `wiki.share_join`(`dry_run: bool`), `wiki.share_leave`, `wiki.edit_resolve`(`keep`/`revert`). `NoteParams.host: Option<String>`(`#[serde(default)]`). `Branch`(`Shared` / `Host { name }`)와 `ListParams.branch`, `ShowParams.branch`, `SearchHit.branch`(모두 `#[serde(default)]`, 기본 `Shared`). `BatchChange.scope: ChangeScope`(`Shared`/`Host`, 기본 `Shared`), `BatchChange.host: Option<String>`. `ShareStatus { enabled, curator_id: Option<String>, curator_name, curator_last_seen_at, pending_batch: Option<PendingBatchHint> }(이전 응답에 없는 `curator_id`는 `#[serde(default)]`로 읽는다)`, `PendingBatchHint { id, as_of }` | 필드·메서드는 덧붙이기다. **`Decision::Forwarded` 변형은 비덧붙이기**다. 같은 빌드의 CLI·데스크톱은 함께 갱신하고, 모바일은 JSON 문자열로 받으므로 4L이 표시를 더한다 |
| 이벤트 | `hosts.changed`, `wiki.synced { refs: Vec<String> }` | 덧붙이기 |
| `errors` | `wiki_not_curator`(data: 담당 이름), `wiki_share_off`, `wiki_share_pending_batch`, `wiki_branch_ambiguous`, `wiki_curator_no_secretary`, `wiki_curator_reachable`, `host_not_found`, `host_limit`, `host_offer_role`, `git_too_old` | 덧붙이기 |

- 호스트 갈래 변경의 경로는 묶음 파일·원장·와이어에서 모두 `hosts/<host-name>/pages/<…>.md`로 쓴다. 디스크 배치(`~/krill/hosts/<name>/pages/`)와 같아 비서와 사람이 같은 경로를 본다. 공용 페이지 경로(`pages/…`)와 겹치지 않으므로 `wiki_changes`의 `UNIQUE(batch_id, path)`와 `BatchApplyParams.exclude: Vec<String>`를 그대로 쓴다. 원장의 `host` 열에는 이름이 아니라 호스트 id를 둔다(이름은 바뀔 수 있다).
- `hello.PROTOCOL`은 올리지 않는다. 4A는 새 메서드의 이름 상수를 정의한다. 각 메서드는 처리기가 구현된 뒤부터 hello의 메서드 목록에서 확인할 수 있다.

**마이그레이션 12(`SHARED_WIKI_SCHEMA`):**
- `hosts(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, public_key BLOB NOT NULL UNIQUE, addresses TEXT NOT NULL DEFAULT '[]', paired_at INTEGER NOT NULL, paired_via TEXT, removed_at INTEGER) STRICT`
- `host_sync(host_id TEXT PRIMARY KEY REFERENCES hosts(id), tips TEXT NOT NULL DEFAULT '[]', last_ok_at INTEGER, last_try_at INTEGER, retry_at INTEGER, backoff_secs INTEGER, unreachable_since INTEGER, curator_pending_batch INTEGER, curator_seen_at INTEGER) STRICT`, 그리고 `CREATE INDEX host_sync_due ON host_sync(retry_at) WHERE retry_at IS NOT NULL`
- `pair_offers`에 `role TEXT NOT NULL DEFAULT 'device' CHECK (role IN ('device','host'))`
- `wiki_notes`, `wiki_raw` 다시 만들기: `origin_host TEXT`, `origin_id INTEGER`, 상태에 `'forwarded'`, `'resolved'` 추가, `UNIQUE(origin_host, origin_id)`
- `wiki_changes` 다시 만들기: `scope TEXT NOT NULL DEFAULT 'shared' CHECK (scope IN ('shared','host'))`, `host TEXT`, `CHECK ((scope = 'host') = (host IS NOT NULL))`, decision에 `'forwarded'` 추가
- `wiki_batches`에 `handed_over_at INTEGER`. 상태 값과 `wiki_one_pending`은 그대로다(설계 결정 15)

**먼저 쓸 시험:**
- `krill-protocol`: `pair_offer_role_round_trip`(기기 URI에 `r`이 없고, 호스트 URI는 `r=host`이며 `r=bogus`는 거절), `intro_host_modes_round_trip`, `sync_control_json_round_trip`, `batch_change_defaults_to_shared_scope`(`scope` 없는 JSON → `Shared`), `note_params_without_host_parses`.
- `krill-core` 마이그레이션: `migrates_v11_wiki_rows_to_shared_schema`. v11 DB에 노트 3, 원본 2, 묶음 1, 변경 2, 출처 2, 기각 1을 넣고 v12로 올린 뒤 행 수가 같고, 새 열이 기본값이며, `PRAGMA foreign_key_check`가 빈 결과인지 확인한다. 기존 `empty_database_migrates_to_latest_version`이 12를 본다.
- `krill-daemon` 라우팅: `share_methods_report_unknown_until_implemented`. `wiki.share_status`가 지금의 알 수 없는 메서드 오류 코드를 돌려준다.

**메모리 영향과 상한:** 없음(타입과 스키마뿐). `ShareService`는 `Option`으로 두어 공유가 꺼져 있으면 아무것도 갖지 않는다.

**완료 조건:** 위 시험이 통과하고 `scripts/check-rust.sh`가 통과한다. Windows `cargo check`도 통과한다. 이후 묶음이 프로토콜·마이그레이션·모듈 선언을 고치지 않아도 되도록, 위 표의 이름이 모두 존재한다.

**의존:** 없음. 4C와 함께 시작한다.

---

## 4B. 호스트 페어링·인증·다이얼러 [데몬·엔진]

**목표:** 설계 4절. 호스트끼리 페어링하고, 호스트 모드로 인증한 연결을 일반 RPC와 분리한다. 데몬이 다른 데몬에 거는 L3 다이얼러를 만든다.

**파일:**
- Modify: `crates/krill-core/src/remote.rs`(`key_prefix`를 같은 크레이트 안에서 쓰게), `crates/krill-core/src/remote/hosts.rs`
- Modify: `crates/krill-daemon/src/remote.rs`, `remote/session.rs`, `remote/listener.rs`
- Modify: `crates/krill-daemon/src/share/dial.rs`, `crates/krill-daemon/src/share/session.rs`(닫기만 하는 `accept`), `crates/krill-daemon/src/server/methods/hosts.rs`
- Create: `crates/krill/src/commands/host.rs`. Modify: `crates/krill/src/commands.rs`
- Test: `crates/krill-core/tests/remote.rs`, `crates/krill-daemon/tests/rpc/hosts.rs`, `crates/krill/tests/cli/host.rs`

**인터페이스:**
- Produces(core): `Db::create_offer_with_role(secret, now, role) -> Result<u64, StoreError>`, `Db::redeem_host_offer(secret, key, name, addresses, now) -> Result<RedeemHost, StoreError>`, `Db::host_by_key(&[u8;32]) -> Result<Option<Host>, StoreError>`, `Db::hosts() -> Result<Vec<Host>, StoreError>`, `Db::upsert_host(&Host)`, `Db::remove_host(id, now)`. `Host { id, name, public_key, addresses: Vec<String>, paired_at, removed_at }`. 호스트 id는 `format!("h_{}", key_prefix(public_key))`다.
- Produces(daemon): `share::dial::connect(target: &HostTarget, identity: &KeyPair, intro: Intro, deadline: Duration) -> io::Result<HostChannel>`. `HostChannel`은 차단식 `send_control`, `send_chunk`, `recv`(프레임 태그 분리)를 가진다. `HostTarget { key: [u8;32], addresses: Vec<String> }`이고, 주소는 차례로 시도한다.
- Produces(daemon): `remote::session`이 `Intro::ResumeHost`를 인증하면 `share::session::accept(server: &Server, peer: Host, channel: HostChannel)`로 넘긴다. 4B는 이 함수를 받은 즉시 채널을 닫는 본문으로 만들고, 4E가 본문을 채운다. `HostChannel`은 `share/dial.rs`에 두고 거는 쪽과 받는 쪽이 같이 쓴다.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `device_offer_cannot_register_host`, `host_offer_cannot_register_device`(역할이 맞지 않으면 `host_offer_role`)
  - `host_key_in_device_mode_rejected`, `device_key_in_host_mode_rejected`
  - `host_connection_never_reaches_rpc`: 호스트로 인증한 연결에서 `wiki.batch_apply` 프레임을 보내면 처리되지 않고 연결이 닫히며, 원장이 바뀌지 않는다
  - `seventeenth_host_rejected_with_host_limit`(참여 호스트 16대까지)
  - `hosts_join_refused_from_agent_terminal`, `hosts_offer_local_only`
  - `pairing_once_registers_both_sides`: 두 임시 데몬 A·B에서 B가 `hosts.join`을 부르면 양쪽 `hosts.list`에 서로가 보인다
  - `removed_host_key_rejected`
- [ ] `krill-core` 호스트 저장을 구현한다. 인증 전 제한(핸드셰이크 수, IP별 수, 페어링 실패 잠금)은 기존 `Reservation`과 `PairFailures`를 그대로 쓴다.
- [ ] `session::handle`에서 `Intro`로 분기한다. `ResumeHost`는 `start_connection`을 부르지 않는다. 호스트 표에는 담당의 `hosts.toml`에 있는 키도 받아들여야 하는데(설계 4절), 그 목록은 4D·4E가 `hosts` 표에 반영한다. 4B는 `hosts` 표만 본다.
- [ ] 다이얼러: `TcpStream::connect_timeout` → `tungstenite::client`로 `/krill` 업그레이드 → `krill_protocol::remote::initiate`. 데몬 신원 키를 Noise 정적 키로 쓴다. 스레드를 새로 띄우지 않고 호출한 스레드에서 차단식으로 돈다.
- [ ] RPC와 CLI: `krill host offer`(서버 머신 로컬 연결만), `krill host join <URI>`(로컬 사람 연결만), `krill host list`, `krill host remove <name>`. `hosts.remove`는 이 묶음에서 로컬 `hosts` 표만 표시한다. `hosts.toml` 반영은 4F가 맡는다.
- [ ] 이벤트 `hosts.changed`를 보낸다.

**메모리 영향과 상한:** 상주 상태가 없다. 다이얼러는 부른 스레드에서 돌고 끝나면 소켓을 닫는다. 읽기 버퍼는 기존 리스너와 같은 8 KiB이고 메시지 상한은 `MAX_PLAINTEXT + 16`이다.

**완료 조건:** 위 시험이 통과한다. 설계 실패 조건 "호스트 연결이 일반 RPC 메서드를 부를 수 있다"와 "페어링하지 않은 호스트가 바이트를 받는다"를 막는 시험이 있다.

**의존:** 4A.

---

## 4C. git 동기화 기본기 [엔진]

**목표:** 공유 위키가 쓰는 git 명령을 `krill-ide`의 시간 제한 래퍼 위에 모은다. 데몬 상태와 무관한 순수 라이브러리다.

**파일:**
- Create: `crates/krill-ide/src/git/sync.rs`. Modify: `crates/krill-ide/src/git.rs`(`pub mod sync;`), `crates/krill-ide/src/git/commit.rs`(`init_if_missing`에 `-b main`)
- Test: `crates/krill-ide/tests/git_sync.rs`

**인터페이스(Produces, 모두 `Result<_, GitError>`):**
- `version() -> (u32, u32, u32)`, `require_version(min) -> Result<(), GitError>`(코드 `git_too_old`). 최소 버전은 `bundle`, `worktree add --detach`, `apply --3way`, `update-ref --stdin`의 시험이 통과하는 가장 낮은 버전으로 정하고 상수 `MIN_GIT`에 적는다.
- `rev_parse(repo, rev) -> Option<String>`, `is_ancestor(repo, ancestor, descendant) -> bool`, `has_commit(repo, sha) -> bool`
- `update_ref(repo, name, new, old: Option<&str>)`(이전 값을 비교하고, 다르면 `GitError` 코드 `ref_moved`)
- `bundle_create(repo, out: &Path, refs: &[&str], not: &[&str]) -> Result<bool, GitError>`(보낼 것이 없으면 `false`), `bundle_verify(repo, file)`, `bundle_fetch(repo, file, mapping: &[(String, String)])`
- `worktree_add_detached(repo, path, commit)`, `checkout_detached(worktree, commit)`, `checkout_paths(worktree, commit, paths)`
- `diff_patch(worktree, base) -> Vec<u8>`, `apply_3way(worktree, patch: &Path) -> Result<ApplyOutcome, GitError>`(`Clean`/`Conflict(Vec<String>)`)
- `rename_branch(repo, from, to)`, `commit_with_trailer(worktree, message, trailer: Option<(&str, &str)>) -> Option<String>`
- `changed_paths(repo, from: Option<&str>, to) -> Vec<String>`

**단계:**
- [ ] 시험을 먼저 쓴다(임시 저장소).
  - `bundle_round_trip_moves_only_missing_commits`: 커밋 3개가 있는 A와, 그중 1개를 가진 B가 있다. `bundle_create(... not=[B의 끝])` → B에서 `bundle_fetch` 뒤 끝이 같다. 보낼 것이 없으면 `false`
  - `update_ref_rejects_stale_old_value`
  - `detached_worktree_follows_non_branch_ref`: `refs/krill/hosts/h_x`를 `worktree_add_detached`로 펼치고 `checkout_detached`로 새 끝을 따라간다
  - `apply_3way_reports_conflict_without_touching_file`
  - `init_creates_main_branch`: 사용자 `init.defaultBranch=master` 환경(`GIT_CONFIG_GLOBAL` 임시 파일)에서도 `main`이다
  - `rename_branch_master_to_main`
  - `require_version_parses_apple_git`(`git version 2.54.0 (Apple Git-157)`)
- [ ] 구현한다. 모든 명령은 기존 `TIMEOUT` 래퍼로 돌린다. bundle은 파일 경로만 다루고 내용을 읽지 않는다.

**메모리 영향과 상한:** 없음. 자식 git 프로세스는 데몬 밖에서 짧게 산다.

**완료 조건:** 시험이 통과하고, macOS와 Windows `cargo check`가 통과한다.

**의존:** 없음.

---

## 4D. 공유 모델: 파일 형식, ref 규칙, 보낼 것 계산 [엔진]

**목표:** 설계 1·3·5·6절의 판정을 I/O 없는 순수 함수로 만든다. 데몬 묶음(4E–4K)은 이 함수만 불러 판단한다.

**파일:**
- Modify: `crates/krill-ai/src/wiki/share.rs`, `share/format.rs`, `share/rules.rs`, `share/plan.rs`, `share/names.rs`, `crates/krill-ai/Cargo.toml`
- Test: 각 파일의 `#[cfg(test)]`과 `crates/krill-ai/tests/share_rules.rs`

**인터페이스(Produces):**
- `format.rs`(TOML, serde): `CuratorFile { host: String, epoch: u64 }`, `HostsFile { hosts: Vec<HostEntry { id, name, public_key: String /* base64 */ }> }`, `ResolvedFile { notes: Vec<i64>, raw: Vec<i64> }`, `ToHostFile { batch: i64, changes: Vec<ToHostChange { path, op, base_hash, content }> }`, `OutboxNote { id, at, actor, source, body, host_hint: bool }`, `OutboxRaw { id, kind, name, added_at }`(파일은 `raw/<id>/<name>`), `EditPatch { id, target_ref, base_commit, paths }`(패치 본문은 `edits/<id>.patch`), `AppliedFile { batch, results: Vec<(String, AppliedResult)> }`, `HostFile { id, name, addresses, krill_version }`. 기존 `toml` 의존성에 `display` 기능을 켠다. 각 형식에 `parse(&str) -> Result<Self, ShareError>`와 `render(&self) -> Result<String, ShareError>`를 제공한다.
- `rules.rs`: `RefKind::classify(name, self_id) -> RefKind`(`Main`, `Host { id, own: bool }`, `Legacy { id }`, `Orphan`, `Other`). `accept(kind, old: Option<&Tip>, new: &Tip, ff: bool, epochs: EpochPair) -> Acceptance`. `Tip`은 4A의 `RefTip`이고, `EpochPair { self_id, old, new }`에 받는 호스트 id와 두 epoch를 넘긴다. `Acceptance`는 `FastForward`, `Create`, `EpochTakeover { orphan_ref: String }`, `SplitDetected { orphan_ref: String }`, `Reject(&'static str)` 중 하나다. 규칙은 설계 6절 4번과 3절을 그대로 따른다. 자기 호스트 ref는 `Reject("own_ref")`, legacy가 이미 있으면 `Reject("legacy_exists")`, 그 밖의 ref는 `Reject("unknown_ref")`다.
- `plan.rs`: `to_send(mine: &[RefTip], theirs: &[RefTip], have: impl Fn(&str) -> bool, ancestor: impl Fn(&str, &str) -> bool) -> SendPlan { refs: Vec<String>, not: Vec<String> }`. 상대의 `main` 끝이 내 저장소에 없으면 내 `main`을 보낸다. 받는 쪽은 `accept`로 epoch 상승, 분할 여부와 거절을 판정한다. `not`에는 상대가 광고한 끝 중 내 저장소에도 있는 커밋만 넣는다. 분할 커밋을 orphans ref에 보관하면 다음 세션부터 갈라진 `main`을 다시 보내지 않는다. 다른 ref는 상대 끝을 모르면 받기를 기다린다. 두 호스트는 `SyncHello`를 교환한 직후, 받은 bundle을 들이기 전에 각자의 전송 계획을 계산한다.
- `ingest_new(outbox_ids: &[(String, i64)], known: &BTreeSet<(String, i64)>) -> Vec<(String, i64)>`. `deletable(outbox_ids: OutboxIds<'_>, resolved: &ResolvedFile) -> Vec<i64>`(`Notes(&[i64])`와 `Raw(&[i64])`로 ID를 구분). `retry_after(prev: Option<u64>) -> u64`(30초에서 시작해 두 배씩, 최대 1800초). `give_up(unreachable_since: i64, now: i64) -> bool`(Unix 밀리초 기준 7일).
- `names.rs`: `host_id(public_key) -> String`(core와 같은 `h_` 규칙). `folder_name(name) -> String`: 소문자 ASCII 영숫자와 `-`만 남기고 나머지는 `-`로 바꾼 뒤 연속을 하나로 줄이며 최대 32자로 자른다. 결과가 비면 `assign_folders`에서 호스트 id를 쓴다. `assign_folders(hosts: &[(id, name, paired_at)]) -> BTreeMap<id, folder>`: 충돌하면 페어링이 늦은 쪽에 `-2`, `-3`을 붙인다. `host_page_path(folder, rel) -> String`(`hosts/<folder>/pages/…`), `split_host_path(path) -> Option<(folder, rel)>`. `.krill/` 경로 판정은 `is_internal(path)`다.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `main_requires_fast_forward_and_non_decreasing_epoch`
  - `higher_epoch_divergence_becomes_takeover_with_orphan_ref`(`refs/krill/orphans/<self>/<old_epoch>`)
  - `same_epoch_divergence_is_split_detected`
  - `own_host_ref_is_never_accepted`, `legacy_ref_created_once`, `unknown_refs_dropped`
  - `send_plan_skips_refs_peer_already_has`, `send_plan_waits_when_peer_ahead`(호스트 ref는 상대 끝이 내게 없으면 보내지 않는다)
  - `diverged_main_is_sent_both_ways`, `split_stops_resending_after_orphan_kept`, `lower_epoch_side_rejects_incoming_older_main`
  - `ingest_skips_known_origin_pairs`, `two_hosts_same_body_ingest_as_two_items`(Review Focus 2)
  - `outbox_deleted_only_after_resolved`
  - `retry_backoff_30s_doubles_to_30min`, `gives_up_after_7_days`
  - `folder_names_sanitize_and_disambiguate`: `"Jin's MacBook Pro"` → `jin-s-macbook-pro`. 같은 이름 둘은 `-2`
  - 각 형식의 `render`→`parse` 왕복 시험, 그리고 알 수 없는 키가 있으면 거절하는 시험
- [ ] 구현한다. 파일 읽기·쓰기는 하지 않는다(문자열 입출력만).

**메모리 영향과 상한:** 없음. `HostsFile`은 16대 상한을 검사한다(`host_limit`).

**완료 조건:** 시험이 통과한다. 데몬 묶음이 판단을 다시 구현하지 않도록 위 함수가 모두 공개 API다.

**의존:** 4A(모듈 뼈대).

---

## 4E. 동기화 세션과 깨우기 [데몬]

**목표:** 설계 6절. 두 데몬이 `SyncHello`를 주고받고, 각자 보낼 bundle을 차례로 보내 받는 쪽이 규칙대로 ref를 옮긴다. 시작, 자기 ref 변경(2초 모음), 중계, 재시도 때만 깨어난다.

**파일:**
- Modify: `crates/krill-daemon/src/share.rs`, `share/session.rs`, `share/triggers.rs`, `share/refresh.rs`
- Modify: `crates/krill-core/src/remote/host_sync.rs`
- Modify: `crates/krill-daemon/src/bots/clock.rs`(다음 깨어날 시각에 `host_sync.retry_at` 최솟값 포함, 만기 처리 분기)
- Test: `crates/krill-daemon/tests/share/session.rs`(두 임시 데몬), `share/session.rs` 단위 시험

**인터페이스:**
- Consumes: 4B `dial::connect`·`accept_host`, 4C `bundle_*`·`update_ref`·`is_ancestor`·`checkout_detached`, 4D `to_send`·`accept`·`retry_after`·`give_up`.
- Produces: `ShareService::sync_with(peer: &Host) -> Result<SyncOutcome, ShareError>`, `ShareService::on_local_ref_changed(name)`(2초 한 번짜리 모음), `ShareService::on_start()`. `refresh::apply_received(repo, moved: &[MovedRef], deferred: &BTreeSet<String>) -> RefreshReport`: 4I가 `deferred`(갱신을 미룰 파일)를 채운다. 4E는 빈 집합을 넘긴다. `SyncOutcome { sent: Vec<RefTip>, received: Vec<MovedRef>, peer_pending_batch: Option<i64> }`.
- 세션 순서(고정): 건 쪽 `Hello` → 받은 쪽 `Hello` → 건 쪽이 bundle(`BundleStart`, 조각, `BundleEnd`) 또는 `Nothing`을 보내고 받은 쪽은 `Done` → 받은 쪽이 bundle 또는 `Nothing`을 보내고 건 쪽은 `Done` → 닫기. 한쪽만 말하는 차례라 한 소켓에서 차단식으로 돈다.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `shared_commit_reaches_peer_without_app`: A에서 `main`에 커밋한 뒤 2초 모음이 지나면 B의 `main`과 `~/krill/wiki/`(임시) 파일이 같다(설계 목표 1의 전송 부분)
  - `relay_forwards_to_hosts_missing_the_commit`: A–B–C 중 A와 C가 직접 닿지 않아도 B를 거쳐 C가 받는다
  - `interrupted_transfer_leaves_no_partial_ref_or_temp_file`(Review Focus 3): 조각 절반 뒤 끊으면 `.git/krill-incoming/`이 비고 ref가 그대로이며, 다음 세션에서 맞춰진다
  - `oversize_session_aborts_at_limit`(`MAX_SYNC_SESSION_BYTES`를 시험용으로 줄인다)
  - `bundle_sha_mismatch_rejected`
  - `retry_only_while_something_to_send`: 상대가 꺼져 있으면 `host_sync.retry_at`이 30초, 60초로 늘어난다. 보낼 것이 없어지면 `NULL`이 되고, clock 스레드가 다음 깨어날 시각을 갖지 않는다
  - `peer_back_after_long_sleep_syncs_on_next_retry`(Review Focus 1)
  - `pending_batch_hint_only_from_direct_curator_session`: C를 거친 세션의 `pending_batch`는 `host_sync.curator_pending_batch`를 바꾸지 않는다(설계 결정 16)
  - `sync_takes_wiki_lock`: 묶음 적용과 받기가 동시에 오면 차례로 처리된다
- [ ] `host_sync` 저장, 세션, 받기(임시 파일 `.git/krill-incoming/<세션>.bundle` → `bundle_verify` → `refs/krill/incoming/…`로 fetch → `accept` → `update_ref`), worktree 갱신, 변경 파일만 색인을 갱신하는 처리를 구현한다. 받은 `main`의 `hosts.toml`을 `hosts` 표에 반영해 목록의 키를 받아들인다(설계 4절).
- [ ] 깨우기: 데몬 시작 때 모든 참여 호스트에 한 번 건다. 자기 ref 변경은 2초 모음 뒤 건다. 재시도는 `bots/clock.rs` 항목으로 건다. 세션 스레드는 세션마다 짧게 살고 끝난다. 동시 세션은 상대당 하나로 둔다.
- [ ] `wiki.synced`와 `hosts.changed` 이벤트를 보낸다.

**메모리 영향과 상한:** 상주 상태는 상대별 작은 구조체(16대 상한에서 수 KB)뿐이다. 세션 중에만 조각 버퍼 60 KiB와 WebSocket 버퍼가 쓰인다. bundle은 디스크로만 다룬다. 4N에서 쉬는 동안의 증가를 잰다.

**완료 조건:** 위 시험이 통과한다. 보낼 것이 없을 때 clock 스레드가 없고, 동기화용 상주 스레드도 없다(`thread` 이름 목록 시험).

**의존:** 4B, 4C, 4D.

---

## 4F. 정리 담당 흐름 [데몬·엔진]

**목표:** 설계 5·8·9절. 노트와 원본이 보낼 함을 거쳐 담당에게 들어가고, 담당의 비서가 공용과 호스트 갈래를 하루 한 묶음으로 정리한다. 승인된 호스트 갈래 변경은 `to-host`로 넘어가 주인 호스트가 적용한다. 처리가 끝나면 `resolved`가 보낼 함을 비운다. 담당이 아닌 호스트의 `wiki.batch_*`는 `wiki_not_curator`를 돌려준다.

**파일:**
- Modify: `crates/krill-ai/src/wiki/ledger.rs`(origin 열, `forwarded`/`resolved` 상태, `scope`/`host` 열, `Decision::Forwarded`), `wiki/batch_file.rs`(`hosts/<folder>/pages/…` 경로 허용과 scope 판정), `wiki/apply.rs`(scope별 쓰기), `wiki/model.rs`
- Modify: `crates/krill-daemon/src/wiki/curate.rs`(`not_curator` 건너뛰기, 재료에 호스트 목차와 "고치지 말 것"), `crates/krill-daemon/src/server/methods/wiki.rs`·`methods/wiki/batch.rs`(담당 확인, 노트 `host` 힌트)
- Modify: `crates/krill-daemon/src/share/outbox.rs`, `share/ingest.rs`, `share/curator_flow.rs`
- Modify: `crates/krill/src/commands/wiki.rs`(`note --host [<이름>]`)
- Test: `crates/krill-ai/src/wiki/ledger.rs` 단위 시험, `crates/krill-daemon/tests/share/curation.rs`

**인터페이스:**
- Consumes: 4C, 4D(`format`, `plan::ingest_new`, `plan::deletable`, `names::*`).
- Produces: `outbox::stage_note(note) -> Result<(), ShareError>`, `outbox::stage_raw(raw)`(자기 호스트 ref에 커밋), `ingest::from_host(host_id, tip) -> IngestReport`(담당만), `curator_flow::forward_host_changes(batch)`, `curator_flow::apply_to_host(file: &ToHostFile) -> AppliedFile`(주인 호스트), `curator_flow::reconcile_applied(host_id, &AppliedFile)`(담당), `curator_flow::write_resolved()`, `is_curator(server) -> bool`.
- 시험 도우미: `tests/share/support.rs`의 `TwoRepos::replicate(from, to)`. 로컬 `git fetch`와 4D `accept`로 복제를 흉내 내어 4E 없이도 흐름을 시험한다. 4N은 같은 시나리오를 실제 세션으로 다시 돌린다.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `note_on_non_curator_flows_into_curator_material`(설계 목표 2): B의 노트가 B 보낼 함 → A로 복제 → A의 `wiki-curate` 재료에 `(origin=B, id)`로 들어간다
  - `notes_left_while_curator_off_all_arrive`: 복제 전 B에서 노트 5개를 남기면 들이기 뒤 5개다
  - `curator_own_note_takes_same_path`
  - `non_curator_curate_job_skips_with_not_curator`: 세션을 띄우지 않는다(토큰 0)
  - `batch_with_host_scope_forwards_and_marks_forwarded`: 묶음은 `applied`로 끝나고 다음 정리가 막히지 않는다(설계 결정 15)
  - `host_applies_to_host_file_and_reports_applied`(설계 목표 3), `host_conflict_returns_sources_to_pending`
  - `forwarded_page_marked_do_not_edit_in_next_material`, `notes_touching_forwarded_page_stay_pending`
  - `resolved_written_only_after_used_or_dropped`, `outbox_cleared_after_resolved`
  - `batch_apply_on_non_curator_returns_wiki_not_curator_with_name`
  - `one_batch_per_day_across_hosts`: B와 C의 노트가 있어도 대기 묶음은 시스템 전체에서 하나다
  - `raw_same_content_is_one_blob`
  - `hosts_remove_updates_hosts_toml_on_curator`(4B `hosts.remove`의 담당 반영)
- [ ] 원장과 묶음 파일을 바꾼다. 경로 규칙은 4A 표를 따른다. `batch_file`은 존재하지 않는 호스트 폴더 경로를 거절한다.
- [ ] 보낼 함, 들이기, `to-host`, `applied`, `resolved`의 흐름을 구현한다. 공유가 꺼져 있으면 지금 동작(호스트 한 대 위키)이 그대로다(시험: 기존 `tests/rpc/wiki.rs`가 바뀌지 않고 통과).

**메모리 영향과 상한:** 상주 상태 없음. 들이기는 보낼 함 파일을 하나씩 읽는다. 원본은 경로만 넘기고 내용은 git blob으로 다룬다. 재료 크기는 기존 `curate` 예산(`fit`)을 그대로 쓴다.

**완료 조건:** 위 시험과 기존 위키 시험이 모두 통과한다. 설계 실패 조건 "승인 요청이 하루 한 묶음을 넘는다"를 막는 시험이 있다.

**의존:** 4C, 4D. 실제 복제는 4E와 합친 뒤 4N에서 확인한다.

---

## 4G. 호스트 ref 내용 [데몬]

**목표:** 설계 1·2절. 자기 호스트 ref에 `host.toml`, `facts.md`, `index.md`, `bots/<bot>/` 사본을 데몬이 쓰고 커밋한다. `~/krill/hosts/<folder>/`(또는 `KRILL_HOSTS_DIR`)에 worktree를 펼친다.

**파일:**
- Modify: `crates/krill-daemon/src/share/host_ref.rs`, `crates/krill-daemon/src/paths.rs`(`hosts_root()`, `KRILL_HOSTS_DIR`)
- Modify: `crates/krill-daemon/src/bots/memory.rs`(메모리 쓰기 뒤 `host_ref::export_bot(bot)` 호출 한 줄)
- Test: `crates/krill-daemon/tests/share/host_ref.rs`

**인터페이스:**
- Consumes: 4C(`worktree_add_detached`, `update_ref`, `commit_with_trailer`), 4D(`HostFile`, `names`).
- Produces: `host_ref::ensure_worktree(host) -> PathBuf`, `host_ref::write_facts(server) -> bool`(바뀐 때만 커밋), `host_ref::export_bot(bot) -> bool`, `host_ref::write_index() -> bool`, `hosts_root() -> io::Result<PathBuf>`.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `facts_written_from_known_daemon_state_only`: OS, 머신 이름, 설치된 에이전트 CLI·버전, space 목록만 담는다. 새 조사(디스크 훑기, 패키지 관리자 질의)를 하지 않는다
  - `facts_unchanged_makes_no_commit`
  - `bot_memory_log_exports_to_host_ref`(설계 목표 4의 앞부분): `krill bot memory log` 뒤 `bots/<bot>/MEMORY.md`가 같고, 데몬이 커밋한다
  - `hand_edited_bot_home_exported_on_next_write`
  - `bots_folder_has_readme_with_source_path`(`~` 표기)
  - `host_worktree_uses_krill_hosts_dir`, `host_ref_commit_moves_only_own_ref`
- [ ] 구현한다. 내보내기는 공유가 켜져 있을 때만 한다. 4E의 `on_local_ref_changed`를 부른다.

**메모리 영향과 상한:** 상주 상태 없음. `MEMORY.md`와 월별 기록 파일을 파일 단위로 복사한다(봇 메모리 설계의 크기 상한 안).

**완료 조건:** 시험이 통과하고, 공유가 꺼져 있으면 봇 메모리 시험이 그대로 통과한다.

**의존:** 4C, 4D.

---

## 4H. 봇 지침과 검색 [엔진·데몬]

**목표:** 설계 11절. 생성 지침의 `## Wiki` 절이 공용과 이 머신의 목차를 읽게 한다. `krill wiki search`·`list`·`show`가 갈래를 알게 한다.

**파일:**
- Modify: `crates/krill-daemon/src/bots/home.rs`(지침 문구), `crates/krill-ai/src/wiki/search.rs`·`wiki/index.rs`(갈래 라벨, `.krill/`·`bots/` 제외), `crates/krill-daemon/src/wiki/index_handle.rs`(호스트 worktree도 색인), `crates/krill-daemon/src/server/methods/wiki.rs`의 list·show·search 처리기(`branch` 인자)
- Test: `crates/krill-daemon/tests/rpc/wiki.rs`에 시험 추가, `bots/home.rs` 스냅샷

**인터페이스:**
- Consumes: 4A `Branch`, `SearchHit.branch`, 4D `names::folder_name`·`is_internal`.
- Produces: `index_handle::reindex_paths(branch, paths)`(4E가 받은 변경 파일로 부른다).

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `wiki_section_points_to_shared_and_own_host_index`: 공유가 꺼져 있으면 지금 문구가 그대로다
  - `instructions_forbid_reading_other_bots_copies_and_internal`
  - `search_spans_shared_and_host_pages_with_branch_label`
  - `internal_and_bot_copies_not_indexed`
  - `show_with_host_branch_reads_host_worktree`, `unknown_host_branch_rejected`
- [ ] 구현한다. 색인은 호스트마다 자기 사본으로 만들고 복제하지 않는다.

**메모리 영향과 상한:** 색인 파일은 디스크에 있고 기존 지연 열기(`IndexHandle`)를 그대로 쓴다. 상주 증가 없음.

**완료 조건:** 시험이 통과하고, 지침 스냅샷 변경을 사람이 읽을 수 있게 커밋에 남긴다.

**의존:** 4D.

---

## 4I. 사본 직접 편집 전파 [데몬]

**목표:** 설계 7절. 사본(주인이 아닌 호스트)에서 사용자가 고친 파일을 패치로 주인에게 보낸다. 주인은 승인 없이 3방향 적용한다. 충돌은 주인 쪽 Inbox에 올린다. 사본의 편집은 알림 없이 덮이지 않는다.

**파일:**
- Modify: `crates/krill-daemon/src/share/edits.rs`, `crates/krill-daemon/src/server/methods/wiki/edits.rs`
- Modify: `crates/krill-daemon/src/share/refresh.rs`(4E의 `deferred` 집합을 채우는 호출 한 곳)
- Test: `crates/krill-daemon/tests/share/edits.rs`

**인터페이스:**
- Consumes: 4C(`diff_patch`, `apply_3way`, `checkout_paths`, `commit_with_trailer`), 4E(`refresh::apply_received`), 4F(`outbox`).
- Produces: `edits::capture_before_refresh(worktree, target_ref) -> BTreeSet<String>`(패치를 만든 파일 = 갱신을 미룰 파일), `edits::apply_incoming(host_id, &EditPatch) -> EditOutcome`, `wiki.edit_resolve { id, choice: Keep | Revert }`.
- 커밋 꼬리말은 `Krill-Edit: <host-id>/<edit-id>`로 쓴다.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `replica_edit_reaches_owner_without_approval`(설계 목표 5): B가 공용 페이지를 고치면 A의 `main`에 "직접 편집(B)" 커밋이 생기고, 받은 뒤 B의 파일이 같다
  - `replica_edit_conflict_goes_to_owner_inbox`
  - `refresh_defers_only_edited_files`(Review Focus 4): 편집하지 않은 다른 파일은 갱신된다
  - `rejected_edit_untouched_until_user_chooses`, `edit_resolve_revert_restores_owner_content`
  - `bots_copy_edit_applies_to_bot_home`, `malformed_bot_memory_edit_rejected_with_inbox`
  - `owner_side_direct_edit_unchanged`(지금 "직접 편집" 커밋 규칙이 그대로다)

**메모리 영향과 상한:** 패치는 디스크 파일이다. 상주 증가 없음.

**완료 조건:** 위 시험이 통과하고, 설계 실패 조건 "사본에서 한 사용자 편집이 알림 없이 덮인다"를 막는 시험이 있다.

**의존:** 4E, 4F.

---

## 4J. 담당 넘기기와 강제 넘겨받기 [데몬]

**목표:** 설계 3절. 계획된 넘기기, 강제 넘겨받기(epoch 상승), 옛 담당의 복귀(orphans로 보관), 분할 감지를 구현한다.

**파일:**
- Modify: `crates/krill-daemon/src/share/curator.rs`, `crates/krill-daemon/src/server/methods/wiki/curator.rs`
- Test: `crates/krill-daemon/tests/share/curator.rs`

**인터페이스:**
- Consumes: 4D(`CuratorFile`, `accept`의 `EpochTakeover`·`SplitDetected`), 4E(`sync_with`), 4F(`is_curator`, 묶음 근거 되돌리기).
- Produces: `wiki.curator_show`, `wiki.curator_handover { to, drop_pending: bool }`, `wiki.curator_takeover { confirm: true }`. 4A가 넣은 라우팅에 따라 승인 연결(`approval_connection`)에서만 받는다. 에이전트 터미널은 거절한다.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `handover_moves_curation_and_old_curator_skips`(설계 목표 7): 넘긴 뒤 A의 `wiki-curate`는 `not_curator`이고 B가 정리한다. 넘기는 동안 남긴 노트가 사라지지 않는다
  - `handover_refused_with_pending_batch_unless_drop`: 버리면 근거가 `pending`으로 돌아간다
  - `handover_to_host_without_secretary_refused`
  - `takeover_refused_while_curator_reachable`(`wiki_curator_reachable`)
  - `returning_old_curator_moves_commits_to_orphans_and_reposts_edits`: 버려진 커밋의 직접 편집은 편집 패치로 새 담당에게 가고, 새 담당 Inbox에 "옛 담당의 공용 변경 N개를 따로 보관했다" 항목이 생긴다
  - `same_epoch_split_kept_in_orphans_with_inbox_notice`
  - `old_curator_rows_marked_handed_over`
  - `host_connection_cannot_call_curator_methods`

**메모리 영향과 상한:** 없음.

**완료 조건:** 위 시험이 통과하고, 설계 실패 조건 "같은 epoch에서 두 호스트가 각자 `main`에 커밋하고 아무도 알리지 않는다"를 막는 시험이 있다.

**의존:** 4E, 4F.

---

## 4K. 이관: share init/join/leave [데몬]

**목표:** 설계 10절. 각자 위키가 있던 호스트를 아무것도 잃지 않고 합친다.

**파일:**
- Modify: `crates/krill-daemon/src/share/migrate.rs`, `crates/krill-daemon/src/server/methods/wiki/share.rs`
- Modify: `crates/krill/src/commands/wiki.rs`(`wiki share init|join [--dry-run] [--drop-pending]|leave|status`)
- Test: `crates/krill-daemon/tests/share/migrate.rs`, `crates/krill/tests/cli/wiki.rs`

**인터페이스:**
- Consumes: 4C(`rename_branch`, `update_ref`), 4E, 4F(이관 묶음은 기존 묶음 경로를 쓰되 한 번짜리 예외), 4G(`ensure_worktree`, `write_facts`, `export_bot`).
- Produces: `migrate::plan_join(local, shared) -> JoinPlan { add: Vec<String>, same: Vec<String>, merge: Vec<String>, raw_to_outbox: Vec<String>, notes_to_outbox: usize }`(`--dry-run`이 그대로 보인다), `migrate::init()`, `migrate::join(plan)`, `migrate::leave()`.

**단계:**
- [ ] 시험을 먼저 쓴다.
  - `master_branch_renamed_to_main_before_share`, `both_main_and_master_stops_with_wiki_branch_ambiguous`
  - `init_makes_curator_and_legacy_ref`
  - `join_refused_with_pending_batch`, `join_commits_dirty_tree_first`
  - `join_dry_run_lists_add_same_merge`
  - `join_preserves_everything`(설계 목표 6): 합치기 전의 모든 페이지·원본·노트·`MEMORY.md` 줄이 공용 `main`, 호스트 ref, legacy ref 중 어딘가에 있다(파일 해시 집합 비교)
  - `conflicting_pages_become_one_migration_batch`: 하루 한 묶음 규칙의 한 번짜리 예외다
  - `join_log_line_in_shared_log`
  - `leave_stops_sync_and_keeps_files`
  - `share_commands_human_local_only`
- [ ] 구현한다. `share init`과 `join`은 사람 연결에서만 받는다.

**메모리 영향과 상한:** 이관은 한 번 도는 작업이다. 페이지 비교는 파일 해시로 하고 내용 전체를 메모리에 모으지 않는다.

**완료 조건:** 위 시험이 통과하고, 설계 실패 조건 "이관이나 담당 넘기기 뒤에 이전 페이지·원본·노트·메모리 줄이 어느 ref에도 없다"를 막는 시험이 있다.

**의존:** 4E, 4F, 4G.

---

## 4L. 모바일 위키·호스트 화면 [모바일]

**목표:** 설계 14절의 모바일 부분. 판단과 상태는 `krill-bridge`(Rust)에 두고 Dart는 위젯만 맡는다.

**파일:**
- Modify: `app/lib/wiki/wiki_browser.dart`, `wiki_model.dart`, `wiki_add_sheet.dart`, `share_intake.dart`, `app/lib/inbox/wiki_batch_review.dart`, `inbox_model.dart`, `app/lib/mobile/mobile_home.dart`(설정 › 호스트 진입점), `app/lib/l10n/app_ko.arb`·`app_en.arb`
- Create: `app/lib/mobile/hosts_settings.dart`, `crates/krill-bridge/src/api/wiki_share.rs`. Modify: `crates/krill-bridge/src/api.rs`(모듈 선언)
- Test: `crates/krill-bridge/src/api/wiki_share.rs` 단위 시험, `app/test/inbox/wiki_batch_review_test.dart`(추가), `app/test/wiki/`(새 폴더) 위젯 시험

**인터페이스:**
- Consumes: 4A 타입(`ShareStatus`, `HostSummary`, `Branch`, `Decision::Forwarded`), 4B `hosts.*`, 4J `wiki.curator_*`, 4K `wiki.share_status`.
- Produces(bridge): `wiki_share_banner(status: ShareStatus, now: i64) -> BannerState`. `BannerState`는 `None`, `CuratorHere { batch }`, `ReviewOnCurator { curator_name, as_of_hours, machine_id: Option<String> }`, `CuratorAsleep { curator_name }`, `PairCurator { curator_name }` 중 하나다. `machine_id`는 `api/machines.rs`의 `MachineInfo.id`다. bridge는 자기 머신 등록부에 있는 각 머신의 데몬 공개키로 `h_` id를 계산해 `ShareStatus.curator_id`와 맞춘다. 데몬 공개키는 Dart로 내보내지 않는다. `branch_choices(hosts: Vec<HostSummary>, self_id: String) -> Vec<BranchChoice>`도 둔다.

**단계:**
- [ ] 시험을 먼저 쓴다(bridge). `banner_review_on_curator_shows_hours`, `banner_pair_when_curator_not_paired`, `banner_none_when_share_off`, `host_id_from_daemon_key_matches_daemon`.
- [ ] 위젯 시험: 머신 선택 칩이 없고 갈래 선택 [공용 | 이 서버 | 다른 서버 ▾]가 있다. 넣기 시트에 머신 선택이 없고 완료 문구가 "넣었어요. 정리 담당이 다음 정리 때 반영해요."다. `forwarded` 결정이 "넘김"으로 표시된다. 설정 › 호스트에 목록·담당 표시·리스너 상태·마지막 동기화·더하기(URI 복사와 QR 표시)·빼기·담당 바꾸기·강제 넘겨받기(확인 대화상자)가 있다.
- [ ] 동기화 상태 줄: "정리 담당 <이름> · N분 전 동기화". 연결 안 된 호스트는 흐리게 "N일째 연결 안 됨"으로 보인다.
- [ ] Android 에뮬레이터(krill-api36)와 iOS 시뮬레이터에서 격리된 두 데몬에 붙여 확인한다. 실기기 시험을 사용자에게 넘기지 않는다.

**메모리 영향과 상한:** 새 상주 상태는 호스트 목록(16대)뿐이다. 앱 PSS를 전후로 잰다(`dumpsys meminfo`).

**완료 조건:** bridge와 위젯 시험이 통과한다. 에뮬레이터·시뮬레이터에서 설계 목표 1의 "앱을 열지 않아도 된다"가 앱 표시와 어긋나지 않는다. `app/lib/wiki/`는 Flutter 데스크톱도 쓰므로 Flutter 데스크톱 빌드가 깨지지 않는다(사용자 결정 1).

**의존:** 4A. 실연결 확인은 4B, 4J, 4K 뒤에 한다.

---

## 4M. 데스크톱 요구사항 전달 [데스크톱 요구사항, 문서만]

**목표:** `krill-desktop`(gpui)이 구현할 공유 위키 화면 요구사항을 문서로 넘긴다. 이 묶음은 코드를 만들지 않는다.

**파일:** Create: `docs/krill/desktop/shared-wiki-requirements.md`

**담을 요구사항(설계 14절 기준):**
1. 위키 화면의 갈래 선택 [공용 | 이 서버 | 다른 서버 ▾](`wiki.list`·`wiki.show`의 `branch`)
2. 동기화 상태 줄: 담당 이름, 마지막 동기화, 연결 안 된 호스트의 "N일째 연결 안 됨"(`wiki.share_status`, `hosts.list`, `wiki.synced`·`hosts.changed` 이벤트)
3. 묶음 검토: 담당 머신의 로컬 연결이면 지금처럼 검토한다. 아니면 "맥북에서 검토해요 · N시간 전 기준"만 보인다. 데스크톱 로컬 연결은 자기 데몬의 승인 연결이므로 담당이 아닌 머신에서 승인 버튼을 두지 않는다(`wiki_not_curator`)
4. 묶음 상세의 `scope`·`host` 표시와 `forwarded` 결정 표시
5. 설정 › 호스트: 목록, 더하기(`hosts.offer` URI·QR), 빼기, 담당 바꾸기, 강제 넘겨받기(확인 대화상자), 리스너 상태와 켜기 안내
6. 사본 편집 충돌 항목(Inbox)의 "주인 쪽 내용으로 되돌리기 / 계속 보관"(`wiki.edit_resolve`)
7. 메모리: 화면이 닫히면 호스트 목록과 상태 구독을 놓는다

**완료 조건:** 문서가 커밋되고 코디네이터가 데스크톱 담당 세션에 전달한다.

**의존:** 4A(이름 확정).

---

## 4N. 두 데몬 인수 시험과 메모리 측정 [데몬·엔진]

**목표:** 설계 "목표" 1–8을 격리된 두(필요하면 세) 데몬으로 끝까지 확인하고, 쉬는 동안의 메모리 증가를 잰다.

**파일:**
- Create: `crates/krill-daemon/tests/share/acceptance.rs`(목표마다 시험 하나)
- Modify: `docs/krill/maturity/plan.md` 진행 기록(`status.md`는 코디네이터가 쓴다)

**단계:**
- [ ] 목표 1–7을 실제 세션(4E)으로 확인하는 시험을 쓴다. 각 데몬에 `KRILL_HOME`, `KRILL_SESSION`, `KRILL_WIKI_DIR`, `KRILL_HOSTS_DIR`, `KRILL_BOTS_DIR`를 따로 주고 `127.0.0.1`의 다른 포트로 듣는다.
- [ ] 목표 8: 기존 `crates/krill-daemon/src/memory/measure.rs` 방식으로 공유를 켜기 전과 켠 뒤 쉬는 동안(동기화 3회 뒤 60초)의 상주 메모리를 잰다. 증가가 1 MB 미만인지, 보낼 것이 없을 때 clock·세션 스레드가 없는지 확인한다.
- [ ] 설계 "실패 조건" 목록을 하나씩 어느 시험이 막는지 표로 보고서에 남긴다. 코디네이터가 `status.md`에 옮긴다.
- [ ] `scripts/check-rust.sh`, `cargo build --release --locked`, Windows `cargo check`를 돌린다.

**완료 조건:** 목표 1–8 시험이 통과하고 측정값이 기록된다. 실제 호스트 이관은 하지 않는다(사용자 결정 2).

**의존:** 4B–4K.

---

## 사용자 결정 (2026-12-13)

계획을 세우며 드러난 세 질문에 사용자가 권장안대로 답했다.

| 질문 | 결정 |
| --- | --- |
| 1. Flutter 데스크톱의 위키 화면 | 공유 위젯(`app/lib/wiki/`, `wiki_batch_review.dart`) 변경은 Flutter 데스크톱에도 그대로 반영한다. 데스크톱 전용 화면은 만들지 않는다 |
| 2. 실제 호스트(맥북·맥미니) 이관 | 이 계획은 격리 인수 시험(4N)까지만 맡는다. 실제 이관은 4N 뒤 맥북 `krill wiki share init`, 맥미니 `krill wiki share join --dry-run` 결과를 사용자에게 보이고 승인을 받은 뒤 따로 실행한다 |
| 3. 공유를 켤 때 원격 리스너 | 자동으로 켜지 않는다. `share init`/`join`과 설정 › 호스트에서 리스너가 꺼져 있다고 알리고 `krill remote enable`을 안내한다 |
