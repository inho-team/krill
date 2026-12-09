#!/usr/bin/env python3
"""Measure Krill's macOS desktop workload in an isolated session."""

import argparse
import base64
import ctypes
import json
import os
from pathlib import Path
import signal
import socket
import statistics
import struct
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / 'app/build/macos/Build/Products/Release/Krill.app/Contents/MacOS/Krill'
FRAME = struct.Struct('<IBI')
PROTOCOL = 2
SEED_SIZE = (132, 43)
READY = 'KRILL_MEASURE_READY'
DONE = 'KRILL_MEASURE_DONE'


class RUsageV0(ctypes.Structure):
    _fields_ = [('uuid', ctypes.c_ubyte * 16)] + [
        (name, ctypes.c_uint64) for name in (
            'user_time', 'system_time', 'pkg_idle_wkups', 'interrupt_wkups',
            'pageins', 'wired_size', 'resident_size', 'phys_footprint',
            'proc_start', 'proc_exit',
        )
    ]


class Rpc:
    def __init__(self, path):
        self._socket = socket.socket(socket.AF_UNIX)
        self._socket.settimeout(10)
        try:
            self._socket.connect(str(path))
            self._reader = self._socket.makefile('rb')
        except BaseException:
            self._socket.close()
            raise
        self._request = 0

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self._reader.close()
        self._socket.close()

    def call(self, method, params=None):
        self._request += 1
        message = json.dumps({
            'jsonrpc': '2.0', 'id': self._request, 'method': method,
            'params': {} if params is None else params,
        }).encode()
        self._socket.sendall(FRAME.pack(0, 0, len(message)) + message)
        header = self._reader.read(FRAME.size)
        if len(header) != FRAME.size:
            raise RuntimeError(f'daemon disconnected during {method}')
        channel, kind, length = FRAME.unpack(header)
        reply = json.loads(self._reader.read(length))
        if channel != 0 or kind != 0 or reply.get('id') != self._request:
            raise RuntimeError(f'unexpected response to {method}')
        if 'error' in reply:
            raise RuntimeError(f'{method}: {reply["error"]["message"]}')
        return reply['result']


def workload_tabs(terms):
    def pane(terminal):
        return {'type': 'pane', 'term': terminal}

    def split(direction, left, right):
        return {'type': 'split', 'dir': direction, 'ratio': .5, 'a': left, 'b': right}

    first, second, third, fourth, *remaining = terms
    root = split(
        'row',
        split('column', pane(first), pane(second)),
        split('column', pane(third), pane(fourth)),
    )
    return [
        {'id': f'tab-{index}', 'root': node}
        for index, node in enumerate([root, *map(pane, remaining)])
    ]


def wait_for(description, condition, processes=(), timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for label, process in processes:
            if process.poll() is not None:
                raise RuntimeError(f'{label} exited while waiting for {description}')
        if condition():
            return
        time.sleep(.1)
    raise RuntimeError(f'timed out waiting for {description}')


def terminal_line(rpc, terminal, text):
    return text in rpc.call('term.read', {'id': terminal})['lines']


def send(rpc, terminal, text):
    rpc.call('send', {
        'id': terminal, 'bytes_b64': base64.b64encode(text.encode()).decode(),
    })


def start_workload(rpc, home, terminals):
    for _ in range(10):
        response = rpc.call('run', {
            'argv': ['/bin/sh', '-c', f"stty -echo; printf '%s\\n' {READY}; exec /bin/sh -i"],
            'cwd': str(home), 'cols': SEED_SIZE[0], 'rows': SEED_SIZE[1],
            'env': [['TERM', 'xterm-256color'], ['HOME', str(home)], ['ENV', '/dev/null']],
        })
        terminals.append(response['id'])

    wait_for('all ten shells', lambda: all(terminal_line(rpc, i, READY) for i in terminals))
    rpc.call('layout.set', {
        'expect_rev': 0,
        'spaces': [{
            'id': 'measure', 'name': 'Measurement', 'path': str(home),
            'tabs': workload_tabs(terminals),
        }],
    })


def visible_panes_ready(rpc, terminals):
    sizes = {term['id']: (term['cols'], term['rows']) for term in rpc.call('ls')['terms']}
    return all(sizes.get(terminal, SEED_SIZE) != SEED_SIZE for terminal in terminals[:4])


def footprint(pid):
    lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
    lib.proc_pid_rusage.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    lib.proc_pid_rusage.restype = ctypes.c_int
    usage = RUsageV0()
    if lib.proc_pid_rusage(pid, 0, ctypes.byref(usage)) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))
    return usage.phys_footprint / 1024**2


