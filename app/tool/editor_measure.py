#!/usr/bin/env python3
"""Measure editor footprint and frame times using an isolated macOS daemon."""

import argparse
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import tempfile
import time
from urllib.parse import urlencode, urlsplit

from gen_fixture import generate, synthetic, write_lines
from measure import (
    PROTOCOL, ROOT, Rpc, footprint, stop, stop_shells, wait_for,
)

PROFILE = ROOT / "app/build/macos/Build/Products/Profile/Krill.app/Contents/MacOS/Krill"
PREFIX = "KRILL_EDITOR_MEASURE "
STARTUP_EDITOR_CLASSES = (
    "EditorTabs", "DocRegistry", "MachineEditorRpc", "EditorDocument", "EditorTab", "SpanCache",
)
VM_SERVICE_URL = re.compile(
    r"Dart VM service is listening on (http://(?:127\.0\.0\.1|\[::1\]):\d+/\S*)"
)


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


def count_editor_objects(profiles):
    counts = dict.fromkeys(STARTUP_EDITOR_CLASSES, 0)
    for profile in profiles:
        for member in profile["members"]:
            name = member["class"]["name"]
            if name in counts:
                counts[name] += member["instancesCurrent"]
    return counts


def vm_service_get(uri, method, **params):
    connection = HTTPConnection(uri.hostname, uri.port, timeout=10)
    try:
        path = f"{uri.path.rstrip('/')}/{method}"
        if params:
            path += "?" + urlencode(params)
        connection.request("GET", path)
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Dart VM service {method} returned HTTP {response.status}")
        message = json.load(response)
        if "result" not in message:
            raise RuntimeError(f"Dart VM service {method} failed")
        return message["result"]
    finally:
        connection.close()


def startup_editor_objects(log):
    match = VM_SERVICE_URL.search(log.read_text(encoding="utf-8", errors="replace"))
    if match is None:
        raise RuntimeError("Dart VM service address missing from current Profile app log")
    uri = urlsplit(match[1])
    isolates = vm_service_get(uri, "getVM")["isolates"]
    if not isolates:
        raise RuntimeError("Current Profile app has no Dart isolates to inspect")
    return count_editor_objects(
        vm_service_get(uri, "getAllocationProfile", isolateId=isolate["id"], gc="true")
        for isolate in isolates
    )


def scenario(app, binary_dir, name, *, inspect_heap=False):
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
                                # Allow two app readiness waits, idle settling, and launch.
                                wait_for(phase, lambda: marker(log, phase), processes, timeout=60)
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
                        # The diff marker already waits for idle rendering.
                        settle = {"closed": 5, "diff10k": 0}.get(name, 1.5)
                        memory = median_footprint(app_process.pid, settle)
                        # A forced GC would change the footprint samples.
                        return (memory, startup_editor_objects(log)) if inspect_heap else memory
                    finally:
                        try:
                            stop(app_process)
                        finally:
                            stop_shells(rpc, daemon, home, [terminal])
            finally:
                stop(daemon)


def measure_baseline_pair(app, previous, binary_dir, previous_first):
    order = ("previous", "current") if previous_first else ("current", "previous")
    for key in order:
        if key == "previous":
            previous_mib = scenario(previous, binary_dir, "baseline")
        else:
            current_mib, objects = scenario(app, binary_dir, "baseline", inspect_heap=True)
    return {"order": order, "previous_baseline_mib": previous_mib,
            "baseline_mib": current_mib, "delta_mib": current_mib - previous_mib,
            "startup_editor_objects": objects}


def measure_run(app, binary_dir):
    return {
        "diff10k_mib": scenario(app, binary_dir, "diff10k"),
        "closed_mib": scenario(app, binary_dir, "closed"),
        "open50k": scenario(app, binary_dir, "open50k"),
    }


def summarize(baseline_pairs, runs, startup_objects):
    median = {
        key: statistics.median(pair[key] for pair in baseline_pairs)
        for key in ("baseline_mib", "previous_baseline_mib")
    }
    median["baseline_delta_mib"] = statistics.median(pair["delta_mib"] for pair in baseline_pairs)
    for key in ("diff10k_mib", "closed_mib"):
        median[key] = statistics.median(run[key] for run in runs)
    frame_times = ("first_frame_ms", "build_p95_ms", "raster_p95_ms")
    frames = {
        key: statistics.median(run["open50k"][key] for run in runs)
        for key in frame_times
    }
    frames["editable"] = statistics.median(run["open50k"]["editable"] for run in runs) == 1
    median["open50k"] = frames
    baseline = median["baseline_mib"]
    passed = (
        abs(median["baseline_delta_mib"]) <= 5
        and all(startup_objects[name] == 0 for name in STARTUP_EDITOR_CLASSES)
        and median["diff10k_mib"] - baseline <= 100
        and median["closed_mib"] - baseline <= 10
        and frames["editable"] and max(frames["build_p95_ms"], frames["raster_p95_ms"]) <= 8.33
    )
    return {"baseline_pairs": baseline_pairs, "runs": runs, "median": median,
            "startup_editor_objects": startup_objects, "pass": passed}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--app", type=Path, default=PROFILE)
    cli.add_argument("--previous", type=Path, required=True,
                     help="profile executable built before the editor changes")
    cli.add_argument("--bin", type=Path, default=ROOT / "target/release")
    cli.add_argument("--baseline-pairs", type=int, default=6,
                     help="number of paired baseline runs (default: 6)")
    cli.add_argument("--runs", type=int, default=3,
                     help="number of diff10k, closed, and open50k runs (default: 3)")
    args = cli.parse_args()
    if args.baseline_pairs < 1:
        cli.error("--baseline-pairs must be a positive integer")
    if args.runs < 1:
        cli.error("--runs must be a positive integer")
    baseline_pairs = [
        measure_baseline_pair(args.app, args.previous, args.bin, previous_first=i % 2 == 0)
        for i in range(args.baseline_pairs)
    ]
    runs = [measure_run(args.app, args.bin) for _ in range(args.runs)]
    startup_objects = {
        name: max(pair["startup_editor_objects"][name] for pair in baseline_pairs)
        for name in STARTUP_EDITOR_CLASSES
    }
    result = summarize(baseline_pairs, runs, startup_objects)
    print(json.dumps(result))
    return 0 if result["pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
