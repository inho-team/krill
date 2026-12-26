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

test('opening as a member sends the member ID instead of the engine', async () => {
  const r = rig({ stdin: 'Hello' })
  await run(['session', 'start', '--member', 'm1', '--worktree', 'w', ...body], r.io)
  expect(r.calls[0]!.body).toMatchObject({ member: 'm1', worktreeId: 'w' })
  expect(r.calls[0]!.body).not.toHaveProperty('agent')
})

test('send: includes the request ID and the caller', async () => {
  const r = rig({ stdin: 'Hello', me: 'me-1' })
  expect(await run([...send, '--host', 'mini'], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/sessions/s%2F1/messages` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: REQUEST,
    body: 'Hello',
    host: 'mini',
    from: { me: 'me-1', here: { cwd: '/p/krill/src', real: '/p/krill/src' } },
  })
  expect(r.out()).toBe(
    `Sent: It will be delivered when the current turn of the agent ends.\nDevice: mac\nSession: s1\nRequest ID: ${REQUEST}\n`,
  )
})

test('start: sends the agent and worktree, and leaves out its own ID when unknown', async () => {
  const r = rig({ stdin: 'Hello', reply: { sent: { ...sent, delivery: 'submitted' } } })
  expect(await run([...start, '--retry', OTHER], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/sessions` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: OTHER,
    body: 'Hello',
    from: { here: { cwd: '/p/krill/src', real: '/p/krill/src' } },
    agent: 'claude',
    worktreeId: 'r1::/p/krill',
  })
  expect(r.out()).toContain('Started: the first text was delivered to the new chat.\n')
})

test('when it is unknown whether it was handled, tells the caller to run again with the same request ID', async () => {
  const timeout = Object.assign(new Error('x'), { name: 'TimeoutError' })
  for (const argv of [send, start])
    for (const r of [
      rig({ stdin: 'a', fail: timeout }),
      rig({ stdin: 'a', fail: netError('ECONNRESET') }),
      rig({
        stdin: 'a',
        status: 504,
        reply: { code: 'outcome_unknown', message: 'mini: It is unknown whether it was handled.' },
      }),
    ]) {
      expect(await run(argv, r.io)).toBe(1)
      expect(r.err()).toContain('It is unknown whether it was sent')
      expect(r.err()).toContain(`--retry ${REQUEST}`)
    }
})

test('does not suggest --retry when it certainly was not sent', async () => {
  for (const r of [
    rig({ stdin: 'a', noFile: true }),
    rig({ stdin: 'a', fail: netError('ECONNREFUSED') }),
    rig({ stdin: 'a', status: 400, reply: { code: 'bad_request', message: 'You cannot send to yourself.' } }),
  ]) {
    expect(await run(send, r.io)).toBe(1)
    expect(r.err()).not.toContain('--retry')
  }
})

test('when a repeated request fails, says that the result of the first text is still unknown', async () => {
  for (const r of [
    rig({ stdin: 'a', fail: netError('ECONNREFUSED') }),
    rig({ stdin: 'a', status: 404, reply: { code: 'not_found', message: 'No such session: s/1' } }),
  ]) {
    expect(await run([...send, '--retry', OTHER], r.io)).toBe(1)
    expect(r.err()).toContain('It is still unknown whether the first text arrived')
    expect(r.err()).toContain(`--retry ${OTHER}`)
  }
})

test('does not send an empty body', async () => {
  const r = rig({ stdin: ' \n' })
  expect(await run(send, r.io)).toBe(1)
  expect(r.err()).toBe('The body is empty, so nothing was sent.\n')
  expect(r.calls).toEqual([])
})

const done = { status: 'done', outcome: 'success', shared: false }
const late = { status: 'timed_out', stage: 'turn_running' }

test.each([
  [done, 0, 'Ended: the agent answered.'],
  [{ ...done, shared: true }, 0, 'It was handled in the same turn as another message.'],
  [{ ...done, outcome: 'failure' }, 1, 'Ended: the turn failed.'],
  [{ ...done, outcome: 'cancellation' }, 1, 'Ended: the turn was canceled.'],
  [{ ...late, blockedOn: 'permission' }, 1, 'waiting for approval from a person'],
  [{ ...late, blockedOn: 'question' }, 1, 'waiting for an answer from a person'],
  [{ status: 'timed_out', stage: 'queued', blockedOn: 'person' }, 1, 'Blocked: the agent is waiting for a person'],
  [{ status: 'unproven', reason: 'host_stopped' }, 1, 'host_stopped'],
  [{ status: 'fenced', reason: 'context_replaced' }, 1, 'context_replaced'],
  [{ status: 'refused', reason: 'rejected_before_turn' }, 1, 'rejected_before_turn'],
])('wait result %j', async (result, code, text) => {
  const r = rig({ reply: { wait: { ...asked, ...result } } })
  expect(await run(wait, r.io)).toBe(code)
  expect(r.out()).toContain(text)
  // If it stopped at an approval or a question, does not ask again even if time is left.
  expect(r.calls).toHaveLength(1)
  const asJson = rig({ reply: { wait: { ...asked, ...result } } })
  expect(await run([...wait, '--json'], asJson.io)).toBe(code)
  expect(JSON.parse(asJson.out())).toEqual({ wait: { ...asked, ...result } })
})

