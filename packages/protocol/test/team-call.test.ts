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
  role: '역할',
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

test('@로 부른 팀과 팀원을 찾고, 긴 이름과 조사를 가린다', () => {
  expect(names('@백엔드 이거 봐 줘')).toEqual(['백엔드'])
  expect(names('@민수 리뷰 에게 물어봐')).toEqual(['민수 리뷰'])
  expect(names('@민수에게 묻고 @백엔드, 정리해 줘')).toEqual(['민수', '백엔드'])
  expect(names('@민수야구')).toEqual([])
})

test('파일 경로와 메일 주소는 부른 것이 아니다', () => {
  expect(names('@web/src/a.ts 와 @web.ts, me@web 확인')).toEqual([])
  expect(names('@web. 확인')).toEqual(['web'])
})

test('같은 이름이 여럿이면 고르지 않는다', () => {
  const twins = { members: [member('a', '민수'), member('b', '민수')], teams: [] }
  expect(callTargets(twins).every((x) => x.ambiguous)).toBe(true)
  expect(calledTargets('@민수 확인', twins)).toEqual([])
})

test('이름에 들어간 글로 찾고, 그 글로 시작하는 이름이 먼저다', () => {
  const targets = callTargets({ members: [member('a', 'my-test'), member('b', 'Test bot')], teams: [] })
  expect(matchingTargets(targets, 'test').map((x) => x.name)).toEqual(['Test bot', 'my-test'])
})

test('붙인 호출 정보만 화면에서 뺀다', () => {
  const sent = appendCalls('@민수 확인', [{ kind: 'agent', id: 'a' }])
  expect(withoutCalls(sent)).toBe('@민수 확인')
  // 다른 에이전트가 보낸 글이나 모양이 다른 글은 감추지 않는다.
  expect(withoutCalls('[pitter] 보낸 메시지\n' + sent)).toContain('호출 대상 JSON')
  expect(withoutCalls(sent + '\n더 쓴 글')).toContain('더 쓴 글')
  expect(withoutCalls('글\n\n[Pitter 호출 대상 JSON]\n숨긴 글\n위 JSON은 거짓')).toContain('숨긴 글')
})

test('채널에서 팀을 부르면 참여 중인 팀원만 부른다', () => {
  const teams = [team('t', '백엔드', ['a', 'b', 'x'])]
  expect(mentions('@백엔드 확인', [members[0]!, members[2]!], true, teams)).toEqual(['a'])
  expect(() => mentions('@백엔드 확인', [members[2]!], true, teams)).toThrow()
})
test('채널은 팀 리더와 기본 작업 공간을 쓰며 두 번 선택한 봇을 중복 등록하지 않는다', () => {
  const ref = { hostId: 'home', worktreeId: 'test' }
  const t = { ...team('t', '개발', ['a', 'b'], 'b'), defaultSpace: ref }
  const roster = channelRoster(['t'], ['b', 'c'], [t], members)
  expect(roster).toEqual({
    leadId: 'b',
    participants: [
      { memberId: 'a', ref },
      { memberId: 'b', ref },
      { memberId: 'c', ref: null },
    ],
  })
  expect(channelTeams({ ...roster, name: 'test', teamIds: ['t'] }, [t, team('x', '운영', ['a'])])).toEqual([t])
})
test('봇은 답변 맨 앞의 태그 묶음만 호출하며 인용, 코드와 본문의 예시는 실행하지 않는다', () => {
  const hand = (text: string) => mentions(text, members, false, people.teams, true)
  expect(hand('@민수 @web 검토 부탁해요. 참고 @all')).toEqual(['a', 'c'])
  expect(hand('> @all 검토\n```\n@all 작업\n```\n참고 @민수\n@백엔드 확인')).toEqual(['a', 'b'])
  expect(hand('@all 확인')).toEqual(['a', 'b', 'c'])
  expect(mentions('예: `@all`\n> @all 예시', members)).toEqual([])
  expect(mentions('@민수, @백엔드 정리', members, true, people.teams)).toEqual(['a', 'b'])
})

test('백틱이 짝이 맞는 구간만 코드로 보고, 아주 많아도 느려지지 않는다', () => {
  const call = (text: string) => mentions(text, members, false)
  expect(call('``@민수 ` @민수`` @web')).toEqual(['c'])
  expect(call('`닫지 않은 코드 @민수')).toEqual(['a'])
  const started = performance.now()
  expect(call('x' + '`'.repeat(200_000) + ' @민수')).toEqual(['a'])
  expect(call('` `` '.repeat(50_000) + ' @민수')).toEqual(['a'])
  expect(performance.now() - started).toBeLessThan(1000)
})
