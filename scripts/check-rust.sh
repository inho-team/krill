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
# gpui turns on serde_json's preserve_order. Testing krill-desktop apart keeps the
# daemon and CLI tests on the feature set their release builds (-p krill -p krill-daemon) use.
cargo test --workspace --exclude krill-desktop --all-features --locked --no-fail-fast
# The desktop daemon tests spawn the krill-daemon binary, so it has to exist first.
cargo build -p krill-daemon --locked
cargo test -p krill-desktop --all-features --locked --no-fail-fast

# CI runs cargo-deny in its own Linux job (the action is Linux-only), so it may be absent here.
if [[ "${SKIP_CARGO_DENY:-}" == "1" ]]; then
  echo "check-rust: SKIP_CARGO_DENY=1, skipping cargo deny"
elif command -v cargo-deny > /dev/null; then
  cargo deny --all-features check
else
  echo "check-rust: cargo-deny is not installed; install it or set SKIP_CARGO_DENY=1" >&2
  exit 1
fi
echo "check-rust: OK"
