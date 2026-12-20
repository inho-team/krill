import { expect, test } from 'vitest'
import { STATUS_REPLY } from '../src/program-status.js'
import type { AgentState } from '../src/protocol.js'
import { Screen } from '../src/screen.js'
import type { LogRecord } from '../src/session-log.js'

const SIZE = { cols: 80, rows: 24 }
const osc = (body: string) => `\x1b]7501;${body}\x1b\\`
const output = (text: string): LogRecord => ({ type: 'output', data: Buffer.from(text) })

/** 화면에 쓰고, 처리가 끝난 뒤 알림을 모두 준다. */
async function watch(screen: Screen, ...writes: string[]) {
  const seen: (AgentState | undefined)[] = []
  screen.onAgent((agent) => seen.push(agent))
  for (const text of writes) screen.write(Buffer.from(text))
  await screen.snapshot()
  return seen
}
const states = (seen: (AgentState | undefined)[]) => seen.map((a) => a?.state)

test('지원한다는 답이 단말 종류 답보다 먼저 간다', async () => {
  const screen = new Screen(80, 24)
  const replies: string[] = []
  screen.answer((data) => replies.push(data))
  screen.write(Buffer.from(`${osc('?')}\x1b[c`))
  await screen.snapshot()
  expect(replies).toEqual([STATUS_REPLY, expect.stringMatching(/^\x1b\[\?.*c$/)])
})

test('되살린 기록의 질의에는 답하지 않는다', async () => {
  const screen = Screen.from({ records: [output(osc('?'))] }, SIZE)
  const replies: string[] = []
  screen.answer((data) => replies.push(data))
  await screen.snapshot()
  expect(replies).toEqual([])
})

test('보고가 바뀔 때만 알린다', async () => {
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
  ['새 프롬프트', '\x1b]133;A\x07'],
  ['값이 붙은 프롬프트', '\x1b]133;A;k=1\x1b\\'],
  ['전체 초기화', '\x1bc'],
  ['clear', osc('state=clear')],
])('%s가 오면 지운다', async (_name, end) => {
  expect(states(await watch(new Screen(80, 24), osc('state=working'), end))).toEqual([undefined, 'working', undefined])
})

test.each(['\x1b]133;B\x07', '\x1b]133;AB\x07', '\x1b]133;D;0\x07'])('%j는 지우지 않는다', async (mark) => {
  expect(states(await watch(new Screen(80, 24), osc('state=working'), mark))).toEqual([undefined, 'working'])
})

test('저장한 상태에서 시작해 기록의 보고를 이어 반영하고, 도중의 상태는 알리지 않는다', async () => {
  const root: AgentState = { state: 'working', app: 'codex', at: 5 }
  expect(await watch(Screen.from({ records: [] }, SIZE, { root }))).toEqual([root])
  const records = [output(osc('state=blocked')), output(osc('state=done'))]
  expect(states(await watch(Screen.from({ records }, SIZE, { root }), osc('state=idle')))).toEqual(['done', 'idle'])
})

test('신호는 화면에 남지 않는다', async () => {
  const [a, b] = [new Screen(80, 24), new Screen(80, 24)]
  a.write(Buffer.from(`a${osc('state=working')}b`))
  b.write(Buffer.from('ab'))
  expect(await a.snapshot()).toEqual(await b.snapshot())
})
