# Krill 설치와 서비스 관리

저장소 루트에서 실행하세요. macOS와 systemd가 있는 Linux를 지원합니다.

## macOS 서명 인증서 만들기

1. **키체인 접근**을 열고 **키체인 접근 → 인증서 지원 → 인증서 생성**을 선택합니다.
2. 이름은 **krill-dev**, 신원 유형은 **자체 서명 루트**, 인증서 유형은 **코드 서명**을 선택합니다.
3. **생성**을 누르고 로그인 키체인에 인증서와 개인 키가 생겼는지 확인합니다.
4. 터미널에서 `security find-identity -v -p codesigning`을 실행합니다. `krill-dev`가 유효한 서명 신원으로 표시되는지 확인합니다. 필요하면 인증서의 신뢰 설정에서 코드 서명 용도를 신뢰하도록 지정하세요.

업그레이드마다 같은 인증서와 개인 키를 사용하세요. 설치 스크립트는 `dev.krill.krill`과 `dev.krill.krill-daemon` 식별자로 서명합니다. 임시 테스트에는 `scripts/install.sh --adhoc`을 사용할 수 있습니다.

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

설치 스크립트는 Swift가 있는 macOS에서 `~/.krill/apps/Krill Computer Use.app`도 설치합니다. 컴퓨터 사용 기능을 이용하려면 데몬과 이 앱을 같은 `krill-dev` 인증서로 서명해야 합니다. `--adhoc`으로 설치한 앱은 데몬에 연결할 수 없습니다.

1. **시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용**에서 **+**를 누릅니다.
2. 파일 선택 창에서 **⌘⇧G**를 누르고 `~/.krill/apps`로 이동합니다. **Krill Computer Use.app**을 선택한 뒤 목록에서 허용합니다.
3. 창의 스크린샷이 필요하면 **개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음**에서도 같은 앱을 추가하고 허용합니다. macOS 버전에 따라 메뉴 이름이 **화면 기록**으로 표시됩니다.

터미널에서 다음 명령으로 권한 상태를 확인할 수 있습니다.

```sh
"$HOME/.krill/apps/Krill Computer Use.app/Contents/MacOS/krill-computer-use-macos" --permission-status
```

## Codex 실행

`krill run --agent codex`는 실행 환경의 `CODEX_HOME` 또는 기본값인 `~/.codex`에 저장된 파일 로그인을 사용합니다. 로그인 정보가 없다면 같은 환경에서 먼저 `codex login`을 실행하세요.

Codex의 인증 저장 방식이 `keyring` 또는 `auto`라면 원본 홈의 `config.toml`에서 `cli_auth_credentials_store = "file"`로 설정한 뒤 `codex login`을 실행하세요. Krill은 별도 홈에 훅을 설치합니다. 필요하면 Krill에서 띄운 Codex의 `/hooks`에서 훅을 확인하고 승인하세요.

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
