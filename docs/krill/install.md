# Krill 설치와 서비스 관리

저장소 루트에서 실행하세요. macOS와 systemd가 있는 Linux를 지원합니다.

다른 기기에서 데몬에 접속하려면 [원격 연결과 기기 페어링](remote.md)을 참고하세요.

## macOS 편집기 측정

같은 Mac에서 편집기 변경 전과 현재의 profile 앱을 준비하세요. 두 빌드의 Flutter 버전과 앱 구조를 맞춥니다. 측정 도구는 임시 Git 저장소와 그 저장소 전용 Krill 세션을 만들고 실행한 프로세스를 종료합니다.

```bash
CARGO_BUILD_JOBS=4 cargo build --release --locked
export KRILL_BRIDGE_DYLIB="$(pwd)/target/release/libkrill_bridge.dylib"
mkdir -p app/macos/Flutter/ephemeral
printf 'ARCHS = %s\n' "$(lipo -archs "$KRILL_BRIDGE_DYLIB")" > app/macos/Flutter/ephemeral/KrillBridge.xcconfig
(cd app && flutter build macos --profile --dart-define=KRILL_MEASURE_OPEN=env)
python3 app/tool/editor_measure.py --previous "$PREVIOUS_PROFILE_KRILL"
```

`PREVIOUS_PROFILE_KRILL`에는 이전 빌드의 `Krill.app/Contents/MacOS/Krill` 경로를 넣습니다. 시작 상태는 기본 6쌍(`--baseline-pairs`)을 측정하고, 쌍마다 이전 앱과 현재 앱을 먼저 실행하는 순서를 바꿉니다. 쌍별 footprint 차이의 중앙값이 ±5 MiB 이내여야 합니다. 현재 Profile 앱의 시작 footprint를 잰 뒤 Dart VM 서비스로 GC 후 편집기 인스턴스가 0개인지 확인합니다. 그 밖의 편집기 시나리오는 기본 3회(`--runs`) 측정합니다. JSON의 `baseline_pairs`와 `runs`에서 쌍별·회차별 결과를, `median`과 `startup_editor_objects`에서 판정에 쓴 중앙값과 인스턴스 수를 확인할 수 있습니다.

1만 줄 나란히 diff는 표시와 첫 문법 강조가 끝나고 6.5초 기다려 잽니다. 닫기 측정은 같은 유휴 시간 후 탭을 닫고 5초를 더 기다립니다. 시작 상태보다 각각 100 MiB, 10 MiB 이하로 증가해야 합니다. 5만 줄 파일은 편집할 수 있어야 하고 스크롤 중 build·raster p95는 각각 8.33 ms 이하여야 합니다.

### 실제 한글 입력 확인

빌드한 앱을 `open app/build/macos/Build/Products/Profile/Krill.app`으로 실행하고 Files에서 편집할 시험 파일을 엽니다. macOS 두벌식 입력기로 아래 동작을 확인하세요.

1. 줄 가운데서 `한글`을 입력해 앞뒤 글자가 그대로인지 확인합니다.
2. 아무 줄 끝에 한글을 입력합니다.
3. 조합 중인 글자 아래 밑줄이 보이고 확정하면 사라지는지 확인합니다.
4. 조합 중 Backspace로 글자를 모두 지우고 자모가 남지 않는지 확인합니다.
5. `한글 입력 테스트`처럼 공백을 넣어 여러 단어를 이어 씁니다.
6. 한글을 확정한 뒤 ABC 입력기로 바꿔 영문을 이어 씁니다.
7. 조합을 확정하고 Enter를 눌러 다음 줄에서 입력합니다.
8. 방향키로 다른 줄에 이동해 입력 위치를 확인합니다.
9. 선택한 문자열을 한글로 바꿉니다.
10. 탭을 바꾸고 돌아와 확정된 텍스트가 유지되는지 확인합니다.
11. 확정 뒤 실행 취소·다시 실행으로 글자를 확인합니다.
12. Changes에서 나란히 diff를 열고 오른쪽에서도 같은 조합을 확인합니다.
13. 조합 중 ⌘S를 눌러 조합이 이어지는지 확인한 뒤, 확정하고 다시 저장합니다.

## 모바일 앱 설치

### Android

