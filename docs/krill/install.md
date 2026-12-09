# Krill 설치와 서비스 관리

저장소 루트에서 실행하세요. macOS와 systemd가 있는 Linux를 지원합니다.

## macOS 서명 인증서 만들기

1. **키체인 접근**을 열고 **키체인 접근 → 인증서 지원 → 인증서 생성**을 선택합니다.
2. 이름은 **krill-dev**, 신원 유형은 **자체 서명 루트**, 인증서 유형은 **코드 서명**을 선택합니다.
3. **생성**을 누르고 로그인 키체인에 인증서와 개인 키가 생겼는지 확인합니다.
4. 터미널에서 `security find-identity -v -p codesigning`을 실행합니다. `krill-dev`가 유효한 서명 신원으로 표시되는지 확인합니다. 필요하면 인증서의 신뢰 설정에서 코드 서명 용도를 신뢰하도록 지정하세요.

업그레이드마다 같은 인증서와 개인 키를 사용하세요. 설치 스크립트는 CLI, 데몬, 컴퓨터 사용 앱을 각각 `dev.krill.krill`, `dev.krill.krill-daemon`, `dev.krill.computer-use` 식별자로 서명합니다. 다른 유효한 코드 서명 인증서를 사용하려면 설치할 때 `KRILL_SIGNING_IDENTITY`에 인증서 이름을 지정하세요.

