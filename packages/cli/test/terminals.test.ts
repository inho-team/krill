import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, output, report, REQUEST, rig, terminal } from './helpers.js'

const path = (url: string) => url.replace('http://127.0.0.1:47800/cli/v1', '')

test('list: marks created terminals, agents and what could not be checked', async () => {
  const terminals = [
    terminal,
    { ...terminal, id: 'term_2', title: 'zsh', made: false },
    { ...terminal, id: 'term_3', title: 'Claude', made: false, agent: true },
    { ...terminal, id: 'term_4', title: null, repo: null, workspace: null, agent: null },
  ]
  const r = rig({ reply: { hosts: [report, { id: 'h2', name: 'mini', error: 'Disconnected.' }], terminals } })
  expect(await run(['terminal', 'list', '--host', 'mac', '--worktree', 'r1::/p'], r.io)).toBe(0)
  expect(r.out()).toBe(
    'mac  krill  root  dev server  term_1  (Pitter)\n' +
      'mac  krill  root  zsh  term_2\n' +
      'mac  krill  root  Claude  term_3  (agent)\n' +
      'mac  -  -  -  term_4  (Pitter)  (could not check the agent)\n' +
      '! mini: Disconnected.\n',
  )
  expect(path(r.calls[0]!.url)).toBe('/terminals?host=mac&worktree=r1%3A%3A%2Fp')
  const none = rig({ reply: { hosts: [report], terminals: [] } })
  await run(['terminal', 'list'], none.io)
  expect(none.out()).toBe('No terminals.\n')
})

test('create: decides the request ID before sending, and says so when it is a repeat', async () => {
  const r = rig()
  const argv = ['terminal', 'create', '--worktree', 'w', '--title', 'server', '--command', 'pnpm dev']
  expect(await run(argv, r.io)).toBe(0)
  expect(r.out()).toBe(`Created: the terminal is open.\nDevice: mac\nTerminal: term_1\nRequest ID: ${REQUEST}\n`)
  const other = REQUEST.replace(/1$/, '2')
  await run(['terminal', 'create', '--worktree', 'w', '--host', 'mac', '--retry', other], r.io)
  expect(r.calls.map((c) => c.body)).toEqual([
    { requestId: REQUEST, retry: false, worktreeId: 'w', title: 'server', command: 'pnpm dev' },
    { requestId: other, retry: true, worktreeId: 'w', host: 'mac' },
  ])
})

test('create: when the response is lost, says to look at the list and then repeat with the same request ID', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'create', '--worktree', 'w'], r.io)).toBe(1)
  expect(r.err()).toContain('It is unknown whether it was created')
  expect(r.err()).toContain('pitter terminal list')
  expect(r.err()).toContain(`--retry ${REQUEST}`)
  // Even if the repeated request clearly fails, the result of the first one is unknown.
  const again = rig({ status: 502, reply: { code: 'orca_error', message: 'mac: It failed.' } })
  expect(await run(['terminal', 'create', '--worktree', 'w', '--retry', REQUEST], again.io)).toBe(1)
  expect(again.err()).toContain('mac: It failed. The terminal may have been created.')
  // It may have failed after orca started it.
  const failed = rig({ status: 502, reply: { code: 'orca_error', message: 'mac: It failed.' } })
  await run(['terminal', 'create', '--worktree', 'w'], failed.io)
  expect(failed.err()).toContain(`--retry ${REQUEST}`)
  const bad = rig({ status: 404, reply: { code: 'not_found', message: 'No such worktree: w' } })
  await run(['terminal', 'create', '--worktree', 'w'], bad.io)
  expect(bad.err()).not.toContain('--retry')
  const off = rig({ fail: netError('ECONNREFUSED') })
  await run(['terminal', 'create', '--worktree', 'w'], off.io)
  expect(off.err()).not.toContain('--retry')
})

test('send: text, Enter, Ctrl+C', async () => {
  const r = rig()
  for (const keys of [['--text', 'ls', '--enter'], ['--text', 'y'], ['--enter'], ['--interrupt']])
    expect(await run(['terminal', 'send', 'term/1', ...keys], r.io)).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([
    { text: 'ls', enter: true, interrupt: false },
    { text: 'y', enter: false, interrupt: false },
    { enter: true, interrupt: false },
    { enter: false, interrupt: true },
  ])
  expect(path(r.calls[0]!.url)).toBe('/terminals/term%2F1/input')
  expect(r.out()).toContain('Typed.')
})

