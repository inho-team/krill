# Krill Flutter 데스크톱 spike

macOS에서 같은 krill PTY를 WKWebView + xterm.js(A)와 xterm.dart(B)로 띄운다. 1280×800 창과 JetBrains Mono 14px를 사용한다. 터미널 세션은 임시 디렉터리에서 실행된다.

## 빌드와 실행

저장소 루트에서 아래 명령을 실행한다. Flutter stable, Xcode, Rustup과 저장소가 고정한 Rust 버전, Python 3가 필요하다. Homebrew로 설치한 Flutter는 보통 `/opt/homebrew/bin`에 있다. 공식 stable 클론을 쓰는 경우 해당 Flutter의 `bin`도 PATH에 넣는다. Flutter가 플러그인을 SwiftPM으로 통합하는 경우 CocoaPods 설치는 선택이다.

```sh
cd spikes/flutter-desktop
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
flutter --version
xcodebuild -version
command -v pod >/dev/null && pod --version
cargo install cargo-expand --locked
cargo install flutter_rust_bridge_codegen --version 2.13.0 --locked
flutter pub get
flutter_rust_bridge_codegen generate
cargo build --manifest-path ../../Cargo.toml --release --locked --target-dir .build/daemon -p krill-daemon -p krill
cargo build --manifest-path rust/Cargo.toml --release --locked --target-dir .build/bridge
flutter build macos --profile
```

마지막 다섯 명령은 `tool/spike.sh build profile`로 실행할 수 있다. Release 앱은 `tool/spike.sh build release`로 빌드한다. Xcode가 다른 위치에 있으면 그 설치의 `Contents/Developer`를 지정한다.

```sh
tool/spike.sh run A profile
# 창을 닫고 B를 실행하면 같은 임시 세션에 다시 붙는다.
tool/spike.sh run B profile
# 세션 확인이 끝나면 임시 터미널과 데몬을 종료한다.
tool/spike.sh stop
```

첫 실행에 `mktemp`가 만든 짧은 소켓 경로와 `.krill-flutter-spike` 표식을 `.build/manual-home`에 연결한다. Rust 브리지가 이 경로를 `KRILL_HOME`으로, `flutter`를 `KRILL_SESSION`으로 지정해 데몬을 자동 기동한다. 같은 세션에서 A와 B를 동시에 실행할 경우 두 창 모두 PTY 크기를 바꿀 수 있으므로 하나씩 실행한다. 창 위쪽 버튼으로 1개·4개를 전환한다.

실행 인자를 직접 지정하려면 다음과 같이 실행한다. 이 임시 세션의 종료도 같은 경로를 전달한다.

```sh
spike_home=$(mktemp -d /tmp/kfs.XXXXXXXX)
touch "$spike_home/.krill-flutter-spike"
app=build/macos/Build/Products/Profile/krill_flutter_spike.app
"$app/Contents/MacOS/krill_flutter_spike" --renderer=A --home="$spike_home" --daemon="$PWD/.build/daemon/release/krill-daemon"
"$app/Contents/MacOS/krill_flutter_spike" --renderer=B --home="$spike_home" --daemon="$PWD/.build/daemon/release/krill-daemon"
python3 tool/measure.py --cleanup "$spike_home"
```

## 입력 재현

각 렌더러에서 터미널을 클릭한 뒤 `printf 'english-ok\n'`을 직접 입력하고 Enter를 누른다. `sleep 30`을 실행하고 Ctrl-C를 눌러 프롬프트가 돌아오는지 본다. 방향키 위·아래로 셸 이력을 바꾸고 좌·우로 편집 커서가 움직이는지 본다. 클립보드에 `paste-ok`를 복사한 뒤 Cmd-V를 누른다.

macOS 입력 소스를 두벌식으로 바꿔 프롬프트에서 `한글 입력 테스트`를 입력한다. 마지막 글자가 조합 중에 보이는지 보고 Space 또는 Enter로 확정한다. 다음에 `가`를 조합 중에 Backspace를 두 번 눌러 완전히 취소한 뒤 PTY에 글자가 들어가지 않았는지 확인한다. 조합을 끝내고 ABC로 전환한 직후 `abc`를 입력해 첫 글자부터 정확히 표시되는지 확인한다.

## 측정 재현

```sh
python3 tool/measure.py
python3 tool/measure.py --renderer A --renderer B --input
python3 tool/measure.py --input-only
```

측정은 렌더러마다 임시 데몬과 터미널 하나로 시작한다. `--input`은 로그인된 macOS에서 접근성 권한과 활성화된 ABC·두벌식 입력 소스를 사용한다. 이 옵션은 spike 창을 활성화해 키를 보내고 입력 소스와 클립보드를 복구한다. 로컬 확인용 이벤트·로그는 `.build/`에 쓰고, 터미널 페인 이미지는 `screenshots/`에 저장한다.

## 번들 자산

- xterm.js `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0. 배포본의 JS/CSS와 각각의 MIT 라이선스를 포함한다.
- JetBrains Mono Medium 2.304와 SIL OFL 1.1 전문을 포함한다.
