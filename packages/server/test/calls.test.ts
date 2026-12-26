import { DEFAULT_PERSONALITY, withoutCalls, type Member, type Team } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { calledSkills } from '../src/channels/bot-skills.js'
import { withCalls } from '../src/app/calls.js'

const member = (id: string, sessionId?: string): Member => ({
  id,
  name: id,
  color: '#4B76D1',
  role: 'Review',
  engine: 'codex',
  personality: DEFAULT_PERSONALITY,
  instructions: 'secret instructions',
  ...(sessionId ? { session: { hostId: 'h1', worktreeId: 'w1', sessionId } } : {}),
  createdAt: 1,
})
const team: Team = {
  id: 't',
  name: 'backend',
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

test('a team comes with ways to talk to its lead and members', () => {
  const sent = withCalls('@backend please check', context)
  expect(withoutCalls(sent)).toBe('@backend please check')
  expect(sent).not.toContain('secret instructions')
  expect(read(sent)).toEqual([
    {
      kind: 'team',
      name: 'backend',
      lead: { id: 'lead', name: 'lead', role: 'Review', agent: 'codex', session: { host: 'h1', id: 's-lead' } },
      // A closed session is not given; the place to open a new one is.
      members: [{ id: 'idle', name: 'idle', role: 'Review', agent: 'codex', worktree: { host: 'h2', id: 'w2' } }],
    },
  ])
})

test('a member without a team opens in the current worktree, and oneself is marked', () => {
  expect(read(withCalls('@solo check', context))).toMatchObject([{ worktree: { host: 'h1', id: 'here' } }])
  const self = { hostId: 'h1', sessionId: 's-lead' }
  expect(read(withCalls('@lead check', { ...context, self }))).toMatchObject([{ self: true }])
})

test('does not change the text when nobody was called', () => {
  expect(withCalls('/clear', context)).toBe('/clear')
  expect(withCalls('@src/a.ts check', context)).toBe('@src/a.ts check')
})

test('picks only skills in the catalog from a channel text', () => {
  const known = () => new Set(['test-run', 'qa'])
  expect(calledSkills('/test-run and /qa, /none /qa/path', known)).toEqual(['test-run'])
  expect(calledSkills('a/qa', known)).toEqual([])
})
