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

test('이으면 안 쓴 갈래를 차례로 붙이고 겹치는 선은 만들지 않는다', () => {
  let g = graph({ q: 'human.check', x: 'flow.wait', y: 'flow.wait', z: 'flow.wait' })
  g = connectSteps(connectSteps(connectSteps(g, 'q', 'x'), 'q', 'y'), 'q', 'z')
  expect(lines(g)).toEqual(['q>x>Approve', 'q>y>Reject', 'q>z'])
  expect(connectSteps(g, 'q', 'x')).toBe(g)
  expect(connectSteps(g, 'q', 'q')).toBe(g)
  expect(new Set(g.edges.map((e) => e.id)).size).toBe(3)
})

test('선 이름을 바꾸고 뗀다', () => {
  const g = graph({ q: 'human.check', x: 'flow.wait' }, 'q>x>Approve')
  expect(lines(labelEdge(g, 'e1', 'Reject'))).toEqual(['q>x>Reject'])
  expect(labelEdge(g, 'e1', '').edges[0]).not.toHaveProperty('label')
})

test('다음 단계가 하나면 그 사이에 끼운다', () => {
  expect(lines(insertStep(chain, at('n', 'action.shell'), 'a'))).toEqual(['a>n', 'b>c', 'n>b'])
  // 끼운 단계에 갈래가 있으면 첫 갈래로 잇는다.
  expect(lines(insertStep(chain, at('n', 'human.check'), 'a'))).toEqual(['a>n', 'b>c', 'n>b>Approve'])
  expect(lines(insertStep(chain, at('n', 'flow.wait'), 'c'))).toEqual(['a>b', 'b>c', 'c>n'])
})

test('갈래와 병렬 다음에는 새 길을 내고, 시작 조건은 잇지 않는다', () => {
  const check = graph({ q: 'human.check', x: 'flow.wait' }, 'q>x>Approve')
  expect(lines(insertStep(check, at('n', 'flow.wait'), 'q'))).toEqual(['q>x>Approve', 'q>n>Reject'])
  const both = graph({ p: 'flow.parallel', x: 'flow.wait' }, 'p>x')
  expect(lines(insertStep(both, at('n', 'flow.wait'), 'p'))).toEqual(['p>x', 'p>n'])
  expect(lines(insertStep(chain, at('n', 'trigger.schedule'), 'a'))).toEqual(['a>b', 'b>c'])
  expect(lines(insertStep(chain, at('n', 'flow.wait')))).toEqual(['a>b', 'b>c'])
})

test('가운데 단계를 빼면 앞뒤를 잇고, 갈라지는 곳은 잇지 않는다', () => {
  expect(lines(cutStep(chain, 'b'))).toEqual(['a>c'])
  expect(lines(removeStep(chain, 'b'))).toEqual([])
  const named = graph({ q: 'human.check', x: 'flow.wait', y: 'flow.wait' }, 'q>x>Reject', 'x>y')
  expect(lines(cutStep(named, 'x'))).toEqual(['q>y>Reject'])
  const fork = graph({ a: 'trigger.manual', p: 'flow.parallel', x: 'flow.wait', y: 'flow.wait' }, 'a>p', 'p>x', 'p>y')
  expect(lines(cutStep(fork, 'p'))).toEqual([])
  // 되돌아가는 두 단계에서 하나를 빼도 자기 자신으로 가는 선은 생기지 않는다.
  const loop = graph({ a: 'flow.wait', b: 'flow.wait' }, 'a>b', 'b>a')
  expect(lines(cutStep(loop, 'b'))).toEqual([])
})

test('새 단계의 기본 설정은 단계마다 따로다', () => {
  for (const { kind } of NODE_KINDS) expect(newNode(kind, 't', []).config).not.toBe(newNode(kind, 't', []).config)
  expect(outcomes(at('h', 'human.ask'))).toEqual(['A', 'B'])
})