/** The clock moves by ms each time it asks. */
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

test('a long wait asks in slices of 50 seconds', async () => {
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
  ['queued', 'still waiting for its turn'],
  ['submitted', 'was delivered but has not started yet'],
  ['turn_running', 'The agent is still working'],
])('after the default 60 seconds, reports the %s stage and how to wait again', async (stage, text) => {
  // Does not ask again with less than 1 second left. The time would run out before orca reads, and it would answer that the result is unknown.
  const r = slow([
    [{ ...late, stage }, 50_000],
    [{ ...late, stage }, 9_500],
  ])
  expect(await run(wait, r.io)).toBe(1)
  expect(slices(r)).toEqual(['50000', '10000'])
  expect(r.out()).toContain(text)
  expect(r.out()).toContain('Do not send it again')
})

test('read: indents text and removes control characters', async () => {
  const cut = { shortened: false }
  const entries: CliEntry[] = [
    { kind: 'message', role: 'user', text: 'Question\nassistant:', ...cut },
    { kind: 'message', role: 'assistant', text: 'Answer\u001b[2J', shortened: true },
    { kind: 'tool', name: 'Bash', state: 'completed', ...cut },
    { kind: 'approval', text: 'Run it?', pending: true, ...cut },
    { kind: 'question', text: 'Which one?', pending: false, ...cut },
    { kind: 'error', text: 'Cut off', ...cut },
  ]
  const read = { hostId: 'h1', host: 'mac', sessionId: 's1', kind: 'chat', entries, limited: true }
  const r = rig({ reply: { read } })
  expect(await run(['session', 'read', 's1', '--limit', '5'], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({ method: 'GET', url: `${BASE}/sessions/s1/entries?limit=5` })
  expect(r.out()).toBe(
    'user:\n  Question\n  assistant:\n' +
      'assistant (shortened):\n  Answer[2J\n' +
      'Tool: Bash  completed\n' +
      'Approval request (pending):\n  Run it?\n' +
      'Question:\n  Which one?\n' +
      'Error:\n  Cut off\n' +
      '! Only part of the conversation was read.\n',
  )
  const empty = rig()
  await run(['session', 'read', 's1'], empty.io)
  expect(empty.calls[0]!.url).toContain('limit=20')
  expect(empty.out()).toBe('No conversation.\n')
})

test.each([
  [send, `${BASE}/sessions/s%2F1/messages`, true],
  [['session', 'read', 's1'], `${BASE}/sessions/s1/entries`, false],
])('%j --json prints only the server response', async (argv, url, hasBody) => {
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
])('%j is incorrect use and does not call the server', async (argv) => {
  const r = rig({ stdin: 'a' })
  expect(await run(argv, r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('stop and close: send the caller along and take only one at a time', async () => {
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

const WHERE = 'Lookup design\nDevice: mac\nSession: s1\n'
const KEPT = 'The conversation history, worktree and branch stay as they are (r1::/p/krill).\n'
const AGAIN = 'Check with pitter session show s1, then run the same command again.\n'
test.each([
  ['stop', {}, 0, `Stopped: ${WHERE}The chat stays open.\n`],
  ['stop', { outcome: 'idle' }, 0, `No turn to stop: ${WHERE}`],
  ['stop', { outcome: 'unstopped' }, 1, `Sent the stop, but could not confirm that it stopped: ${WHERE}${AGAIN}`],
  [
    'stop',
    { waited: true, queued: 2, background: 1, ended: 3 },
    0,
    `Stopped: ${WHERE}The chat stays open.\n! This chat was waiting for a person's answer (an approval or a question).\n! Queued messages: 2. They may run together with the next message you send.\n! Stopping also ended background jobs (3).\n! Background jobs still running: 1.\n`,
  ],
  [
    'stop',
    { queued: null, background: null },
    0,
    `Stopped: ${WHERE}The chat stays open.\n! It is unknown whether there are queued messages.\n! It is unknown whether there are background jobs.\n`,
  ],
  ['close', { outcome: 'closed' }, 0, `Chat closed: ${WHERE}${KEPT}`],
  [
    'close',
    { outcome: 'closed', queued: 1, background: 1 },
    0,
    `Chat closed: ${WHERE}${KEPT}! Queued messages: 1. They were closed without running.\n! Background jobs running when the chat closed: 1.\n`,
  ],
  [
    'close',
    { outcome: 'already', title: null, queued: null, background: null },
    0,
    'Already closed: (no title)\nDevice: mac\nSession: s1\n',
  ],
  [
    'close',
    { outcome: 'unstopped' },
    1,
    `Sent the stop, but could not confirm that it stopped: ${WHERE}The chat was not closed.\n${AGAIN}`,
  ],
  ['close', { outcome: 'unclosed' }, 1, `Sent the close, but could not confirm that it closed: ${WHERE}${AGAIN}`],
] as const)('answer to %s %j', async (act, over, code, text) => {
  const r = rig({ reply: { halt: { ...halt, ...over } } })
  expect(await run(['session', act, 's1'], r.io)).toBe(code)
  expect(r.out()).toBe(text)
})
