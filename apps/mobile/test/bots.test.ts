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
  name: 'Seoha',
  color: '#D0694A',
  role: 'Release',
  engine: 'claude',
  model: 'opus',
  personality: { ...DEFAULT_PERSONALITY, workStyle: 80 },
  instructions: 'Keep reports short.',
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

test('splits traits on commas and newlines and leaves out empty and duplicate ones', () => {
  expect(traitsOf(' Careful, tests first\nCareful,,')).toEqual(['Careful', 'tests first'])
})

test('sends a new Bot in the shape the server accepts', () => {
  const input = botInput({ ...EMPTY_BOT, name: ' Harin', role: ' Deployment ', teamIds: ['t1'] })
  expect(MemberInput.parse(input)).toEqual(input)
  expect(input).toMatchObject({ name: 'Harin', role: 'Deployment', engine: 'claude', teamIds: ['t1'] })
  expect(input).not.toHaveProperty('model')
})

test('sends only the changed fields and leaves the working style, which is not edited on the phone, alone', () => {
  const form = botFormOf(member, [team])
  expect(form.teamIds).toEqual(['t1'])
  expect(botPatch(member, [team], form)).toBeUndefined()

  const patch = botPatch(member, [team], { ...form, model: ' ', tone: 'casual', traits: 'Fast', teamIds: [] })!
  expect(MemberPatch.parse(patch)).toEqual(patch)
  expect(patch).toEqual({ model: null, personality: { tone: 'casual', traits: ['Fast'] }, teamIds: [] })
})

test('reports why a Bot cannot be saved, with the field', () => {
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

test("removing the lead from a team also clears the lead's place", () => {
  const form = teamFormOf(team)
  expect(toggleMember(form, 'm1')).toMatchObject({ memberIds: ['m2'], leadId: null })
  expect(toggleMember(form, 'm2')).toMatchObject({ memberIds: ['m1'], leadId: 'm1' })
  expect(toggleMember(form, 'm3')).toMatchObject({ memberIds: ['m1', 'm2', 'm3'], leadId: 'm1' })
})

test('a team also sends only the changed fields in the shape the server accepts', () => {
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

test('the assistant sends only the changed fields and no teams', () => {
  const form = botFormOf(DEFAULT_ASSISTANT, [team])
  expect(form).toMatchObject({ name: 'Pitter', model: 'gpt-6.2-sol', effort: 'high' })
  expect(assistantPatch(DEFAULT_ASSISTANT, form)).toBeUndefined()
  expect(assistantPatch(DEFAULT_ASSISTANT, { ...form, name: 'Haru', effort: ' ', teamIds: ['x'] })).toEqual({
    name: 'Haru',
    effort: null,
  })
  // Changing the agent clears the previous agent's model and effort. Other Bots keep the model that was entered.
  expect(assistantPatch(DEFAULT_ASSISTANT, pickEngine(form, 'claude', true))).toEqual({
    engine: 'claude',
    model: null,
    effort: null,
  })
  expect(pickEngine(form, 'claude', false).model).toBe('gpt-6.2-sol')
})
