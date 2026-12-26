import { formatProgramStatus, parseProgramStatus, PROGRAM_STATUS_KINDS } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { terminalAgents } from '../src/terminals/terminal-agents.js'
import { session } from './fake-daemon.js'

const one = (agent: object, over: object = {}) =>
  terminalAgents('h1', [session('s1', { agent: { state: 'working', at: 7, ...agent }, ...over })])[0]

test('turns an agent in a terminal into the same shape as a chat session', () => {
  expect(one({ app: 'claude-code', title: 'Tidy up', msg: 'Approval: Write' }, { worktreeId: 'w1' })).toEqual({
    hostId: 'h1',
    sessionId: 'krill:s1',
    terminalId: 'krill:s1',
    worktreeId: 'w1',
    agent: 'claude',
    status: 'working',
    title: 'Tidy up',
    lastMessage: 'Approval: Write',
    updatedAt: 7,
  })
  expect(one({ app: 'codex' })).toMatchObject({ agent: 'codex', title: 'PowerShell', worktreeId: '' })
  expect(one({})).toMatchObject({ agent: 'agent' })
  // A name that Object already has stays plain text.
  expect(one({ app: 'constructor' })).toMatchObject({ agent: 'constructor' })
})

test.each([
  ['working', 'working', undefined],
  ['blocked', 'attention', undefined],
  ['error', 'attention', undefined],
  ['done', 'idle', true],
  ['idle', 'idle', undefined],
])('%s shows as %s', (state, status, done) => {
  const got = one({ state })
  expect([got?.status, got?.done]).toEqual([status, done])
})

test.each(PROGRAM_STATUS_KINDS)('a signal that it stopped because of %s shows as needing attention', (kind) => {
  const signal = formatProgramStatus({ state: 'blocked', kind, app: 'pitter', msg: 'Approval: Write' })
  const report = parseProgramStatus(signal.slice('\x1b]7501;'.length, -2))
  expect(one(report as object)).toMatchObject({ agent: 'pitter', status: 'attention', lastMessage: 'Approval: Write' })
})

test('terminals without an agent or already finished are left out', () => {
  expect(terminalAgents('h1', [session('s1')])).toEqual([])
  expect(one({}, { alive: false })).toBeUndefined()
})

test('long titles and texts are cut', () => {
  const got = one({ title: '가'.repeat(150), msg: '나'.repeat(250) })
  expect(got).toMatchObject({ title: `${'가'.repeat(120)}…`, lastMessage: `${'나'.repeat(200)}…` })
})
