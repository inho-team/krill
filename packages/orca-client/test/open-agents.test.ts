import { expect, test } from 'vitest'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'
import { parseAgentPlaces, parseAgentRoot, parseOpenAgents } from '../src/open-agents.js'
import { openAgentRow, openAgentsFixture } from './fixtures/open-agents.js'

test('agent.list를 Pitter 세션으로 바꾼다', () => {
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
    title: '조회 설계',
    lastMessage: '읽는 중',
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

test('잘린 목록을 알린다', () => {
  expect(parseOpenAgents({ agents: [], truncated: true })).toEqual({ agents: [], truncated: true })
})

test.each([{ state: 'sleeping' }, { kind: 'bot' }, { worktreeId: undefined }])(
  '모르는 값이나 빠진 값(%j)은 agent.list를 밝혀 실패한다',
  (over) => {
    const broken = { agents: [{ ...openAgentRow, ...over }], truncated: false }
    expect(() => parseOpenAgents(broken)).toThrow(UnexpectedOrcaResponse)
    expect(() => parseOpenAgents(broken)).toThrow(/agent\.list/)
  },
)

test('agent.show에서 대화의 첫 ID를 읽는다', () => {
  expect(parseAgentRoot({ orcaSessionId: 'root', kind: 'chat', places: [] })).toBe('root')
  expect(() => parseAgentRoot({ kind: 'chat' })).toThrow(/agent\.show/)
})

test('agent.show의 places로 열려 있는 곳의 수를 안다', () => {
  expect(parseAgentPlaces({ orcaSessionId: 'root', kind: 'chat', places: [] })).toBe(0)
  expect(parseAgentPlaces({ orcaSessionId: 'root', kind: 'chat', places: [{ any: 1 }] })).toBe(1)
  expect(() => parseAgentPlaces({ orcaSessionId: 'root', kind: 'chat' })).toThrow(/agent\.show/)
})
