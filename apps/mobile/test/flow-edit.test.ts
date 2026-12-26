import { newNode, workflowTemplate, type NodeKind, type Workflow, type WorkflowNode } from '@pitter/protocol'
import { expect, test } from 'vitest'
import {
  baseOf,
  chatReady,
  draftOf,
  draftProblem,
  fieldsOf,
  inputOf,
  lastStep,
  ownerOptions,
  readOptions,
  readOwner,
  reviewChoices,
  standing,
  whoOptions,
  type Draft,
} from '../src/state/flow-edit'
import { EMPTY, type Lists } from '../src/state/lists'

const live: Workflow = {
  id: 'w',
  scope: 'team',
  ownerId: 'release',
  on: false,
  updatedAt: 10,
  ...workflowTemplate('team', 'release', [{ id: 'taeo', name: 'Taeo' }]),
}
const step = (id: string, kind: NodeKind, config: Record<string, unknown> = {}): WorkflowNode => ({
  ...newNode(kind, id, []),
  id,
  config,
})
const draft = (nodes: WorkflowNode[], edges: Draft['edges'] = []): Draft => ({
  name: 'Name',
  nodes,
  edges,
  chatRule: undefined,
  followUps: undefined,
})
const base = baseOf(live)
const mine = { ...draftOf(live), name: 'My name' }

test('if it was only turned on or off, saves with the later time', () => {
  expect(standing({ base, draft: mine }, live)).toEqual({ dirty: true, moved: false, at: 10 })
  expect(standing({ base, draft: mine }, { ...live, on: true, updatedAt: 20 })).toEqual({
    dirty: true,
    moved: false,
    at: 20,
  })
})

test('if another device changed the content, reports it and keeps the earlier time', () => {
  const theirs = { ...live, name: 'Their name', updatedAt: 20 }
  expect(standing({ base, draft: mine }, theirs)).toEqual({ dirty: true, moved: true, at: 10 })
  // With nothing edited, there is nothing to ask.
  expect(standing({ base, draft: draftOf(live) }, theirs)).toMatchObject({ dirty: false, moved: false })
})

test('nothing is left to edit if a save that got no reply worked', () => {
  // Going through the server changes the key order and drops empty values.
  const back = JSON.parse(JSON.stringify({ ...live, name: 'My name', updatedAt: 20 })) as Workflow
  back.nodes = back.nodes.map(({ config, ...n }) => ({ config, ...n }))
  expect(standing({ base, draft: mine }, back)).toMatchObject({ dirty: false, moved: false })
})

test('normalizes times and leaves out empty values when sending', () => {
  const d = draft([
    step('a', 'trigger.schedule', { daily: '930', everyMinutes: undefined }),
    step('b', 'trigger.schedule', { daily: '' }),
    { ...step('c', 'flow.wait'), title: ' Wait ' },
  ])
  const sent = inputOf(d)
  expect(sent.nodes.map((n) => n.config)).toEqual([{ daily: '09:30' }, {}, {}])
  expect(Object.keys(sent.nodes[0]!.config)).toEqual(['daily'])
  expect(sent.nodes[2]!.title).toBe('Wait')
  expect(sent).not.toHaveProperty('chatRule')
})

test('returns why it cannot be saved and the step', () => {
  const of = (n: WorkflowNode) => draftProblem(draft([n]), 'team')
  expect(of(step('a', 'flow.wait', { seconds: 0 }))).toBeUndefined()
  expect(of(step('a', 'flow.loop', { max: 0 }))).toMatchObject({ what: 'number', step: { id: 'a' } })
  expect(of(step('a', 'trigger.schedule', { daily: '25:00' }))).toMatchObject({ what: 'time' })
  expect(of(step('a', 'human.ask', { options: ['x'.repeat(41)] }))).toMatchObject({ what: 'option' })
  expect(of({ ...step('a', 'flow.wait'), title: ' ' })).toMatchObject({ what: 'title' })
  expect(draftProblem({ ...draft([]), name: ' ' }, 'team')).toEqual({ what: 'name' })
  expect(draftProblem({ ...draft([]), chatRule: 'x'.repeat(801) }, 'team')).toEqual({ what: 'long' })
})

test('the assignee field exists only in team workflows', () => {
  const n = step('a', 'trigger.ticket')
  const keys = (scope: 'team' | 'member') => fieldsOf(n, scope).map((f) => ('key' in f ? f.key : f.type))
  expect(keys('team')).toEqual(['event', 'status', 'tag', 'memberId'])
  expect(keys('member')).toEqual(['event', 'status', 'tag'])
})

test('puts a new step after the last step with nothing following it', () => {
  const n = [step('a', 'trigger.manual'), step('b', 'flow.wait'), step('c', 'flow.wait')]
  expect(lastStep(draft(n, [{ id: 'e', from: 'a', to: 'c' }]))).toBe('b')
  expect(lastStep(draft(n.slice(0, 2), [{ id: 'e', from: 'a', to: 'b' }]))).toBe('b')
  // If the flow only loops back, it is the last step.
  const loop = [
    { id: 'e', from: 'a', to: 'b' },
    { id: 'f', from: 'b', to: 'a' },
  ]
  expect(lastStep(draft(n.slice(0, 2), loop))).toBe('b')
  expect(lastStep(draft([]))).toBeUndefined()
})

test('shows steps to review together with steps no longer connected', () => {
  const nodes = [
    step('a', 'trigger.manual'),
    step('b', 'agent.assign', { chatOnly: false }),
    step('c', 'agent.review', { chatOnly: false, reviewTargets: ['b', 'gone'] }),
  ]
  const d = draft(nodes, [
    { id: 'e', from: 'a', to: 'b' },
    { id: 'f', from: 'b', to: 'c' },
  ])
  expect(reviewChoices(d, nodes[2]!)).toEqual([
    { id: 'b', title: 'b', on: true },
    { id: 'gone', on: true },
  ])
  expect(reviewChoices(d, nodes[1]!)).toEqual([])
  expect(chatReady(d)).toBe(true)
  expect(chatReady(draft([nodes[1]!]))).toBe(false)
})

test('splits the choices and keeps duplicates only once', () => {
  expect(readOptions('Internal, Everyone,, Internal ,')).toEqual(['Internal', 'Everyone'])
})

test('a team needs a lead to be given work', () => {
  const l = {
    ...EMPTY,
    teams: {
      teams: [
        { id: 't1', name: 'Deploy', leadId: 'm1', memberIds: ['m1'] },
        { id: 't2', name: 'Empty team', leadId: null, memberIds: [] },
      ],
      members: [{ id: 'm1', name: 'Taeo' }],
    },
  } as unknown as Lists
  expect(whoOptions(l)).toEqual([
    { id: 'm1', label: 'Taeo' },
    { id: 'team:t1', label: 'Deploy · Taeo', disabled: false },
    { id: 'team:t2', label: 'Empty team', disabled: true },
  ])
  expect(ownerOptions(l).map((o) => readOwner(o.id))).toEqual([
    { scope: 'team', ownerId: 't1' },
    { scope: 'team', ownerId: 't2' },
    { scope: 'member', ownerId: 'm1' },
  ])
  expect(readOwner('')).toBeUndefined()
})
