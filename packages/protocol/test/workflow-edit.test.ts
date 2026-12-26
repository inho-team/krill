import { expect, test } from 'vitest'
import {
  connectSteps,
  cutStep,
  insertStep,
  labelEdge,
  newNode,
  NODE_KINDS,
  outcomes,
  removeStep,
  type NodeKind,
  type WorkflowGraph,
  type WorkflowNode,
} from '../src/index.js'

const at = (id: string, kind: NodeKind): WorkflowNode => ({ ...newNode(kind, id, []), id })
const graph = (kinds: Record<string, NodeKind>, ...lines: string[]): WorkflowGraph => ({
  nodes: Object.entries(kinds).map(([id, kind]) => at(id, kind)),
  edges: lines.map((l, i) => {
    const [from, to, label] = l.split('>')
    return { id: `e${i + 1}`, from: from!, to: to!, ...(label ? { label } : {}) }
  }),
})
const lines = (g: WorkflowGraph) => g.edges.map((e) => [e.from, e.to, ...(e.label ? [e.label] : [])].join('>'))

const chain = graph({ a: 'trigger.manual', b: 'flow.wait', c: 'action.notify' }, 'a>b', 'b>c')

test('connecting attaches unused branches in order and does not create duplicate edges', () => {
  let g = graph({ q: 'human.check', x: 'flow.wait', y: 'flow.wait', z: 'flow.wait' })
  g = connectSteps(connectSteps(connectSteps(g, 'q', 'x'), 'q', 'y'), 'q', 'z')
  expect(lines(g)).toEqual(['q>x>Approve', 'q>y>Reject', 'q>z'])
  expect(connectSteps(g, 'q', 'x')).toBe(g)
  expect(connectSteps(g, 'q', 'q')).toBe(g)
  expect(new Set(g.edges.map((e) => e.id)).size).toBe(3)
})

test('renames an edge and removes its name', () => {
  const g = graph({ q: 'human.check', x: 'flow.wait' }, 'q>x>Approve')
  expect(lines(labelEdge(g, 'e1', 'Reject'))).toEqual(['q>x>Reject'])
  expect(labelEdge(g, 'e1', '').edges[0]).not.toHaveProperty('label')
})

test('inserts in between when there is one next step', () => {
  expect(lines(insertStep(chain, at('n', 'action.shell'), 'a'))).toEqual(['a>n', 'b>c', 'n>b'])
  // If the inserted step has branches, it is connected with the first branch.
  expect(lines(insertStep(chain, at('n', 'human.check'), 'a'))).toEqual(['a>n', 'b>c', 'n>b>Approve'])
  expect(lines(insertStep(chain, at('n', 'flow.wait'), 'c'))).toEqual(['a>b', 'b>c', 'c>n'])
})

test('after branches and parallel steps it adds a new path, and start conditions are not connected', () => {
  const check = graph({ q: 'human.check', x: 'flow.wait' }, 'q>x>Approve')
  expect(lines(insertStep(check, at('n', 'flow.wait'), 'q'))).toEqual(['q>x>Approve', 'q>n>Reject'])
  const both = graph({ p: 'flow.parallel', x: 'flow.wait' }, 'p>x')
  expect(lines(insertStep(both, at('n', 'flow.wait'), 'p'))).toEqual(['p>x', 'p>n'])
  expect(lines(insertStep(chain, at('n', 'trigger.schedule'), 'a'))).toEqual(['a>b', 'b>c'])
  expect(lines(insertStep(chain, at('n', 'flow.wait')))).toEqual(['a>b', 'b>c'])
})

test('removing a middle step connects its neighbors, but a fork is not connected', () => {
  expect(lines(cutStep(chain, 'b'))).toEqual(['a>c'])
  expect(lines(removeStep(chain, 'b'))).toEqual([])
  const named = graph({ q: 'human.check', x: 'flow.wait', y: 'flow.wait' }, 'q>x>Reject', 'x>y')
  expect(lines(cutStep(named, 'x'))).toEqual(['q>y>Reject'])
  const fork = graph({ a: 'trigger.manual', p: 'flow.parallel', x: 'flow.wait', y: 'flow.wait' }, 'a>p', 'p>x', 'p>y')
  expect(lines(cutStep(fork, 'p'))).toEqual([])
  // Removing one of two steps that loop back does not create an edge to itself.
  const loop = graph({ a: 'flow.wait', b: 'flow.wait' }, 'a>b', 'b>a')
  expect(lines(cutStep(loop, 'b'))).toEqual([])
})

test('default settings of a new step are separate for each step', () => {
  for (const { kind } of NODE_KINDS) expect(newNode(kind, 't', []).config).not.toBe(newNode(kind, 't', []).config)
  expect(outcomes(at('h', 'human.ask'))).toEqual(['A', 'B'])
})
