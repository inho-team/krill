# krill 1단계 — 데몬·holder·CLI 기반 설계

- 날짜: 2026-12-08
- 상태: 승인됨 (2026-12-08)
- 범위: 두 단계 중 1단계(macOS·Linux). 2단계는 Windows 데몬
- 선행 문서: [분석 설계](2026-12-08-rust-ade-analysis-design.md), [docs/analysis](../../analysis/README.md)(특히 03-requirements의 "구성 요소 경계"와 "비기능 목표 제안")

## 의도와 이유

krill은 사용자 한 명이 쓰는 ADE다. orca의 사용 방식을 따르되 메모리를 크게 줄이는 것이 존재 이유다(orca 앱 번들 footprint 약 3,030 MB). 데몬은 사용자 서버에서 상시 돌고 데스크톱 GUI·모바일 앱·CLI가 붙는다.

이후 모든 단계(데스크톱 GUI, 모바일 Chat UI, orca 기능 10개)가 "터미널을 살려 두고 에이전트 상태를 아는 데몬" 위에 올라간다. 그래서 GUI·모바일 결정 없이 시작할 수 있는 이 기반을 먼저 만들고, 데몬 몫의 메모리 목표를 가장 먼저 실측한다.

## 사용자가 정한 것 (2026-12-08)

- 첫 범위는 **데몬 + holder + CLI**다. 데스크톱 GUI와 모바일은 넣지 않는다.
- OS는 **macOS 먼저, Linux는 같은 Unix 코드로 따라가고, 이후 Windows까지 확장**한다. 데몬을 돌릴 머신은 맥미니·Linux·Windows가 모두 있다.
- 두 단계로 나눈다. **1단계: macOS·Linux에서 완료 기준 통과. 2단계: Windows 데몬.** 이 문서는 1단계를 다룬다.
- 만드는 방식은 **선별 이식**이다(아래 접근 가). 프로젝트 규칙(루트 `CLAUDE.md`, `Cargo.toml` lint, `architecture.toml`)을 모든 krill 코드에 적용한다.
- 실행은 OMT(Orca 워커·워크트리)를 적극 사용한다.

## 접근

| 접근 | 내용 | 대가 |
| --- | --- | --- |
| **가. 선별 이식 (선택)** | krill 크레이트를 프로젝트 규칙(엄격 lint, 크레이트 계층)에 맞춰 새로 만든다. herdr-core v0.1.23(`d21484342a1431b018f41e753b328ad049983649`, Apache-2.0)의 holder, holder 프로토콜, `platform/` Unix 부분을 모듈 단위로 옮기며 규칙에 맞게 고친다. herdr의 upgrade·reconnect 테스트 시나리오를 검증 기준으로 가져온다 | 코드를 전부 이해·통제하며 쌓는다. fork보다 1단계가 길고, Windows(2단계)도 같은 방식으로 이식해야 한다 |
| 나. 격리 fork | herdr-core 원본을 lint 면제 구역에 둔다 | 가장 빠르지만 "lint 엄격, 예외는 `#[expect]`만" 결정과 크레이트 계층 규칙(CLI가 데몬을 품지 않음)에 정면으로 어긋난다 |
| 다. 처음부터 새로 작성 | herdr-core는 읽기만 한다 | 가와 비슷한 비용이지만 herdr의 검증된 세부(경계 사례, OS 함정)를 놓치기 쉽다 |
| 라. `hc` 설치 사용 + krill 데몬 병행 | herdr-app 방식 | 데몬이 둘이라 메모리에 불리하고 core 규칙을 바꿀 수 없다 |

처음에는 herdr-core 전체 fork를 골랐으나(2026-12-08), 같은 날 확정된 lint·계층 규칙(커밋 `bc59bf4`)과 맞지 않아 사용자가 **가**로 바꿨다. herdr-core 규모는 `src` 약 27,800줄, `unsafe` 241곳, `unwrap`/`expect` 627곳이다(builder check 집계).

## 목표

1단계가 끝나면 macOS(맥미니)와 Linux에서 다음이 된다.

1. **세션 영속:** `krill` CLI로 터미널(셸·에이전트)을 만들고, 붙고(attach), 떼고, 목록을 보고, 입력을 보낼 수 있다. CLI·클라이언트가 떠나도 터미널은 살아 있다.
2. **데몬 교체:** 데몬을 재시작하거나 새 빌드로 업그레이드해도 터미널과 그 안의 프로그램이 살아 있다.
3. **세대 1개:** 업그레이드 뒤 실행 중인 데몬(core) 세대는 항상 1개다. holder는 이 규칙에서 빼되(사용자 결정, 2026-12-08), 옛 holder는 맡은 터미널이 모두 끝나면 스스로 종료하고 터미널이 없는 holder는 남지 않는다. 점검 명령이 데몬 세대 수, holder 세대 수, holder별 메모리를 보여 준다. holder 간 PTY fd 넘기기(`SCM_RIGHTS`)는 하지 않는다(나중에 필요하면 추가).
4. **에이전트 상태:** Claude Code와 Codex가 working·blocked·done·idle을 데몬에 보고하고, CLI에서 상태를 조회·구독(이벤트)할 수 있다.
5. **메모리 측정:** 데몬과 holder의 RSS·footprint를 함께 출력하는 측정 명령(또는 스크립트)이 있고, 측정 조건(터미널 10개, 에이전트 프로세스 제외)에서 살아 있는 모든 holder를 포함한 데몬 + holder footprint가 **150 MB 이하**다.
6. **Windows 준비:** OS 의존 코드는 플랫폼 모듈 하나 뒤에만 있고 공용 코드에는 `#[cfg]`가 없다. CI(macOS·Windows)에서 `scripts/check-rust.sh`가 통과한다(Windows에서는 Unix 전용 기능이 빌드에서 빠지거나 "지원 안 함" 오류를 돌려준다). 2단계는 Windows 구현과 테스트를 채우는 일로 끝나야 한다.

