#!/usr/bin/env python3
"""Run the disposable macOS spike and report kernel footprints without saving PIDs."""

import argparse
import collections
import ctypes
import json
import math
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / '.build'
BIN = BUILD / 'daemon/release'
APP = 'krill_flutter_spike'
LIB = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
LIB.proc_pid_rusage.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
LIB.proc_pidpath.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
LIB.proc_listallpids.argtypes = [ctypes.c_void_p, ctypes.c_int]
LIB.responsibility_get_pid_responsible_for_pid.argtypes = [ctypes.c_int]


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


def web_footprints(owner):
    candidates = (ctypes.c_int * 8192)()
    count = LIB.proc_listallpids(candidates, ctypes.sizeof(candidates))
    helpers = collections.defaultdict(float)
    for pid in candidates[:count]:
        if LIB.responsibility_get_pid_responsible_for_pid(pid) != owner:
            continue
        path = ctypes.create_string_buffer(4096)
        if LIB.proc_pidpath(pid, path, len(path)) <= 0:
            continue
        name = os.path.basename(os.fsdecode(path.value))
        if not name.startswith('com.apple.WebKit.'):
            continue
        try:
            helpers[name.rsplit('.', 1)[-1]] += footprint(pid)
        except ProcessLookupError:
            continue
    return dict(helpers)


def krill(home, *args, check=True):
    env = dict(os.environ, KRILL_HOME=str(home), KRILL_SESSION='flutter',
               KRILL_DAEMON_EXE=str(BIN / 'krill-daemon'))
    return subprocess.run([BIN / 'krill', *args], env=env, check=check, timeout=10,
                          capture_output=True, text=True)


def cleanup(home):
    home = home.resolve()
    if home.parent != Path('/tmp').resolve() or not home.name.startswith('kfs.') or not (home / '.krill-flutter-spike').is_file():
        raise ValueError('expected a marked /tmp/kfs.* spike home')
    if krill(home, 'daemon', 'info', check=False).returncode == 0:
        terms = json.loads(krill(home, 'ls', '--json').stdout)['terms']
        for term in terms:
            if term['state'] in ('running', 'starting'):
                krill(home, 'kill', str(term['id']), '--signal', 'KILL', check=False)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            snapshot = json.loads(krill(home, 'doctor', '--memory', '--json').stdout)
            if not snapshot['holders']:
                break
            time.sleep(0.15)
        else:
            raise RuntimeError('isolated holder still running; retaining the fixture directory')
        krill(home, 'daemon', 'stop')
    shutil.rmtree(home)


def measure(app, mode):
    samples = []
    for _ in range(3):
        helpers = web_footprints(app.process.pid)
        core = holder = 0
        if mode != 'empty':
            daemon = json.loads(krill(app.home, 'doctor', '--memory', '--json').stdout)
            core = daemon['core']['footprint_kib'] / 1024
            holder = sum(entry['footprint_kib'] / 1024 for entry in daemon['holders'])
        samples.append({'app': footprint(app.process.pid), 'web': sum(helpers.values()),
                        'core': core, 'holder': holder, 'web_parts': helpers})
        time.sleep(0.4)
    return sorted(samples, key=lambda sample: sum(sample[n] for n in ('app', 'web', 'core', 'holder')))[1]


def distribution(intervals, budget):
    ordered = sorted(intervals)
    return {'samples': len(ordered), 'p95': round(ordered[math.ceil(len(ordered) * .95) - 1], 2),
            'max': round(ordered[-1], 2), 'over_budget': sum(i > budget for i in ordered)}


