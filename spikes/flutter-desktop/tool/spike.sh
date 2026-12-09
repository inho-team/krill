#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
spike_dir="$PWD"
repo_dir="$(cd ../.. && pwd -P)"
daemon_dir="$spike_dir/.build/daemon/release"
app_name=krill_flutter_spike

case "${1:-}" in
  build)
    mode="${2:-profile}"
    case "$mode" in profile|release) ;; *) echo 'build requires profile or release' >&2; exit 2 ;; esac
    flutter pub get
    flutter_rust_bridge_codegen generate
    cargo build --manifest-path "$repo_dir/Cargo.toml" --release --locked \
      --target-dir .build/daemon -p krill-daemon -p krill
    cargo build --manifest-path rust/Cargo.toml --release --locked --target-dir .build/bridge
    flutter build macos --"$mode"
    ;;
  run)
    renderer="${2:-B}"
    mode="${3:-profile}"
    case "$renderer" in A|B|empty) ;; *) echo 'run requires A, B or empty' >&2; exit 2 ;; esac
    case "$mode" in profile|release) ;; *) echo 'run requires profile or release' >&2; exit 2 ;; esac
    config=Profile
    [[ "$mode" == release ]] && config=Release
    executable="$spike_dir/build/macos/Build/Products/$config/$app_name.app/Contents/MacOS/$app_name"
    [[ -x "$executable" ]] || { echo "Build $mode first" >&2; exit 1; }
    if [[ "$renderer" == empty ]]; then exec "$executable" --renderer=empty; fi
    if [[ ! -s .build/manual-home ]]; then
      spike_home="$(mktemp -d /tmp/kfs.XXXXXXXX)"
      touch "$spike_home/.krill-flutter-spike"
      printf '%s\n' "$spike_home" > .build/manual-home
    fi
    read -r spike_home < .build/manual-home
    exec "$executable" --renderer="$renderer" --home="$spike_home" --daemon="$daemon_dir/krill-daemon"
    ;;
  stop)
    [[ -s .build/manual-home ]] || exit 0
    read -r spike_home < .build/manual-home
    python3 tool/measure.py --cleanup "$spike_home"
    rm .build/manual-home
    ;;
  *) echo 'usage: tool/spike.sh build [profile|release] | run [A|B|empty] [profile|release] | stop' >&2; exit 2 ;;
esac
