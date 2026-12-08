#!/usr/bin/env bash
# Measure a release daemon in an isolated session without installing it.
set -euo pipefail

cd "$(dirname "$0")/.."

build_dir="${CARGO_TARGET_DIR:-target}"
cargo build --release --locked --target-dir "$build_dir" -p krill-daemon --quiet
exec "$build_dir/release/krill-daemon" measure "$@"