Android 8.0 이상에서 APK를 설치할 수 있습니다. 저장소에서 디버그 서명한 릴리스 APK를 빌드하려면 Flutter, JDK 21, Android SDK 37.0, NDK가 필요합니다. 빌드 셸의 `JAVA_HOME`을 JDK 21 경로로 설정하세요.

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
cd app
flutter build apk --release
devshare apk build/app/outputs/flutter-apk/app-release.apk
```

테일넷에 연결된 폰에서 출력된 주소를 열어 APK를 설치하세요. Android가 설치를 차단하면 APK를 연 앱의 알 수 없는 앱 설치 권한을 확인하세요. 푸시 설정과 파일 위치는 [Android 푸시](remote.md#android-푸시)에 있습니다.

### iOS

iOS 15 이상 기기에 설치할 수 있습니다. Mac에서 Flutter, Xcode, CocoaPods를 준비하고 저장소 루트에서 실행하세요.

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
cd app
flutter pub get
(cd ios && pod install)
open ios/Runner.xcworkspace
```

1. Xcode에서 **Runner → Signing & Capabilities**를 열고 자동 서명을 활성화한 뒤 Apple 계정의 **Personal Team**을 선택하세요.
2. iPhone을 Mac에 연결해 신뢰를 승인하고, Xcode에서 그 기기를 실행 대상으로 선택하세요.
3. **Product → Run**으로 설치하세요. 기기에서 개발자 모드를 요청하면 안내에 따라 켜세요.

설치 뒤 컴퓨터에서 만든 `krill remote pair` QR을 앱으로 찍으면 첫 연결을 시작합니다.

### 모바일 확인과 메모리 측정

iOS 26.5 시뮬레이터의 `bridge_smoke_test.dart`가 Rust 브리지를 불러와 앱 데이터 폴더의 머신 목록을 읽는 것을 확인했습니다.

Android에서는 세션 세 개가 보이는 목록과 그중 하나의 터미널에서 각각 `TOTAL PSS`를 기록합니다.

```sh
adb shell dumpsys meminfo dev.krill.app
```

Android 15 ARM64 에뮬레이터에서 푸시를 비활성화한 디버그 APK를 측정했습니다.

| 화면 | TOTAL PSS |
| --- | ---: |
| 세션 목록(M1), 세션 3개 | 370,558 KiB |
| 같은 세션 목록에서 터미널(M3) 하나를 폰 크기로 열었을 때 | 398,279 KiB |

## macOS 서명

설치 스크립트는 기본으로 CLI, 데몬, 컴퓨터 사용 앱을 인증서 없이(ad-hoc) 서명합니다. 식별자는 각각 `dev.krill.krill`, `dev.krill.krill-daemon`, `dev.krill.computer-use`입니다.

Developer ID 같은 코드 서명 인증서가 있으면 `KRILL_SIGNING_IDENTITY`에 인증서 이름을 지정해 설치합니다. 이 변수가 있으면 인증서 모드로 서명하며, 키체인에 인증서가 없으면 설치를 멈춥니다.

```sh
KRILL_SIGNING_IDENTITY="Developer ID Application: <이름> (<팀 ID>)" scripts/install.sh
```

## 설치 및 서비스 등록

```sh
scripts/install.sh
~/.krill/bin/krill-daemon service install
~/.krill/bin/krill-daemon service status
```

설치 스크립트는 릴리스 바이너리를 `~/.krill/bin`에 설치합니다. CLI 패키지가 아직 없는 체크아웃에서는 데몬만 설치합니다. 실행할 작업은 `scripts/install.sh --dry-run`과 `KRILL_SERVICE_DRY_RUN=1 ~/.krill/bin/krill-daemon service install`로 미리 볼 수 있습니다.

