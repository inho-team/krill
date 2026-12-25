import type { CliEntry } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { asked, halt, netError, replyFor, REQUEST, rig, sent } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1'
const OTHER = '11111111-2222-4333-8444-555555555555'
const body = ['--body-file', '-']
const start = ['session', 'start', '--agent', 'claude', '--worktree', 'r1::/p/krill', ...body]
const send = ['session', 'send', 's/1', ...body]
const wait = ['session', 'wait', REQUEST]

test('팀원으로 열 때는 엔진 대신 팀원 ID를 보낸다', async () => {
  const r = rig({ stdin: '안녕' })
  await run(['session', 'start', '--member', 'm1', '--worktree', 'w', ...body], r.io)
  expect(r.calls[0]!.body).toMatchObject({ member: 'm1', worktreeId: 'w' })
  expect(r.calls[0]!.body).not.toHaveProperty('agent')
})

test('보내기: 요청 ID와 부른 쪽을 함께 보낸다', async () => {
  const r = rig({ stdin: '안녕', me: 'me-1' })
  expect(await run([...send, '--host', 'mini'], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/sessions/s%2F1/messages` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: REQUEST,
    body: '안녕',
    host: 'mini',
    from: { me: 'me-1', here: { cwd: '/p/krill/src', real: '/p/krill/src' } },
  })
  expect(r.out()).toBe(`보냄: 상대의 지금 차례가 끝나면 전달된다.\n기기: mac\n세션: s1\n요청 ID: ${REQUEST}\n`)
})

test('시작: 에이전트와 워크트리를 보내고, 자기 ID를 모르면 넣지 않는다', async () => {
  const r = rig({ stdin: '안녕', reply: { sent: { ...sent, delivery: 'submitted' } } })
  expect(await run([...start, '--retry', OTHER], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/sessions` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: OTHER,
    body: '안녕',
    from: { here: { cwd: '/p/krill/src', real: '/p/krill/src' } },
    agent: 'claude',
    worktreeId: 'r1::/p/krill',
  })
  expect(r.out()).toContain('시작함: 새 채팅에 첫 글을 전달했다.\n')
})

test('처리됐는지 모르면 같은 요청 ID로 다시 부르게 한다', async () => {
  const timeout = Object.assign(new Error('x'), { name: 'TimeoutError' })
  for (const argv of [send, start])
    for (const r of [
      rig({ stdin: 'a', fail: timeout }),
      rig({ stdin: 'a', fail: netError('ECONNRESET') }),
      rig({ stdin: 'a', status: 504, reply: { code: 'outcome_unknown', message: 'mini: 처리됐는지 알 수 없다.' } }),
    ]) {
      expect(await run(argv, r.io)).toBe(1)
      expect(r.err()).toContain('보냈는지 알 수 없다')
      expect(r.err()).toContain(`--retry ${REQUEST}`)
    }
})

test('보내지 않은 것이 확실하면 --retry를 안내하지 않는다', async () => {
  for (const r of [
    rig({ stdin: 'a', noFile: true }),
    rig({ stdin: 'a', fail: netError('ECONNREFUSED') }),
    rig({ stdin: 'a', status: 400, reply: { code: 'bad_request', message: '자기 자신에게는 보낼 수 없다.' } }),
  ]) {
    expect(await run(send, r.io)).toBe(1)
    expect(r.err()).not.toContain('--retry')
  }
})

test('다시 부른 요청이 실패하면 처음 글의 결과는 아직 모른다고 알린다', async () => {
  for (const r of [
    rig({ stdin: 'a', fail: netError('ECONNREFUSED') }),
    rig({ stdin: 'a', status: 404, reply: { code: 'not_found', message: '세션이 없다: s/1' } }),
  ]) {
    expect(await run([...send, '--retry', OTHER], r.io)).toBe(1)
    expect(r.err()).toContain('처음 보낸 글이 도착했는지는 아직 모른다')
    expect(r.err()).toContain(`--retry ${OTHER}`)
  }
})

test('빈 본문은 보내지 않는다', async () => {
  const r = rig({ stdin: ' \n' })
  expect(await run(send, r.io)).toBe(1)
  expect(r.err()).toBe('본문이 비어 있어 보내지 않았다.\n')
  expect(r.calls).toEqual([])
})

const done = { status: 'done', outcome: 'success', shared: false }
const late = { status: 'timed_out', stage: 'turn_running' }