[Apple의 자체 서명 인증서 생성 안내](https://support.apple.com/en-mide/guide/keychain-access/kyca8916/mac)

## 설치 및 서비스 등록

```sh
scripts/install.sh
~/.krill/bin/krill-daemon service install
~/.krill/bin/krill-daemon service status
```

설치 스크립트는 릴리스 바이너리를 `~/.krill/bin`에 설치합니다. CLI 패키지가 아직 없는 체크아웃에서는 데몬만 설치합니다. 실행할 작업은 `scripts/install.sh --dry-run`과 `KRILL_SERVICE_DRY_RUN=1 ~/.krill/bin/krill-daemon service install`로 미리 볼 수 있습니다.

macOS에서는 `~/Library/LaunchAgents/dev.krill.daemon.plist`를 현재 사용자의 Aqua 세션에 등록합니다. 로그는 `~/.krill/logs/daemon.log`에 기록됩니다. Mac mini에서 재부팅 후 화면에 직접 로그인하지 않고 SSH로 접속할 경우 자동 로그인으로 해당 사용자의 GUI 세션을 시작해야 LaunchAgent가 올라옵니다. 자동 로그인 옵션은 **시스템 설정 → 사용자 및 그룹**에 있습니다. FileVault가 켜져 있으면 macOS에서 자동 로그인을 사용할 수 없습니다. [Apple의 자동 로그인 안내](https://support.apple.com/en-gb/102316)

Linux에서는 `~/.config/systemd/user/krill.service`를 활성화합니다. 로그아웃 뒤에도 서비스가 유지되어야 하며 설치 중 linger 안내가 표시되면 안내된 `loginctl enable-linger` 명령을 실행하세요.

## macOS에서 컴퓨터 사용 권한 부여하기

설치 스크립트는 Swift가 있는 macOS에서 `~/.krill/apps/Krill Computer Use.app`도 설치합니다. 인증서로 서명한 앱은 데몬의 코드 서명 식별자와 인증서가 일치하는지 확인하고, 세션 토큰도 검사합니다.

1. **시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용**에서 **+**를 누릅니다.
2. 파일 선택 창에서 **⌘⇧G**를 누르고 `~/.krill/apps`로 이동합니다. **Krill Computer Use.app**을 선택한 뒤 목록에서 허용합니다.
3. 창의 스크린샷이 필요하면 **개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음**에서도 같은 앱을 추가하고 허용합니다. macOS 버전에 따라 메뉴 이름이 **화면 기록**으로 표시됩니다.

실행 중인 데몬에 연결해 권한 상태를 확인할 수 있습니다.

```sh
krill computer permissions --json
```

### 인증서가 없을 때 임시로 설치하기

`scripts/install.sh --adhoc`을 실행하면 CLI, 데몬, 컴퓨터 사용 앱을 인증서 없이 서명합니다. 이 모드에서는 앱이 연결한 프로세스의 유효 사용자 ID가 자신의 유효 사용자 ID와 일치하는지 확인하고 세션 토큰을 검사합니다. 인증서와 데몬 식별자를 확인하는 인증서 서명 모드보다 연결 상대를 확인하는 범위가 좁으므로, 인증서를 준비하는 동안에만 사용하세요.

같은 앱의 소스와 설치 절차가 유지되면 재설치 중 앱의 빌드와 서명을 건너뜁니다. 기존 서명과 macOS 권한을 유지하기 위해서입니다. 앱을 교체했다는 메시지가 나오면 위 절차에 따라 필요한 권한을 다시 부여하세요.

`krill-dev` 또는 다른 코드 서명 인증서를 준비한 뒤에는 `--adhoc` 옵션을 빼고 설치 스크립트를 다시 실행하세요. 데몬과 앱이 같은 인증서로 서명되고, 앱은 다음 실행부터 데몬 식별자와 인증서를 확인합니다. 전환 직후에는 손쉬운 사용과 화면 기록 권한을 한 번 더 부여하세요.

## Codex 실행

`krill run --agent codex`는 실행 환경의 `CODEX_HOME` 또는 기본값인 `~/.codex`에 저장된 파일 로그인을 사용합니다. 로그인 정보가 없다면 같은 환경에서 먼저 `codex login`을 실행하세요.

Codex의 인증 저장 방식이 `keyring` 또는 `auto`라면 원본 홈의 `config.toml`에서 `cli_auth_credentials_store = "file"`로 설정한 뒤 `codex login`을 실행하세요. Krill은 별도 홈에 훅을 설치합니다. 필요하면 Krill에서 띄운 Codex의 `/hooks`에서 훅을 확인하고 승인하세요.

## 에이전트 기본 인자 설정

`krill agent launch`, `krill worktree create --agent`, `krill orchestration worker-start`는 `$KRILL_HOME/config.toml`에서 에이전트별 기본 인자를 읽습니다. `KRILL_HOME`의 기본 경로는 `~/.krill`입니다. 설정 파일이나 해당 에이전트의 `args` 항목이 없으면 Orca와 같은 기본값을 사용합니다.

```toml
[agents.claude]
args = ["--dangerously-skip-permissions"]

[agents.codex]
args = ["--dangerously-bypass-approvals-and-sandbox"]
```

이 기본값은 Claude의 권한 확인을 건너뛰고 Codex의 승인 절차와 샌드박스를 우회합니다. 에이전트 자체의 권한 설정을 따르려면 각 `args`를 `[]`로 설정하세요. 한 번만 기본 인자 없이 실행하려면 `--no-agent-args`를 사용하세요. 다른 인자로 대체하려면 인자 하나마다 `--agent-arg=<값>`을 지정하세요.

## 업그레이드

소스를 업데이트한 뒤 `scripts/install.sh`를 다시 실행합니다. macOS에서는 임시 위치에 복사한 바이너리를 서명합니다. 스크립트는 각 바이너리를 원자적으로 교체하고 등록된 서비스를 재시작합니다.

업그레이드 후 CLI와 실행 중인 데몬의 프로토콜 버전이 다르면 `krill daemon info`와 `krill doctor`가 데몬의 protocol, 빌드, PID를 표시합니다. `krill daemon restart`를 실행하면 기존 데몬을 종료하고 터미널을 유지한 채 새 데몬을 시작합니다. 기존 데몬만 종료하려면 `krill daemon stop`을 사용합니다.

## 제거

```sh
~/.krill/bin/krill-daemon service uninstall
rm -f ~/.krill/bin/krill ~/.krill/bin/krill-daemon
```

세션 데이터와 로그는 `~/.krill`에서 별도로 관리합니다.

## 메모리 측정

`krill doctor --memory`는 실행 중인 core와 holder별 PID, RSS, footprint(macOS) 또는 PSS(Linux)를 표시합니다. 표의 합계에서 footprint 또는 PSS를 150 MB 기준과 비교할 수 있습니다. `krill doctor --memory --json`은 데몬의 측정 결과를 KiB 단위로 출력합니다. 실행 중인 데몬이 없으면 새 데몬을 시작하지 않고 종료 코드 1을 반환합니다.

`scripts/measure-memory.sh`는 매번 새 임시 세션에서 셸 10개를 열고 유휴 상태와 출력 꼬리가 찬 상태의 요약 표를 출력합니다. 단계마다 세 번 측정해 합계의 중앙값을 고르고, 그 시점의 프로세스별 RSS와 footprint(macOS) 또는 PSS(Linux)를 표시합니다. 출력 꼬리가 찬 상태의 core와 모든 holder 합계가 150 MB 이하면 PASS입니다.

### 에이전트 도구 추가 후 재측정

**목표 5의 footprint 증가 한도인 5 MB를 충족했습니다.** DB 유휴 종료를 수정한 뒤 5분 5초를 기다려 다시 측정했습니다. Footprint는 1단계에서 꼬리가 찬 상태보다 3.67 MB 높았습니다.

2026년 12월 9일에 같은 Apple M3 Pro 맥(macOS 27.2.1, 26B131)에서 두 빌드를 측정했습니다. 1단계 마지막 커밋 `1578060`과 에이전트 도구가 포함된 `9a03de2`를 Rust 1.96.1로 각각 release 빌드했습니다. 저장소 이력에는 1단계 krill의 측정 결과가 남아 있지 않아 같은 기기에서 재측정한 값을 기준으로 삼았습니다. [1단계 계획](../superpowers/plans/2026-12-08-krill-phase1.md)의 73.76 MB는 이식 전 원본 `hc`의 측정값입니다.

두 빌드에서 `scripts/measure-memory.sh`의 기본 절차를 재현했습니다. 새 임시 `KRILL_HOME`과 `KRILL_SESSION`에서 에이전트 없이 Bash 셸을 10개 띄웠습니다. 유휴 상태는 10초 뒤에 측정했습니다. 이어서 셸마다 2 MiB를 출력해 1 MiB 꼬리 버퍼를 채우고, 모든 출력이 끝난 뒤 2초를 기다려 측정했습니다. 각 상태에서 `daemon.memory`를 250 ms 간격으로 세 번 호출해 footprint 합계의 중앙값과 같은 표본의 RSS 합계를 사용했습니다. DB가 열린 상태는 꼬리를 채운 뒤 같은 데몬에 `repo.list`를 한 번 호출해 측정했습니다. 합계에는 데몬과 holder 한 개만 포함했습니다. MB는 1,000,000바이트입니다.

| 빌드와 상태 | footprint (MB) | RSS (MB) | 1단계 대비 footprint (MB) | 1단계 대비 RSS (MB) | 데몬 스레드 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1단계 · 셸 10개 유휴 | 3.77 | 6.23 | 기준 | 기준 | 5 |
| 1단계 · 꼬리가 참 | 43.02 | 45.45 | 기준 | 기준 | 5 |
| 수정 전 · 셸 10개 유휴, DB 열기 전 | 3.87 | 6.90 | +0.10 | +0.67 | 5 |
| 수정 전 · 꼬리가 참, DB 열기 전 | 44.66 | 47.74 | +1.64 | +2.29 | 5 |
| 수정 전 · 꼬리가 참, DB 열림 | 45.14 | 49.50 | +2.11 | +4.05 | 5 |
| 수정 전 · DB를 연 뒤 5분 5초 유휴, DB 열림 | 45.12 | 49.48 | +2.10 | +4.03 | 5 |
| 수정 후 · DB를 연 뒤 5분 5초 유휴, DB 닫힘 | 46.69 | 51.20 | +3.67 | +5.75 | 5 |

유휴 행은 1단계 유휴 상태와 비교했습니다. 꼬리가 찬 행은 1단계에서도 꼬리가 찬 상태와 비교했습니다. 같은 세션에서 DB를 열 때 footprint가 0.48 MB 늘었습니다.

수정 전에는 DB를 쓰는 RPC 없이 5분 5초를 기다려도 데몬이 `krill.db`, `krill.db-wal`, `krill.db-shm`을 열고 있었습니다. 이제 StoreHandle은 DB를 열 때 타이머 스레드를 하나 띄웁니다. 마지막 DB 작업을 마친 뒤 5분이 지나면 타이머가 연결을 닫고 종료합니다. [StoreHandle 구현](../../crates/krill-daemon/src/store_handle.rs)

수정 후에는 같은 맥에서 `17ed787`을 release 빌드해 유휴 상태만 다시 측정했습니다. `repo.list` 직후에는 DB 파일 세 개가 열려 있었습니다. 데몬 스레드는 5개에서 6개로 늘었습니다. DB를 쓰는 RPC 없이 5분 5초가 지나자 `lsof`에 DB 파일이 하나도 잡히지 않았습니다. 데몬 스레드는 5개로 돌아왔습니다. 수정 후 측정은 다른 코드 변경도 포함한 빌드에서 이뤄졌으므로 두 유휴 행의 차이만으로 타이머의 메모리 비용을 판단할 수 없습니다.

측정용 RPC 연결을 닫은 뒤 `ps -M`으로 센 holder 스레드는 각 측정 시점에 24개였습니다. 측정 세션에서 데몬의 하위 프로세스는 holder 한 개와 Bash 셸 10개였습니다. 어느 측정 시점에도 이 세션에서 실행된 `agent-browser`, Chrome·Chromium 또는 Krill Computer Use 프로세스는 없었습니다. 5분 대기 중에 생긴 별도의 Chrome 렌더러는 기존 Chrome 프로세스 트리에 속했습니다. 측정이 끝난 뒤 각 세션의 holder가 종료된 것을 확인하고, 해당 데몬의 PID와 소유자, 실행 명령, Unix 소켓을 확인한 뒤 `SIGTERM`을 보냈습니다. 설치된 LaunchAgent에는 신호를 보내지 않았습니다.
