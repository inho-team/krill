import { workflowTemplate, type Workflow, type WorkflowRun } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { applyMessage, EMPTY, type Lists } from '../src/state/lists'
import { needsOf } from '../src/state/spaces'
import {
  blockedSteps,
  knownOption,
  ownerName,
  runAsks,
  runView,
  startedRun,
  stepLines,
  triggerOf,
  whoOf,
  workflowRows,
} from '../src/state/workflows'

const flow = (id: string, over: Partial<Workflow> = {}): Workflow => ({
  id,
  scope: 'team',
  ownerId: 'release',
  on: false,
  updatedAt: 0,
  ...workflowTemplate('team', 'release', [{ id: 'taeo', name: 'Taeo' }]),
  name: id,
  ...over,
})
const run = (id: string, workflowId: string, number: number, over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id,
  workflowId,
  number,
  trigger: 'Manual run',
  ticketId: null,
  status: 'done',
  steps: {},
  startedAt: number,
  ...over,
})
const need = { nodeId: 'n6', prompt: 'Deploy?', options: ['Approve', 'Reject'] }
const lists = (workflows: Workflow[], runs: WorkflowRun[]): Lists => ({ ...EMPTY, workflows: { workflows, runs } })

test('holds the workflows and runs the server reported', () => {
  const w = flow('a')
  const l = applyMessage(EMPTY, { v: 1, type: 'workflows.changed', workflows: [w], runs: [] })
  expect(l.workflows).toEqual({ workflows: [w], runs: [] })
  expect(() => applyMessage(EMPTY, { v: 1, type: 'workflows.changed', workflows: [w] } as never)).toThrow(
    'workflows.changed',
  )
})

test('collects only the runs I must choose on, oldest first, and counts them in the badge', () => {
  const l = lists(
    [],
    [
      run('late', 'a', 2, { status: 'waiting', need }),
      run('early', 'a', 1, { status: 'waiting', need }),
      // What an agent asks is counted on the chat side.
      run('agent', 'a', 3, { status: 'waiting' }),
      // A cancelled run cannot be answered even if its question remains.
      run('gone', 'a', 4, { status: 'canceled', need }),
    ],
  )
  expect(runAsks(l).map((r) => r.id)).toEqual(['early', 'late'])
  expect(needsOf(l)).toBe(2)
})

test('orders them as waiting for an answer, running, on, off', () => {
  const l = lists(
    [flow('off'), flow('on', { on: true }), flow('running'), flow('asking')],
    [
      run('1', 'asking', 1, { status: 'waiting', need }),
      run('2', 'asking', 2, { status: 'running' }),
      run('3', 'running', 1, { status: 'running' }),
      run('4', 'running', 2),
    ],
  )
  const rows = workflowRows(l)
  expect(rows.map((r) => r.workflow.id)).toEqual(['asking', 'running', 'on', 'off'])
  // The row shows first the run I must answer, otherwise the one running.
  expect(rows.map((r) => r.run?.id)).toEqual(['1', '3', undefined, undefined])
})

test("attaches this run's state and the last chat to each step", () => {
  const session = { hostId: 'pc', worktreeId: 'w', memberId: 'taeo', nodeId: 'n2' }
  const lines = stepLines(
    flow('a'),
    run('1', 'a', 1, {
      steps: { n1: 'done', n2: 'running' },
      sessions: [
        { ...session, sessionId: 'first' },
        { ...session, sessionId: 'again' },
      ],
    }),
  )
  expect(lines.map((s) => [s.id, s.step]).slice(0, 3)).toEqual([
    ['n1', 'done'],
    ['n2', 'running'],
    ['n3', undefined],
  ])
  expect(lines[1]?.session).toEqual({ hostId: 'pc', sessionId: 'again' })
})

test('shows the run of a scheduled Bot job even without a saved workflow', () => {
  const l = lists([], [run('1', 'calendar:x', 1, { trigger: 'Calendar x' })])
  expect(runView(l, '1')).toEqual({ run: l.workflows!.runs[0] })
  expect(runView(l, '2')).toBeUndefined()
})

test('finds the names of the assignee and the owner', () => {
  const l: Lists = {
    ...EMPTY,
    teams: {
      teams: [{ id: 'release', name: 'Release' }],
      members: [{ id: 'taeo', name: 'Taeo' }],
    } as never,
  }
  const [, assign] = flow('a').nodes
  expect(whoOf(l, assign!)).toEqual({ name: 'Taeo' })
  expect(whoOf(l, { ...assign!, config: { who: 'team:release' } })).toEqual({ name: 'Release' })
  expect(whoOf(l, { ...assign!, config: { who: 'lead' } })).toEqual({ role: 'lead' })
  expect(whoOf(l, { ...assign!, config: { who: 'Deleted Bot' } })).toBeNull()
  expect(ownerName(l, flow('a'))).toBe('Release')
})

test('returns the names of steps that cannot run', () => {
  const w = flow('a')
  expect(blockedSteps(w)).toEqual([])
  expect(blockedSteps({ ...w, nodes: [{ ...w.nodes[0]!, kind: 'trigger.webhook', title: 'Webhook' }] })).toEqual([
    'Webhook',
  ])
})

test('breaks down the start reason and leaves an unknown one as is', () => {
  expect(triggerOf('Manual run')).toEqual({ why: 'manual' })
  expect(triggerOf('Chat')).toEqual({ why: 'chat' })
  expect(triggerOf('Calendar 11')).toEqual({ why: 'calendar' })
  expect(triggerOf('Daily 09:00')).toEqual({ why: 'daily', time: '09:00' })
  expect(triggerOf('Every 30 min')).toEqual({ why: 'every', n: '30' })
  expect(triggerOf('PIT-7 · status')).toEqual({ why: 'other', text: 'PIT-7 · status' })
})

test('translates only the two fixed answers', () => {
  expect([knownOption('Approve'), knownOption('Reject'), knownOption('Plan A')]).toEqual([
    'approve',
    'reject',
    undefined,
  ])
})

test('finds what was created after pressing run', () => {
  const runs = [run('1', 'a', 1), run('2', 'a', 2), run('3', 'b', 9)]
  expect(startedRun(runs, 'a', new Set(['1']))?.id).toBe('2')
  expect(startedRun(runs, 'a', new Set(['1', '2']))).toBeUndefined()
})
