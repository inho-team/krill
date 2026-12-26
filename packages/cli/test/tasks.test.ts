import type { CliTask } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { doneTask as done, netError, REQUEST, rig, started, taskId as ID, work } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1'
const OTHER = '11111111-2222-4333-8444-555555555555'
const here = { cwd: '/p/krill/src', real: '/p/krill/src' }
const body = ['--body-file', '-']
const start = ['task', 'start', '--agent', 'codex', '--title', 'Fix sign-in', ...body]
const send = ['task', 'send', ID, ...body]
const wait = ['task', 'wait', ID]

test('start: sends the new worktree and the caller, and says not to wait', async () => {
  const r = rig({ stdin: 'Work to do', me: 'me-1', reply: { started } })
  const argv = [...start, '--new', 'fix', '--from', 'r1::/p/krill', '--base', 'main', '--model', 'm1', '--host', 'mac']
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: REQUEST,
    title: 'Fix sign-in',
    body: 'Work to do',
    agent: 'codex',
    model: 'm1',
    host: 'mac',
    fresh: { name: 'fix', from: 'r1::/p/krill', base: 'main' },
    from: { me: 'me-1', here },
  })
  expect(r.out()).toBe(
    `Handed out: the result will be reported to this chat when it ends. You do not have to wait.\nTask: ${ID}\nDevice: mac\nWorktree: r1::/p/fix (newly created)\nSession: krill-${REQUEST}\n`,
  )
})

test('start: leaves out the place when none is given, and sends a given worktree as is', async () => {
  const plain = rig({ stdin: 'a', reply: { started: { ...started, task: { ...work, made: false } } } })
  expect(await run([...start, '--retry', OTHER], plain.io)).toBe(0)
  expect(plain.calls[0]!.body).toEqual({
    requestId: OTHER,
    title: 'Fix sign-in',
    body: 'a',
    agent: 'codex',
    from: { here },
  })
  expect(plain.out()).toContain('Worktree: r1::/p/fix\n')
  const there = rig({ stdin: 'a', reply: { started } })
  expect(await run([...start, '--worktree', 'r1::/p/krill', '--host', 'mac'], there.io)).toBe(0)
  expect(there.calls[0]!.body).toMatchObject({ worktreeId: 'r1::/p/krill', host: 'mac' })
})

test('start: gives the command to wait when the chat cannot be notified', async () => {
  const r = rig({ stdin: 'a', reply: { started: { ...started, tell: 'wait' } } })
  expect(await run(start, r.io)).toBe(0)
  expect(r.out()).toContain(`Handed out: this chat cannot be notified. Wait with pitter task wait ${ID}.\n`)
})

test.each([
  [{ left: 2 }, '! The new worktree does not have 2 uncommitted change(s).\n'],
  [{ left: null }, '! Could not check whether there are uncommitted changes.\n'],
  [
    { setupSkipped: true },
    '! The setup script was not run. It may be turned off in the repository settings or need approval in orca.\n',
  ],
  [{ baseChanged: true }, '! It branched from a different base than requested. Check the branch.\n'],
])('start: what to know about the new worktree %j', async (extra, text) => {
  const r = rig({ stdin: 'a', reply: { started: { ...started, ...extra } } })
  expect(await run([...start, '--new', 'fix'], r.io)).toBe(0)
  expect(r.out().endsWith(`Session: krill-${REQUEST}\n${text}`)).toBe(true)
})

test.each([
  ['--new with --worktree', [...start, '--new', 'a', '--worktree', 'w']],
  ['--from without --new', [...start, '--from', 'w']],
  ['--base without --new', [...start, '--base', 'main']],
  ['--host without a place', [...start, '--host', 'mini']],
  ['--new --host without --from', [...start, '--new', 'a', '--host', 'mini']],
  ['empty --new', [...start, '--new', '']],
  ['empty --model', [...start, '--model', ' ']],
  ['no title', ['task', 'start', '--agent', 'codex', ...body]],
  ['no agent', ['task', 'start', '--title', 'a', ...body]],
  ['no body', ['task', 'start', '--agent', 'codex', '--title', 'a']],
  ['unknown command', ['task', 'pause', ID]],
  ['--effort without a model', [...start, '--effort', 'high']],
  ['stop with something that is not a task ID', ['task', 'stop', 'PIT-1']],
  ['retry with an empty --agent', ['task', 'retry', ID, '--agent', ' ']],
  ['not a task ID', ['task', 'show', 'PIT-1']],
  ['wait that is too long', [...wait, '--timeout', '601']],
])('usage error: %s', async (_name, argv) => {
  const r = rig({ stdin: 'a' })
  expect(await run(argv, r.io)).toBe(2)
  expect(r.err()).not.toContain('Unknown command: task')
  expect(r.calls).toEqual([])
})

