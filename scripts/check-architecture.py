#!/usr/bin/env python3
"""Enforce workspace crate layering and shared-lint opt-in.

Reads architecture.toml and `cargo metadata`, then fails when:
- a workspace crate is not assigned to a layer,
- a crate is assigned to an unknown layer,
- a crate depends on a workspace crate whose layer its own layer may not use,
- a crate does not opt in to the workspace lints (`[lints] workspace = true`).

Run from anywhere inside the repository: python3 -I scripts/check-architecture.py
"""

import json
import subprocess
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_rules() -> tuple[dict[str, set[str]], dict[str, str]]:
    with open(ROOT / "architecture.toml", "rb") as f:
        rules = tomllib.load(f)
    layers = {name: set(spec.get("may_use", [])) for name, spec in rules["layers"].items()}
    return layers, dict(rules.get("crates", {}))


def workspace_has_crates() -> bool:
    return any((ROOT / "crates").glob("*/Cargo.toml"))


def cargo_metadata() -> dict:
    out = subprocess.run(
        ["cargo", "metadata", "--format-version", "1", "--no-deps"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(out.stdout)


def uses_workspace_lints(manifest: Path) -> bool:
    with open(manifest, "rb") as f:
        data = tomllib.load(f)
    return data.get("lints", {}).get("workspace") is True


def check() -> list[str]:
    layers, crates = load_rules()
    errors = [
        f"architecture.toml: layer '{layer}' may_use unknown layer '{used}'"
        for layer, uses in layers.items()
        for used in uses
        if used not in layers
    ]

    if not workspace_has_crates():
        print("check-architecture: no crates under crates/ yet, nothing to check")
        return errors

    packages = cargo_metadata()["packages"]
    members = {p["name"] for p in packages}

    for name in sorted(set(crates) - members):
        errors.append(f"architecture.toml lists '{name}', which is not a workspace crate")

    for pkg in sorted(packages, key=lambda p: p["name"]):
        name = pkg["name"]
        layer = crates.get(name)
        if layer is None:
            errors.append(f"{name}: not assigned to a layer in architecture.toml [crates]")
            continue
        if layer not in layers:
            errors.append(f"{name}: unknown layer '{layer}'")
            continue
        if not uses_workspace_lints(Path(pkg["manifest_path"])):
            errors.append(f"{name}: Cargo.toml must contain [lints] workspace = true")
        for dep in pkg["dependencies"]:
            if dep["name"] not in members or dep.get("kind") == "dev":
                continue
            dep_layer = crates.get(dep["name"])
            if dep_layer is None or dep_layer in layers[layer]:
                continue
            errors.append(
                f"{name} ({layer}) must not depend on {dep['name']} ({dep_layer}); "
                f"{layer} may use: {sorted(layers[layer]) or 'nothing'}"
            )
    return errors


def main() -> int:
    errors = check()
    for err in errors:
        print(f"check-architecture: {err}", file=sys.stderr)
    if errors:
        return 1
    print("check-architecture: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
