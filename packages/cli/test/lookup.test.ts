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
  [['worktree', 'current'], '/worktrees/current?path=%2Fp%2Fkrill%2Fsrc'],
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
  const reply = { hosts: [{ ...report, truncated: true }, missing], sessions: [noId, session] }
  expect(await print(['session', 'list'], { reply, me: 's1' })).toBe(
    'mac  -  본체  -  attention  -  -\n' +
      'mac  krill  본체  claude  working  조회 설계  s1  (나)\n' +
      '! mac: 목록이 길어 일부만 읽었다.\n' +
      '! mini: 연결이 끊겼다.\n',
  )
})

test('비어 있어도 읽지 못한 기기를 함께 알린다', async () => {
  const hosts = [report, missing]
  expect(await print(['session', 'list'], { reply: { hosts, sessions: [] } })).toBe(
    '세션이 없다.\n! mini: 연결이 끊겼다.\n',
  )
  expect(await print(['worktree', 'list'], { reply: { hosts, worktrees: [] } })).toBe(
    '워크트리가 없다.\n! mini: 연결이 끊겼다.\n',
  )
})

test('세션 하나는 마지막 답변까지 낸다', async () => {
  expect(await print(['session', 'show', 's1'], { me: 's1' })).toBe(
    '제목: 조회 설계\n기기: mac\n저장소: krill\n작업공간: 본체\n워크트리: r1::/p/krill\n에이전트: claude\n종류: chat\n상태: working\nID: s1  (나)\n\n마지막 답변(일부일 수 있음):\n첫 줄\n둘째 줄\n',
  )
  const two = await print(['session', 'show', 's1'], {
    reply: { hosts: [report, missing], sessions: [session, { ...session, lastMessage: null }] },
  })
  expect(two.match(/^제목:/gm)).toHaveLength(2)
  expect(two.match(/마지막 답변/g)).toHaveLength(1)
  expect(two).toMatch(/! mini: 연결이 끊겼다\.\n$/)
})

test('--json은 JSON만 내고 나를 표시한다', async () => {
  const reply = { hosts: [report, missing], sessions: [session, { ...session, id: null }] }
  const list = JSON.parse(await print(['session', 'list', '--json'], { reply, me: 's1' }))
  expect(list.hosts).toEqual([report, missing])
  expect(list.sessions.map((s: { me: boolean }) => s.me)).toEqual([true, false])
  // 변수가 없으면 이름 없는 세션도 나로 보지 않는다.
  const anon = JSON.parse(await print(['session', 'show', 's1', '--json'], { reply }))
  expect(anon.sessions.map((s: { me: boolean }) => s.me)).toEqual([false, false])
  expect(JSON.parse(await print(['host', 'list', '--json']))).toEqual({ hosts: [hostRow] })
  expect(JSON.parse(await print(['worktree', 'list', '--json']))).toEqual({ hosts: [report], worktrees: [worktree] })
  expect(JSON.parse(await print(['worktree', 'current', '--json']))).toEqual({ worktree })
})

test('제어 문자로 다른 줄이나 화면을 흉내 내지 못한다', async () => {
  const evil = { ...session, title: 'a\nb\u001b[2J\u009b', lastMessage: '첫\u001b[2J\r\n둘\u0007' }
  const reply = { hosts: [report], sessions: [evil] }
  expect(await print(['session', 'list'], { reply })).toBe('mac  krill  본체  claude  working  a b[2J  s1\n')
  const show = await print(['session', 'show', 's1'], { reply })
  expect(show).toContain('제목: a b[2J\n')
  expect(show.endsWith('첫[2J\n둘\n')).toBe(true)
  const t = await print(['ticket', 'list'], { reply: { tickets: [{ ...ticket, title: 'x\u001b[2J' }] } })
  expect(t).toBe('KRL-12  review  x[2J  서하\n')
})

test.each([
  ['session', 'list', '--status', 'done'],
  ['session', 'show'],
  ['session', 'show', ''],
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