test('list: only mine or all, with the state and undelivered news', async () => {
  const tasks: CliTask[] = [
    { ...work, now: 'attention' },
    { ...work, now: 'unknown', title: 'second\u001b[31m one\nline' },
    { ...work, state: 'question', news: { state: 'question', answer: null, cut: false, held: true } },
  ]
  const r = rig({ me: 'me 1', reply: { tasks } })
  expect(await run(['task', 'list'], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'GET', url: `${BASE}/tasks?me=me+1` }])
  const [a, b, c] = r.out().split('\n')
  expect(a).toBe(`${ID}  waiting for a person  mac  Fix sign-in`)
  expect(b).toContain(`${ID}  could not check  mac  second`)
  expect(b).not.toContain('\u001b')
  expect(c).toBe(`${ID}  question  mac  Fix sign-in  (not reported to the chat yet)`)
  const all = rig({ reply: { tasks: [] } })
  expect(await run(['task', 'list', '--all'], all.io)).toBe(0)
  expect(all.calls[0]!.url).toBe(`${BASE}/tasks?all=1`)
  expect(all.out()).toBe('No tasks were handed out.\n')
})

test.each([
  ['starting', 'starting'],
  ['working', 'working'],
  ['done', 'done'],
  ['not_done', 'not done'],
  ['question', 'question'],
  ['stopped', 'stopped without a result line'],
  ['failed', 'turn failed'],
  ['closed', 'session closed'],
  ['dropped', 'no longer waiting'],
] as const)('state %s is %s', async (state, text) => {
  const r = rig({ reply: { tasks: [{ ...work, state }] } })
  await run(['task', 'list'], r.io)
  expect(r.out()).toContain(`  ${text}  mac`)
})

test('show: the task and the latest news, with control characters removed from the answer', async () => {
  const news = { state: 'done' as const, answer: 'Fixed.\n\u001b[2Jend', cut: true, held: true }
  const r = rig({ reply: { task: { ...done, news } } })
  expect(await run(['task', 'show', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'GET', url: `${BASE}/tasks/${ID}` }])
  expect(r.out()).toContain(
    `Title: Fix sign-in\nTask: ${ID}\nState: done\nDevice: mac\nWorktree: r1::/p/fix (newly created)\nAgent: codex\nSession: krill-${REQUEST}\n\nLatest news: done (not reported to the chat yet)\n  Fixed.\n  `,
  )
  expect(r.out()).not.toContain('\u001b')
  expect(r.out()).toContain(
    `! The answer is long, so only the beginning is included. Read the rest with pitter session read krill-${REQUEST}.\n`,
  )
})

test.each([
  ['done', 0],
  ['not_done', 1],
  ['question', 1],
  ['stopped', 1],
  ['failed', 1],
  ['closed', 1],
  ['dropped', 1],
] as const)('wait: %s gives exit code %i', async (state, code) => {
  const reply = { task: { ...done, state, news: { ...done.news!, state } }, timedOut: false }
  const r = rig({ reply, me: 'me-1' })
  expect(await run(wait, r.io)).toBe(code)
  expect(r.calls).toMatchObject([
    { method: 'POST', url: `${BASE}/tasks/${ID}/wait`, body: { me: 'me-1', timeoutMs: 50_000 } },
  ])
  expect(r.out()).toContain('Fixed.')
  const asJson = rig({ reply })
  expect(await run([...wait, '--json'], asJson.io)).toBe(code)
  expect(JSON.parse(asJson.out())).toEqual(reply)
})

/** The clock moves by ms each time it asks. */
function slow(results: [object, number][]) {
  let now = 1_000
  return rig({
    now: () => now,
    replies: results.map(([r, ms]) => () => {
      now += ms
      return r
    }),
  })
}

