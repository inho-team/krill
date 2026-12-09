#!/usr/bin/env bash
# Build and install Krill and its macOS helper, then restart a registered service.
set -euo pipefail

cd "$(dirname "$0")/.."

# Ad-hoc signing is the default until a Developer ID is set in KRILL_SIGNING_IDENTITY.
adhoc=1
if [[ -n "${KRILL_SIGNING_IDENTITY:-}" ]]; then
  adhoc=0
fi
dry_run=0
# Release builds stage signed files into this directory instead of installing them.
stage_to=''
# Release builds run on both Apple Silicon and Intel Macs.
universal=0
usage() {
  echo "usage: scripts/install.sh [--adhoc] [--dry-run] [--universal] [--stage-to DIR]" >&2
  exit 2
}
while (($#)); do
  case "$1" in
    --adhoc) adhoc=1 ;;
    --dry-run) dry_run=1 ;;
    --universal) universal=1 ;;
    --stage-to)
      [[ $# -ge 2 && -n "$2" ]] || usage
      stage_to="$2"
      shift
      ;;
    *) usage ;;
  esac
  shift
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
mac_targets=(aarch64-apple-darwin x86_64-apple-darwin)
swift_arch=()
if [[ "$universal" == 1 ]]; then
  if [[ "$os" != Darwin ]]; then
    echo '--universal은 macOS에서만 사용할 수 있습니다.' >&2
    exit 2
  fi
  for target in "${mac_targets[@]}"; do
    build+=(--target "$target")
  done
  swift_arch=(--arch arm64 --arch x86_64)
fi

identity="${KRILL_SIGNING_IDENTITY:-}"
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

# Only the helper's own notice goes into its bundle, so unrelated notices do not re-sign it.
computer_helper_notice() {
  printf '# Third-party notices\n\n'
  awk '/^## /{inside = ($0 == "## Orca")} inside' THIRD_PARTY.md
}

fingerprint_computer_helper() {
  local package="$1"
  {
    # Hash the source text, since declare -f output differs between bash versions.
    sed -n '/^computer_helper_notice() {/,/^}/p;/^fingerprint_computer_helper() {/,/^}/p;/^install_computer_helper() {/,/^}/p' scripts/install.sh &&
    shasum -a 256 "$package/Package.swift" "$package/Info.plist.in" &&
    computer_helper_notice | shasum -a 256 &&
    find "$package/Sources" -type f -print0 |
      LC_ALL=C sort -z |
      xargs -0 shasum -a 256
  } | shasum -a 256 | cut -d ' ' -f 1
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
  local hash_file="$apps_dir/.computer-use.hash"
  local hash=''
  local permissions_may_reset="$adhoc"
  if [[ -f "$hash_file" ]]; then
    permissions_may_reset=1
  fi

  if [[ "$adhoc" == 1 && "$dry_run" == 0 ]]; then
    hash="$(fingerprint_computer_helper "$package")"
    if [[ -z "$stage_to" && -f "$hash_file" && "$(<"$hash_file")" == "$hash" ]] &&
      codesign --verify --strict "$installed_app" 2>/dev/null; then
      echo 'Krill Computer Use에 변경 사항이 없어 빌드와 서명을 건너뜁니다.'
      return
    fi
    printf '%s\n' "$hash" > "$stage/.computer-use.hash"
  fi

  run swift build -c release ${swift_arch[@]+"${swift_arch[@]}"} --package-path "$package"
  if [[ "$dry_run" == 0 ]]; then
    swift_bin_dir="$(swift build -c release ${swift_arch[@]+"${swift_arch[@]}"} --package-path "$package" --show-bin-path)"
  fi
  run mkdir -p "$staged_app/Contents/MacOS" "$staged_app/Contents/Resources"
  run install -m 755 "$swift_bin_dir/$executable" "$staged_app/Contents/MacOS/$executable"
  run cp "$package/Info.plist.in" "$staged_app/Contents/Info.plist"
  if [[ "$dry_run" == 1 ]]; then
    echo "computer_helper_notice > $staged_app/Contents/Resources/THIRD_PARTY.md"
  else
    computer_helper_notice > "$staged_app/Contents/Resources/THIRD_PARTY.md"
  fi
  run codesign --force --sign "$identity" --identifier dev.krill.computer-use "$staged_app"
  if [[ -n "$stage_to" ]]; then
    return
  fi
  run mkdir -p "$apps_dir"

  # Invalidate the old digest before swapping in an app with a different signature.
  run rm -f "$hash_file"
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
  if [[ "$adhoc" == 1 ]]; then
    run mv -f "$stage/.computer-use.hash" "$hash_file"
  fi
  if [[ "$dry_run" == 0 ]]; then
    if [[ ! -e "$previous_app" ]]; then
      echo 'Krill Computer Use를 설치했습니다. 시스템 설정에서 필요한 권한을 부여하세요.'
    elif [[ "$permissions_may_reset" == 1 ]]; then
      echo 'Krill Computer Use가 변경되었습니다. 시스템 설정에서 필요한 권한을 다시 부여하세요.'
    fi
  fi
}

if [[ "$os" == Darwin && "$adhoc" == 0 && "$dry_run" == 0 ]]; then
  if ! security find-identity -v -p codesigning | grep -F -- "\"$identity\"" >/dev/null; then
    printf '코드 서명 인증서 %s을(를) 키체인에서 찾을 수 없습니다. docs/krill/install.md를 확인하세요.\n' "$identity" >&2
    exit 1
  fi
fi

run "${build[@]}"
stage="$install_dir/.install.DRY_RUN"
if [[ -n "$stage_to" ]]; then
  stage="$stage_to"
  if [[ "$dry_run" == 0 ]]; then
    mkdir -p "$stage"
    if [[ -n "$(ls -A "$stage")" ]]; then
      echo "스테이징 디렉터리가 비어 있지 않습니다. $stage" >&2
      exit 1
    fi
  fi
elif [[ "$dry_run" == 0 ]]; then
  mkdir -p "$install_dir"
  stage="$(mktemp -d "$install_dir/.install.XXXXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT
fi

for binary in "${binaries[@]}"; do
  if [[ "$dry_run" == 0 && -d "$install_dir/$binary" ]]; then
    echo "바이너리 설치 경로가 디렉터리입니다. $install_dir/$binary" >&2
    exit 1
  fi
  if [[ "$universal" == 1 ]]; then
    run lipo -create -output "$stage/$binary" \
      "$build_dir/${mac_targets[0]}/release/$binary" "$build_dir/${mac_targets[1]}/release/$binary"
  else
    run cp "$build_dir/release/$binary" "$stage/$binary"
  fi
  if [[ "$os" == Darwin ]]; then
    run codesign --force --sign "$identity" --identifier "dev.krill.$binary" "$stage/$binary"
  fi
done

if [[ "$os" == Darwin ]]; then
  install_computer_helper
fi

if [[ -n "$stage_to" ]]; then
  echo "서명한 파일을 ${stage}에 두었습니다."
  exit 0
fi

for binary in "${binaries[@]}"; do
  run mv -f "$stage/$binary" "$install_dir/$binary"
done

restarted=0
if [[ "$os" == Darwin ]]; then
  service="gui/$(id -u)/dev.krill.daemon"
  if [[ "$dry_run" == 1 ]] || launchctl print "$service" >/dev/null 2>&1; then
    run launchctl kickstart -k "$service"
    restarted=1
  fi
else
  if [[ "$dry_run" == 1 ]] ||
    [[ "$(systemctl --user show krill.service --property=LoadState --value 2>/dev/null)" == loaded ]]; then
    run systemctl --user restart krill
    restarted=1
  fi
fi

# A daemon started on demand has no service to restart, so hand it over to the new build
# while keeping its terminals. `daemon info` fails without starting one when none runs.
if [[ "$restarted" == 0 ]] && "$install_dir/krill" daemon info >/dev/null 2>&1; then
  run "$install_dir/krill" daemon restart
fi
