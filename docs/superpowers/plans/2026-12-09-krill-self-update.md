# krill 자체 업데이트 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 태그 푸시로 GitHub 릴리스를 만들고 `krill update`로 설치까지 끝낸다.

**Architecture:** CLI(`crates/krill`)에 `update` 명령을 둔다. 네트워크와 압축 해제는 시스템 `curl`·`tar`를 프로세스로 실행한다. 릴리스 빌드는 `scripts/install.sh --stage-to`를 재사용한다.

**Tech Stack:** Rust(serde_json, sha2), bash, GitHub Actions, gh CLI.

**Spec:** `docs/superpowers/specs/2026-12-09-krill-self-update-design.md`

## Global Constraints

- 저장소 `inho-team/krill`, 조회 URL `https://api.github.com/repos/inho-team/krill/releases/latest`, 덮어쓰기 환경 변수 `KRILL_UPDATE_API`.
- 자산 이름 `krill-vX.Y.Z-aarch64-apple-darwin.tar.gz`, `krill-vX.Y.Z-x86_64-pc-windows-msvc.zip`, `SHA256SUMS`.
- 새 Rust 의존성 없음. lint와 함수 크기 제한(80줄, 복잡도 15)을 지킨다. 주석은 영어, 사용자 문구는 한국어.
- 이전 바이너리를 남기지 않는다(Windows `.old`만 예외, 다음 업데이트 때 삭제).

## Review Focus

- 릴리스에 자기 플랫폼 자산이나 `SHA256SUMS`가 없을 때: 아무것도 바꾸지 않고 오류를 낸다.
- 체크섬이 다를 때: 설치 디렉터리를 건드리지 않는다.
- 현재 버전이 최신보다 높을 때(로컬 개발 빌드): 업데이트하지 않는다.
- 데몬이 꺼져 있을 때: 업데이트 후 데몬을 새로 띄우지 않는다.
- computer use 해시가 같을 때: 앱을 교체하지 않는다.

---

### Task 1: 릴리스 조회와 버전 비교

**Files:** Create `crates/krill/src/commands/update.rs`, `crates/krill/src/commands/update/release.rs`; Modify `crates/krill/src/commands.rs`

**Interfaces:**
- Produces: `release::Version::parse(&str) -> Option<Version>`(앞의 `v` 허용, 숫자 세 개), `release::Release { version, tag, assets: Vec<Asset{name, url}> }`, `release::parse(&[u8]) -> Result<Release, Error>`, `release::target() -> Option<&'static str>`, `release::archive_name(tag, target) -> String`, `release::expected_sum(sums: &str, name: &str) -> Option<String>`.

- [ ] 단위 테스트: `parses_tag_with_prefix`(`v0.2.0` → 0.2.0), `rejects_prerelease`(`v0.2.0-rc1` → None), `orders_versions`(0.10.0 > 0.9.9), `finds_sum_for_asset`(`"abc  krill-v0.2.0-aarch64-apple-darwin.tar.gz\n"`), `release_without_target_asset_is_reported`.
- [ ] 구현 후 `cargo test -p krill update` 통과.
- [ ] `krill update [--check]` 명령 등록. `--check`는 `{current, latest, update_available}`를 출력.

### Task 2: 다운로드·검증·설치·재시작

**Files:** Create `crates/krill/src/commands/update/install.rs`; Test `crates/krill/tests/cli/update.rs`

**Interfaces:**
- Consumes: Task 1.
- Produces: `install::apply(release: &Release, dir: &Path) -> Result<Applied, Error>`, `Applied { helper_replaced: bool }`.

- [ ] 통합 테스트(unix, `KRILL_UPDATE_API=file://…`, 가짜 `krill`/`krill-daemon` 스크립트를 담은 tar.gz):
  - `update_check_reports_newer_release`: `update_available: true`, `latest: "99.0.0"`.
  - `update_replaces_binaries`: 설치 디렉터리의 `krill-daemon` 내용이 새 것으로 바뀌고 `.update.*` 임시 디렉터리가 남지 않는다.
  - `update_rejects_bad_checksum`: 실패, 기존 파일 그대로.
  - `update_skips_older_release`: `update_available: false`, 파일 그대로.
- [ ] 단계: `curl -fsSL --max-filesize 209715200`로 임시 디렉터리(설치 디렉터리 안 `.update.<pid>`)에 받기 → SHA-256 확인 → `tar -xf` → 바이너리 rename 교체(Windows는 기존 파일을 `.old`로 옮김) → macOS면 해시 비교 후 앱 교체 → 임시 디렉터리 삭제.
- [ ] 데몬이 실행 중이었으면(`Client::connect_unversioned`, autostart 끔) 새 `krill daemon restart`를 실행.
- [ ] `scripts/check-rust.sh` 통과 후 커밋 `feat(cli): GitHub 릴리스로 krill을 업데이트하는 krill update 추가`.

### Task 3: 릴리스 워크플로와 문서

**Files:** Modify `scripts/install.sh`, `docs/krill/install.md`; Create `.github/workflows/release.yml`

- [ ] `install.sh --stage-to DIR`: 빌드·서명 결과(바이너리, 앱, `.computer-use.hash`)를 DIR에 두고 설치·재시작을 건너뛴다. `--dry-run --stage-to x`로 명령 확인.
- [ ] release.yml: 태그 `v*`, 버전 일치 검사, macOS·Windows 빌드 후 묶기, 마지막 작업에서 `SHA256SUMS` 생성과 `gh release create`.
- [ ] install.md에 "업데이트"와 "릴리스 만들기" 절 추가.
- [ ] 커밋 `ci(release): 태그로 GitHub 릴리스를 만드는 워크플로 추가`.
