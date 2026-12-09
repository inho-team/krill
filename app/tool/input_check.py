#!/usr/bin/env python3
"""Drive the macOS input fixture against an isolated Krill daemon."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


APP = Path(__file__).resolve().parents[1]
EXE = APP / 'build/macos/Build/Products/Release/Krill.app/Contents/MacOS/Krill'
ABC = 'com.apple.keylayout.ABC'
KOREAN = 'com.apple.inputmethod.Korean.2SetKorean'


def run_input(tool, app, cli, terminal, log):
    def call(*args):
        return subprocess.run([tool, *map(str, args)], check=True, timeout=12,
                              text=True, capture_output=True).stdout.strip()

    def entries():
        if not log.exists():
            return []
        return [json.loads(line) for line in log.read_text().splitlines()]

    def observe(start):
        time.sleep(.25)
        return ''.join(entries()[start:])

    def keys(*codes):
        start = len(entries())
        call('keyboard', app.pid, *codes)
        return observe(start)

    def screen():
        return json.loads(cli('terminal', 'read', '--terminal', terminal).stdout)['result']['lines']

    def showed(line):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            if line in screen():
                return True
            time.sleep(.08)
        return False

    def observed(match, text):
        return {'passed': match, 'input': text}

    old = call('current')
    result = {}
    try:
        call('activate', app.pid)
        time.sleep(1.5)
        for _ in range(3):
            call('select', ABC)
            time.sleep(.5)
            probe = keys(0, 11, 8)
            cli('terminal', 'send', '--terminal', terminal, '\x15')
            if probe == 'abc':
                break
        english = keys(14, 8, 4, 31, 49, 14, 45, 5, 37, 34, 1, 4, 27, 31, 40, 36)
        result['english'] = observed(english == 'echo english-ok\r' and showed('english-ok'), english)
        cli('terminal', 'send', '--terminal', terminal, '--enter', 'sleep 30')
        time.sleep(.35)
        call('select', ABC)
        interrupt = keys('ctrl:8')
        cli('terminal', 'send', '--terminal', terminal, '--enter', 'echo ctrl-ok')
        result['control_c'] = observed(interrupt == '\x03' and showed('ctrl-ok'), interrupt)
        arrows = keys(126, 125, 123, 124)
        result['arrows'] = arrows in ('\x1b[A\x1b[B\x1b[D\x1b[C', '\x1bOA\x1bOB\x1bOD\x1bOC')
        cli('terminal', 'send', '--terminal', terminal, '\x15')
        start = len(entries())
        call('paste', app.pid, 'echo paste-ok')
        pasted = observe(start)
        keys(36)
        result['paste'] = observed('echo paste-ok' in pasted and showed('paste-ok'), pasted)

        try:
            call('select', KOREAN)
            result['korean_before_commit'] = keys(5, 40, 1)
            result['korean_commit'] = keys(49)
            cli('terminal', 'send', '--terminal', terminal, '\x15')
            time.sleep(.2)
            prompt_before_cancel = screen()[-1:]
            result['korean_cancel'] = keys(15, 40, 51, 51)
            result['korean_cancel_screen_clear'] = screen()[-1:] == prompt_before_cancel
            cli('terminal', 'send', '--terminal', terminal, '\x15')
            call('select', ABC)
            keys(14, 8, 4, 31, 49)
            call('select', KOREAN)
            time.sleep(.6)
            result['korean_phrase_input'] = keys(
                5, 40, 1, 15, 46, 3, 49, 2, 37, 12, 3, 32, 15, 49,
                7, 35, 17, 46, 7, 46, 49, 36,
            )
            call('select', ABC)
            keys(36)
            result['korean_shell_echo'] = showed('한글 입력 테스트')
        except subprocess.CalledProcessError as error:
            result['korean_automation_error'] = error.stderr.strip()

        call('select', ABC)
        result['switch_to_english'] = keys(0, 11, 8) == 'abc'
        keys('ctrl:8')
    except subprocess.CalledProcessError as error:
        result['automation_error'] = error.stderr.strip()
    finally:
        if call('current') != old:
            call('select', old)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bin', type=Path, required=True)
    parser.add_argument('--input-tool', type=Path, required=True)
    parser.add_argument('--manual', action='store_true')
    args = parser.parse_args()

    with tempfile.TemporaryDirectory(prefix='kinput-', dir='/tmp') as temporary:
        home = Path(temporary)
        (home / '.krill-input-check').touch()
        log = home / 'input.ndjson'
        env = dict(os.environ, KRILL_HOME=temporary, KRILL_SESSION='default',
                   KRILL_DAEMON_EXE=str(args.bin / 'krill-daemon'),
                   TERM='xterm-256color', ZDOTDIR=temporary, HISTFILE=str(home / 'history'))

        def cli(*params, check=True):
            return subprocess.run([args.bin / 'krill', '--json', *map(str, params)], env=env,
                                  check=check, timeout=10, text=True, capture_output=True)

        daemon = subprocess.Popen([args.bin / 'krill-daemon', 'serve'], env=env)
        terminal = None
        app = None
        try:
            socket = home / 'sessions/default/core.sock'
            deadline = time.monotonic() + 5
            while not socket.exists():
                if daemon.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError('isolated daemon did not start')
                time.sleep(.03)
            created = cli('terminal', 'create', '--cwd', home, '--', '/bin/zsh', '-f', '-i')
            terminal = json.loads(created.stdout)['result']['id']
            env['KRILL_INPUT_TERM'] = str(terminal)
            if not args.manual:
                env['KRILL_INPUT_CHECK_LOG'] = str(log)
            app = subprocess.Popen([EXE], env=env)
            if args.manual:
                return app.wait()
            time.sleep(1)
            if app.poll() is not None:
                raise RuntimeError('input fixture exited before automation')
            result = run_input(args.input_tool, app, cli, terminal, log)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            expected = ('english', 'control_c', 'arrows', 'paste', 'switch_to_english')
            def passed(key):
                value = result.get(key)
                return value.get('passed') is True if isinstance(value, dict) else value is True
            return 0 if all(passed(key) for key in expected) else 1
        finally:
            if app is not None and app.poll() is None:
                app.terminate()
                app.wait(timeout=8)
            if daemon.poll() is None:
                if terminal is not None:
                    cli('terminal', 'close', '--terminal', terminal, check=False)
                    cli('terminal', 'wait', '--terminal', terminal, '--for', 'exit',
                        '--timeout-ms', 2000, check=False)
                    cli('terminal', 'rm', '--terminal', terminal, check=False)
                daemon.terminate()
                daemon.wait(timeout=8)


if __name__ == '__main__':
    raise SystemExit(main())
