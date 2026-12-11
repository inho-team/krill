# krill-core 분리(IDE 엔진·AI 엔진) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `krill-core`를 공통(`krill-core`), IDE 엔진(`krill-ide`), AI 엔진(`krill-ai`) 세 크레이트로 나누되 동작은 하나도 바꾸지 않는다.

**Architecture:** 먼저 `krill-core` 안에서 경계를 넘는 참조 두 곳을 정리한 뒤, 모듈을 `git mv`로 새 크레이트에 옮긴다. 계층은 core ← ide ← ai ← daemon이며 `architecture.toml`로 강제한다. 옮긴 모듈을 예전 경로로 다시 내보내지 않는다(core는 ide·ai에 의존할 수 없다).

**Tech Stack:** Rust 1.96.1 workspace, `scripts/check-rust.sh`, `scripts/check-architecture.py`.

**Spec:** `docs/superpowers/specs/2026-12-11-krill-rust-desktop-design.md` (1단계)

## Global Constraints

- 동작 변경 없음. 기존 시험은 이름과 단언을 바꾸지 않고 옮기기만 한다.
- 새 외부 의존성 없음. 각 크레이트는 자기가 쓰는 외부 의존성만, `krill-core`와 같은 정확한 버전(`=x.y.z`)과 같은 feature로 선언한다.
- 새 크레이트는 `crates/<name>/`, `architecture.toml [crates]` 등록, `[lints] workspace = true` 세 가지를 모두 갖춘다.
- 계층 표 변경은 그 변경만 담은 커밋으로 한다.
- `#[allow]` 금지. 크레이트 경계를 넘게 된 `pub(crate)` 항목은 `pub`으로 올리고 문서 주석(영어)을 단다.
- 커밋 메시지: `영역(범위): 한국어 요약`, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 이 맥북은 다른 워커와 함께 쓰므로 빌드는 `CARGO_BUILD_JOBS=4`로 돌린다.

## 모듈 배치

| 크레이트 | 모듈 | 통합 시험(`tests/`) |
| --- | --- | --- |
| `krill-core` (core) | `browser`, `platform`, `prompt`, `push`, `receipts`, `remote`, `replay`, `status`, `store`, `tail`, `text` | `osc.rs`, `prompt.rs`, `pty_unix.rs`, `push.rs`, `remote.rs`, `status_book.rs`, `store.rs`, `store/`, `tail.rs`, `fixtures/prompt/` |
| `krill-ide` (ide) | `editor`, `git`, `holder`, `lsp`, `screen`, `search`, `worktree` | `git_file.rs`, `git_ops.rs`, `git_ops/`, `git_status.rs`, `holder.rs`, `search.rs`, `worktree.rs` |
| `krill-ai` (ai) | `agent_cli`, `bots`, `orch`, `transcript`, `usage`, `wiki` | `transcript.rs`, `fixtures/transcript/` |

## Review Focus

1. **Windows 전용 코드.** `cfg(windows)` 분기(`git.rs`, `git/file.rs`, `editor/file.rs`, `transcript.rs`, `platform*`)는 macOS 빌드에서 컴파일되지 않는다. 옮긴 뒤 import가 깨져도 macOS에서는 보이지 않으므로, 작업 3·4에서 `cargo check --target x86_64-pc-windows-msvc`로 확인한다.
2. **파일 포함 경로.** `include_str!`(`tests/prompt.rs`, `tests/transcript.rs`, `orch/preamble.rs`)와 `env!("CARGO_MANIFEST_DIR")`(`usage/analytics/tests.rs`)는 크레이트가 바뀌면 경로가 달라진다. 픽스처는 시험과 함께 옮기고, 해당 시험을 이름으로 직접 실행해 확인한다.
3. **unix 전용 의존성.** `nix`, `rustix`는 `[target.'cfg(unix)'.dependencies]`에 있다. 옮긴 크레이트에서도 같은 target 섹션에 둬야 Windows 빌드가 깨지지 않는다.
4. **시험 전용 도우미.** `#[cfg(test)]` 도우미(예: `orch::tests::TempRepo`)는 크레이트 밖에서 보이지 않는다. 다른 크레이트의 시험이 쓰고 있으면 작업 3·4의 시험 실행에서 드러난다. 이때는 도우미를 쓰는 쪽 크레이트로 옮기거나 복사한다.
5. **CLI의 dev-dependency.** `crates/krill/Cargo.toml`은 `krill-core`를 dev-dependency로 쓴다. 옮긴 모듈을 쓰면 `krill-ide`/`krill-ai`도 dev-dependency에 넣어야 `cargo test -p krill`가 통과한다.

