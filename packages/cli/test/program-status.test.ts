import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { asked, doneTask, netError, REQUEST, rig, taskId, videoJob, work } from './helpers.js'

const osc = (s: string) => `\x1b]7501;${s.replace(/^state=\w+/, '$&:app=pitter')}\x1b\\`
const WORKING = osc('state=working')
const DONE = osc('state=done')
const ERROR = osc('state=error')
const CLEAR = osc('state=clear')

const body = ['--body-file', '-']
const sessionWait = ['session', 'wait', REQUEST]
const taskWait = ['task', 'wait', taskId]
const videoWait = ['video', 'wait', videoJob.id]
const LONG = [
  sessionWait,
  taskWait,
  videoWait,
  ['session', 'start', '--agent', 'claude', '--worktree', 'w', ...body],
  ['task', 'start', '--agent', 'codex', '--title', '고치기', ...body],
  ['task', 'retry', taskId],
]

test.each(LONG)('%s %s: 터미널에서는 시작과 끝을 알린다', async (...argv) => {
  const r = rig({ stdin: 'a', tty: true })
  expect(await run(argv, r.io)).toBe(0)
  expect(r.err()).toBe(WORKING + DONE)
  expect(r.out()).not.toContain('\x1b')
})

test.each(LONG)('%s %s: 터미널이 아니거나 --json이면 쓰지 않는다', async (...argv) => {
  for (const [tty, extra] of [
    [false, []],
    [undefined, []],
    [true, ['--json']],
  ] as const) {
    const r = rig({ stdin: 'a', ...(tty === undefined ? {} : { tty }) })
    expect(await run([...argv, ...extra], r.io)).toBe(0)
    expect(r.out() + r.err()).not.toContain('\x1b')
  }
})

const waited = (over: object) => ({ wait: { ...asked, ...over } })
const timedOut = { status: 'timed_out', stage: 'turn_running' }

test.each([
  ['승인 대기', sessionWait, waited({ ...timedOut, blockedOn: 'permission' }), osc('state=blocked:kind=permission')],
  ['질문 대기', sessionWait, waited({ ...timedOut, blockedOn: 'question' }), osc('state=blocked:kind=question')],
  ['사람 대기', sessionWait, waited({ ...timedOut, blockedOn: 'person' }), osc('state=blocked')],
  ['차례 실패', sessionWait, waited({ status: 'done', outcome: 'failure', shared: false }), ERROR],
  [
    '맡은 쪽의 질문',
    taskWait,
    { task: { ...work, state: 'question' }, timedOut: false },
    osc('state=blocked:kind=question'),
  ],
  ['못 끝낸 일', taskWait, { task: { ...work, state: 'not_done' }, timedOut: false }, ERROR],
  ['영상 실패', videoWait, { job: { ...videoJob, status: 'failed' } }, ERROR],
])('%s', async (_name, argv, reply, last) => {
  const r = rig({ reply, tty: true })
  expect(await run(argv, r.io)).toBe(1)
  expect(r.err()).toBe(WORKING + last)
})

test('시간이 지난 것은 실패로 알리지 않는다', async () => {
  for (const [argv, reply] of [
    [sessionWait, waited(timedOut)],
    [taskWait, { task: work, timedOut: true }],
    [videoWait, { job: { ...videoJob, status: 'running' } }],
  ] as const) {
    let t = 0
    const r = rig({ reply, tty: true, now: () => (t += 700) })
    expect(await run([...argv, '--timeout', '1'], r.io)).toBe(1)
    expect(r.err()).toBe(WORKING + CLEAR)
  }
})

test('기다리는 동안 달라졌을 때만 다시 알린다', async () => {
  const at = (now: string) => () => ({ task: { ...work, now }, timedOut: true })
  const r = rig({
    tty: true,
    replies: [at('ok'), at('attention'), at('attention'), at('ok'), () => ({ task: doneTask, timedOut: false })],
  })
  expect(await run(taskWait, r.io)).toBe(0)
  expect(r.err()).toBe(WORKING + osc('state=blocked') + WORKING + DONE)
})

test('요청이 실패하면 오류로 알리고, 사용법이 틀리면 아무것도 알리지 않는다', async () => {
  const failed = rig({ tty: true, fail: netError('ECONNREFUSED') })
  expect(await run(taskWait, failed.io)).toBe(1)
  expect(failed.err().startsWith(WORKING + ERROR)).toBe(true)
  const wrong = rig({ tty: true })
  expect(await run([...taskWait, '--timeout', '9999'], wrong.io)).toBe(2)
  expect(wrong.err()).not.toContain('\x1b')
})
