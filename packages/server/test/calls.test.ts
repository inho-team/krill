import { DEFAULT_PERSONALITY, withoutCalls, type Member, type Team } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { calledSkills } from '../src/channels/bot-skills.js'
import { withCalls } from '../src/app/calls.js'

const member = (id: string, sessionId?: string): Member => ({
  id,
  name: id,
  color: '#4B76D1',
  role: '검토',
  engine: 'codex',
  personality: DEFAULT_PERSONALITY,
  instructions: '비밀 지시문',
  ...(sessionId ? { session: { hostId: 'h1', worktreeId: 'w1', sessionId } } : {}),
  createdAt: 1,
})
const team: Team = {
  id: 't',
  name: '백엔드',
  color: 'blue',
  owns: '',
  memberIds: ['lead', 'idle'],
  leadId: 'lead',
  defaultSpace: { hostId: 'h2', worktreeId: 'w2' },
  pickUp: 'label',
  workflow: 'blank',
  createdAt: 1,
}
const people = { teams: [team], members: [member('lead', 's-lead'), member('idle', 's-gone'), member('solo')] }
const context = {
  people,
  place: { hostId: 'h1', worktreeId: 'here' },
  open: (_: string, id: string) => id === 's-lead',
}
const read = (text: string) => JSON.parse(text.split('\n').at(-2)!) as unknown[]

test('팀은 팀장과 팀원에게 말을 걸 방법을 함께 준다', () => {
  const sent = withCalls('@백엔드 확인해 줘', context)
  expect(withoutCalls(sent)).toBe('@백엔드 확인해 줘')
  expect(sent).not.toContain('비밀 지시문')
  expect(read(sent)).toEqual([
    {
      kind: 'team',
      name: '백엔드',
      lead: { id: 'lead', name: 'lead', role: '검토', agent: 'codex', session: { host: 'h1', id: 's-lead' } },
      // 닫힌 세션은 주지 않고 새로 열 곳을 준다.
      members: [{ id: 'idle', name: 'idle', role: '검토', agent: 'codex', worktree: { host: 'h2', id: 'w2' } }],
    },
  ])
})

test('팀이 없는 팀원은 지금 워크트리에서 열고, 자기 자신은 표시한다', () => {
  expect(read(withCalls('@solo 확인', context))).toMatchObject([{ worktree: { host: 'h1', id: 'here' } }])
  const self = { hostId: 'h1', sessionId: 's-lead' }
  expect(read(withCalls('@lead 확인', { ...context, self }))).toMatchObject([{ self: true }])
})

test('부른 대상이 없으면 글을 바꾸지 않는다', () => {
  expect(withCalls('/clear', context)).toBe('/clear')
  expect(withCalls('@src/a.ts 확인', context)).toBe('@src/a.ts 확인')
})

test('채널 글에서 카탈로그에 있는 스킬만 고른다', () => {
  const known = () => new Set(['test-run', 'qa'])
  expect(calledSkills('/test-run 하고 /qa, /none /qa/path', known)).toEqual(['test-run'])
  expect(calledSkills('a/qa', known)).toEqual([])
})
