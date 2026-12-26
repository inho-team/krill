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
  { id: 'm1', name: 'Seoha' },
  { id: 'm2', name: 'Taeo' },
  { id: 'm3', name: 'Harin' },
]

function wf(p: Pick<Workflow, 'nodes' | 'edges'>): Workflow {
  return { id: 'w', scope: 'team', ownerId: 't', name: 'x', on: false, updatedAt: 0, ...p }
}

test('the release template has the same 8 nodes as n1–n8 in the mockup and one trigger', () => {
  const t = workflowTemplate('team', 'release', people)
  expect(t.name).toBe('Release pipeline')
  expect(t.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8'])
  expect(t.nodes.filter((n) => n.kind.startsWith('trigger.'))).toHaveLength(1)
  expect(t.nodes.find((n) => n.id === 'n2')?.config.who).toBe('m1')
  expect(t.edges.find((e) => e.from === 'n6' && e.to === 'n2')?.label).toBe('Reject')
  expect(unrunnable(wf(t))).toEqual([])
})

test('when members are missing, member slots in the template go to the ticket assignee', () => {
  const t = workflowTemplate('team', 'release', [])
  expect(t.nodes.find((n) => n.id === 'n4')?.config.who).toBe('assignee')
})

test('the routine template starts when work is assigned to its owner', () => {
  const t = workflowTemplate('member', 'routine', [{ id: 'me', name: 'Seoha' }])
  expect(t.name).toBe('Personal routine')
  expect(t.nodes).toHaveLength(8)
  expect(t.nodes[0]!.config).toMatchObject({ event: 'assigned', memberId: 'me' })
  expect(unrunnable(wf(t))).toEqual([])
})

test('the blank template has just Manual run', () => {
  const t = workflowTemplate('team', 'blank', people)
  expect(t.nodes.map((n) => n.kind)).toEqual(['trigger.manual'])
})

test('orderSteps goes breadth first from the trigger and does not follow edges that go back', () => {
  const t = workflowTemplate('team', 'release', people)
  expect(orderSteps(wf(t)).map((n) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8'])
})

test('orderSteps puts unreachable nodes at the end', () => {
  const nodes = workflowTemplate('team', 'blank', people).nodes
  const lone = { id: 'z', kind: 'action.notify' as const, title: 'z', sub: '', x: 0, y: 0, config: {} }
  expect(orderSteps(wf({ nodes: [lone, ...nodes], edges: [] })).map((n) => n.id)).toEqual([nodes[0]!.id, 'z'])
})

test('unrunnable picks triggers that cannot run', () => {
  const n = { id: 'p', kind: 'trigger.pr' as const, title: 'PR', sub: '', x: 0, y: 0, config: {} }
  expect(unrunnable(wf({ nodes: [n], edges: [] })).map((x) => x.id)).toEqual(['p'])
  expect(NODE_KINDS.find((k) => k.kind === 'trigger.webhook')?.runnable).toBe(false)
})

test('WorkflowInput rejects unknown kinds and edges to missing nodes', () => {
  const base = { name: 'x', nodes: [{ id: 'a', kind: 'trigger.manual', title: 'a', sub: '', x: 0, y: 0, config: {} }] }
  expect(WorkflowInput.safeParse({ ...base, edges: [] }).success).toBe(true)
  expect(WorkflowInput.safeParse({ ...base, nodes: [{ ...base.nodes[0], kind: 'nope' }], edges: [] }).success).toBe(
    false,
  )
  expect(WorkflowInput.safeParse({ ...base, edges: [{ id: 'e', from: 'a', to: 'b' }] }).success).toBe(false)
})

test('fillVars fills in ticket variables and leaves unknown variables as they are', () => {
  const t = { number: 7, title: 'Fix', body: 'b', status: 'todo', tag: 'bug' } as Ticket
  expect(fillVars('{{ticket.key}} {{ ticket.title }} {{ticket.body}} {{x}}', t)).toBe('PIT-7 Fix b {{x}}')
  expect(fillVars('{{ticket.key}}', null)).toBe('')
})