def result(samples, memory):
    gui = statistics.median(samples)
    return {
        'gui_mib': gui,
        'daemon_mib': memory['core']['footprint_kib'] / 1024,
        'holders_mib': sum(holder['footprint_kib'] for holder in memory['holders']) / 1024,
        'pass': gui <= 350,
    }


def stop(process):
    if process is not None and process.poll() is None:
        process.terminate()
        process.wait(timeout=15)


def stop_shells(rpc, daemon, home, terminals):
    info = rpc.call('daemon.info')
    if info['pid'] != daemon.pid:
        raise RuntimeError('isolated daemon identity changed')
    running = {term['id'] for term in rpc.call('ls')['terms'] if term['state'] == 'running'}
    for terminal in set(terminals) & running:
        send(rpc, terminal, 'exit\r')

    wait_for('shells to exit', lambda: all(
        term['state'] == 'exited'
        for term in rpc.call('ls')['terms'] if term['id'] in terminals
    ))
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        holders = rpc.call('daemon.info')['holders']
        if not holders:
            return
        for holder in holders:
            pid = holder['pid']
            check = subprocess.run(
                ['/bin/ps', 'eww', '-p', str(pid), '-o', 'command='],
                capture_output=True, text=True, check=False,
            )
            if check.returncode == 0 and f'KRILL_HOME={home}' in check.stdout.split():
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
        time.sleep(.15)
    raise RuntimeError('isolated holders did not stop')


def measure(home, binary_dir, app_path):
    daemon_path = binary_dir / 'krill-daemon'
    env = dict(os.environ, KRILL_HOME=str(home), KRILL_SESSION='default',
               KRILL_DAEMON_EXE=str(daemon_path), KRILL_APP_DIR=str(home / 'app'))
    for key in ('KRILL_INPUT_CHECK_LOG', 'KRILL_INPUT_TERM'):
        env.pop(key, None)
    terminals = []
    app = None
    with (home / 'daemon.log').open('w') as log:
        daemon = subprocess.Popen([daemon_path, 'serve'], env=env, stdout=log, stderr=log)
        try:
            path = home / 'sessions/default/core.sock'
            wait_for('isolated socket', path.exists, (('daemon', daemon),))
            with Rpc(path) as rpc:
                rpc.call('hello', {'protocol': PROTOCOL, 'build_id': 'desktop-measure', 'methods': []})
                try:
                    start_workload(rpc, home, terminals)
                    app = subprocess.Popen([app_path], env=env, stdout=sys.stderr)
                    processes = (('app', app), ('daemon', daemon))
                    wait_for('four desktop attachments', lambda: visible_panes_ready(rpc, terminals),
                             processes)
                    for terminal in terminals:
                        send(rpc, terminal, f"seq 1 20000; printf '%s\\n' {DONE}\r")
                    wait_for('all ten output markers',
                             lambda: all(terminal_line(rpc, i, DONE) for i in terminals), processes)
                    time.sleep(5)
                    samples = []
                    for _ in range(3):
                        samples.append(footprint(app.pid))
                        time.sleep(.4)
                    doctor = subprocess.run(
                        [binary_dir / 'krill', '--json', 'doctor', '--memory'],
                        env=env, capture_output=True, text=True, check=True, timeout=30,
                    )
                    return result(samples, json.loads(doctor.stdout)['result'])
                finally:
                    try:
                        stop(app)
                    finally:
                        stop_shells(rpc, daemon, home, terminals)
        finally:
            stop(daemon)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    target_dir = Path(os.environ.get('CARGO_TARGET_DIR', ROOT / 'target'))
    parser.add_argument('--bin', type=Path, default=target_dir / 'release',
                        help='directory containing the release krill and krill-daemon binaries')
    parser.add_argument('--app', type=Path, default=APP, help='Krill executable inside its app bundle')
    args = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('macOS is required')
    binary_dir = args.bin.resolve()
    app_path = args.app.resolve()
    for executable in (binary_dir / 'krill', binary_dir / 'krill-daemon', app_path):
        if not executable.is_file() or not os.access(executable, os.X_OK):
            parser.error(f'build is missing the executable {executable.name}')
    with tempfile.TemporaryDirectory(prefix='krill-gui-measure-', dir='/tmp') as directory:
        summary = measure(Path(directory), binary_dir, app_path)
    print(json.dumps(summary))
    return 0 if summary['pass'] else 1


if __name__ == '__main__':
    sys.exit(main())
