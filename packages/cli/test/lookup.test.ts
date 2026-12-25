import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { hostRow, report, rig, session, ticket, worktree } from './helpers.js'

const missing = { id: 'h2', name: 'mini', error: '연결이 끊겼다.' }

test.each([
  [['host', 'list'], '/hosts'],
  [
    ['worktree', 'list', '--host', '맥 미니', '--repo', 'krill'],
    '/worktrees?host=%EB%A7%A5+%EB%AF%B8%EB%8B%88&repo=krill',
  ],
  [['worktree', 'list'], '/worktrees'],
  [['worktree', 'current'], '/worktrees/current?cwd=%2Fp%2Fkrill%2Fsrc&real=%2Fp%2Fkrill%2Fsrc'],
  [
    ['session', 'list', '--worktree', 'repo-1::/p/krill', '--status', 'working'],
    '/sessions?worktree=repo-1%3A%3A%2Fp%2Fkrill&status=working',
  ],
  [['session', 'show', 'sess/1', '--host', 'h1'], '/sessions/sess%2F1?host=h1'],
])('%j를 서버에 묻는다', async (argv, path) => {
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

test('기기 목록 출력', async () => {
  const off = { id: 'h2', name: 'mini', isLocal: false, state: 'disconnected' }
  expect(await print(['host', 'list'], { reply: { hosts: [hostRow, off] } })).toBe(
    'mac  connected  1.4.310  h1  (이 컴퓨터)\nmini  disconnected  -  h2\n',
  )
  expect(await print(['host', 'list'], { reply: { hosts: [] } })).toBe('기기가 없다.\n')
})

test('워크트리 출력', async () => {
  expect(await print(['worktree', 'list'])).toBe('mac  krill  본체  main  /p/krill  r1::/p/krill\n')
  expect(await print(['worktree', 'current'])).toBe(
    '기기: mac\n저장소: krill\n이름: 본체\n브랜치: main\n경로: /p/krill\nID: r1::/p/krill\n',
  )
})

test('세션 목록은 나를 표시하고 읽지 못한 기기를 알린다', async () => {
  const noId = { ...session, id: null, agent: null, repo: null, title: null, status: 'attention' }
  const reply = { hosts: [{ ...report, truncated: true }, missing], sessions: [noId, session], self: 's1' }
  expect(await print(['session', 'list'], { reply })).toBe(
    'mac  -  본체  -  attention  -  -\n' +
      'mac  krill  본체  claude  working  조회 설계  s1  (나)\n' +
      '! mac: 목록이 길어 일부만 읽었다.\n' +
      '! mini: 연결이 끊겼다.\n',
  )
})

test('비어 있어도 읽지 못한 기기를 함께 알린다', async () => {
  const hosts = [report, missing]
  expect(await print(['session', 'list'], { reply: { hosts, sessions: [], self: null } })).toBe(
    '세션이 없다.\n! mini: 연결이 끊겼다.\n',
  )
  expect(await print(['worktree', 'list'], { reply: { hosts, worktrees: [] } })).toBe(
    '워크트리가 없다.\n! mini: 연결이 끊겼다.\n',
  )
})

test('세션 하나는 마지막 답변까지 낸다', async () => {
  expect(await print(['session', 'show', 's1'], { reply: { hosts: [report], sessions: [session], self: 's1' } })).toBe(
    '제목: 조회 설계\n기기: mac\n저장소: krill\n작업공간: 본체\n워크트리: r1::/p/krill\n에이전트: claude\n종류: chat\n상태: working\nID: s1  (나)\n\n마지막 답변(일부일 수 있음):\n  첫 줄\n  둘째 줄\n',
  )
  const two = await print(['session', 'show', 's1'], {
    reply: { hosts: [report, missing], sessions: [session, { ...session, lastMessage: null }], self: null },
  })
  expect(two.match(/^제목:/gm)).toHaveLength(2)
  expect(two.match(/마지막 답변/g)).toHaveLength(1)
  expect(two).toMatch(/! mini: 연결이 끊겼다\.\n$/)
})

test('--json은 JSON만 내고 나를 표시한다', async () => {
  const sessions = [session, { ...session, id: null }]
  const me = async (self: string | null, argv: string[]) => {
    const r = JSON.parse(await print([...argv, '--json'], { reply: { hosts: [report, missing], sessions, self } }))
    expect(r.hosts).toEqual([report, missing])
    expect(r).not.toHaveProperty('self')
    return r.sessions.map((s: { me: boolean | null }) => s.me)
  }
  expect(await me('s1', ['session', 'list'])).toEqual([true, false])
  expect(await me('elsewhere', ['session', 'show', 's1'])).toEqual([false, false])
  // 내가 누구인지 모르면 아니라고 하지 않는다.
  expect(await me(null, ['session', 'list'])).toEqual([null, null])
  expect(JSON.parse(await print(['host', 'list', '--json']))).toEqual({ hosts: [hostRow] })
  expect(JSON.parse(await print(['worktree', 'list', '--json']))).toEqual({ hosts: [report], worktrees: [worktree] })
  expect(JSON.parse(await print(['worktree', 'current', '--json']))).toEqual({ worktree })
})

test('내 세션 ID를 함께 보낸다', async () => {
  for (const [argv, path] of [
    [['session', 'list', '--status', 'idle'], '/sessions?status=idle&me=now'],
    [['session', 'show', 's1'], '/sessions/s1?me=now'],
  ] as const) {
    const r = rig({ me: 'now' })
    expect(await run([...argv], r.io)).toBe(0)
    expect(r.calls[0]!.url).toBe(`http://127.0.0.1:47800/cli/v1${path}`)
  }
})

test('제목과 답변으로 다른 줄·칸·화면을 흉내 내지 못한다', async () => {
  const evil = {
    ...session,
    title: 'a\nb\u001b[2J \u0007 가짜 \u0007 (나)\u202e',
    lastMessage: '첫\u001b[2J\r\n! mini: 가짜\u0007',
  }
  const reply = { hosts: [report], sessions: [evil], self: null }
  expect(await print(['session', 'list'], { reply })).toBe('mac  krill  본체  claude  working  a b [2J 가짜 (나)  s1\n')
  const show = await print(['session', 'show', 's1'], { reply })
  expect(show).toContain('제목: a b [2J 가짜 (나)\n')
  expect(show.endsWith('\n  첫[2J\n  ! mini: 가짜\n')).toBe(true)
  const t = await print(['ticket', 'list'], { reply: { tickets: [{ ...ticket, title: 'x\u001b[2J' }] } })
  expect(t).toBe('PIT-12  review  x [2J  서하\n')
  const bad = rig({ status: 502, reply: { code: 'orca_error', message: 'mini\u001b[2J\n가짜 줄' } })
  expect(await run(['session', 'list'], bad.io)).toBe(1)
  expect(bad.err()).toBe('mini [2J 가짜 줄\n')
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
])('잘못된 사용법은 서버를 부르지 않는다: %j', async (...argv) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(2)
  expect(r.calls).toEqual([])
  expect(r.out()).toBe('')
})

test('조회에 실패하면 이유를 stderr에 내고 1로 끝낸다', async () => {
  const r = rig({ status: 502, reply: { code: 'orca_error', message: 'mini: 연결이 끊겼다.' } })
  expect(await run(['session', 'list', '--host', 'mini'], r.io)).toBe(1)
  expect(r.err()).toBe('mini: 연결이 끊겼다.\n')
  expect(r.out()).toBe('')
})

test('세션을 볼 때 명령으로 멈추거나 닫은 기록을 함께 낸다', async () => {
  const at = new Date(2026, 11, 25, 14, 3).getTime()
  const marks = [
    { act: 'stop', done: true, by: 'mac / krill / main / claude (세션 me)', at },
    { act: 'close', done: false, by: 'mac\n가짜', at },
  ]
  const reply = { hosts: [report], sessions: [session], self: null, marks }
  expect((await print(['session', 'show', 's1'], { reply })).split('\n\n').at(-1)).toBe(
    '명령으로 멈추거나 닫은 기록:\n' +
      '  2026-12-25 14:03 멈춤: mac / krill / main / claude (세션 me)\n' +
      '  2026-12-25 14:03 닫음(확인 못 함): mac 가짜\n',
  )
  expect(JSON.parse(await print(['session', 'show', 's1', '--json'], { reply })).marks).toEqual(marks)
})
