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
  ...workflowTemplate('team', 'release', [{ id: 'taeo', name: '태오' }]),
}
const step = (id: string, kind: NodeKind, config: Record<string, unknown> = {}): WorkflowNode => ({
  ...newNode(kind, id, []),
  id,
  config,
})
const draft = (nodes: WorkflowNode[], edges: Draft['edges'] = []): Draft => ({
  name: '이름',
  nodes,
  edges,
  chatRule: undefined,
  followUps: undefined,
})
const base = baseOf(live)
const mine = { ...draftOf(live), name: '내 이름' }

test('켜고 끄기만 했으면 그 뒤의 시각으로 저장한다', () => {
  expect(standing({ base, draft: mine }, live)).toEqual({ dirty: true, moved: false, at: 10 })
  expect(standing({ base, draft: mine }, { ...live, on: true, updatedAt: 20 })).toEqual({
    dirty: true,
    moved: false,
    at: 20,
  })
})

test('다른 기기가 내용을 바꿨으면 알리고 예전 시각을 둔다', () => {
  const theirs = { ...live, name: '남의 이름', updatedAt: 20 }
  expect(standing({ base, draft: mine }, theirs)).toEqual({ dirty: true, moved: true, at: 10 })
  // 고친 것이 없으면 물을 것도 없다.
  expect(standing({ base, draft: draftOf(live) }, theirs)).toMatchObject({ dirty: false, moved: false })
})

test('답을 받지 못한 저장이 됐으면 고칠 것이 남지 않는다', () => {
  // 서버를 거치면 키 순서가 달라지고 비어 있는 값이 사라진다.
  const back = JSON.parse(JSON.stringify({ ...live, name: '내 이름', updatedAt: 20 })) as Workflow
  back.nodes = back.nodes.map(({ config, ...n }) => ({ config, ...n }))
  expect(standing({ base, draft: mine }, back)).toMatchObject({ dirty: false, moved: false })
})

test('보낼 때 시각을 맞추고 빈 값을 뺀다', () => {
  const d = draft([
    step('a', 'trigger.schedule', { daily: '930', everyMinutes: undefined }),
    step('b', 'trigger.schedule', { daily: '' }),
    { ...step('c', 'flow.wait'), title: ' 기다림 ' },
  ])
  const sent = inputOf(d)
  expect(sent.nodes.map((n) => n.config)).toEqual([{ daily: '09:30' }, {}, {}])
  expect(Object.keys(sent.nodes[0]!.config)).toEqual(['daily'])
  expect(sent.nodes[2]!.title).toBe('기다림')
  expect(sent).not.toHaveProperty('chatRule')
})

test('저장할 수 없는 까닭과 그 단계를 준다', () => {
  const of = (n: WorkflowNode) => draftProblem(draft([n]), 'team')
  expect(of(step('a', 'flow.wait', { seconds: 0 }))).toBeUndefined()
  expect(of(step('a', 'flow.loop', { max: 0 }))).toMatchObject({ what: 'number', step: { id: 'a' } })
  expect(of(step('a', 'trigger.schedule', { daily: '25:00' }))).toMatchObject({ what: 'time' })
  expect(of(step('a', 'human.ask', { options: ['가'.repeat(41)] }))).toMatchObject({ what: 'option' })
  expect(of({ ...step('a', 'flow.wait'), title: ' ' })).toMatchObject({ what: 'title' })
  expect(draftProblem({ ...draft([]), name: ' ' }, 'team')).toEqual({ what: 'name' })
  expect(draftProblem({ ...draft([]), chatRule: '가'.repeat(801) }, 'team')).toEqual({ what: 'long' })
})

test('담당 칸은 팀의 워크플로에만 있다', () => {
  const n = step('a', 'trigger.ticket')
  const keys = (scope: 'team' | 'member') => fieldsOf(n, scope).map((f) => ('key' in f ? f.key : f.type))
  expect(keys('team')).toEqual(['event', 'status', 'tag', 'memberId'])
  expect(keys('member')).toEqual(['event', 'status', 'tag'])
})

test('새 단계는 다음이 없는 마지막 단계 뒤에 둔다', () => {
  const n = [step('a', 'trigger.manual'), step('b', 'flow.wait'), step('c', 'flow.wait')]
  expect(lastStep(draft(n, [{ id: 'e', from: 'a', to: 'c' }]))).toBe('b')
  expect(lastStep(draft(n.slice(0, 2), [{ id: 'e', from: 'a', to: 'b' }]))).toBe('b')
  // 되돌아가기만 하는 흐름이면 마지막 단계다.
  const loop = [
    { id: 'e', from: 'a', to: 'b' },
    { id: 'f', from: 'b', to: 'a' },
  ]
  expect(lastStep(draft(n.slice(0, 2), loop))).toBe('b')
  expect(lastStep(draft([]))).toBeUndefined()
})

test('검수할 단계와 이제 이어지지 않는 단계를 함께 보인다', () => {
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

test('고를 답을 나누고 겹치는 답은 한 번만 둔다', () => {
  expect(readOptions('사내, 전체,, 사내 ,')).toEqual(['사내', '전체'])
})

test('팀은 리드가 있어야 맡길 수 있다', () => {
  const l = {
    ...EMPTY,
    teams: {
      teams: [
        { id: 't1', name: '배포', leadId: 'm1', memberIds: ['m1'] },
        { id: 't2', name: '빈 팀', leadId: null, memberIds: [] },
      ],
      members: [{ id: 'm1', name: '태오' }],
    },
  } as unknown as Lists
  expect(whoOptions(l)).toEqual([
    { id: 'm1', label: '태오' },
    { id: 'team:t1', label: '배포 · 태오', disabled: false },
    { id: 'team:t2', label: '빈 팀', disabled: true },
  ])
  expect(ownerOptions(l).map((o) => readOwner(o.id))).toEqual([
    { scope: 'team', ownerId: 't1' },
    { scope: 'team', ownerId: 't2' },
    { scope: 'member', ownerId: 'm1' },
  ])
  expect(readOwner('')).toBeUndefined()
})
