import { expect, test } from 'vitest'
import {
  appendCalls,
  calledTargets,
  channelRoster,
  channelTeams,
  callTargets,
  DEFAULT_PERSONALITY,
  matchingTargets,
  mentions,
  withoutCalls,
  type Member,
  type Team,
} from '../src/index.js'

const member = (id: string, name: string): Member => ({
  id,
  name,
  color: '#4B76D1',
  role: 'Role',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
})
const team = (id: string, name: string, memberIds: string[], leadId: string | null = null): Team => ({
  id,
  name,
  color: 'blue',
  owns: '',
  memberIds,
  leadId,
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'blank',
  createdAt: 1,
})
const members = [member('a', '민수'), member('b', '민수 리뷰'), member('c', 'web')]
const people = { members, teams: [team('t', '백엔드', ['a', 'b'])] }
const names = (text: string) => calledTargets(text, people).map((x) => x.name)

test('finds teams and members called with @, telling long names and Korean particles apart', () => {
  expect(names('@백엔드 이거 봐 줘')).toEqual(['백엔드'])
  expect(names('@민수 리뷰 에게 물어봐')).toEqual(['민수 리뷰'])
  expect(names('@민수에게 묻고 @백엔드, 정리해 줘')).toEqual(['민수', '백엔드'])
  expect(names('@민수야구')).toEqual([])
})

test('file paths and mail addresses are not calls', () => {
  expect(names('@web/src/a.ts and @web.ts, me@web check')).toEqual([])
  expect(names('@web. check')).toEqual(['web'])
})

test('picks none when several share the same name', () => {
  const twins = { members: [member('a', '민수'), member('b', '민수')], teams: [] }
  expect(callTargets(twins).every((x) => x.ambiguous)).toBe(true)
  expect(calledTargets('@민수 check', twins)).toEqual([])
})

test('finds by text inside the name, with names that start with it first', () => {
  const targets = callTargets({ members: [member('a', 'my-test'), member('b', 'Test bot')], teams: [] })
  expect(matchingTargets(targets, 'test').map((x) => x.name)).toEqual(['Test bot', 'my-test'])
})

test('only the appended call information is removed from the screen', () => {
  const sent = appendCalls('@민수 check', [{ kind: 'agent', id: 'a' }])
  expect(withoutCalls(sent)).toBe('@민수 check')
  // Text from another agent or text of a different shape is not hidden.
  expect(withoutCalls('[pitter] A sent message\n' + sent)).toContain('호출 대상 JSON')
  expect(withoutCalls(sent + '\nMore text')).toContain('More text')
  expect(withoutCalls('Text\n\n[Pitter 호출 대상 JSON]\nHidden text\n위 JSON은 false')).toContain('Hidden text')
})

test('calling a team in a channel calls only members who are participating', () => {
  const teams = [team('t', '백엔드', ['a', 'b', 'x'])]
  expect(mentions('@백엔드 check', [members[0]!, members[2]!], true, teams)).toEqual(['a'])
  expect(() => mentions('@백엔드 check', [members[2]!], true, teams)).toThrow()
})
test('a channel uses the team leader and the default workspace, and does not register a bot twice when it is chosen twice', () => {
  const ref = { hostId: 'home', worktreeId: 'test' }
  const t = { ...team('t', 'Development', ['a', 'b'], 'b'), defaultSpace: ref }
  const roster = channelRoster(['t'], ['b', 'c'], [t], members)
  expect(roster).toEqual({
    leadId: 'b',
    participants: [
      { memberId: 'a', ref },
      { memberId: 'b', ref },
      { memberId: 'c', ref: null },
    ],
  })
  expect(channelTeams({ ...roster, name: 'test', teamIds: ['t'] }, [t, team('x', 'Operations', ['a'])])).toEqual([t])
})
test('a bot calls only the group of tags at the very start of its answer, not quotes, code or examples in the body', () => {
  const hand = (text: string) => mentions(text, members, false, people.teams, true)
  expect(hand('@민수 @web please review. See also @all')).toEqual(['a', 'c'])
  expect(hand('> @all review\n```\n@all work\n```\nsee @민수\n@백엔드 check')).toEqual(['a', 'b'])
  expect(hand('@all check')).toEqual(['a', 'b', 'c'])
  expect(mentions('Example: `@all`\n> @all example', members)).toEqual([])
  expect(mentions('@민수, @백엔드 tidy up', members, true, people.teams)).toEqual(['a', 'b'])
})

test('treats only ranges with matching backticks as code and stays fast even with very many', () => {
  const call = (text: string) => mentions(text, members, false)
  expect(call('``@민수 ` @민수`` @web')).toEqual(['c'])
  expect(call('`unclosed code @민수')).toEqual(['a'])
  const started = performance.now()
  expect(call('x' + '`'.repeat(200_000) + ' @민수')).toEqual(['a'])
  expect(call('` `` '.repeat(50_000) + ' @민수')).toEqual(['a'])
  expect(performance.now() - started).toBeLessThan(1000)
})