test('send: when the response is lost, says not to send again', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'send', 'term_1', '--text', 'ls', '--enter'], r.io)).toBe(1)
  expect(r.err()).toContain(
    'It is unknown whether it was typed. Do not send it again. Check with pitter terminal read term_1.',
  )
  expect(r.err()).not.toContain('--retry')
})

test('read: prints lines as they are and says what is missing', async () => {
  const r = rig()
  expect(await run(['terminal', 'read', 'term_1'], r.io)).toBe(0)
  expect(r.out()).toBe('first line\nsecond line\n')
  expect(path(r.calls[0]!.url)).toBe('/terminals/term_1/output?limit=50')
  const screen = rig({ reply: { output: { ...output, limited: true, screenUnavailable: true } } })
  await run(['terminal', 'read', 'term_1', '--screen', '--limit', '5', '--host', 'mac'], screen.io)
  expect(path(screen.calls[0]!.url)).toBe('/terminals/term_1/output?limit=5&screen=1&host=mac')
  expect(screen.out()).toBe(
    '! The beginning is missing.\n! Could not read the screen, so this is the accumulated output.\nfirst line\nsecond line\n',
  )
  const empty = rig({ reply: { output: { ...output, lines: [] } } })
  await run(['terminal', 'read', 'term_1'], empty.io)
  expect(empty.out()).toBe('No output.\n')
})

test("read: control characters in the output do not change the caller's screen", async () => {
  const r = rig({ reply: { output: { ...output, lines: ['\u001b[2Jend\u0007\r'] } } })
  await run(['terminal', 'read', 'term_1'], r.io)
  for (const c of ['\u001b', '\u0007', '\r']) expect(r.out()).not.toContain(c)
  expect(r.out()).toContain('end')
})

test('close: 1 when it is unknown whether the program inside ended', async () => {
  const r = rig()
  expect(await run(['terminal', 'close', 'term_1', '--host', 'mac'], r.io)).toBe(0)
  expect(r.out()).toBe('Closed.\n')
  expect(r.calls[0]!.body).toEqual({ host: 'mac' })
  const left = rig({ reply: { closed: { hostId: 'h1', host: 'mac', id: 'term_1', stopped: false } } })
  expect(await run(['terminal', 'close', 'term_1'], left.io)).toBe(1)
  expect(left.out()).toBe('Closed, but could not confirm that the program inside ended.\n')
  const lost = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'close', 'term_1'], lost.io)).toBe(1)
  expect(lost.err()).toContain('It is unknown whether it was closed. Check with pitter terminal list.')
})

test('--json prints only one server response', async () => {
  for (const argv of [
    ['list'],
    ['create', '--worktree', 'w'],
    ['read', 'term_1'],
    ['send', 'term_1', '--enter'],
    ['close', 'term_1'],
  ]) {
    const r = rig()
    expect(await run(['terminal', ...argv, '--json'], r.io)).toBe(0)
    expect(r.out().split('\n')).toHaveLength(2)
    expect(JSON.parse(r.out())).toBeTypeOf('object')
  }
})

test('incorrect use is 2 and does not call the server', async () => {
  for (const argv of [
    [],
    ['nope'],
    ['create'],
    ['create', '--worktree', ' '],
    ['create', '--worktree', 'w', '--retry', 'x'],
    ['create', '--worktree', 'w', '--command', 'a\nb'],
    ['create', '--worktree', 'w', '--title', ''],
    ['read'],
    ['read', ' '],
    ['read', 't', '--limit', '0'],
    ['read', 't', '--limit', '2001'],
    ['send', 't'],
    ['send', 't', '--text', ''],
    ['send', 't', '--text', 'a\nb', '--enter'],
    ['send', 't', '--interrupt', '--enter'],
    ['send', 't', '--interrupt', '--text', 'a'],
    ['close'],
  ]) {
    const r = rig()
    expect(await run(['terminal', ...argv], r.io), argv.join(' ')).toBe(2)
    expect(r.calls).toEqual([])
  }
})
