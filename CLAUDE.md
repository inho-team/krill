# CLAUDE.md

이 파일은 krill 저장소에서 일하는 Claude가 먼저 읽는 프로젝트 지침이다. 사용자의 전역 지침(`~/.claude/CLAUDE.md`)이 함께 적용되며, 둘이 부딪히면 사용자의 직접 지시 > 전역 지침 > 이 파일 순으로 따른다.

## 프로젝트

krill은 Rust로 만드는 개인용 ADE(Agent Development Environment)다.

- **구성:** 사용자 서버에서 상시 실행하는 Rust 데몬, macOS·Windows 네이티브 데스크톱 GUI, iOS·Android 모바일 앱.
- **사용자:** 한 명. 줄이려는 "무거움"은 메모리다. 기능을 고를 때 상주 메모리를 늘리는지 먼저 따진다.
- **참고:** 제품 성격·UX·편의 기능은 orca, 시각 디자인은 herdr 데스크톱 앱(herdr-app)을 따른다.
- **orca에서 가져올 기능 10개:** git, browser, bot, cli, orchestration, browser use, computer use, agent usage, cli update, caffeinate.

## 먼저 읽을 문서

| 문서 | 내용 |
| --- | --- |
| [docs/analysis/README.md](docs/analysis/README.md) | 분석 기준 소스(고정 커밋)와 근거 규칙 |
| [docs/analysis/03-requirements.md](docs/analysis/03-requirements.md) | 가져올 것과 버릴 것, MVP 초안, 구성 요소 경계, 메모리 목표 제안, 미결정 항목 |
| [docs/analysis/04-gui-frameworks.md](docs/analysis/04-gui-frameworks.md) | 데스크톱 GUI 후보와 모바일 UI 선택지(최종 결정 아님) |
| [docs/analysis/01-herdr.md](docs/analysis/01-herdr.md), [02-orca.md](docs/analysis/02-orca.md) | 참고 제품 분석 |

분석 대상 소스는 `~/orca/external/`(herdr, herdr-app, herdr-core, orca)에 클론돼 있다. 근거로 인용할 때는 README의 고정 커밋을 쓴다.

## 확정된 결정

- 모바일에서 터미널을 보면 orca처럼 데스크톱 터미널을 폰 크기로 줄인다. 앱을 떠날 때 "폰 크기 유지" 또는 "N분 뒤 복원"을 고르고, 데스크톱에는 Restore를 둔다.
- 모바일은 에이전트 세션을 Chat UI로 기본 표시한다. 세션마다 원시 터미널로 바꿀 수 있다.
- Rust 코드 주석과 문서 주석은 영어로 쓴다. 문서(`docs/`)와 커밋 메시지는 한국어로 쓴다.

03의 "다음 단계에서 정할 것"에 있는 항목(GUI 프레임워크, 모바일 UI·전송, 메모리 목표값 등)은 아직 사용자 결정이 아니다. 추측으로 정하지 말고 사용자에게 묻는다.

## 저장소 구조

```
crates/<name>/        Rust 크레이트(가상 workspace 멤버)
architecture.toml     크레이트 계층 규칙
Cargo.toml            workspace와 공통 lint
clippy.toml           구조 lint 임계값
rust-toolchain.toml   고정한 Rust 버전
deny.toml             외부 의존성 정책(cargo-deny)
scripts/              검사 스크립트
docs/analysis/        분석 문서(한국어)
docs/superpowers/     분석 단계의 설계·계획
assets/brand/         로고와 아이콘
```

## 아키텍처 규칙

크레이트는 `architecture.toml`의 계층 하나에 속하고, 허용된 계층의 workspace 크레이트에만 의존한다. `scripts/check-architecture.py`가 검사한다.

| 계층 | 맡는 일 | 쓸 수 있는 계층 |
| --- | --- | --- |
| protocol | 와이어 타입, RPC 메시지, 프레임, 버전 | 없음 |
| core | 데몬 쪽 공통 기반(저장소, 플랫폼, 에이전트 상태 보고, 원격 접속) | protocol |
| ide | IDE 엔진(편집기, LSP, git, 워크트리, 검색, 터미널 화면·holder) | core, protocol |
| ai | AI 엔진(에이전트 CLI, 봇, orchestration, 대화 기록, 사용량, 위키) | ide, core, protocol |
| daemon | 데몬 바이너리, 소켓·서비스·OS 연동 | ai, ide, core, protocol |
| client | 프런트엔드가 데몬에 붙는 연결 라이브러리 | protocol |
| frontend | CLI, 데스크톱 GUI, 모바일 FFI 브리지 | client, protocol |
| tooling | xtask 같은 빌드 도구(배포하지 않음) | 전부 |

- 데몬은 그리지 않고, 프런트엔드는 데몬을 품지 않는다. 프런트엔드는 `client`를 통해서만 데몬과 이야기한다.
- 공유하는 런타임 사실(터미널, 레이아웃 구조, 에이전트 상태)은 데몬 API에, 색·선택·포커스·줌 같은 표현 상태는 각 클라이언트에 둔다.
- 새 크레이트는 `crates/<name>/`에 만들고, `architecture.toml [crates]`에 계층을 적고, `Cargo.toml`에 `[lints] workspace = true`를 넣는다. 셋 중 하나라도 빠지면 검사가 실패한다.
- 계층 표는 초기 제안이다. 바꿀 때는 이유를 사용자에게 설명하고 승인을 받은 뒤, 그 변경만 담은 커밋으로 바꾼다.
- 이 표는 Rust workspace만 다룬다. 모바일 앱의 Flutter·Swift·Kotlin 코드는 아직 범위 밖이다.

## 코드 규칙