---

### Task 1: 계층 규칙 추가

**Files:**
- Modify: `architecture.toml`
- Modify: `CLAUDE.md` (아키텍처 규칙 표)

**Interfaces:**
- Produces: 계층 `ide`(may_use: core, protocol), `ai`(may_use: ide, core, protocol). `daemon`의 may_use에 ide, ai를 추가하고 `tooling`에도 ide, ai를 추가한다.

- [ ] **Step 1:** `architecture.toml`에 `[layers.ide]`(description: "IDE engine: editor, LSP, git, worktrees, search, terminal screen and holder.")와 `[layers.ai]`(description: "AI engine: agent CLIs, bots, orchestration, transcripts, usage, wiki.")를 추가하고 `daemon`·`tooling` may_use를 갱신한다. `core` description에서 IDE·AI 항목을 빼고 "Shared daemon-side foundations: store, platform, status, remote access."로 바꾼다.
- [ ] **Step 2:** `CLAUDE.md` 아키텍처 규칙 표에 ide, ai 행을 추가하고 daemon 행의 "쓸 수 있는 계층"을 `ai, ide, core, protocol`로 고친다.
- [ ] **Step 3:** Run `python3 scripts/check-architecture.py`. Expected: 오류 없이 종료(exit 0).
- [ ] **Step 4:** Commit: `chore(arch): IDE·AI 엔진 계층 추가`

### Task 2: krill-core 안에서 경계 참조 정리

**Files:**
- Create: `crates/krill-core/src/git/change.rs`
- Modify: `crates/krill-core/src/orch/fence.rs`, `crates/krill-core/src/git.rs`, `crates/krill-core/src/git/forge.rs`, `crates/krill-core/src/agent_cli.rs`, `crates/krill-core/src/platform.rs`
- Test: 기존 시험(새 시험 없음. 순수 이동이다)

**Interfaces:**
- Produces: `krill_core::git::change::{Change, ChangeKind}` (기존 `orch::fence`의 정의를 그대로 옮김). `orch::fence`는 `use crate::git::change::{Change, ChangeKind};`로 가져다 쓴다.
- Produces: `krill_core::platform::login_path() -> Option<OsString>` (기존 `agent_cli::login_path` 본문을 옮김). `agent_cli`와 `git/forge`는 이 함수를 호출한다.

- [ ] **Step 1:** `Change`, `ChangeKind` 정의와 그 문서 주석·derive를 `git/change.rs`로 옮기고 `git.rs`에 `pub mod change;`를 추가한다. `orch/fence.rs`와 `git.rs`의 import를 새 경로로 바꾼다.
- [ ] **Step 2:** `login_path`를 `platform.rs`로 옮기고 호출부(`agent_cli`, `git/forge.rs`, 그 밖의 `krill_core::agent_cli::login_path` 사용처)를 바꾼다.
- [ ] **Step 3:** 확인: Run `grep -rnE "crate::(orch|agent_cli|bots|transcript|usage|wiki)\b" crates/krill-core/src/{editor,lsp,git,worktree,search,screen,holder}*`. Expected: 출력 없음.
- [ ] **Step 4:** 확인: Run `grep -rnE "crate::(editor|lsp|git|worktree|search|screen|holder|orch|agent_cli|bots|transcript|usage|wiki)\b" crates/krill-core/src/{browser,platform,prompt,push,receipts,remote,replay,status,store,tail,text}*`. Expected: 출력 없음.
- [ ] **Step 5:** Run `CARGO_BUILD_JOBS=4 cargo test --locked -p krill-core -p krill-daemon -p krill`. Expected: 실패 0개.
- [ ] **Step 6:** Commit: `refactor(core): 엔진 경계를 넘는 참조 정리`