test.each([
  [done, 0, '끝남: 상대가 답했다.'],
  [{ ...done, shared: true }, 0, '다른 메시지와 같은 차례에 처리됐다.'],
  [{ ...done, outcome: 'failure' }, 1, '끝남: 상대의 차례가 실패했다.'],
  [{ ...done, outcome: 'cancellation' }, 1, '끝남: 상대의 차례가 취소됐다.'],
  [{ ...late, blockedOn: 'permission' }, 1, '사람의 승인을 기다린다'],
  [{ ...late, blockedOn: 'question' }, 1, '사람의 답을 기다린다'],
  [{ status: 'timed_out', stage: 'queued', blockedOn: 'person' }, 1, '멈춤: 상대가 사람을 기다린다'],
  [{ status: 'unproven', reason: 'host_stopped' }, 1, 'host_stopped'],
  [{ status: 'fenced', reason: 'context_replaced' }, 1, 'context_replaced'],
  [{ status: 'refused', reason: 'rejected_before_turn' }, 1, 'rejected_before_turn'],
])('대기 결과 %j', async (result, code, text) => {
  const r = rig({ reply: { wait: { ...asked, ...result } } })
  expect(await run(wait, r.io)).toBe(code)
  expect(r.out()).toContain(text)
  // 승인이나 질문에서 멈췄으면 남은 시간이 있어도 다시 묻지 않는다.
  expect(r.calls).toHaveLength(1)
  const asJson = rig({ reply: { wait: { ...asked, ...result } } })
  expect(await run([...wait, '--json'], asJson.io)).toBe(code)
  expect(JSON.parse(asJson.out())).toEqual({ wait: { ...asked, ...result } })
})

/** 물을 때마다 시계가 ms만큼 간다. */
function slow(results: [object, number][]) {
  let now = 1_000
  return rig({
    now: () => now,
    replies: results.map(([r, ms]) => () => {
      now += ms
      return { wait: { ...asked, ...r } }
    }),
  })
}
const slices = (r: ReturnType<typeof rig>) => r.calls.map((c) => new URL(c.url).searchParams.get('timeoutMs'))

test('긴 대기는 50초씩 나눠 묻는다', async () => {
  const r = slow([
    [late, 50_000],
    [late, 50_000],
    [done, 3_000],
  ])
  expect(await run([...wait, '--timeout', '600', '--host', 'mini'], r.io)).toBe(0)
  expect(slices(r)).toEqual(['50000', '50000', '50000'])
  expect(r.calls[0]!.url).toBe(`${BASE}/requests/${REQUEST}/wait?timeoutMs=50000&host=mini`)
})

test.each([
  ['queued', '아직 상대의 차례를 기다린다'],
  ['submitted', '전달됐지만 아직 시작하지 않았다'],
  ['turn_running', '상대가 아직 일하는 중이다'],
])('기본 60초가 지나면 %s 상태와 다시 기다리는 법을 알린다', async (stage, text) => {
  // 남은 시간이 1초도 안 되면 다시 묻지 않는다. orca가 읽기 전에 시간이 끝나 결과를 모른다고 답한다.
  const r = slow([
    [{ ...late, stage }, 50_000],
    [{ ...late, stage }, 9_500],
  ])
  expect(await run(wait, r.io)).toBe(1)
  expect(slices(r)).toEqual(['50000', '10000'])
  expect(r.out()).toContain(text)
  expect(r.out()).toContain('다시 보내지 말고')
})

