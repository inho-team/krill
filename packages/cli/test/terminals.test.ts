import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, output, report, REQUEST, rig, terminal } from './helpers.js'

const path = (url: string) => url.replace('http://127.0.0.1:47800/cli/v1', '')

test('list: 만든 것, 에이전트, 확인하지 못한 것을 표시한다', async () => {
  const terminals = [
    terminal,
    { ...terminal, id: 'term_2', title: 'zsh', made: false },
    { ...terminal, id: 'term_3', title: 'Claude', made: false, agent: true },
    { ...terminal, id: 'term_4', title: null, repo: null, workspace: null, agent: null },
  ]
  const r = rig({ reply: { hosts: [report, { id: 'h2', name: 'mini', error: '연결이 끊겼다.' }], terminals } })
  expect(await run(['terminal', 'list', '--host', 'mac', '--worktree', 'r1::/p'], r.io)).toBe(0)
  expect(r.out()).toBe(
    'mac  krill  본체  dev 서버  term_1  (Pitter)\n' +
      'mac  krill  본체  zsh  term_2\n' +
      'mac  krill  본체  Claude  term_3  (에이전트)\n' +
      'mac  -  -  -  term_4  (Pitter)  (에이전트 확인 못 함)\n' +
      '! mini: 연결이 끊겼다.\n',
  )
  expect(path(r.calls[0]!.url)).toBe('/terminals?host=mac&worktree=r1%3A%3A%2Fp')
  const none = rig({ reply: { hosts: [report], terminals: [] } })
  await run(['terminal', 'list'], none.io)
  expect(none.out()).toBe('터미널이 없다.\n')
})

test('create: 요청 ID를 먼저 정해 보내고, 다시 부르는 것이면 알린다', async () => {
  const r = rig()
  const argv = ['terminal', 'create', '--worktree', 'w', '--title', '서버', '--command', 'pnpm dev']
  expect(await run(argv, r.io)).toBe(0)
  expect(r.out()).toBe(`만듦: 터미널을 열었다.\n기기: mac\n터미널: term_1\n요청 ID: ${REQUEST}\n`)
  const other = REQUEST.replace(/1$/, '2')
  await run(['terminal', 'create', '--worktree', 'w', '--host', 'mac', '--retry', other], r.io)
  expect(r.calls.map((c) => c.body)).toEqual([
    { requestId: REQUEST, retry: false, worktreeId: 'w', title: '서버', command: 'pnpm dev' },
    { requestId: other, retry: true, worktreeId: 'w', host: 'mac' },
  ])
})

test('create: 응답을 잃으면 목록을 본 뒤 같은 요청 ID로 다시 부르게 한다', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'create', '--worktree', 'w'], r.io)).toBe(1)
  expect(r.err()).toContain('만들었는지 알 수 없다')
  expect(r.err()).toContain('pitter terminal list')
  expect(r.err()).toContain(`--retry ${REQUEST}`)
  // 다시 부른 요청이 분명히 실패해도 처음 것의 결과는 모른다.
  const again = rig({ status: 502, reply: { code: 'orca_error', message: 'mac: 안 됨.' } })
  expect(await run(['terminal', 'create', '--worktree', 'w', '--retry', REQUEST], again.io)).toBe(1)
  expect(again.err()).toContain('mac: 안 됨. 터미널이 생겼을 수도 있다.')
  // orca가 띄운 뒤에 실패했을 수 있다.
  const failed = rig({ status: 502, reply: { code: 'orca_error', message: 'mac: 안 됨.' } })
  await run(['terminal', 'create', '--worktree', 'w'], failed.io)
  expect(failed.err()).toContain(`--retry ${REQUEST}`)
  const bad = rig({ status: 404, reply: { code: 'not_found', message: '워크트리가 없다: w' } })
  await run(['terminal', 'create', '--worktree', 'w'], bad.io)
  expect(bad.err()).not.toContain('--retry')
  const off = rig({ fail: netError('ECONNREFUSED') })
  await run(['terminal', 'create', '--worktree', 'w'], off.io)
  expect(off.err()).not.toContain('--retry')
})

test('send: 글, Enter, Ctrl+C', async () => {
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
  expect(r.out()).toContain('입력함.')
})

test('send: 응답을 잃으면 다시 보내지 않게 한다', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'send', 'term_1', '--text', 'ls', '--enter'], r.io)).toBe(1)
  expect(r.err()).toContain('입력됐는지 알 수 없다. 다시 보내지 말고 pitter terminal read term_1 로 확인한다.')
  expect(r.err()).not.toContain('--retry')
})

test('read: 줄을 그대로 내고, 빠진 것을 알린다', async () => {
  const r = rig()
  expect(await run(['terminal', 'read', 'term_1'], r.io)).toBe(0)
  expect(r.out()).toBe('첫 줄\n둘째 줄\n')
  expect(path(r.calls[0]!.url)).toBe('/terminals/term_1/output?limit=50')
  const screen = rig({ reply: { output: { ...output, limited: true, screenUnavailable: true } } })
  await run(['terminal', 'read', 'term_1', '--screen', '--limit', '5', '--host', 'mac'], screen.io)
  expect(path(screen.calls[0]!.url)).toBe('/terminals/term_1/output?limit=5&screen=1&host=mac')
  expect(screen.out()).toBe('! 앞부분이 빠졌다.\n! 화면을 읽지 못해 쌓인 출력을 보여 준다.\n첫 줄\n둘째 줄\n')
  const empty = rig({ reply: { output: { ...output, lines: [] } } })
  await run(['terminal', 'read', 'term_1'], empty.io)
  expect(empty.out()).toBe('출력이 없다.\n')
})

test('read: 출력의 제어 문자가 부른 쪽 화면을 바꾸지 않는다', async () => {
  const r = rig({ reply: { output: { ...output, lines: ['\u001b[2J끝\u0007\r'] } } })
  await run(['terminal', 'read', 'term_1'], r.io)
  for (const c of ['\u001b', '\u0007', '\r']) expect(r.out()).not.toContain(c)
  expect(r.out()).toContain('끝')
})

test('close: 안의 프로그램이 끝났는지 모르면 1', async () => {
  const r = rig()
  expect(await run(['terminal', 'close', 'term_1', '--host', 'mac'], r.io)).toBe(0)
  expect(r.out()).toBe('닫음.\n')
  expect(r.calls[0]!.body).toEqual({ host: 'mac' })
  const left = rig({ reply: { closed: { hostId: 'h1', host: 'mac', id: 'term_1', stopped: false } } })
  expect(await run(['terminal', 'close', 'term_1'], left.io)).toBe(1)
  expect(left.out()).toBe('닫았지만 안의 프로그램이 끝났는지 확인하지 못했다.\n')
  const lost = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'close', 'term_1'], lost.io)).toBe(1)
  expect(lost.err()).toContain('닫혔는지 알 수 없다. pitter terminal list 로 확인한다.')
})

test('--json은 서버 응답 하나만 낸다', async () => {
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

test('잘못 쓰면 2이고 서버를 부르지 않는다', async () => {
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
