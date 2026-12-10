#!/usr/bin/env python3
"""Check the Mach-O symbol table alignment in every slice of a macOS bridge."""

import argparse
from pathlib import Path
import subprocess
import sys


OFFSETS = {
    "LC_SYMTAB": ("symoff", "stroff"),
    "LC_DYSYMTAB": (
        "tocoff", "modtaboff", "extrefsymoff", "indirectsymoff", "extreloff", "locreloff"
    ),
}


def check_slice(path, arch):
    load_commands = subprocess.check_output(
        ["/usr/bin/otool", "-arch", arch, "-l", path], text=True
    )
    command = ""
    offsets = {}
    for line in load_commands.splitlines():
        fields = line.split()
        if len(fields) != 2:
            continue
        key, value = fields
        if key == "cmd":
            command = value
        if key in OFFSETS.get(command, ()):
            offsets[command, key] = int(value)

    problems = []
    for command, keys in OFFSETS.items():
        for key in keys:
            offset = offsets.get((command, key))
            if offset is None:
                problems.append(f"missing {command}.{key}")
            elif offset % 8 != 0:
                problems.append(f"{command}.{key}={offset} ({offset:#x}) is not 8-byte aligned")
    if problems:
        raise ValueError(f"{arch}: " + "; ".join(problems))

    stroff = offsets["LC_SYMTAB", "stroff"]
    indirectsymoff = offsets["LC_DYSYMTAB", "indirectsymoff"]
    print(f"{path.name} ({arch}): LINKEDIT aligned (stroff={stroff}, indirectsymoff={indirectsymoff})")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dylib", type=Path)
    path = parser.parse_args().dylib.resolve()
    try:
        arches = subprocess.check_output(["/usr/bin/lipo", "-archs", path], text=True).split()
        if not arches:
            raise ValueError("no Mach-O slices")
        for arch in arches:
            check_slice(path, arch)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"{path}: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
