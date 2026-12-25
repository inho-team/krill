import { formatProgramStatus, parseProgramStatus, PROGRAM_STATUS_KINDS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { terminalAgents } from '../src/terminals/terminal-agents.js'
import { session } from './fake-daemon.js'

const one = (agent: object, over: object = {}) =>
  terminalAgents('h1', [session('s1', { agent: { state: 'working', at: 7, ...agent }, ...over })])[0]

test('터미널의 에이전트를 채팅 세션과 같은 모양으로 바꾼다', () => {
  expect(one({ app: 'claude-code', title: '정리', msg: '승인: Write' }, { worktreeId: 'w1' })).toEqual({
    hostId: 'h1',
    sessionId: 'krill:s1',
    terminalId: 'krill:s1',
    worktreeId: 'w1',
    agent: 'claude',
    status: 'working',
    title: '정리',
    lastMessage: '승인: Write',
    updatedAt: 7,
  })
  expect(one({ app: 'codex' })).toMatchObject({ agent: 'codex', title: 'PowerShell', worktreeId: '' })
  expect(one({})).toMatchObject({ agent: 'agent' })
  // Object에 원래 있는 이름이 와도 글자 그대로다.
  expect(one({ app: 'constructor' })).toMatchObject({ agent: 'constructor' })
})

test.each([
  ['working', 'working', undefined],
  ['blocked', 'attention', undefined],
  ['error', 'attention', undefined],
  ['done', 'idle', true],
  ['idle', 'idle', undefined],
])('%s는 %s로 보인다', (state, status, done) => {
  const got = one({ state })
  expect([got?.status, got?.done]).toEqual([status, done])
})

test.each(PROGRAM_STATUS_KINDS)('%s 때문에 멈췄다는 신호는 확인 필요로 보인다', (kind) => {
  const signal = formatProgramStatus({ state: 'blocked', kind, app: 'pitter', msg: '승인: Write' })
  const report = parseProgramStatus(signal.slice('\x1b]7501;'.length, -2))
  expect(one(report as object)).toMatchObject({ agent: 'pitter', status: 'attention', lastMessage: '승인: Write' })
})

test('에이전트가 없거나 끝난 터미널은 빠진다', () => {
  expect(terminalAgents('h1', [session('s1')])).toEqual([])
  expect(one({}, { alive: false })).toBeUndefined()
})

test('긴 제목과 글은 자른다', () => {
  const got = one({ title: '가'.repeat(150), msg: '나'.repeat(250) })
  expect(got).toMatchObject({ title: `${'가'.repeat(120)}…`, lastMessage: `${'나'.repeat(200)}…` })
})
