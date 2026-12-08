#!/usr/bin/env bash
# Run every Rust quality gate. CI runs this; run it locally before committing Rust code.
set -euo pipefail

cd "$(dirname "$0")/.."

python3 -I scripts/check-architecture.py
python3 -I scripts/check-comments.py

if ! compgen -G "crates/*/Cargo.toml" > /dev/null; then
  echo "check-rust: no crates under crates/ yet, skipping cargo checks"
  exit 0
fi

cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --all-features --locked
cargo test --workspace --all-features --locked
echo "check-rust: OK"