공통 lint는 `Cargo.toml [workspace.lints]`에 있고 모두 deny다. lint를 끄고 싶으면 먼저 코드를 고칠 수 있는지 본다. 정말 예외가 필요하면 가장 좁은 범위에 `#[expect(lint_name, reason = "...")]`를 단다. `#[allow]`는 금지돼 있다.

### 주석

- 공개 항목에는 문서 주석(`///`, `//!`)을 단다. 문서 주석은 계약이다. 무엇을 보장하는지, 언제 실패하는지(`# Errors`), 언제 패닉하는지(`# Panics`), unsafe 조건(`# Safety`)을 적는다.
- 첫 문단은 한 문장 요약으로 짧게 쓴다.
- 일반 주석(`//`)은 코드가 말하지 못하는 이유만 적는다. 코드가 하는 일을 다시 설명하지 않는다.
- 주석 처리한 코드를 남기지 않는다. 지운 코드는 git에 있다.
- TODO·FIXME는 이슈 번호와 함께 쓴다: `// TODO(#12): ...`.
- `unsafe` 블록 앞에는 `// SAFETY:` 주석으로 왜 안전한지 적는다.
- 주석은 영어로 쓴다. 한국어 UI 문자열 리터럴은 괜찮다(`scripts/check-comments.py`는 주석만 본다).

### 구조

- 함수는 80줄, 인자 6개, 중첩 4단계, 인지 복잡도 15 이하로 둔다(`clippy.toml`).
- 모듈은 `foo.rs` + `foo/` 형식으로 둔다. `mod.rs`는 쓰지 않는다.
- `use foo::*`를 쓰지 않는다.
- 배포 코드에서 `unwrap`, `expect`, `panic!`, `todo!`, `dbg!`, `println!`, 인덱스 접근(`v[i]`)을 쓰지 않는다. 오류는 `Result`로 돌려주고, 출력은 로깅으로 한다. 테스트 코드에서는 허용된다.
- `unsafe`는 기본 금지다. FFI처럼 꼭 필요한 크레이트만 `#![expect(unsafe_code, reason = "...")]`로 연다. `unsafe`를 쓰면 사용한 위치와 이유를 사용자에게 보고한다.

### 안정성과 효율

- 불필요한 외부 라이브러리와 의존성을 추가하지 않는다. 새 의존성은 필요한 이유를 먼저 설명한다.
- 오류는 사용자가 원인을 알 수 있게 표시한다.
- 복구할 수 있는 오류가 나면 작업을 이어 가고, 데이터가 사라지거나 손상될 위험이 있는 오류가 나면 작업을 멈춘다.
- 소유권 오류를 피하려고 `clone()`을 남용하지 않고, 가능하면 참조와 빌림을 쓴다.
- 불필요한 메모리 할당, 반복 연산, 파일 접근을 줄인다.
- 기존 기능과 사용자 데이터를 임의로 지우거나 바꾸지 않는다.
- 경고를 숨기거나 검사 규칙을 우회하는 방식으로 문제를 해결하지 않는다.
- 핵심 기능과 예외 상황에는 테스트를 작성한다.

### 메모리

- 상주하는 보조 프로세스를 만들지 않는다. 요청 때 띄우고 유휴 시 종료한다.
- 큰 enum variant, 큰 스택 배열, 불필요한 clone은 lint가 막는다. 버퍼와 캐시에는 상한을 둔다.
- 데몬 업그레이드는 이전 세대를 남기지 않는다(03 "이전 세대 데몬 정리").

## 검사

```bash
scripts/check-rust.sh
```

아키텍처 검사, 주석 검사, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo doc`(rustdoc 경고 거부), `cargo test`, `cargo deny check`를 차례로 돌린다. 크레이트가 아직 없으면 cargo 단계는 건너뛴다. CI(`.github/workflows/rust.yml`)가 macOS와 Windows에서 같은 스크립트를 돌리고, `cargo deny`는 별도 Linux 작업에서 돌린다.

- 툴체인은 `rust-toolchain.toml`로 고정한다(현재 1.100.1). 올릴 때는 새 버전에서 검사를 통과시킨 뒤 그 변경만 담은 커밋으로 올린다.
- `deny.toml`은 외부 의존성의 보안 권고, 라이선스(허용 목록), 출처(crates.io만), 와일드카드 버전을 검사한다. 허용 목록에 없는 라이선스를 쓰려면 사용자에게 먼저 묻는다.
- Rust 코드를 커밋하기 전에 이 스크립트를 통과시킨다.
- 개발을 마치면 이 스크립트와 `cargo build --release`를 실행한다. 오류와 경고가 남지 않게 고친 뒤 다시 검증한다.
- 실제로 실행한 검사 결과와 통과한 테스트 개수를 보고한다. 실행하지 못한 검사가 있으면 그 이유를 적는다.
- 변경 사항과 현재 개발 상태를 `docs/krill/status.md`에 기록한다.
- `Cargo.lock`은 커밋한다(검사가 `--locked`로 돈다).
- 분석 문서를 고치면 `scripts/check-analysis-links.sh docs/analysis/*.md`도 통과시킨다.

## 커밋과 문서

- 커밋 메시지는 `영역(범위): 한국어 요약` 형식이다. 예: `docs(analysis): …`, `feat(daemon): …`, `chore(lint): …`.
- 개인정보, 원시 프로세스 목록과 전체 실행 인자, 토큰, 원본 스크린샷은 커밋하지 않는다. 문서에 `/Users/` 절대 경로를 쓰지 않고 `~`로 적는다.
- 분석 문서의 근거 규칙(고정 커밋 링크, `(추정)` 표시)은 [docs/analysis/README.md](docs/analysis/README.md)를 따른다.
