#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
flutter_rust_bridge_codegen generate

# The workspace puts precisely scoped lint expectations on the generated module.
python3 - '../crates/krill-bridge/src/frb_generated.rs' <<'PY'
import re
import sys
from pathlib import Path

path = Path(sys.argv[1])
source = path.read_text()
source, removed = re.subn(r'^#!\[allow\(\n.*?^\)\]\n\n', '', source, count=1, flags=re.M | re.S)
if removed != 1:
    raise SystemExit('unexpected Flutter Rust Bridge lint header')
path.write_text(source)
PY
rustfmt --edition 2024 ../crates/krill-bridge/src/frb_generated.rs
