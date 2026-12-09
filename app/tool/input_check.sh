#!/usr/bin/env bash
set -euo pipefail

app_dir="$(cd "$(dirname "$0")/.." && pwd)"
repo_dir="$(dirname "$app_dir")"

cd "$repo_dir"
cargo build --locked -p krill -p krill-daemon
krill_target_dir="$(cargo metadata --locked --format-version 1 --no-deps | python3 -c 'import json, sys; print(json.load(sys.stdin)["target_directory"])')"
"$app_dir/tool/build.sh" --target tool/input_fixture.dart

if [[ "${1:-}" != --manual ]]; then
  xcrun swiftc "$app_dir/tool/input.swift" -o "$krill_target_dir/krill-input"
fi
exec python3 "$app_dir/tool/input_check.py" --bin "$krill_target_dir/debug" --input-tool "$krill_target_dir/krill-input" "$@"
