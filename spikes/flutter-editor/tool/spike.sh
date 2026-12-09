#!/usr/bin/env bash
# Build, run and measure the disposable re_editor spike (macOS only).
set -euo pipefail

cd "$(dirname "$0")/.."
app=build/macos/Build/Products
name=krill_editor_spike
fixture=.build/fixtures/gen10k.rs
rpc=../../crates/krill-daemon/tests/rpc.rs

case "${1:-}" in
  build)
    mode="${2:-profile}"
    case "$mode" in profile|release) ;; *) echo 'build requires profile or release' >&2; exit 2 ;; esac
    flutter pub get
    python3 tool/gen_fixture.py "$fixture"
    flutter build macos --"$mode"
    ;;
  run)
    scenario="${2:-ui}"
    case "$scenario" in empty|ui|ime) file=$rpc ;; open|diff) file=$fixture ;;
      *) echo 'run requires empty, open, diff, ui or ime' >&2; exit 2 ;; esac
    file="${3:-$file}"
    [[ -x "$app/Profile/$name.app/Contents/MacOS/$name" ]] || { echo 'Build profile first' >&2; exit 1; }
    # Starts in the foreground on purpose: this is the manual path.
    exec "$app/Profile/$name.app/Contents/MacOS/$name" --scenario="$scenario" --file="$PWD/$file"
    ;;
  measure)
    shift
    exec python3 tool/measure.py "$@"
    ;;
  test)
    exec flutter test
    ;;
  *) echo 'usage: tool/spike.sh build [profile|release] | run [empty|open|diff|ui|ime] [file] | measure [--only ...] | test' >&2; exit 2 ;;
esac
