#!/usr/bin/env bash
set -euo pipefail

app_dir="$(cd "$(dirname "$0")/.." && pwd)"
repo_dir="$(dirname "$app_dir")"

cd "$app_dir"
flutter pub get
tool/codegen.sh

cd "$repo_dir"
cargo build --locked -p krill-bridge --release
krill_target_dir="$(cargo metadata --locked --format-version 1 --no-deps | python3 -c 'import json, sys; print(json.load(sys.stdin)["target_directory"])')"
export KRILL_BRIDGE_DYLIB="$krill_target_dir/release/libkrill_bridge.dylib"
python3 -I "$app_dir/tool/check_macos_bridge.py" "$KRILL_BRIDGE_DYLIB"
bridge_arch="$(/usr/bin/lipo -archs "$KRILL_BRIDGE_DYLIB")"
mkdir -p "$app_dir/macos/Flutter/ephemeral"
printf 'ARCHS = %s\n' "$bridge_arch" > "$app_dir/macos/Flutter/ephemeral/KrillBridge.xcconfig"

cd "$app_dir"
flutter build macos --release --no-pub "$@"
/usr/bin/codesign --verify --deep --strict build/macos/Build/Products/Release/Krill.app
