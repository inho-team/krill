import { expect, test } from 'vitest'
import {
  NODE_KINDS,
  WorkflowInput,
  fillVars,
  orderSteps,
  unrunnable,
  workflowTemplate,
  type Ticket,
  type Workflow,
} from '../src/index.js'

const people = [
  { id: 'm1', name: '서하' },
  { id: 'm2', name: '태오' },
  { id: 'm3', name: '하린' },
]

function wf(p: Pick<Workflow, 'nodes' | 'edges'>): Workflow {
  return { id: 'w', scope: 'team', ownerId: 't', name: 'x', on: false, updatedAt: 0, ...p }
}

test('release 틀은 시안 n1–n8과 같은 노드 8개, 트리거 하나', () => {
  const t = workflowTemplate('team', 'release', people)
  expect(t.name).toBe('Release pipeline')
  expect(t.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8'])
  expect(t.nodes.filter((n) => n.kind.startsWith('trigger.'))).toHaveLength(1)
  expect(t.nodes.find((n) => n.id === 'n2')?.config.who).toBe('m1')
  expect(t.edges.find((e) => e.from === 'n6' && e.to === 'n2')?.label).toBe('Reject')
  expect(unrunnable(wf(t))).toEqual([])
})

test('팀원이 모자라면 틀의 팀원 자리는 티켓 담당(assignee)', () => {
  const t = workflowTemplate('team', 'release', [])
  expect(t.nodes.find((n) => n.id === 'n4')?.config.who).toBe('assignee')
})

test('routine 틀은 주인 팀원에게 배정될 때 시작한다', () => {
  const t = workflowTemplate('member', 'routine', [{ id: 'me', name: '서하' }])
  expect(t.name).toBe('Personal routine')
  expect(t.nodes).toHaveLength(8)
  expect(t.nodes[0]!.config).toMatchObject({ event: 'assigned', memberId: 'me' })
  expect(unrunnable(wf(t))).toEqual([])
})

test('blank 틀은 Manual run 하나', () => {
  const t = workflowTemplate('team', 'blank', people)
  expect(t.nodes.map((n) => n.kind)).toEqual(['trigger.manual'])
})

test('orderSteps는 트리거부터 너비 우선, 되돌림 선은 다시 따르지 않는다', () => {
  const t = workflowTemplate('team', 'release', people)
  expect(orderSteps(wf(t)).map((n) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8'])
})

test('orderSteps는 닿지 않는 노드를 끝에 둔다', () => {
  const nodes = workflowTemplate('team', 'blank', people).nodes
  const lone = { id: 'z', kind: 'action.notify' as const, title: 'z', sub: '', x: 0, y: 0, config: {} }
  expect(orderSteps(wf({ nodes: [lone, ...nodes], edges: [] })).map((n) => n.id)).toEqual([nodes[0]!.id, 'z'])
})

test('unrunnable은 실행 못 하는 트리거를 고른다', () => {
  const n = { id: 'p', kind: 'trigger.pr' as const, title: 'PR', sub: '', x: 0, y: 0, config: {} }
  expect(unrunnable(wf({ nodes: [n], edges: [] })).map((x) => x.id)).toEqual(['p'])
  expect(NODE_KINDS.find((k) => k.kind === 'trigger.webhook')?.runnable).toBe(false)
})

test('WorkflowInput은 모르는 종류와 없는 노드를 잇는 선을 거절한다', () => {
  const base = { name: 'x', nodes: [{ id: 'a', kind: 'trigger.manual', title: 'a', sub: '', x: 0, y: 0, config: {} }] }
  expect(WorkflowInput.safeParse({ ...base, edges: [] }).success).toBe(true)
  expect(WorkflowInput.safeParse({ ...base, nodes: [{ ...base.nodes[0], kind: 'nope' }], edges: [] }).success).toBe(
    false,
  )
  expect(WorkflowInput.safeParse({ ...base, edges: [{ id: 'e', from: 'a', to: 'b' }] }).success).toBe(false)
})

test('fillVars는 티켓 변수를 채우고 모르는 변수는 그대로 둔다', () => {
  const t = { number: 7, title: 'Fix', body: 'b', status: 'todo', tag: 'bug' } as Ticket
  expect(fillVars('{{ticket.key}} {{ ticket.title }} {{ticket.body}} {{x}}', t)).toBe('KRL-7 Fix b {{x}}')
  expect(fillVars('{{ticket.key}}', null)).toBe('')
})
