import { expect, test } from 'vitest'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'
import { parseAgentPlaces, parseAgentRoot, parseOpenAgents } from '../src/open-agents.js'
import { openAgentRow, openAgentsFixture } from './fixtures/open-agents.js'

test('converts agent.list into Pitter sessions', () => {
  const { agents, truncated } = parseOpenAgents(openAgentsFixture)
  expect(truncated).toBe(false)
  expect(agents.map((a) => a.status)).toEqual(['working', 'attention', 'attention', 'idle', 'idle'])
  expect(agents[0]).toEqual({
    sessionId: 'sess-1',
    kind: 'chat',
    agent: 'claude',
    status: 'working',
    worktreeId: 'repo-1::/p/krill',
    workspace: 'krill',
    repo: 'krill',
    title: 'Query design',
    lastMessage: 'Reading',
    updatedAt: 5,
  })
  expect(agents[4]).toMatchObject({
    sessionId: null,
    repo: null,
    kind: 'terminal',
    agent: null,
    title: null,
    lastMessage: null,
  })
})

test('reports a truncated list', () => {
  expect(parseOpenAgents({ agents: [], truncated: true })).toEqual({ agents: [], truncated: true })
})

test.each([{ state: 'sleeping' }, { kind: 'bot' }, { worktreeId: undefined }])(
  'an unknown or missing value (%j) fails naming agent.list',
  (over) => {
    const broken = { agents: [{ ...openAgentRow, ...over }], truncated: false }
    expect(() => parseOpenAgents(broken)).toThrow(UnexpectedOrcaResponse)
    expect(() => parseOpenAgents(broken)).toThrow(/agent\.list/)
  },
)

test('reads the first ID of the conversation from agent.show', () => {
  expect(parseAgentRoot({ orcaSessionId: 'root', kind: 'chat', places: [] })).toBe('root')
  expect(() => parseAgentRoot({ kind: 'chat' })).toThrow(/agent\.show/)
})

test('knows how many places are open from the places of agent.show', () => {
  expect(parseAgentPlaces({ orcaSessionId: 'root', kind: 'chat', places: [] })).toBe(0)
  expect(parseAgentPlaces({ orcaSessionId: 'root', kind: 'chat', places: [{ any: 1 }] })).toBe(1)
  expect(() => parseAgentPlaces({ orcaSessionId: 'root', kind: 'chat' })).toThrow(/agent\.show/)
})