## 비목표

- 데스크톱 GUI, 모바일 앱, 푸시, Chat UI용 구조화 대화.
- 원격 접속(`ssh host krill connect` 같은 프레임 연결). 1단계 클라이언트는 같은 머신의 로컬 소켓으로만 붙는다. herdr-core의 원격 코드(`remote`, `machines`)는 1단계에서 이식하지 않는다.
- orca 기능 10개(git·caffeinate 포함). 1단계는 기반만 만든다.
- 터미널 크기 중재 규칙(폰 크기 resize). 모바일 단계에서 정한다.
- Windows 데몬 동작 검증(2단계).

## 실패 조건 (기술적으로 돌아가도 실패로 보는 것)

- 데몬 업그레이드 때 이전 세대가 남는다(orca의 466 MB 문제 재현).
- 이식한 코드를 이해하지 못한 채 옮겨, herdr-core에서 온 부분과 krill이 쓴 부분을 구분할 수 없다.
- Apache-2.0 고지(LICENSE, NOTICE, 원본 출처·해시)가 빠진다.
- 공용 코드에 OS 분기가 퍼져 2단계가 구조 재작성이 된다.

## 제약

- 프로젝트 규칙: 루트 `CLAUDE.md`, `Cargo.toml` lint(모두 deny, 예외는 `#[expect(..., reason)]`), `architecture.toml` 계층, 커밋 전 `scripts/check-rust.sh` 통과, `Cargo.lock` 커밋. Rust 주석은 영어.
- Rust edition 2024. 툴체인은 `rust-toolchain.toml`로 1.96.1 고정(커밋 `5cd246a`).
- 외부 의존성은 `deny.toml`(cargo-deny)을 통과해야 한다: crates.io만 허용(git 의존성 금지), 라이선스 허용 목록, 와일드카드 버전 금지, 보안 권고 검사. `scripts/check-rust.sh`가 `cargo deny check`까지 돈다.
- 이 맥의 `~/.cargo/registry`는 외장 볼륨을 가리키는 심볼릭 링크라 볼륨이 연결되지 않으면 외부 crate를 받는 빌드가 실패한다. 사용자 설정이므로 바꾸지 않는다. 빌드·실측은 맥미니에서 하거나 볼륨 연결 뒤 한다.
- herdr-core는 화면 상태에 libghostty-vt(빌드에 Zig 0.16, `vendor/ghostty` submodule)를 쓴다. 이 맥에는 `zig` 0.16.0이 있지만 CI에는 없다. 1단계에 VT 해석이 필요한지(attach 재접속 화면 복구, 화면 읽기)와 필요하면 무엇을 쓸지(libghostty-vt, `alacritty_terminal` 등)는 이식 감사에서 정해 사용자에게 보고한다.
- 개인정보·원시 프로세스 목록·토큰·스크린샷 원본은 커밋하지 않는다(측정 결과는 요약 수치만 커밋).
- 커밋 메시지는 `영역(범위): 한국어 요약`(예: `feat(daemon): …`, `docs(specs): …`).
- 서버 종료는 `safe-server-stop` 규칙을 따른다. 테스트 데몬은 격리 세션(herdr-core의 `HC_SESSION`에 해당하는 `KRILL_SESSION`)과 임시 데이터 경로로 띄운다.

## 정한 방식

