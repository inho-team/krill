#!/usr/bin/env python3
"""Enforce comment rules that clippy cannot express, on Rust files under crates/.

Fails when a comment:
- contains Hangul (code comments and doc comments are English; Korean belongs in docs/
  and in user-facing string literals),
- is a TODO/FIXME/XXX/HACK marker without an issue reference such as TODO(#12),
- looks like commented-out code.

String literals are ignored, so Korean UI text in code is fine.
Run from anywhere inside the repository: python3 -I scripts/check-comments.py
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

HANGUL = re.compile(r"[ᄀ-ᇿ㄰-㆏가-힯]")
MARKER = re.compile(r"\b(TODO|FIXME|XXX|HACK)\b(?!\(#\d+\))")
CODE_LIKE = re.compile(
    r"^\s*(let|fn|use|pub|impl|struct|enum|match|if|else|for|while|loop|return|mod)\b.*[;{}]\s*$"
)


def comments(source: str):
    """Yield (line_number, comment_text, is_doc) for // and /* */ comments outside strings."""
    i, line, n = 0, 1, len(source)
    while i < n:
        c = source[i]
        if c == "\n":
            line += 1
            i += 1
        elif source.startswith("//", i):
            end = source.find("\n", i)
            end = n if end == -1 else end
            text = source[i + 2 : end]
            is_doc = text.startswith(("/", "!")) and not text.startswith("//")
            yield line, text.lstrip("/!"), is_doc
            i = end
        elif source.startswith("/*", i):
            end = source.find("*/", i + 2)
            end = n if end == -1 else end + 2
            body = source[i + 2 : end - 2]
            for offset, text in enumerate(body.split("\n")):
                yield line + offset, text.lstrip("*! "), body.startswith(("*", "!"))
            line += body.count("\n")
            i = end
        elif c == '"' or (c == "r" and re.match(r'r#*"', source[i:])):
            i, line = skip_string(source, i, line)
        elif c == "'" and re.match(r"'(\\.|[^\\'])'", source[i:]):
            i += len(re.match(r"'(\\.|[^\\'])'", source[i:]).group(0))
        else:
            i += 1


def skip_string(source: str, i: int, line: int) -> tuple[int, int]:
    raw = re.match(r'r(#*)"', source[i:])
    if raw:
        closing = '"' + raw.group(1)
        end = source.find(closing, i + len(raw.group(0)))
        end = len(source) if end == -1 else end + len(closing)
    else:
        end = i + 1
        while end < len(source) and source[end] != '"':
            end += 2 if source[end] == "\\" else 1
        end += 1
    return end, line + source.count("\n", i, end)


def check_file(path: Path) -> list[str]:
    errors = []
    rel = path.relative_to(ROOT)
    for line, text, is_doc in comments(path.read_text(encoding="utf-8")):
        if HANGUL.search(text):
            errors.append(f"{rel}:{line}: comments must be in English")
        if MARKER.search(text):
            errors.append(f"{rel}:{line}: TODO/FIXME needs an issue reference, e.g. TODO(#12)")
        if not is_doc and CODE_LIKE.match(text):
            errors.append(f"{rel}:{line}: looks like commented-out code; delete it")
    return errors


def main() -> int:
    files = sorted((ROOT / "crates").rglob("*.rs")) if (ROOT / "crates").is_dir() else []
    errors = [err for f in files for err in check_file(f)]
    for err in errors:
        print(f"check-comments: {err}", file=sys.stderr)
    if errors:
        return 1
    print(f"check-comments: OK ({len(files)} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
