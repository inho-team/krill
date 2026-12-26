import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { hostRow, report, rig, session, ticket, worktree } from './helpers.js'

const missing = { id: 'h2', name: 'mini', error: 'Disconnected.' }

test.each([
  [['host', 'list'], '/hosts'],
  [
    ['worktree', 'list', '--host', '원격 맥', '--repo', 'krill'],
    '/worktrees?host=%EC%9B%90%EA%B2%A9+%EB%A7%A5&repo=krill',
  ],
  [['worktree', 'list'], '/worktrees'],
  [['worktree', 'current'], '/worktrees/current?cwd=%2Fp%2Fkrill%2Fsrc&real=%2Fp%2Fkrill%2Fsrc'],
  [
    ['session', 'list', '--worktree', 'repo-1::/p/krill', '--status', 'working'],
    '/sessions?worktree=repo-1%3A%3A%2Fp%2Fkrill&status=working',
  ],
  [['session', 'show', 'sess/1', '--host', 'h1'], '/sessions/sess%2F1?host=h1'],
])('asks the server for %j', async (argv, path) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls.map((c) => [c.method, c.url])).toEqual([['GET', `http://127.0.0.1:47800/cli/v1${path}`]])
  expect(r.err()).toBe('')
})

async function print(argv: string[], opts: Parameters<typeof rig>[0] = {}) {
  const r = rig(opts)
  expect(await run(argv, r.io)).toBe(0)
  return r.out()
}

test('output of the device list', async () => {
  const off = { id: 'h2', name: 'mini', isLocal: false, state: 'disconnected' }
  expect(await print(['host', 'list'], { reply: { hosts: [hostRow, off] } })).toBe(
    'mac  connected  1.4.310  h1  (this computer)\nmini  disconnected  -  h2\n',
  )
  expect(await print(['host', 'list'], { reply: { hosts: [] } })).toBe('No devices.\n')
})

test('output of worktrees', async () => {
  expect(await print(['worktree', 'list'])).toBe('mac  krill  root  main  /p/krill  r1::/p/krill\n')
  expect(await print(['worktree', 'current'])).toBe(
    'Device: mac\nRepository: krill\nName: root\nBranch: main\nPath: /p/krill\nID: r1::/p/krill\n',
  )
})

test('the session list marks me and names devices that could not be read', async () => {
  const noId = { ...session, id: null, agent: null, repo: null, title: null, status: 'attention' }
  const reply = { hosts: [{ ...report, truncated: true }, missing], sessions: [noId, session], self: 's1' }
  expect(await print(['session', 'list'], { reply })).toBe(
    'mac  -  root  -  attention  -  -\n' +
      'mac  krill  root  claude  working  Lookup design  s1  (me)\n' +
      '! mac: the list is long and only part of it was read.\n' +
      '! mini: Disconnected.\n',
  )
})

test('names devices that could not be read even when the list is empty', async () => {
  const hosts = [report, missing]
  expect(await print(['session', 'list'], { reply: { hosts, sessions: [], self: null } })).toBe(
    'No sessions.\n! mini: Disconnected.\n',
  )
  expect(await print(['worktree', 'list'], { reply: { hosts, worktrees: [] } })).toBe(
    'No worktrees.\n! mini: Disconnected.\n',
  )
})

test('a single session includes the last answer', async () => {
  expect(await print(['session', 'show', 's1'], { reply: { hosts: [report], sessions: [session], self: 's1' } })).toBe(
    'Title: Lookup design\nDevice: mac\nRepository: krill\nWorkspace: root\nWorktree: r1::/p/krill\nAgent: claude\nKind: chat\nStatus: working\nID: s1  (me)\n\nLast answer (may be partial):\n  First line\n  Second line\n',
  )
  const two = await print(['session', 'show', 's1'], {
    reply: { hosts: [report, missing], sessions: [session, { ...session, lastMessage: null }], self: null },
  })
  expect(two.match(/^Title:/gm)).toHaveLength(2)
  expect(two.match(/Last answer/g)).toHaveLength(1)
  expect(two).toMatch(/! mini: Disconnected\.\n$/)
})

