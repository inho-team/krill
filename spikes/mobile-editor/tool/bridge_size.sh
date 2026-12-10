#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  printf '사용법: %s <before-commit> <after-commit>\n' "$0" >&2
  exit 2
fi
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
mkdir -p "$root/spikes/mobile-editor/build"
scratch=$(mktemp -d "$root/spikes/mobile-editor/build/bridge-size.XXXXXX")
checkout="$scratch/checkout"
cleanup() {
  if [[ -e "$checkout/.git" ]]; then
    git -C "$root" worktree remove --force "$checkout"
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

export CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-4}
for side in before after; do
  commit=$1
  shift
  git -C "$root" worktree add --detach "$checkout" "$commit" >&2
  (
    cd "$checkout/app"
    flutter pub get >&2
    flutter gen-l10n >&2
    flutter build apk --release --split-per-abi >&2
    flutter build ios --release --no-codesign >&2
    python3 -c '
import json
import pathlib
import subprocess
import zipfile

apk = pathlib.Path("build/app/outputs/flutter-apk/app-arm64-v8a-release.apk")
app = pathlib.Path("build/ios/iphoneos/Runner.app")
with zipfile.ZipFile(apk) as archive:
    bridge = archive.getinfo("lib/arm64-v8a/libkrill_bridge.so")
    print(json.dumps({
        "android": {"apk_bytes": apk.stat().st_size, "so_bytes": bridge.file_size},
        "ios": {
            "app_kbytes": int(subprocess.check_output(["du", "-sk", app]).split()[0]),
            "exe_bytes": (app / "Runner").stat().st_size,
        },
    }))
' | tee "$scratch/$side.json"
  )
  git -C "$root" worktree remove --force "$checkout"
done

python3 -c '
import json
import pathlib
import sys

before, after = [json.loads(pathlib.Path(path).read_text()) for path in sys.argv[1:]]
print(json.dumps({
    platform: {key: value - before[platform][key] for key, value in sizes.items()}
    for platform, sizes in after.items()
}))
' "$scratch/before.json" "$scratch/after.json"