### Task 3: krill-ide 크레이트 만들기

**Files:**
- Create: `crates/krill-ide/Cargo.toml`, `crates/krill-ide/src/lib.rs`
- Move (`git mv`): `crates/krill-core/src/{editor,git,holder,lsp,screen,search,worktree}.rs`와 같은 이름 디렉터리 → `crates/krill-ide/src/`
- Move (`git mv`): 위 표의 IDE 통합 시험 → `crates/krill-ide/tests/`
- Modify: `crates/krill-core/src/lib.rs`, `crates/krill-core/Cargo.toml`, `architecture.toml [crates]`(`krill-ide = "ide"`), `crates/krill-daemon/Cargo.toml`, `crates/krill/Cargo.toml`, 사용처의 `krill_core::<옮긴 모듈>` import, `Cargo.lock`

**Interfaces:**
- Consumes: 작업 2의 `krill_core::git::change`, `krill_core::platform::login_path`
- Produces: `krill_ide::{editor, git, holder, lsp, screen, search, worktree}` — 기존 `krill_core::` 경로와 같은 공개 API. `lsp`의 문서 주석("Language server protocol and discovery helpers.")은 그대로 유지한다.

- [ ] **Step 1:** `crates/krill-ide/Cargo.toml`을 `krill-core`와 같은 `[package]` 필드(version 0.3.0, workspace 상속)로 만들고, `krill-core`, `krill-protocol`과 옮긴 모듈이 쓰는 외부 의존성만 선언한다. `lib.rs`의 크레이트 문서 주석은 `//! IDE engine for krill: editor, LSP, git, worktrees, search and terminal holder.`로 한다.
- [ ] **Step 2:** 모듈과 시험을 `git mv`로 옮기고, 옮긴 코드 안의 `crate::<공통 모듈>`을 `krill_core::<공통 모듈>`로 바꾼다.
- [ ] **Step 3:** `krill-core/src/lib.rs`에서 옮긴 `pub mod`를 지우고, `krill-core/Cargo.toml`에서 더 이상 쓰지 않는 외부 의존성을 지운다(각 의존성 이름을 `crates/krill-core/src`에서 grep해 사용처가 없으면 지운다).
- [ ] **Step 4:** 데몬·CLI의 `krill_core::{editor,git,holder,lsp,screen,search,worktree}`를 `krill_ide::`로 바꾸고 `Cargo.toml`에 `krill-ide`를 추가한다(CLI는 dev-dependency).
- [ ] **Step 5:** Run `python3 scripts/check-architecture.py`. Expected: exit 0.
- [ ] **Step 6:** Run `CARGO_BUILD_JOBS=4 cargo test --locked -p krill-core -p krill-ide -p krill-daemon -p krill`. Expected: 실패 0개. 옮기기 전 작업 2의 Step 5와 통과 개수 합계가 같다.
- [ ] **Step 7:** Run `CARGO_BUILD_JOBS=4 cargo check --locked --workspace --all-targets --target x86_64-pc-windows-msvc`. Expected: 오류 0개. (Windows SDK 링크가 필요 없는 `check`만 돌린다.)
- [ ] **Step 8:** Commit: `refactor(ide): IDE 엔진을 krill-ide로 분리`

### Task 4: krill-ai 크레이트 만들기