test('--json prints only JSON and marks me', async () => {
  const sessions = [session, { ...session, id: null }]
  const me = async (self: string | null, argv: string[]) => {
    const r = JSON.parse(await print([...argv, '--json'], { reply: { hosts: [report, missing], sessions, self } }))
    expect(r.hosts).toEqual([report, missing])
    expect(r).not.toHaveProperty('self')
    return r.sessions.map((s: { me: boolean | null }) => s.me)
  }
  expect(await me('s1', ['session', 'list'])).toEqual([true, false])
  expect(await me('elsewhere', ['session', 'show', 's1'])).toEqual([false, false])
  // If it is not known who I am, does not say that it is not me.
  expect(await me(null, ['session', 'list'])).toEqual([null, null])
  expect(JSON.parse(await print(['host', 'list', '--json']))).toEqual({ hosts: [hostRow] })
  expect(JSON.parse(await print(['worktree', 'list', '--json']))).toEqual({ hosts: [report], worktrees: [worktree] })
  expect(JSON.parse(await print(['worktree', 'current', '--json']))).toEqual({ worktree })
})

test('sends my session ID along', async () => {
  for (const [argv, path] of [
    [['session', 'list', '--status', 'idle'], '/sessions?status=idle&me=now'],
    [['session', 'show', 's1'], '/sessions/s1?me=now'],
  ] as const) {
    const r = rig({ me: 'now' })
    expect(await run([...argv], r.io)).toBe(0)
    expect(r.calls[0]!.url).toBe(`http://127.0.0.1:47800/cli/v1${path}`)
  }
})

test('a title or an answer cannot imitate another line, column or screen', async () => {
  const evil = {
    ...session,
    title: 'a\nb\u001b[2J \u0007 fake \u0007 (me)\u202e',
    lastMessage: 'first\u001b[2J\r\n! mini: fake\u0007',
  }
  const reply = { hosts: [report], sessions: [evil], self: null }
  expect(await print(['session', 'list'], { reply })).toBe('mac  krill  root  claude  working  a b [2J fake (me)  s1\n')
  const show = await print(['session', 'show', 's1'], { reply })
  expect(show).toContain('Title: a b [2J fake (me)\n')
  expect(show.endsWith('\n  first[2J\n  ! mini: fake\n')).toBe(true)
  const t = await print(['ticket', 'list'], { reply: { tickets: [{ ...ticket, title: 'x\u001b[2J' }] } })
  expect(t).toBe('PIT-12  review  x [2J  Seoha\n')
  const bad = rig({ status: 502, reply: { code: 'orca_error', message: 'mini\u001b[2J\nfake line' } })
  expect(await run(['session', 'list'], bad.io)).toBe(1)
  expect(bad.err()).toBe('mini [2J fake line\n')
})

test.each([
  ['session', 'list', '--status', 'done'],
  ['session', 'show'],
  ['session', 'show', ''],
  ['session', 'list', '--worktree', ''],
  ['session', 'list', '--host', ''],
  ['worktree', 'list', '--repo', ' '],
  ['session', 'send'],
  ['worktree', 'create'],
  ['worktree', 'current', '--host', 'x'],
  ['host', 'rm', 'h1'],
  ['host'],
])('incorrect use does not call the server: %j', async (...argv) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(2)
  expect(r.calls).toEqual([])
  expect(r.out()).toBe('')
})

test('when a lookup fails, prints the reason to stderr and exits with 1', async () => {
  const r = rig({ status: 502, reply: { code: 'orca_error', message: 'mini: Disconnected.' } })
  expect(await run(['session', 'list', '--host', 'mini'], r.io)).toBe(1)
  expect(r.err()).toBe('mini: Disconnected.\n')
  expect(r.out()).toBe('')
})

test('showing a session includes the records of stopping or closing by command', async () => {
  const at = new Date(2026, 11, 25, 14, 3).getTime()
  const marks = [
    { act: 'stop', done: true, by: 'mac / krill / main / claude (session me)', at },
    { act: 'close', done: false, by: 'mac\nfake', at },
  ]
  const reply = { hosts: [report], sessions: [session], self: null, marks }
  expect((await print(['session', 'show', 's1'], { reply })).split('\n\n').at(-1)).toBe(
    'Records of stopping or closing by command:\n' +
      '  2026-12-25 14:03 Stopped: mac / krill / main / claude (session me)\n' +
      '  2026-12-25 14:03 Closed (not confirmed): mac fake\n',
  )
  expect(JSON.parse(await print(['session', 'show', 's1', '--json'], { reply })).marks).toEqual(marks)
})
