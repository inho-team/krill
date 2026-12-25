import {
  DEFAULT_ASSISTANT,
  DEFAULT_PERSONALITY,
  MemberInput,
  MemberPatch,
  TeamInput,
  TeamPatch,
  type Member,
  type Team,
} from '@pitter/protocol'
import { expect, test } from 'vitest'
import {
  assistantPatch,
  botFormOf,
  botInput,
  botPatch,
  botProblem,
  EMPTY_BOT,
  EMPTY_TEAM,
  pickEngine,
  teamFormOf,
  teamInput,
  teamPatch,
  teamProblem,
  toggleMember,
  traitsOf,
} from '../src/state/bots'

const member: Member = {
  id: 'm1',
  name: '서하',
  color: '#D0694A',
  role: '릴리스',
  engine: 'claude',
  model: 'opus',
  personality: { ...DEFAULT_PERSONALITY, workStyle: 80 },
  instructions: '짧게 보고한다.',
  createdAt: 0,
}
const team: Team = {
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1', 'm2'],
  leadId: 'm1',
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'blank',
  createdAt: 0,
}

test('특징은 쉼표와 줄바꿈으로 나누고 빈 것과 겹친 것을 뺀다', () => {
  expect(traitsOf(' 꼼꼼함, 시험 먼저\n꼼꼼함,, ')).toEqual(['꼼꼼함', '시험 먼저'])
})

test('새 Bot은 서버가 받는 모양으로 보낸다', () => {
  const input = botInput({ ...EMPTY_BOT, name: ' 하린 ', role: ' 배포 ', teamIds: ['t1'] })
  expect(MemberInput.parse(input)).toEqual(input)
  expect(input).toMatchObject({ name: '하린', role: '배포', engine: 'claude', teamIds: ['t1'] })
  expect(input).not.toHaveProperty('model')
})

test('바뀐 칸만 보내고, 폰에서 고치지 않는 일하는 방식은 건드리지 않는다', () => {
  const form = botFormOf(member, [team])
  expect(form.teamIds).toEqual(['t1'])
  expect(botPatch(member, [team], form)).toBeUndefined()

  const patch = botPatch(member, [team], { ...form, model: ' ', tone: 'casual', traits: '빠름', teamIds: [] })!
  expect(MemberPatch.parse(patch)).toEqual(patch)
  expect(patch).toEqual({ model: null, personality: { tone: 'casual', traits: ['빠름'] }, teamIds: [] })
})

test('Bot을 저장할 수 없는 까닭을 칸과 함께 알린다', () => {
  expect(botProblem({ ...EMPTY_BOT, name: ' ' })).toEqual({ field: 'name', why: 'empty' })
  expect(botProblem({ ...EMPTY_BOT, name: 'a'.repeat(65) })).toEqual({ field: 'name', why: 'long' })
  expect(botProblem({ ...EMPTY_BOT, name: 'a', traits: 'x'.repeat(41) })).toEqual({ field: 'traits', why: 'long' })
  expect(
    botProblem({ ...EMPTY_BOT, name: 'a', traits: Array.from({ length: 13 }, (_, i) => `t${i}`).join(',') }),
  ).toEqual({ field: 'traits', why: 'many' })
  expect(botProblem({ ...EMPTY_BOT, name: 'a', instructions: 'x'.repeat(8001) })).toEqual({
    field: 'instructions',
    why: 'long',
  })
  expect(botProblem({ ...EMPTY_BOT, name: 'a' })).toBeUndefined()
})

test('팀장을 팀에서 빼면 팀장 자리도 비운다', () => {
  const form = teamFormOf(team)
  expect(toggleMember(form, 'm1')).toMatchObject({ memberIds: ['m2'], leadId: null })
  expect(toggleMember(form, 'm2')).toMatchObject({ memberIds: ['m1'], leadId: 'm1' })
  expect(toggleMember(form, 'm3')).toMatchObject({ memberIds: ['m1', 'm2', 'm3'], leadId: 'm1' })
})

test('팀도 바뀐 칸만 보내고 서버가 받는 모양이다', () => {
  const form = teamFormOf(team)
  expect(teamPatch(team, form)).toBeUndefined()
  const patch = teamPatch(team, { ...toggleMember(form, 'm1'), name: ' Ship ' })!
  expect(TeamPatch.parse(patch)).toEqual(patch)
  expect(patch).toEqual({ name: 'Ship', memberIds: ['m2'], leadId: null })

  const input = teamInput({ ...EMPTY_TEAM, name: ' Ops ' })
  expect(TeamInput.parse(input)).toEqual(input)
  expect(input).toEqual({ name: 'Ops', color: 'purple' })
  expect(teamProblem({ ...EMPTY_TEAM, name: '' })).toEqual({ field: 'name', why: 'empty' })
  expect(teamProblem({ ...EMPTY_TEAM, name: 'a', owns: 'x'.repeat(2001) })).toEqual({ field: 'owns', why: 'long' })
})

test('비서는 바뀐 칸만 보내고 팀은 보내지 않는다', () => {
  const form = botFormOf(DEFAULT_ASSISTANT, [team])
  expect(form).toMatchObject({ name: 'Pitter', model: 'gpt-6.2-sol', effort: 'high' })
  expect(assistantPatch(DEFAULT_ASSISTANT, form)).toBeUndefined()
  expect(assistantPatch(DEFAULT_ASSISTANT, { ...form, name: '하루', effort: ' ', teamIds: ['x'] })).toEqual({
    name: '하루',
    effort: null,
  })
  // 에이전트를 바꾸면 앞 에이전트의 모델과 강도를 비운다. 다른 Bot은 적은 모델을 지킨다.
  expect(assistantPatch(DEFAULT_ASSISTANT, pickEngine(form, 'claude', true))).toEqual({
    engine: 'claude',
    model: null,
    effort: null,
  })
  expect(pickEngine(form, 'claude', false).model).toBe('gpt-6.2-sol')
})