test('a long wait asks in slices of 50 seconds', async () => {
  const late = { task: work, timedOut: true }
  const r = slow([
    [late, 50_000],
    [late, 50_000],
    [{ task: done, timedOut: false }, 3_000],
  ])
  expect(await run([...wait, '--timeout', '120'], r.io)).toBe(0)
  expect(r.calls.map((c) => (c.body as { timeoutMs: number }).timeoutMs)).toEqual([50_000, 50_000, 20_000])
})

test.each([
  ['ok', 'Timed out: working. Do not hand it out again. Wait again with the same command.\n'],
  ['attention', 'Timed out: waiting for a person. The agent is waiting for an approval or an answer. Tell the user.\n'],
  ['unknown', 'Timed out: could not check. Do not hand it out again. Wait again with the same command.\n'],
] as const)('reports the %s state when the waiting time runs out', async (now, text) => {
  const late = { task: { ...work, now }, timedOut: true }
  const r = slow([
    [late, 50_000],
    [late, 9_500],
  ])
  expect(await run(wait, r.io)).toBe(1)
  expect(r.calls).toHaveLength(2)
  expect(r.out()).toBe(text)
})

test('send more and drop', async () => {
  const r = rig({ stdin: 'Answer', me: 'me-1', reply: { task: work } })
  expect(await run(send, r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/messages` }])
  expect(r.calls[0]!.body).toEqual({ requestId: REQUEST, body: 'Answer', from: { me: 'me-1', here } })
  expect(r.out()).toBe(`Sent more: Fix sign-in\nTask: ${ID}\nState: working\n`)
  const d = rig({ me: 'me-1', reply: { task: { ...work, state: 'dropped' } } })
  expect(await run(['task', 'drop', ID], d.io)).toBe(0)
  expect(d.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/drop`, body: { me: 'me-1' } }])
  expect(d.out()).toBe(
    `No longer waiting: Fix sign-in\nTask: ${ID}\nThe agent and the worktree stay as they are (session krill-${REQUEST}).\n`,
  )
})

test('when it is unknown whether it was handled, tells the caller to run again with the same request ID', async () => {
  const timeout = Object.assign(new Error('x'), { name: 'TimeoutError' })
  for (const argv of [start, send])
    for (const r of [
      rig({ stdin: 'a', fail: timeout }),
      rig({
        stdin: 'a',
        status: 504,
        reply: { code: 'outcome_unknown', message: 'mini: It is unknown whether it was handled.' },
      }),
    ]) {
      expect(await run(argv, r.io)).toBe(1)
      expect(r.err()).toContain(`--retry ${REQUEST}`)
    }
})

test('when the server answers a repeated start, shows only that message', async () => {
  const message =
    'It is unknown whether the worktree was created, and orca has no record. Hand it out as a new request without --retry.'
  const r = rig({ stdin: 'a', status: 404, reply: { code: 'not_found', message } })
  expect(await run([...start, '--new', 'a', '--retry', OTHER], r.io)).toBe(1)
  expect(r.err()).toBe(`${message}\n`)
})

test('when a repeated request does not reach the server, says that the first result is still unknown', async () => {
  for (const argv of [start, send]) {
    const r = rig({ stdin: 'a', fail: netError('ECONNREFUSED') })
    expect(await run([...argv, '--retry', OTHER], r.io)).toBe(1)
    expect(r.err()).toContain('It is still unknown')
    expect(r.err()).toContain(`--retry ${OTHER}`)
  }
})

test('for a task left without starting, says how to continue it', async () => {
  const stuck: CliTask = { ...work, state: 'starting' }
  const how = `Run the same task start command again with --retry ${REQUEST}.`
  const list = rig({ reply: { tasks: [stuck, work] } })
  await run(['task', 'list'], list.io)
  expect(list.out().split(how)).toHaveLength(2)
  const show = rig({ reply: { task: stuck } })
  await run(['task', 'show', ID], show.io)
  expect(show.out()).toContain(how)
  const late = { task: stuck, timedOut: true }
  const waited = slow([
    [late, 50_000],
    [late, 9_500],
  ])
  expect(await run(wait, waited.io)).toBe(1)
  expect(waited.out()).toContain(how)
  expect(waited.out()).not.toContain('Wait again')
})