class App:
    def __init__(self, renderer, home, mode):
        self.home = home
        self.info = Path(tempfile.mkdtemp(prefix=f'{renderer}-', dir=BUILD))
        config = {'profile': 'Profile', 'release': 'Release'}[mode]
        app = ROOT / f'build/macos/Build/Products/{config}/{APP}.app/Contents/MacOS/{APP}'
        with (self.info / 'app.log').open('w') as log:
            self.process = subprocess.Popen([
                app, f'--renderer={renderer}', f'--home={home}', f'--daemon={BIN / "krill-daemon"}',
                f'--automation={self.info}',
            ], stdout=log, stderr=log)
        self.records = []

    def __enter__(self):
        return self

    def __exit__(self, _, __, ___):
        if self.process.poll() is not None:
            return
        try:
            self.command('close')
            self.process.wait(timeout=4)
        except (subprocess.TimeoutExpired, RuntimeError):
            self.process.terminate()
            try:
                self.process.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()

    def refresh(self):
        path = self.info / 'events.jsonl'
        if path.exists():
            complete_lines = path.read_text().split('\n')[:-1]
            self.records.extend(json.loads(line) for line in complete_lines[len(self.records):])
        return self.records

    def wait(self, event, *, since=0, timeout=20, **fields):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for record in self.refresh()[since:]:
                if record['event'] in ('terminalError', 'commandError'):
                    raise RuntimeError(record['message'])
                if record['event'] == event and all(record.get(k) == v for k, v in fields.items()):
                    return record
            if self.process.poll() is not None:
                raise RuntimeError(f'app exited with {self.process.returncode}; inspect .build/*/app.log')
            time.sleep(.05)
        raise TimeoutError(f'waiting for {event} {fields}; inspect .build/{self.info.name}/events.jsonl')

    def command(self, name, **args):
        count = len(self.refresh())
        path = self.info / 'command.json'
        deadline = time.monotonic() + 6
        while path.exists() and time.monotonic() < deadline:
            time.sleep(.05)
        if path.exists():
            raise RuntimeError(f'app did not process automation command before {name}')
        temporary = self.info / 'command.tmp'
        temporary.write_text(json.dumps({'name': name, **args}))
        temporary.replace(path)
        return count

    def text(self):
        return self.wait('screen', since=self.command('screen'))['text']

    def capture(self, name):
        self.wait('capture', since=self.command('capture', file=str(ROOT / 'screenshots' / name)))


def input_test(app, renderer):
    tool = BUILD / 'input'
    if not tool.exists():
        subprocess.run(['xcrun', 'swiftc', ROOT / 'tool/input.swift', '-o', tool], check=True)
    pid = str(app.process.pid)
    output = dict()
    old = subprocess.check_output([tool, 'current'], text=True).strip()

    def call(*args):
        subprocess.run([tool, *args], check=True, capture_output=True, text=True)

    def observe(start, event='input'):
        time.sleep(.25)
        return ''.join(r['text'] for r in app.refresh()[start:] if r['event'] == event)

    def keys(*codes):
        start = len(app.refresh())
        call('keyboard', pid, *(str(code) for code in codes))
        return observe(start)

    try:
        app.wait('focused', since=app.command('focus'))
        call('select', 'com.apple.keylayout.ABC')
        output['english'] = keys(0, 11, 8) == 'abc'
        output['control_c'] = keys('ctrl:8') == '\x03'
        arrows = keys(126, 125, 123, 124)
        output['arrows'] = arrows in ('\x1b[A\x1b[B\x1b[D\x1b[C', '\x1bOA\x1bOB\x1bOD\x1bOC')
        start = len(app.refresh())
        call('paste', pid, 'paste-ok')
        output['paste'] = 'paste-ok' in observe(start)
        keys('ctrl:8')
        call('select', 'com.apple.inputmethod.Korean.2SetKorean')
        start = len(app.refresh())
        call('keyboard', pid, '4', '5', '45')  # gks → 한, still marked
        time.sleep(.25)
        app.capture(f'{renderer.lower()}-ime.png')
        output['composition_events'] = [r['text'] for r in app.refresh()[start:] if r['event'] == 'composition']
        output['no_input_before_commit'] = observe(start) == ''
        output['commit'] = keys(49) == '한 '
        start = len(app.refresh())
        call('keyboard', pid, '15', '40', '51', '51')  # rk → 가, delete both jamo
        output['cancel'] = observe(start) == ''
        call('select', 'com.apple.keylayout.ABC')
        output['switch_to_english'] = keys(0, 11, 8) == 'abc'
        keys('ctrl:8')
    except subprocess.CalledProcessError as error:
        output['automation_error'] = error.stderr.strip()
    finally:
        if subprocess.check_output([tool, 'current'], text=True).strip() != old:
            call('select', old)
    return output