macOS에서는 `~/Library/LaunchAgents/dev.krill.daemon.plist`를 현재 사용자의 Aqua 세션에 등록합니다. 로그는 `~/.krill/logs/daemon.log`에 기록됩니다. Mac mini에서 재부팅 후 화면에 직접 로그인하지 않고 SSH로 접속할 경우 자동 로그인으로 해당 사용자의 GUI 세션을 시작해야 LaunchAgent가 올라옵니다. 자동 로그인 옵션은 **시스템 설정 → 사용자 및 그룹**에 있습니다. FileVault가 켜져 있으면 macOS에서 자동 로그인을 사용할 수 없습니다. [Apple의 자동 로그인 안내](https://support.apple.com/en-gb/102316)

Linux에서는 `~/.config/systemd/user/krill.service`를 활성화합니다. 로그아웃 뒤에도 서비스가 유지되어야 하며 설치 중 linger 안내가 표시되면 안내된 `loginctl enable-linger` 명령을 실행하세요.

## macOS 데스크톱 앱

macOS 12 이상에서 Krill 데스크톱 앱을 실행할 수 있습니다. 빌드에는 Flutter 3.50.2, Xcode, 저장소의 `rust-toolchain.toml`에 지정된 Rust가 필요합니다. 저장소 루트에서 실행하세요.

```sh
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
rustup toolchain install
cargo install --locked --version 2.13.0 flutter_rust_bridge_codegen
cargo install --locked --version 1.0.129 cargo-expand
app/tool/build.sh
open app/build/macos/Build/Products/Release/Krill.app
```

앱의 **이 컴퓨터** 항목은 설치된 로컬 데몬에 연결합니다. 원격 컴퓨터를 추가하려면 원격 컴퓨터에서 페어링 URI를 발급한 뒤 앱의 컴퓨터 선택 메뉴에서 **컴퓨터 추가**를 열고 URI를 붙여넣으세요. [페어링 URI 발급 방법](remote.md)

앱 메모리를 측정하려면 같은 체크아웃에서 CLI와 데몬의 release 바이너리를 빌드하고 측정 스크립트를 실행하세요. 스크립트는 임시 세션에서 셸 10개의 출력을 채우고 앱, 데몬, holder의 footprint를 MiB로 출력합니다.

```sh
cargo build --release --locked -p krill -p krill-daemon
python3 app/tool/measure.py
```

## Windows 데스크톱 앱

Windows x64에서 Krill 데스크톱 앱으로 같은 네트워크나 VPN에 있는 원격 Krill 데몬에 연결할 수 있습니다.

0.3.1부터 앱 zip에 Microsoft Visual C++ 런타임 DLL(`vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll`)이 들어 있어 재배포 패키지를 따로 설치하지 않아도 됩니다. 0.3.0 이전 zip이나 CLI zip(`krill.exe`)을 쓸 때는 Microsoft에서 `vc_redist.x64.exe`를 내려받아 설치하세요. [Microsoft 공식 x64 다운로드](https://aka.ms/vc14/vc_redist.x64.exe)

1. 릴리스에서 `krill-app-windows-x64.zip`과 `SHA256SUMS`를 내려받으세요. PowerShell에서 `Get-FileHash .\krill-app-windows-x64.zip -Algorithm SHA256`을 실행하고 릴리스의 체크섬과 대조하세요. [Krill 릴리스](https://github.com/inho-team/krill/releases)
2. zip 전체를 한 폴더에 풀고 `Krill.exe`를 실행하세요. 배포 파일은 서명되어 있지 않아 Microsoft Defender SmartScreen 경고가 표시될 수 있습니다. 다운로드 출처와 체크섬을 확인했다면 **추가 정보 → 실행**을 선택할 수 있습니다.
3. 원격 컴퓨터에서 `krill remote pair`로 페어링 URI를 발급하세요. 앱의 **컴퓨터 추가** 화면에서 URI와 표시할 컴퓨터 이름을 입력하고 **컴퓨터 추가**를 누르세요. 이후에는 사이드바 아래의 컴퓨터 메뉴에서 원격 컴퓨터를 전환하거나 추가할 수 있습니다. [페어링 URI 발급 방법](remote.md)

## macOS에서 컴퓨터 사용 권한 부여하기

설치 스크립트는 Swift가 있는 macOS에서 `~/.krill/apps/Krill Computer Use.app`도 설치합니다.

1. **시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용**에서 **+**를 누릅니다.
2. 파일 선택 창에서 **⌘⇧G**를 누르고 `~/.krill/apps`로 이동합니다. **Krill Computer Use.app**을 선택한 뒤 목록에서 허용합니다.
3. 창의 스크린샷이 필요하면 **개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음**에서도 같은 앱을 추가하고 허용합니다. macOS 버전에 따라 메뉴 이름이 **화면 기록**으로 표시됩니다.

실행 중인 데몬에 연결해 권한 상태를 확인할 수 있습니다.

```sh
krill computer permissions --json
```

### 서명 방식에 따른 연결 확인

- **ad-hoc(기본):** 앱은 연결한 프로세스의 유효 사용자 ID가 자신과 같은지 확인하고 세션 토큰을 검사합니다. 인증서 모드보다 연결 상대를 확인하는 범위가 좁습니다.
- **인증서:** 앱은 데몬의 코드 서명 식별자와 인증서가 자신과 일치하는지 확인하고 세션 토큰도 검사합니다.

### ad-hoc 설치에서 권한이 풀릴 때

ad-hoc 앱의 macOS 권한은 앱의 코드 해시(cdhash)에 묶입니다. 앱 소스가 바뀌어 다시 빌드되면 해시가 달라져, 목록에 남은 예전 항목의 스위치를 켜도 권한이 적용되지 않습니다. 앱의 소스와 설치 절차가 그대로면 재설치 때 빌드와 서명을 건너뛰어 권한을 유지합니다.

앱을 교체했다는 메시지가 나오면 예전 항목을 지운 뒤 다시 추가하세요.

```sh
tccutil reset Accessibility dev.krill.computer-use
tccutil reset ScreenCapture dev.krill.computer-use
```

그다음 위 절차대로 앱을 다시 추가하고 허용합니다. 인증서로 서명하면 권한이 인증서에 묶이므로 재빌드해도 유지됩니다. ad-hoc에서 인증서 모드로 바꾼 직후에는 권한을 한 번 더 부여하세요.

`--adhoc` 옵션은 이전 사용법과의 호환을 위해 남아 있으며, `KRILL_SIGNING_IDENTITY`가 있어도 ad-hoc으로 서명합니다.

## Codex 실행

`krill run --agent codex`는 실행 환경의 `CODEX_HOME` 또는 기본값인 `~/.codex`에 저장된 파일 로그인을 사용합니다. 로그인 정보가 없다면 같은 환경에서 먼저 `codex login`을 실행하세요.

Codex의 인증 저장 방식이 `keyring` 또는 `auto`라면 원본 홈의 `config.toml`에서 `cli_auth_credentials_store = "file"`로 설정한 뒤 `codex login`을 실행하세요. Krill은 전용 Codex 홈에 훅을 설치하고 그 홈의 `config.toml`에 파일 인증 방식을 설정합니다. Codex의 공유 백그라운드 서버는 홈별로 실행됩니다. 필요하면 Krill에서 띄운 Codex의 `/hooks`에서 훅을 확인하고 승인하세요.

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

### 릴리스로 업데이트

`krill update --check`로 GitHub의 최신 릴리스를 확인하고, `krill update`로 설치합니다. 지원하는 플랫폼은 macOS(Apple Silicon과 Intel 공용 유니버설 바이너리)와 Windows x64입니다.

- 릴리스의 압축 파일을 `SHA256SUMS`와 대조합니다. 체크섬이 다르면 아무것도 바꾸지 않습니다.
- 실행 중인 `krill`과 같은 디렉터리에 있는 `krill`, `krill-daemon`을 교체합니다. 이전 바이너리는 남기지 않습니다. Windows에서는 실행 중인 파일을 `.old`로 옮겨 두었다가 다음 업데이트 때 지웁니다.
- Krill Computer Use 앱은 소스 지문(`~/.krill/apps/.computer-use.hash`)이 달라졌을 때만 교체합니다. 교체되면 ad-hoc 서명에서는 권한이 풀리므로 [ad-hoc 설치에서 권한이 풀릴 때](#ad-hoc-설치에서-권한이-풀릴-때)를 따릅니다.
- 데몬이 실행 중이었으면 새 CLI로 `krill daemon restart`를 실행합니다. 터미널은 유지됩니다.
- 필요한 도구는 `curl`과 `tar`입니다. macOS와 Windows 10 이상에는 기본으로 있습니다.
- 백그라운드에서 자동으로 확인하지 않습니다.

### 릴리스 만들기

1. `crates/krill/Cargo.toml`, 나머지 크레이트, `app/pubspec.yaml`의 `version`을 새 버전으로 올리고 커밋합니다.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`로 태그를 푸시합니다.
3. `.github/workflows/release.yml`이 태그와 크레이트 및 앱 버전을 확인한 뒤 macOS 유니버설 바이너리, Windows CLI 번들, `krill-app-windows-x64.zip`을 빌드합니다. 모두 성공하면 압축 파일과 `SHA256SUMS`를 올리고 릴리스를 공개합니다. 워크플로를 수동으로 실행하면 Windows 데스크톱 앱 zip을 Actions 산출물로 받을 수 있습니다.

### 소스로 업데이트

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
