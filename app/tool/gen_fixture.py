#!/usr/bin/env python3
"""Generate repeatable Rust source for editor measurements."""

from pathlib import Path
import random
import sys


def generate(line_count):
    generator = random.Random(48271)
    return [
        f"pub fn item_{number}(input: u32) -> u32 {{ input ^ {generator.randrange(1 << 24)} }}"
        for number in range(line_count)
    ]


def synthetic(lines):
    for index, line in enumerate(lines):
        if index % 170 != 0:
            yield line if index % 50 else f"{line} // updated"
        if index % 120 == 0:
            for extra in range(3):
                yield f"pub const INSERT_{index}_{extra}: usize = {index + extra};"


def write_lines(path, lines):
    Path(path).write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    write_lines(sys.argv[2], generate(int(sys.argv[1])))