test('start: sends the effort together with the model', async () => {
  const r = rig({ stdin: 'a', reply: { started } })
  expect(await run([...start, '--model', 'm1', '--effort', 'high'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toMatchObject({ model: 'm1', effort: 'high' })
})

const halted: CliTask = { ...work, state: 'halted' }

test('stop: 0 only when confirmed, and says how to continue', async () => {
  const r = rig({ me: 'me-1', reply: { task: halted, outcome: 'halted', queued: false } })
  expect(await run(['task', 'stop', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/stop`, body: { me: 'me-1' } }])
  expect(r.out()).toBe(
    `Stopped: ${work.title}\nTask: ${ID}\nState: stopped\n` +
      `The chat and the worktree stay as they are (session krill-${REQUEST}). Continue with pitter task send, or hand it out again with pitter task retry.\n`,
  )
  const late = rig({ reply: { task: work, outcome: 'unconfirmed', queued: false } })
  expect(await run(['task', 'stop', ID], late.io)).toBe(1)
  expect(late.out()).toContain('Sent the stop, but could not confirm that it stopped')
  expect(late.out()).toContain(`pitter session read krill-${REQUEST}`)
})

test('stop: tells about a queued text and a turn that already ended', async () => {
  const queued = rig({ reply: { task: halted, outcome: 'halted', queued: true } })
  expect(await run(['task', 'stop', ID], queued.io)).toBe(0)
  expect(queued.out()).toContain('! The last text sent is still queued. It will also run when the next text is sent.\n')
  const settled = rig({ reply: { task: done, outcome: 'settled', queued: false } })
  expect(await run(['task', 'stop', ID], settled.io)).toBe(0)
  expect(settled.out()).toBe(`The turn ended before the stop: ${done.title}\nTask: ${ID}\nState: done\n`)
  const json = rig({ reply: { task: halted, outcome: 'halted', queued: false } })
  expect(await run(['task', 'stop', ID, '--json'], json.io)).toBe(0)
  expect(JSON.parse(json.out())).toMatchObject({ outcome: 'halted', task: { state: 'halted' } })
})

test('close: says that the worktree and the history stay, and show marks it as closed', async () => {
  const closed: CliTask = { ...done, chatClosed: true, effort: 'high', retryOf: 'tk_a', retriedBy: 'tk_b' }
  const r = rig({ me: 'me-1', reply: { task: closed } })
  expect(await run(['task', 'close', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/close`, body: { me: 'me-1' } }])
  expect(r.out()).toBe(
    `Chat closed: ${done.title}\nTask: ${ID}\nThe worktree and the conversation history stay as they are (${done.worktreeId}).\n`,
  )
  const show = rig({ reply: { task: closed } })
  await run(['task', 'show', ID], show.io)
  expect(show.out()).toContain(`Session: krill-${REQUEST} (chat closed)\n`)
  expect(show.out()).toContain('Effort: high\n')
  expect(show.out()).toContain('Previous task: tk_a\n')
  expect(show.out()).toContain('Handed out again as: tk_b\n')
})

test('retry: sends only what was given, and continues the same request when the result is unknown', async () => {
  const r = rig({ me: 'me-1', reply: { started } })
  expect(await run(['task', 'retry', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/retry` }])
  expect(r.calls[0]!.body).toEqual({ requestId: REQUEST, from: { me: 'me-1', here } })
  expect(r.out()).toContain('Again: Handed out: the result will be reported to this chat when it ends.')
  expect(r.out()).toContain(`Previous task: ${ID}\n`)

  const full = rig({ stdin: 'New body', reply: { started } })
  const argv = ['task', 'retry', ID, '--agent', 'claude', '--model', 'm2', '--effort', 'low', ...body, '--retry', OTHER]
  expect(await run(argv, full.io)).toBe(0)
  expect(full.calls[0]!.body).toEqual({
    requestId: OTHER,
    body: 'New body',
    agent: 'claude',
    model: 'm2',
    effort: 'low',
    from: { here },
  })

  const lost = rig({
    status: 504,
    reply: { code: 'outcome_unknown', message: 'mac: It is unknown whether it was handled.' },
  })
  expect(await run(['task', 'retry', ID], lost.io)).toBe(1)
  expect(lost.err()).toContain(`--retry ${REQUEST}`)
})

test('names of the new states', async () => {
  const r = rig({ reply: { tasks: [halted, { ...work, state: 'retried' }] } })
  await run(['task', 'list', '--all'], r.io)
  expect(r.out()).toContain('stopped')
  expect(r.out()).toContain('handed out again')
})
