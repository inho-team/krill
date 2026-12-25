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
  ...workflowTemplate('team', 'release', [{ id: 'taeo', name: '태오' }]),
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
const need = { nodeId: 'n6', prompt: '배포할까요?', options: ['Approve', 'Reject'] }
const lists = (workflows: Workflow[], runs: WorkflowRun[]): Lists => ({ ...EMPTY, workflows: { workflows, runs } })

test('서버가 알린 워크플로와 실행을 담는다', () => {
  const w = flow('a')
  const l = applyMessage(EMPTY, { v: 1, type: 'workflows.changed', workflows: [w], runs: [] })
  expect(l.workflows).toEqual({ workflows: [w], runs: [] })
  expect(() => applyMessage(EMPTY, { v: 1, type: 'workflows.changed', workflows: [w] } as never)).toThrow(
    'workflows.changed',
  )
})

test('내가 고를 실행만 오래된 순서로 모으고 배지에 센다', () => {
  const l = lists(
    [],
    [
      run('late', 'a', 2, { status: 'waiting', need }),
      run('early', 'a', 1, { status: 'waiting', need }),
      // 에이전트가 묻는 것은 대화 쪽에서 센다.
      run('agent', 'a', 3, { status: 'waiting' }),
      // 취소한 실행에 물음이 남아 있어도 답할 수 없다.
      run('gone', 'a', 4, { status: 'canceled', need }),
    ],
  )
  expect(runAsks(l).map((r) => r.id)).toEqual(['early', 'late'])
  expect(needsOf(l)).toBe(2)
})

test('답을 기다리는 것, 도는 것, 켠 것, 끈 것 순서로 놓는다', () => {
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
  // 줄에는 내가 답할 실행을 먼저, 없으면 도는 것을 보인다.
  expect(rows.map((r) => r.run?.id)).toEqual(['1', '3', undefined, undefined])
})

test('단계에 이 실행의 상태와 마지막 대화를 붙인다', () => {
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

test('예약한 Bot 작업은 저장한 워크플로가 없어도 실행을 보인다', () => {
  const l = lists([], [run('1', 'calendar:x', 1, { trigger: 'Calendar x' })])
  expect(runView(l, '1')).toEqual({ run: l.workflows!.runs[0] })
  expect(runView(l, '2')).toBeUndefined()
})

test('맡은 쪽과 주인의 이름을 찾는다', () => {
  const l: Lists = {
    ...EMPTY,
    teams: {
      teams: [{ id: 'release', name: '릴리스' }],
      members: [{ id: 'taeo', name: '태오' }],
    } as never,
  }
  const [, assign] = flow('a').nodes
  expect(whoOf(l, assign!)).toEqual({ name: '태오' })
  expect(whoOf(l, { ...assign!, config: { who: 'team:release' } })).toEqual({ name: '릴리스' })
  expect(whoOf(l, { ...assign!, config: { who: 'lead' } })).toEqual({ role: 'lead' })
  expect(whoOf(l, { ...assign!, config: { who: '지워진 Bot' } })).toBeNull()
  expect(ownerName(l, flow('a'))).toBe('릴리스')
})

test('돌릴 수 없는 단계의 이름을 준다', () => {
  const w = flow('a')
  expect(blockedSteps(w)).toEqual([])
  expect(blockedSteps({ ...w, nodes: [{ ...w.nodes[0]!, kind: 'trigger.webhook', title: '웹훅' }] })).toEqual(['웹훅'])
})

test('시작 이유를 나누고 모르는 것은 그대로 둔다', () => {
  expect(triggerOf('Manual run')).toEqual({ why: 'manual' })
  expect(triggerOf('Chat')).toEqual({ why: 'chat' })
  expect(triggerOf('Calendar 11')).toEqual({ why: 'calendar' })
  expect(triggerOf('Daily 09:00')).toEqual({ why: 'daily', time: '09:00' })
  expect(triggerOf('Every 30 min')).toEqual({ why: 'every', n: '30' })
  expect(triggerOf('KRL-7 · status')).toEqual({ why: 'other', text: 'KRL-7 · status' })
})

test('정해진 두 답만 우리말로 바꾼다', () => {
  expect([knownOption('Approve'), knownOption('Reject'), knownOption('A안')]).toEqual(['approve', 'reject', undefined])
})

test('실행을 누른 뒤 새로 생긴 것을 찾는다', () => {
  const runs = [run('1', 'a', 1), run('2', 'a', 2), run('3', 'b', 9)]
  expect(startedRun(runs, 'a', new Set(['1']))?.id).toBe('2')
  expect(startedRun(runs, 'a', new Set(['1', '2']))).toBeUndefined()
})
