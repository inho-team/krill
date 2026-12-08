#!/usr/bin/env bash
# Build and install Krill and its macOS helper, then restart a registered service.
set -euo pipefail

cd "$(dirname "$0")/.."

adhoc=0
dry_run=0
for arg in "$@"; do
  case "$arg" in
    --adhoc) adhoc=1 ;;
    --dry-run) dry_run=1 ;;
    *)
      echo "usage: scripts/install.sh [--adhoc] [--dry-run]" >&2
      exit 2
      ;;
  esac
done

install_dir="$HOME/.krill/bin"
build_dir="${CARGO_TARGET_DIR:-target}"
os="$(uname -s)"
case "$os" in
  Darwin|Linux) ;;
  *)
    echo "이 설치 스크립트는 macOS와 Linux를 지원합니다." >&2
    exit 1
    ;;
esac

build=(cargo build --release --locked --target-dir "$build_dir")
binaries=(krill-daemon)
if [[ -f crates/krill/Cargo.toml ]]; then
  binaries=(krill krill-daemon)
else
  echo 'crates/krill이 없어 krill CLI 설치를 건너뜁니다.' >&2
fi
for binary in "${binaries[@]}"; do
  build+=(-p "$binary")
done

identity=krill-dev
if [[ "$os" == Darwin && "$adhoc" == 1 ]]; then
  identity=-
fi

run() {
  if [[ "$dry_run" == 1 ]]; then
    printf '%q ' "$@"
    printf '\n'
  else
    "$@"
  fi
}

install_computer_helper() {
  if ! command -v swift >/dev/null; then
    echo 'Swift가 없어 Krill Computer Use 설치를 건너뜁니다.' >&2
    return
  fi

  local package=native/computer-use-macos
  local apps_dir="$HOME/.krill/apps"
  local app_name='Krill Computer Use.app'
  local executable=krill-computer-use-macos
  local swift_bin_dir="$package/.build/release"
  local staged_app="$stage/$app_name"
  local installed_app="$apps_dir/$app_name"
  local previous_app="$stage/previous.app"

  run swift build -c release --package-path "$package"
  if [[ "$dry_run" == 0 ]]; then
    swift_bin_dir="$(swift build -c release --package-path "$package" --show-bin-path)"
  fi
  run mkdir -p "$staged_app/Contents/MacOS" "$staged_app/Contents/Resources"
  run install -m 755 "$swift_bin_dir/$executable" "$staged_app/Contents/MacOS/$executable"
  run cp "$package/Info.plist.in" "$staged_app/Contents/Info.plist"
  run cp THIRD_PARTY.md "$staged_app/Contents/Resources/THIRD_PARTY.md"
  run codesign --force --sign "$identity" "$staged_app"
  run mkdir -p "$apps_dir"

  if [[ -e "$installed_app" || -L "$installed_app" ]]; then
    run mv "$installed_app" "$previous_app"
  fi
  if ! run mv "$staged_app" "$installed_app"; then
    if [[ -e "$previous_app" || -L "$previous_app" ]]; then
      if ! mv "$previous_app" "$installed_app"; then
        trap - EXIT
        echo "이전 Krill Computer Use 앱을 복원하지 못했습니다. 백업은 다음 경로에 있습니다. $previous_app" >&2
      fi
    fi
    return 1
  fi
}

if [[ "$os" == Darwin && "$adhoc" == 0 && "$dry_run" == 0 ]]; then
  if ! security find-identity -v -p codesigning | grep -F '"krill-dev"' >/dev/null; then
    echo '코드 서명 인증서 krill-dev가 필요합니다. docs/krill/install.md의 인증서 생성 절차를 따르세요.' >&2
    exit 1
  fi
fi

run "${build[@]}"
stage="$install_dir/.install.DRY_RUN"
if [[ "$dry_run" == 0 ]]; then
  mkdir -p "$install_dir"
  stage="$(mktemp -d "$install_dir/.install.XXXXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT
fi

for binary in "${binaries[@]}"; do
  if [[ "$dry_run" == 0 && -d "$install_dir/$binary" ]]; then
    echo "바이너리 설치 경로가 디렉터리입니다. $install_dir/$binary" >&2
    exit 1
  fi
  run cp "$build_dir/release/$binary" "$stage/$binary"
  if [[ "$os" == Darwin ]]; then
    run codesign --force --sign "$identity" --identifier "dev.krill.$binary" "$stage/$binary"
  fi
done

if [[ "$os" == Darwin ]]; then
  install_computer_helper
fi

for binary in "${binaries[@]}"; do
  run mv -f "$stage/$binary" "$install_dir/$binary"
done

if [[ "$os" == Darwin ]]; then
  service="gui/$(id -u)/dev.krill.daemon"
  if [[ "$dry_run" == 1 ]] || launchctl print "$service" >/dev/null 2>&1; then
    run launchctl kickstart -k "$service"
  fi
else
  if [[ "$dry_run" == 1 ]] ||
    [[ "$(systemctl --user show krill.service --property=LoadState --value 2>/dev/null)" == loaded ]]; then
    run systemctl --user restart krill
  fi
fi
