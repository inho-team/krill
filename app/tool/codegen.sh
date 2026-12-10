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
source, marked = re.subn(
    r'^fn pde_ffi_dispatcher_primary_impl\(',
    '#[expect(clippy::too_many_lines, reason = "generated dispatch table has one arm per async API")]\n'
    'fn pde_ffi_dispatcher_primary_impl(',
    source,
    count=1,
    flags=re.M,
)
if marked != 1:
    raise SystemExit('missing Flutter Rust Bridge primary dispatcher')
path.write_text(source)
PY
rustfmt --edition 2024 ../crates/krill-bridge/src/frb_generated.rs

# Freezed completes the Dart union classes emitted by Flutter Rust Bridge.
dart run build_runner build

# Drop indentation on the empty lines emitted in the generated union classes.
python3 - <<'PY'
import re
from pathlib import Path

for path in Path('lib/src/rust').rglob('*.freezed.dart'):
    source = path.read_text()
    normalized = re.sub(r'(?m)^[ \t]+$', '', source)
    if normalized != source:
        path.write_text(normalized)
PY