- **크레이트 구성(초안, 현재 계층 표 안에서 등록만 함):** `krill-protocol`(protocol: 와이어 타입·프레임·버전·`hello`), `krill-core`(core: holder·PTY·에이전트 상태), `krill-daemon`(daemon: 소켓·서비스·OS 연동, 바이너리), `krill-client`(client: 데몬 연결), `krill`(frontend: CLI 바이너리). holder를 별도 바이너리로 둘지 데몬 바이너리의 하위 모드로 둘지는 계획에서 정한다.
- **이식 출처 표시:** herdr-core에서 옮긴 파일에는 원본 경로와 고정 해시를 영어 주석으로 남기고, 저장소에 Apache-2.0 고지(`NOTICE` 또는 `THIRD_PARTY.md`)를 둔다.
- **`unsafe`:** PTY·fd 전달 등 꼭 필요한 곳만 해당 크레이트에서 `#![expect(unsafe_code, reason = "...")]`로 열고, 가능하면 안전한 래퍼 crate(`rustix`, `nix` 등)를 쓴다.
- **이름:** 제품·바이너리 이름은 `krill`, 환경 변수 접두사는 `KRILL_`. 서비스 이름은 하나로 고정하고 세대는 `hello`의 값으로만 구분한다(03 요구사항).
- **에이전트 상태:** 데몬은 상태를 OSC 7501로 받는다(herdr-core 수신 경로 이식). Claude Code·Codex의 훅이 OSC 7501을 내보내는 통합을 krill이 제공한다. 화면 감지는 1단계에서 하지 않는다. 두 에이전트 모두 훅으로 blocked를 알 수 있다(Codex `PermissionRequest`, orca `src/main/codex/hooks/definitions/codex-hook-definition.ts` 기준). done은 "끝났고 아직 안 봄"이며 데몬이 seen 플래그를 관리해 클라이언트가 그 터미널에 attach하거나 출력을 읽으면 idle로 바꾼다(내 판단, 03 요구사항 따름).
- **훅 주입 방식:** krill이 띄운 에이전트에만 실행 단위로 훅을 넣는다. Claude는 `--settings <krill 훅 파일>`, Codex는 krill 전용 `CODEX_HOME` 등. 사용자의 전역 설정(`~/.claude/settings.json`, `~/.codex/`)은 건드리지 않는다(사용자 결정, 2026-12-08). krill 밖에서 띄운 에이전트는 상태가 보이지 않는다. Claude `--settings`가 훅을 덧붙이는지, Codex 전용 홈에서 인증을 어떻게 잇는지는 첫 작업에서 실제로 확인한다.
- **첫 작업은 실측:** 저장소 밖(`~/orca/external/herdr-core`)에서 원본 `hc`를 빌드해 맥미니 조건(터미널 10개)에서 데몬 + holder의 RSS·footprint를 잰다. **75 MB(목표의 절반)를 넘으면 멈추고 사용자에게 보고해 목표나 방식을 다시 정한다**(사용자 결정, 2026-12-08). 판정 지표는 macOS footprint, Linux PSS(`/proc/<pid>/smaps_rollup`)이고, RSS를 함께 적는다. 측정 상태는 "셸 10개 유휴"와 "출력을 흘려 holder 꼬리가 찬 상태" 두 가지를 재고 판정은 후자로 한다(내 판단). 같은 측정 조건을 목표 5 판정에도 쓴다.
- **이식 범위:** herdr-core 모듈별로 "1단계 이식/2단계 이후/버림"을 감사한 뒤 정한다. 1단계 후보는 holder, holder_proto, platform(unix), runtime 일부, 상태(OSC 7501) 파싱이다. 감사 결과는 계획에 반영하고 사용자에게 보고한다.
- **맥미니 실행 방식:** 맥미니는 자동 로그인으로 GUI 세션을 유지하고, 데몬은 사용자 LaunchAgent로 그 세션 안에서 돈다. SSH·CLI로 들어오면 떠 있는 데몬에 붙고, 없으면 그 GUI 세션에 띄운다(사용자 결정, 2026-12-08). 자동 로그인 설정 여부는 계획 첫 단계에서 확인한다. Linux는 systemd user 서비스 + linger(내 판단).
- **설치·업그레이드·서명:** 각 머신에서 소스를 빌드하고 설치 스크립트가 고정 경로(예: `~/.krill/bin`)에 넣는다. macOS 서명은 키체인의 자체 서명 인증서(고정 이름)로 해 빌드가 바뀌어도 같은 코드 서명 신원을 유지한다(사용자 결정, 2026-12-08). herdr-core의 배포 서버·Herdr 팀 ID 번들 검증(`releases`, `hc update`)은 이식하지 않는다. 자체 서명이 TCC·키체인 접근을 유지하는지 1단계에서 실제로 확인하고, 안 되면 보고해 Developer ID를 다시 따진다.
- **검증:** 자동 테스트(CI)는 OSC 7501을 직접 내는 가짜 프로그램으로 상태 보고를 검증한다. 실제 Claude Code·Codex 훅은 맥미니에서 각 1회 수동 스모크(짧은 프롬프트로 working·blocked·done 확인)로 검증하고 CI에는 넣지 않는다. 실행 전 사용자에게 알린다(사용자 결정, 2026-12-08).
- **OMT 운용:** 메인 세션(이 세션)이 계획·배정·검수·통합을 맡는다. 실측·감사·검수는 Codex 워커, 설계성 작업은 Claude 워커를 우선한다. 같은 파일을 두 워커가 동시에 고치지 않도록 편집 범위를 나눈다.

## 빌더에게 맡기는 것

- 작업 순서와 워커 분할(계획 문서에서).
- 측정 스크립트의 형태(CLI 하위 명령 또는 `scripts/`).
- 이식할 모듈의 최종 목록(감사 결과 기반, 사용자 보고).
- Linux 검증 환경(사용자의 Linux 머신 또는 CI).
