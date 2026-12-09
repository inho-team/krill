#!/usr/bin/env python3
"""Run the disposable editor spike in the background and report its numbers.

The app is started with `open -g` so it never takes focus, and it is driven
through a command file. No keyboard or mouse events leave the app.
"""

import argparse
import ctypes
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
BUILD = ROOT / '.build'
SHOTS = ROOT / 'screenshots'
APP = 'krill_editor_spike'
GEN10K = BUILD / 'fixtures/gen10k.rs'
RPC = REPO / 'crates/krill-daemon/tests/rpc.rs'
LIB = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
LIB.proc_pid_rusage.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]


class RUsageV0(ctypes.Structure):
    _fields_ = [('uuid', ctypes.c_ubyte * 16)] + [
        (name, ctypes.c_uint64) for name in (
            'user_time', 'system_time', 'pkg_idle_wkups', 'interrupt_wkups', 'pageins',
            'wired_size', 'resident_size', 'phys_footprint', 'proc_start', 'proc_exit',
        )
    ]


def footprint(pid):
    usage = RUsageV0()
    if LIB.proc_pid_rusage(pid, 0, ctypes.byref(usage)) != 0:
        raise ProcessLookupError(pid)
    return usage.phys_footprint / (1024 ** 2)


def median_sample(pid):
    samples = []
    for _ in range(3):
        samples.append(footprint(pid))
        time.sleep(0.4)
    return round(sorted(samples)[1], 1)


class App:
    def __init__(self, scenario, file=None, mode='profile'):
        BUILD.mkdir(exist_ok=True)
        self.info = Path(tempfile.mkdtemp(prefix=f'{scenario}-', dir=BUILD))
        config = {'profile': 'Profile', 'release': 'Release'}[mode]
        bundle = ROOT / f'build/macos/Build/Products/{config}/{APP}.app'
        args = [f'--scenario={scenario}', f'--automation={self.info}']
        if file:
            args.append(f'--file={file}')
        # -g: do not bring the app to the foreground; -n: always a new instance.
        subprocess.run(['open', '-g', '-n', str(bundle), '--args', *args], check=True)
        self.records = []
        self.pid = self.wait('window', timeout=30)['pid']

    def __enter__(self):
        return self

    def __exit__(self, *_):
        try:
            self.command('close')
        except RuntimeError:
            pass
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and alive(self.pid):
            time.sleep(0.1)
        if alive(self.pid):
            os.kill(self.pid, signal.SIGTERM)

    def refresh(self):
        path = self.info / 'events.jsonl'
        if path.exists():
            lines = path.read_text().split('\n')[:-1]
            self.records.extend(json.loads(line) for line in lines[len(self.records):])
        return self.records

    def wait(self, event, *, since=0, timeout=60):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for record in self.refresh()[since:]:
                if record['event'] == 'commandError':
                    raise RuntimeError(record['message'] + '\n' + record.get('stack', ''))
                if record['event'] == event:
                    return record
            time.sleep(0.05)
        raise TimeoutError(f'waiting for {event}; inspect {self.info}/events.jsonl')

    def command(self, name, timeout=60, **args):
        count = len(self.refresh())
        path = self.info / 'command.json'
        deadline = time.monotonic() + 6
        while path.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        if path.exists():
            raise RuntimeError(f'app did not take the previous command before {name}')
        tmp = self.info / 'command.tmp'
        tmp.write_text(json.dumps({'name': name, **args}))
        tmp.replace(path)
        if name == 'close':
            return None
        return self.wait(name, since=count, timeout=timeout)

    def capture(self, name, ratio=1):
        return self.command('capture', file=str(SHOTS / name), ratio=ratio)


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def perf(file, label):
    with App('open', file) as app:
        opened = app.wait('opened')
        time.sleep(1.5)
        memory = median_sample(app.pid)
        scroll = app.command('scroll')
        typing = app.command('type', timeout=180)
        cost = app.command('highlightCost', timeout=120)
        return {'label': label, 'opened': opened, 'memory_after_open': memory,
                'scroll': scroll, 'type': typing, 'highlight': cost}


def memory(scenario, file=None):
    with App(scenario, file) as app:
        if scenario != 'empty':
            app.wait('opened')
        else:
            time.sleep(1.0)
        time.sleep(1.5)
        return median_sample(app.pid)


def diff(file):
    with App('diff', file) as app:
        opened = app.wait('opened')
        time.sleep(1.5)
        mem = median_sample(app.pid)
        sync = app.command('sync')
        app.capture('diff-side-by-side.png')
        scroll = app.command('scroll')
        return {'opened': opened, 'memory': mem, 'sync': sync, 'scroll': scroll}


def ui():
    out = {}
    with App('ui', RPC) as app:
        app.wait('opened')
        time.sleep(0.5)
        app.capture('ui-diagnostics-gutter.png')
        out['gutter_tap'] = app.command('gutterTap')
        out['hover'] = app.command('hover')
        app.capture('ui-hover.png')
    with App('ui', RPC) as app:
        app.wait('opened')
        out['complete_right'] = app.command('complete', where='right')
        app.capture('ui-complete-right.png')
    with App('ui', RPC) as app:
        app.wait('opened')
        out['complete_bottom'] = app.command('complete', where='bottom')
        app.capture('ui-complete-bottom.png')
    return out


def crop(name, box):
    from PIL import Image  # only needed for the IME close-ups
    path = SHOTS / name
    Image.open(path).crop(box).save(path)


def ime():
    with App('ime') as app:
        app.wait('opened')
        result = app.command('ime', dir=str(SHOTS))
    # Captured at 2x; keep the first lines only.
    for name in ('ime-composing-raw.png', 'ime-composing-underline.png'):
        crop(name, (0, 0, 1300, 200))
    crop('ime-final.png', (0, 0, 700, 100))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repetitions', type=int, default=3)
    parser.add_argument('--only', choices=('perf', 'memory', 'diff', 'ui', 'ime'), action='append')
    args = parser.parse_args()
    SHOTS.mkdir(exist_ok=True)
    if not GEN10K.exists():
        subprocess.run(['python3', ROOT / 'tool/gen_fixture.py', GEN10K], check=True)
    parts = args.only or ['perf', 'memory', 'diff', 'ui', 'ime']
    results = {}
    if 'perf' in parts:
        results['perf'] = [perf(f, label) for f, label in ((GEN10K, 'gen10k'), (RPC, 'rpc'))
                           for _ in range(args.repetitions)]
    if 'memory' in parts:
        results['memory'] = {
            'empty': memory('empty'),
            'rpc': memory('open', RPC),
            'gen10k': memory('open', GEN10K),
            'diff_gen10k': memory('diff', GEN10K),
        }
    if 'diff' in parts:
        results['diff'] = diff(GEN10K)
    if 'ui' in parts:
        results['ui'] = ui()
    if 'ime' in parts:
        results['ime'] = ime()
    out = BUILD / f'results-{"-".join(parts)}.json'
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1))
    print(json.dumps(results, ensure_ascii=False))


if __name__ == '__main__':
    main()
