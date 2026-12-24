import type { Workflow } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const wf = (over: Partial<Workflow> = {}): Workflow => ({
  id: 'w1',
  scope: 'team',
  ownerId: 't1',
  name: 'Release pipeline',
  on: false,
  nodes: [],
  edges: [],
  updatedAt: 1,
  ...over,
})

test('workflows.changed 스냅샷을 걸고 workflow.notice는 알림이 된다', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'workflows.changed', workflows: [wf()], runs: [] })
  expect(store.get().workflows.map((w) => w.id)).toEqual(['w1'])
  f.emit({ v: 1, type: 'workflow.notice', text: 'v0.3.2 is out' })
  expect(store.get().notices.map((n) => n.message)).toEqual(['v0.3.2 is out'])
})

test('openWorkflow는 주인의 워크플로우를 만든 뒤 편집기를 연다', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  await store.openWorkflow('member', 'm1')
  expect(f.workflowCalls).toEqual(['ensure:member:m1'])
  const id = store.get().workflows[0]!.id
  expect(store.get().editor).toEqual({ workflowId: id })
  store.closeWorkflow()
  expect(store.get().editor).toBeNull()
})

test('저장·켜기·실행·결정·취소는 서버를 부르고 돌아온 스냅샷을 건다', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  await flush()
  await store.ensureWorkflow('team', 't1')
  const id = store.get().workflows[0]!.id
  await store.saveWorkflow(id, { name: 'Mine', nodes: [], edges: [] })
  expect(store.get().workflows[0]!.name).toBe('Mine')
  await store.setWorkflowOn(id, true)
  await store.runWorkflow(id)
  await store.decideRun('r1', 'Approve')
  await store.cancelRun('r1')
  expect(f.workflowCalls.slice(1)).toEqual([
    `save:${id}`,
    `on:${id}:true`,
    `run:${id}`,
    'decide:r1:Approve',
    'cancel:r1',
  ])
})

test('실패하면 알리고 다시 던진다', async () => {
  const f = fakeClient()
  f.workflowFail.error = new Error('아직 실행할 수 없는 노드가 있다: p1(trigger.pr)')
  const store = createPitterStore(f.client)
  await expect(store.setWorkflowOn('w1', true)).rejects.toThrow(/p1/)
  expect(store.get().notices.at(-1)?.message).toContain('p1')
})

test('alert는 onAlert 구독자에게 간다', () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  const got: string[] = []
  const off = store.onAlert((a) => got.push(`${a.kind}:${a.name}`))
  f.emit({ v: 1, type: 'alert', alert: { kind: 'needsYou', name: 'Seoha', tag: 's' } })
  off()
  f.emit({ v: 1, type: 'alert', alert: { kind: 'workDone', name: 'Seoha', tag: 's' } })
  expect(got).toEqual(['needsYou:Seoha'])
})
