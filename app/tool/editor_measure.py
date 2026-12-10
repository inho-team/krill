#!/usr/bin/env python3
"""Measure editor footprint and frame times using an isolated macOS daemon."""

import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile
import time

from gen_fixture import generate, synthetic, write_lines
from measure import (
    PROTOCOL, ROOT, Rpc, footprint, stop, stop_shells, wait_for,
)

PROFILE = ROOT / "app/build/macos/Build/Products/Profile/Krill.app/Contents/MacOS/Krill"
PREFIX = "KRILL_EDITOR_MEASURE "


def seed(home, rpc, scenario):
    project = home.resolve() / "code"
    project.mkdir()
    source = project / "fixture.rs"
    lines = generate(50000 if scenario == "open50k" else 10000)
    write_lines(source, lines)
    for command in (
        ["git", "init", "-q"],
        ["git", "add", "fixture.rs"],
        ["git", "-c", "user.name=Measure", "-c", "user.email=measure@example.invalid",
         "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"],
    ):
        subprocess.run(command, cwd=project, check=True)
    rpc.call("repo.add", {"path": str(project)})
    if scenario in ("diff10k", "closed"):
        write_lines(source, synthetic(lines))
    terminal = rpc.call("run", {
        "argv": ["/bin/sh", "-i"], "cwd": str(project), "cols": 132, "rows": 43,
        "env": [["HOME", str(home)], ["ENV", "/dev/null"], ["TERM", "xterm-256color"]],
    })["id"]
    rpc.call("layout.set", {
        "expect_rev": 0,
        "spaces": [{
            "id": "editor-measure", "name": "Editor measurement", "path": str(project),
            "tabs": [{"id": "shell", "root": {"type": "pane", "term": terminal}}],
        }],
    })
    return source, terminal


def marker(log, key):
    for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
        if PREFIX not in line:
            continue
        try:
            payload = json.loads(line.split(PREFIX, 1)[1])
        except json.JSONDecodeError:
            continue
        if payload.get("phase") == key:
            return payload
    return None


def median_footprint(pid, settle):
    time.sleep(settle)
    samples = []
    for _ in range(3):
        samples.append(footprint(pid))
        time.sleep(.4)
    return statistics.median(samples)


def scenario(app, binary_dir, name):
    with tempfile.TemporaryDirectory(prefix="ked-", dir="/tmp") as directory:
        home = Path(directory)
        env = dict(os.environ, KRILL_HOME=directory, KRILL_SESSION="default",
                   KRILL_APP_DIR=str(home / "app"),
                   KRILL_DAEMON_EXE=str(binary_dir / "krill-daemon"))
        log = home / "app.log"
        app_process = None
        with (home / "daemon.log").open("w") as daemon_log:
            daemon = subprocess.Popen([binary_dir / "krill-daemon", "serve"],
                                      env=env, stdout=daemon_log, stderr=daemon_log)
            try:
                socket = home / "sessions/default/core.sock"
                wait_for("isolated socket", socket.exists, [("daemon", daemon)])
                with Rpc(socket) as rpc:
                    rpc.call("hello", {"protocol": PROTOCOL, "build_id": "editor-measure", "methods": []})
                    source, terminal = seed(home, rpc, name)
                    try:
                        mode = {"diff10k": "diff", "closed": "closed", "open50k": "file"}.get(name)
                        env["KRILL_MEASURE_OPEN"] = f"{mode}:{source}" if mode else ""
                        with log.open("w") as output:
                            app_process = subprocess.Popen([app], env=env, stdout=output, stderr=output)
                        processes = [("app", app_process), ("daemon", daemon)]
                        if mode:
                            phase = "frames" if name == "open50k" else name
                            try:
                                wait_for(phase, lambda: marker(log, phase), processes, timeout=40)
                            except RuntimeError as error:
                                raise RuntimeError(f"{error}\n{log.read_text()[-1600:]}") from error
                            if name == "open50k":
                                result = marker(log, "frames")
                                del result["phase"]
                                return result
                        else:
                            def attached():
                                return any(
                                    term["id"] == terminal and (term["cols"], term["rows"]) != (132, 43)
                                    for term in rpc.call("ls")["terms"]
                                )
                            wait_for("shell attachment", attached, processes)
                        return median_footprint(app_process.pid, 5 if name == "closed" else 1.5)
                    finally:
                        try:
                            stop(app_process)
                        finally:
                            stop_shells(rpc, daemon, home, [terminal])
            finally:
                stop(daemon)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--app", type=Path, default=PROFILE)
    cli.add_argument("--previous", type=Path, required=True,
                     help="profile executable built before the editor changes")
    cli.add_argument("--bin", type=Path, default=ROOT / "target/release")
    args = cli.parse_args()
    baseline = scenario(args.app, args.bin, "baseline")
    previous = scenario(args.previous, args.bin, "baseline")
    diff = scenario(args.app, args.bin, "diff10k")
    closed = scenario(args.app, args.bin, "closed")
    frames = scenario(args.app, args.bin, "open50k")
    passed = (
        abs(baseline - previous) <= 3 and diff - baseline <= 100 and closed - baseline <= 10
        and frames["editable"] and max(frames["build_p95_ms"], frames["raster_p95_ms"]) <= 8.33
    )
    print(json.dumps({
        "baseline_mib": baseline, "previous_baseline_mib": previous,
        "diff10k_mib": diff, "closed_mib": closed, "open50k": frames, "pass": passed,
    }))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
