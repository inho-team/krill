import type { AgentState } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { STATUS_REPLY } from '../src/program-status.js'
import { Screen } from '../src/screen.js'
import type { LogRecord } from '../src/session-log.js'

const SIZE = { cols: 80, rows: 24 }
const osc = (body: string) => `\x1b]7501;${body}\x1b\\`
const output = (text: string): LogRecord => ({ type: 'output', data: Buffer.from(text) })

/** Writes to the screen and returns all notices once processing is done. */
async function watch(screen: Screen, ...writes: string[]) {
  const seen: (AgentState | undefined)[] = []
  screen.onAgent((agent) => seen.push(agent))
  for (const text of writes) screen.write(Buffer.from(text))
  await screen.snapshot()
  return seen
}
const states = (seen: (AgentState | undefined)[]) => seen.map((a) => a?.state)

test('the reply that says it is supported goes out before the terminal type reply', async () => {
  const screen = new Screen(80, 24)
  const replies: string[] = []
  screen.answer((data) => replies.push(data))
  screen.write(Buffer.from(`${osc('?')}\x1b[c`))
  await screen.snapshot()
  expect(replies).toEqual([STATUS_REPLY, expect.stringMatching(/^.\[\?.*c$/s)])
})

test('does not answer queries in a restored log', async () => {
  const screen = Screen.from({ records: [output(osc('?'))] }, SIZE)
  const replies: string[] = []
  screen.answer((data) => replies.push(data))
  await screen.snapshot()
  expect(replies).toEqual([])
})

test('notifies only when the report changes', async () => {
  const seen = await watch(
    new Screen(80, 24),
    osc('state=working'),
    osc('state=working'),
    osc('state=working:msg=YQ=='),
    osc('state=done'),
  )
  expect(states(seen)).toEqual([undefined, 'working', 'working', 'done'])
  expect(seen[2]).toEqual({ ...seen[1], msg: 'a' })
})

test.each([
  ['a new prompt', '\x1b]133;A\x07'],
  ['a prompt with a value', '\x1b]133;A;k=1\x1b\\'],
  ['a full reset', '\x1bc'],
  ['clear', osc('state=clear')],
])('%s clears it', async (_name, end) => {
  expect(states(await watch(new Screen(80, 24), osc('state=working'), end))).toEqual([undefined, 'working', undefined])
})

test.each(['\x1b]133;B\x07', '\x1b]133;AB\x07', '\x1b]133;D;0\x07'])('%j does not clear it', async (mark) => {
  expect(states(await watch(new Screen(80, 24), osc('state=working'), mark))).toEqual([undefined, 'working'])
})

test('starts from the saved state and applies later reports in the log, without reporting intermediate states', async () => {
  const root: AgentState = { state: 'working', app: 'codex', at: 5 }
  expect(await watch(Screen.from({ records: [] }, SIZE, { root }))).toEqual([root])
  const records = [output(osc('state=blocked')), output(osc('state=done'))]
  expect(states(await watch(Screen.from({ records }, SIZE, { root }), osc('state=idle')))).toEqual(['done', 'idle'])
})

test('the signal leaves nothing on screen', async () => {
  const [a, b] = [new Screen(80, 24), new Screen(80, 24)]
  a.write(Buffer.from(`a${osc('state=working')}b`))
  b.write(Buffer.from('ab'))
  expect(await a.snapshot()).toEqual(await b.snapshot())
})