test('읽기: 글을 들여 쓰고 제어 문자를 지운다', async () => {
  const cut = { shortened: false }
  const entries: CliEntry[] = [
    { kind: 'message', role: 'user', text: '질문\nassistant:', ...cut },
    { kind: 'message', role: 'assistant', text: '답\u001b[2J', shortened: true },
    { kind: 'tool', name: 'Bash', state: 'completed', ...cut },
    { kind: 'approval', text: '실행?', pending: true, ...cut },
    { kind: 'question', text: '어느 것?', pending: false, ...cut },
    { kind: 'error', text: '끊김', ...cut },
  ]
  const read = { hostId: 'h1', host: 'mac', sessionId: 's1', kind: 'chat', entries, limited: true }
  const r = rig({ reply: { read } })
  expect(await run(['session', 'read', 's1', '--limit', '5'], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/sessions/s1/entries?limit=5` })
  expect(r.out()).toBe(
    'user:\n  질문\n  assistant:\n' +
      'assistant (줄인 글):\n  답[2J\n' +
      '도구: Bash  completed\n' +
      '승인 요청 (대기 중):\n  실행?\n' +
      '질문:\n  어느 것?\n' +
      '오류:\n  끊김\n' +
      '! 대화의 일부만 읽었다.\n',
  )
  const empty = rig()
  await run(['session', 'read', 's1'], empty.io)
  expect(empty.calls[0]!.url).toContain('limit=20')
  expect(empty.out()).toBe('대화가 없다.\n')
})

test.each([
  [send, `${BASE}/sessions/s%2F1/messages`, true],
  [['session', 'read', 's1'], `${BASE}/sessions/s1/entries`, false],
])('%j --json은 서버 응답만 낸다', async (argv, url, hasBody) => {
  const r = rig({ stdin: 'a' })
  expect(await run([...argv, '--json'], r.io)).toBe(0)
  expect(JSON.parse(r.out())).toEqual(replyFor(url, hasBody))
})

test.each([
  [['session', 'start', '--worktree', 'w', ...body]],
  [['session', 'start', '--agent', 'claude', ...body]],
  [[...start, '--member', 'm1']],
  [['session', 'start', '--member', '', '--worktree', 'w', ...body]],
  [['session', 'start', '--agent', '', '--worktree', 'w', ...body]],
  [['session', 'start', '--agent', 'claude', '--worktree', 'w']],
  [['session', 'send', 's1']],
  [['session', 'send', ...body]],
  [['session', 'send', ' ', ...body]],
  [[...send, '--retry', 'x']],
  [[...send, '--host', '']],
  [['session', 'wait', 's1']],
  ...['0', '601', '1.5', 'a', ''].map((t) => [[...wait, '--timeout', t]]),
  ...['0', '101', 'a'].map((l) => [['session', 'read', 's1', '--limit', l]]),
])('%j는 잘못된 사용법이고 서버를 부르지 않는다', async (argv) => {
  const r = rig({ stdin: 'a' })
  expect(await run(argv, r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('멈추기와 닫기: 부른 쪽을 함께 보내고, 한 번에 하나만 받는다', async () => {
  const from = { me: 'me-1', here: { cwd: '/p/krill/src', real: '/p/krill/src' } }
  for (const [argv, path, input] of [
    [['stop', 's/1'], 'stop', {}],
    [['stop', 's/1', '--host', 'mini'], 'stop', { host: 'mini' }],
    [['close', 's/1'], 'close', { stop: false }],
    [['close', 's/1', '--stop', '--host', 'mini'], 'close', { stop: true, host: 'mini' }],
  ] as const) {
    const r = rig({ me: 'me-1' })
    expect(await run(['session', ...argv], r.io)).toBe(0)
    expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/sessions/s%2F1/${path}` }])
    expect(r.calls[0]!.body).toEqual({ ...input, from })
  }
  for (const argv of [['stop'], ['stop', 'a', 'b'], ['stop', ' '], ['stop', '--all'], ['close', 'a', 'b'], ['close']]) {
    const r = rig()
    expect(await run(['session', ...argv], r.io)).toBe(2)
    expect(r.calls).toEqual([])
  }
})

const WHERE = '조회 설계\n기기: mac\n세션: s1\n'
const KEPT = '대화 기록, 워크트리, 브랜치는 그대로 있다(r1::/p/krill).\n'
const AGAIN = 'pitter session show s1 로 확인하고 같은 명령을 다시 실행한다.\n'
test.each([
  ['stop', {}, 0, `멈춤: ${WHERE}채팅은 그대로 있다.\n`],
  ['stop', { outcome: 'idle' }, 0, `멈출 차례가 없다: ${WHERE}`],
  ['stop', { outcome: 'unstopped' }, 1, `정지를 보냈지만 멈춘 것을 확인하지 못했다: ${WHERE}${AGAIN}`],
  [
    'stop',
    { waited: true, queued: 2, background: 1, ended: 3 },
    0,
    `멈춤: ${WHERE}채팅은 그대로 있다.\n! 사람의 답(승인이나 질문)을 기다리던 채팅이다.\n! 대기 중인 글 2개가 남았다. 다음에 글을 보내면 함께 실행될 수 있다.\n! 멈추면서 백그라운드 작업 3개도 끝났다.\n! 백그라운드 작업 1개가 아직 돈다.\n`,
  ],
  [
    'stop',
    { queued: null, background: null },
    0,
    `멈춤: ${WHERE}채팅은 그대로 있다.\n! 대기 중인 글이 있는지는 알 수 없다.\n! 백그라운드 작업이 있는지는 알 수 없다.\n`,
  ],
  ['close', { outcome: 'closed' }, 0, `채팅 닫음: ${WHERE}${KEPT}`],
  [
    'close',
    { outcome: 'closed', queued: 1, background: 1 },
    0,
    `채팅 닫음: ${WHERE}${KEPT}! 대기 중인 글 1개가 실행되지 않은 채 닫혔다.\n! 백그라운드 작업 1개가 돌던 채로 닫혔다.\n`,
  ],
  [
    'close',
    { outcome: 'already', title: null, queued: null, background: null },
    0,
    '이미 닫혀 있다: (제목 없음)\n기기: mac\n세션: s1\n',
  ],
  [
    'close',
    { outcome: 'unstopped' },
    1,
    `정지를 보냈지만 멈춘 것을 확인하지 못했다: ${WHERE}채팅은 닫지 않았다.\n${AGAIN}`,
  ],
  ['close', { outcome: 'unclosed' }, 1, `닫기를 보냈지만 닫힌 것을 확인하지 못했다: ${WHERE}${AGAIN}`],
] as const)('%s의 답 %j', async (act, over, code, text) => {
  const r = rig({ reply: { halt: { ...halt, ...over } } })
  expect(await run(['session', act, 's1'], r.io)).toBe(code)
  expect(r.out()).toBe(text)
})