def run(renderer, mode, repetitions, check_input):
    home = Path(tempfile.mkdtemp(prefix='kfs.', dir='/tmp'))
    (home / '.krill-flutter-spike').touch()
    try:
        with App(renderer, home, mode) as app:
            app.wait('window')
            time.sleep(1.5)
            if renderer == 'empty':
                return {'baseline': measure(app, renderer)}
            app.wait('ready', slot=0)
            attach = app.wait('attach', slot=0)
            app.wait('focused', since=app.command('focus'))
            time.sleep(1.5)
            idle = measure(app, renderer)
            floods = []
            for i in range(repetitions):
                floods.append(app.wait('flood', since=app.command('flood'), timeout=30)['milliseconds'])
                if i == 0:
                    time.sleep(1.5)
                    loaded = measure(app, renderer)
            scroll = app.wait('scroll', since=app.command('scroll'))
            result = {'idle': idle, 'after_1MiB': loaded, 'flood_ms': floods,
                      'scroll': distribution(scroll['intervals'], 25)}
            for key in ('build', 'raster'):
                if scroll.get(key):
                    result[key] = distribution(scroll[key], 1000 / 60)
            (home / 'ruler.txt').write_text('Korean terminal width\n\n|1234567890|\n|한글ABCDEF|\n|AB한글CDEF|\n\n한글 입력 테스트\n')
            app.command('send', text='vim -Nu NONE -i NONE -n -R -c "set number" ruler.txt\r')
            time.sleep(.8)
            tui = app.text()
            result['vim'] = '|한글ABCDEF|' in tui and '|AB한글CDEF|' in tui and 'ruler.txt' in tui
            app.capture(f'{renderer.lower()}-vim.png')
            app.command('send', text=':q!\r')
            time.sleep(.3)
            if check_input:
                result['input'] = input_test(app, renderer)
            start = app.command('watch', text='SPIKE_REATTACH_OK')
            app.command('send', text='printf "\\nSPIKE_%s_OK\\n" REATTACH\r')
            app.wait('watch', since=start)
            app.command('four')
            for slot in (1, 2, 3):
                app.wait('ready', slot=slot)
            time.sleep(1.5)
            result['four'] = measure(app, renderer)
        with App(renderer, home, mode) as replay:
            reattach = replay.wait('attach', slot=0)
            replay.wait('ready', slot=0)
            time.sleep(.4)
            result['replay'] = {'same_id': attach['id'] == reattach['id'],
                                'marker': 'SPIKE_REATTACH_OK' in replay.text(),
                                'tail_lost': reattach['lost']}
        return result
    finally:
        cleanup(home)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=('profile', 'release'), default='profile')
    parser.add_argument('--renderer', choices=('A', 'B', 'empty'), action='append')
    parser.add_argument('--repetitions', type=int, default=3)
    parser.add_argument('--input', action='store_true', help='send keyboard events to the spike window')
    parser.add_argument('--cleanup', type=Path)
    args = parser.parse_args()
    if args.cleanup:
        cleanup(args.cleanup)
        return
    if args.repetitions < 1:
        parser.error('--repetitions must be positive')
    (ROOT / 'screenshots').mkdir(exist_ok=True)
    for renderer in args.renderer or ('empty', 'A', 'B'):
        print(json.dumps({renderer: run(renderer, args.mode, args.repetitions, args.input)},
                         ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
