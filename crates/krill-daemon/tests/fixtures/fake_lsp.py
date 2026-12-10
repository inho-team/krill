#!/usr/bin/env python3
"""A deterministic stdio LSP fixture used by the daemon tests."""

import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.parse

modes = set(os.environ.get("FAKE_LSP_MODE", "").split(","))
log_path = os.environ.get("FAKE_LSP_LOG")
if len(sys.argv) == 3:
    modes = set(sys.argv[1].split(","))
    log_path = sys.argv[2]
lock = threading.Lock()
pending_edits = {}
next_edit = 0


def log(message):
    if log_path:
        with open(log_path, "a", encoding="utf-8") as output:
            output.write(json.dumps(message) + "\n")


def send(message):
    body = json.dumps({"jsonrpc": "2.0", **message}).encode()
    with lock:
        try:
            sys.stdout.buffer.write(f"Content-Length: {len(body)}\r\n\r\n".encode() + body)
            sys.stdout.buffer.flush()
        except BrokenPipeError:
            pass


def receive():
    size = None
    for line in sys.stdin.buffer:
        if line == b"\r\n":
            break
        name, _, value = line.partition(b":")
        if name.lower() == b"content-length":
            size = int(value)
    if size is None:
        return None
    body = sys.stdin.buffer.read(size)
    return json.loads(body) if len(body) == size else None


def handle_request(message, method, params):
    global next_edit
    request_id = message["id"]
    if method == "initialize":
        if "no_init" not in modes:
            send({"id": request_id, "result": {"capabilities": {
                "textDocumentSync": 1 if "full_sync" in modes else 2,
                "hoverProvider": True,
            }}})
    elif method == "shutdown":
        send({"id": request_id, "result": None})
    elif method == "test/large":
        send({"id": request_id, "result": "x" * (2 << 20)})
    elif method == "test/oversized":
        send_oversized(request_id)
    elif method == "test/serverCancelled":
        send({"id": request_id, "error": {"code": -32800, "message": "cancelled"}})
    elif method == "workspace/executeCommand" and "apply_edit" in modes:
        next_edit += 1
        token = f"apply-{next_edit}"
        pending_edits[token] = request_id
        if "defer_edit" not in modes:
            send_apply_edit(token)
    elif method == "test/flushApplyEdit":
        for token in pending_edits:
            send_apply_edit(token)
        send({"id": request_id, "result": None})
    elif method == "test/pauseReads":
        time.sleep(params["ms"] / 1000)
        send({"id": request_id, "result": None})
    elif method == "test/slow" and "slow" in modes:
        def slow():
            time.sleep(params.get("ms", 100) / 1000)
            send({"id": request_id, "result": {"echo": method, "params": params}})
            log({"slow_reply": request_id})

        threading.Thread(target=slow, daemon=True).start()
    else:
        send({"id": request_id, "result": {"echo": method, "params": params}})


def send_oversized(request_id):
    prefix = b'{"jsonrpc":"2.0","result":"'
    suffix = f'","id":{request_id}}}'.encode()
    chunk = b"x" * (1 << 20)
    length = 64 * len(chunk) + len(prefix) + len(suffix)
    with lock:
        sys.stdout.buffer.write(f"Content-Length: {length}\r\n\r\n".encode() + prefix)
        for _ in range(64):
            sys.stdout.buffer.write(chunk)
        sys.stdout.buffer.write(suffix)
        sys.stdout.buffer.flush()


def send_apply_edit(token):
    send({"id": token, "method": "workspace/applyEdit", "params": {"edit": {"changes": {}}}})


def initialized():
    if "crash_after_init" in modes:
        raise SystemExit(3)
    if "ask_config" in modes:
        send({"id": "config", "method": "workspace/configuration",
              "params": {"items": [{"section": "fake.answer"}]}})
    if "progress" in modes:
        send({"id": "progress", "method": "window/workDoneProgress/create", "params": {"token": "p"}})
        send({"method": "$/progress", "params": {"token": "p",
              "value": {"kind": "begin", "title": "working"}}})
    if "unknown_request" in modes:
        send({"id": "unknown", "method": "custom/ask", "params": {}})
    if "unprompted_edit" in modes:
        send({"id": "spontaneous", "method": "workspace/applyEdit", "params": {"edit": {}}})


def diagnostics(params):
    uri = params["textDocument"]["uri"]
    prefix = "file://"
    path = urllib.parse.unquote(uri.removeprefix(prefix))
    transformed = "".join(
        "".join(f"%{byte:02x}" for byte in char.encode())
        if ord(char) > 127 or char in " :" else char
        for char in path
    )
    send({"method": "textDocument/publishDiagnostics", "params": {
        "uri": prefix + transformed,
        "diagnostics": [{"message": "fixture",
                         "range": {"start": {"line": 0, "character": 0},
                                   "end": {"line": 0, "character": 1}}}],
    }})


def handle(message):
    method = message.get("method")
    params = message.get("params") or {}
    if method == "exit":
        return False
    if "id" in message and method:
        handle_request(message, method, params)
    elif method == "initialized":
        initialized()
    elif method == "textDocument/didOpen" and "diag" in modes:
        diagnostics(params)
    elif "id" in message and message["id"] in pending_edits:
        request_id = pending_edits.pop(message["id"])
        result = message.get("result", message.get("error"))
        send({"id": request_id, "result": result})
    return True


def terminate(_signal, _frame):
    raise SystemExit(0)


def main():
    signal.signal(signal.SIGTERM, terminate)
    child = None
    if "stubborn_child" in modes:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        child = subprocess.Popen(["sleep", "600"], stdin=subprocess.DEVNULL)
        signal.signal(signal.SIGTERM, terminate)
    elif "child" in modes:
        child = subprocess.Popen(["sleep", "600"], stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        meta = {"pid": os.getpid(), "child": child.pid if child else None}
        if "env" in modes:
            meta["env"] = dict(os.environ)
        log(meta)
        if "stderr" in modes:
            for _ in range(768):
                sys.stderr.buffer.write(b"x" * 4096)
            sys.stderr.buffer.flush()
            log({"stderr": "done"})
        while (message := receive()) is not None:
            log(message)
            if not handle(message):
                break
    finally:
        if child and "stubborn_child" not in modes:
            child.terminate()
            child.wait()


if __name__ == "__main__":
    main()
