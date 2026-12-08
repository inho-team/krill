#!/usr/bin/env bash
# Build and install the local CLI and daemon, then restart a registered service.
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