**Files:**
- Create: `crates/krill-ai/Cargo.toml`, `crates/krill-ai/src/lib.rs`
- Move (`git mv`): `crates/krill-core/src/{agent_cli,bots,orch,transcript,usage,wiki}.rs`와 같은 이름 디렉터리 → `crates/krill-ai/src/`
- Move (`git mv`): `crates/krill-core/tests/transcript.rs`, `crates/krill-core/tests/fixtures/transcript/` → `crates/krill-ai/tests/`
- Modify: `crates/krill-core/src/lib.rs`, `crates/krill-core/Cargo.toml`, `architecture.toml [crates]`(`krill-ai = "ai"`), `crates/krill-daemon/Cargo.toml`, `crates/krill/Cargo.toml`, 사용처 import, `Cargo.lock`

**Interfaces:**
- Consumes: `krill_ide::{git, worktree}`, `krill_ide::git::change::{Change, ChangeKind}`, `krill_core::{store, platform, status, ...}`
- Produces: `krill_ai::{agent_cli, bots, orch, transcript, usage, wiki}` — 기존 경로와 같은 공개 API

- [ ] **Step 1:** 작업 3 Step 1과 같은 방식으로 `Cargo.toml`을 만든다. 의존: `krill-core`, `krill-ide`, `krill-protocol`과 옮긴 모듈이 쓰는 외부 의존성. 크레이트 문서 주석: `//! AI engine for krill: agent CLIs, bots, orchestration, transcripts, usage and wiki.`
- [ ] **Step 2:** 모듈·시험·픽스처를 옮기고 `crate::<공통>` → `krill_core::`, `crate::<IDE>` → `krill_ide::`로 바꾼다. `usage/analytics/tests.rs`의 `CARGO_MANIFEST_DIR`는 git 저장소 안이기만 하면 되므로 그대로 둔다.
- [ ] **Step 3:** `krill-core`에서 옮긴 모듈 선언과 안 쓰는 외부 의존성을 지운다(작업 3 Step 3과 같은 방법).
- [ ] **Step 4:** 데몬·CLI의 import를 `krill_ai::`로 바꾸고 의존성을 추가한다.
- [ ] **Step 5:** Run `python3 scripts/check-architecture.py`. Expected: exit 0.
- [ ] **Step 6:** Run `grep -rn "krill-ai\|krill_ai" crates/krill-ide crates/krill-core`. Expected: 출력 없음(IDE·공통이 AI를 쓰지 않음).
- [ ] **Step 7:** Run `CARGO_BUILD_JOBS=4 cargo test --locked -p krill-core -p krill-ide -p krill-ai -p krill-daemon -p krill`. Expected: 실패 0개, 통과 개수 합계가 작업 2 Step 5와 같다. `orch::preamble` 스냅샷 시험과 `transcript` 시험이 포함돼 있는지 출력에서 확인한다.
- [ ] **Step 8:** Run `CARGO_BUILD_JOBS=4 cargo check --locked --workspace --all-targets --target x86_64-pc-windows-msvc`. Expected: 오류 0개.
- [ ] **Step 9:** Commit: `refactor(ai): AI 엔진을 krill-ai로 분리`

### Task 5: 전체 검사와 문서

**Files:**
- Modify: `CLAUDE.md` (저장소 구조 설명에 필요하면 크레이트 목록), `docs/krill/status.md`

- [ ] **Step 1:** Run `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`. Expected: 아키텍처·주석·fmt·clippy·rustdoc·test·deny 모두 통과. 통과·제외 시험 개수를 기록한다.
- [ ] **Step 2:** Run `CARGO_BUILD_JOBS=4 cargo build --release --locked`. Expected: 경고 0건.
- [ ] **Step 3:** Run `app/tool/build.sh`가 쓰는 브리지 빌드만 확인: `CARGO_BUILD_JOBS=4 cargo build --locked --release -p krill-bridge`. Expected: 성공(Flutter 앱은 바뀌지 않아야 한다).
- [ ] **Step 4:** `docs/krill/status.md` 머리의 크레이트 목록에 `krill-ide`, `krill-ai`를 넣고, 이번 분리 내용과 Step 1·2 결과(실행한 명령, 통과 개수)를 새 절로 적는다.
- [ ] **Step 5:** Commit: `docs(krill): 엔진 크레이트 분리 상태 기록`
