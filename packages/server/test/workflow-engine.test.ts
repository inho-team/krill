import { tempStore } from './temp-store.js'
import type {
  AgentStatus,
  Member,
  SessionBinding,
  Team,
  Ticket,
  TicketPatch,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { WorkflowEngine, type AgentPort, type TicketEvent, type VideoPort } from '../src/workflows/workflow-engine.js'
import { WorkflowsService } from '../src/workflows/workflows.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

function member(id: string, session?: Member['session']): Member {
  return {
    id,
    name: id,
    color: '#D0694A',
    role: '',
    engine: 'claude',
    personality: { tone: 'polite', reporting: 'brief', whenStuck: 'ask', workStyle: 35, traits: [] },
    instructions: '',
    createdAt: 0,
    ...(session ? { session } : {}),
  }
}

function team(over: Partial<Team> = {}): Team {
  return {
    id: 't1',
    // 티켓의 기본 라벨과 같다(팀이 라벨로 티켓을 가져간다).
    name: 'Bug',
    color: 'purple',
    owns: '',
    memberIds: ['m1', 'm2'],
    leadId: null,
    defaultSpace: { hostId: 'h', worktreeId: 'wt' },
    pickUp: 'label',
    workflow: 'blank',
    createdAt: 0,
    ...over,
  }
}

const n = (id: string, kind: WorkflowNode['kind'], config: Record<string, unknown> = {}): WorkflowNode => ({
  id,
  kind,
  title: id,
  sub: '',
  x: 0,
  y: 0,
  config,
})
const e = (from: string, to: string, label?: string): WorkflowEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  ...(label ? { label } : {}),
})

function rig(
  opts: {
    teams?: Team[]
    members?: Member[]
    work?: ConstructorParameters<typeof WorkflowEngine>[0]['work']
    allowance?: ConstructorParameters<typeof WorkflowEngine>[0]['allowance']
    video?: VideoPort
  } = {},
) {
  const store = tempStore()
  const teams = opts.teams ?? [team()]
  const members = opts.members ?? [member('m1'), member('m2')]
  let ids = 0
  const workflows = new WorkflowsService(
    store,
    { team: () => ({ workflow: 'blank', memberIds: [] }), member: () => ({}), people: () => [] },
    () => 0,
    () => `w${++ids}`,
  )
  const tickets = new Map<string, Ticket>()
  const patches: [string, TicketPatch, string | undefined][] = []
  const statuses = new Map<string, AgentStatus>()
  const sent: { member: string; ref: unknown; text: string; open?: SessionBinding | undefined }[] = []
  const agents: AgentPort = {
    dispatch: async (m, ref, text, open) => {
      sent.push({ member: m.id, ref, text, ...(open ? { open } : {}) })
      return open ?? { hostId: 'h', worktreeId: ref?.worktreeId ?? 'w', sessionId: `s-${m.id}` }
    },
    status: (h, s) => statuses.get(s),
  }
  const notices: string[] = []
  const engine = new WorkflowEngine({
    workflows,
    tickets: {
      find: (id) => tickets.get(id),
      patch: (id, p, by) => {
        patches.push([id, p, by])
        const t = tickets.get(id)!
        tickets.set(id, { ...t, ...p } as Ticket)
      },
    },
    teams: { snapshot: () => ({ teams, members }) },
    agents,
    ...(opts.work ? { work: opts.work } : {}),
    ...(opts.allowance ? { allowance: opts.allowance } : {}),
    ...(opts.video ? { video: opts.video } : {}),
    newId: () => `r${++ids}`,
    now: () => Date.now(),
    fetch: vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    log: () => {},
  })
  workflows.on('notice', (t: string) => notices.push(t))
  const add = (nodes: WorkflowNode[], edges: WorkflowEdge[], scope: Workflow['scope'] = 'team', ownerId = 't1') => {
    const snap = workflows.ensure(scope, ownerId)
    const wf = snap.workflows.find((w) => w.ownerId === ownerId)!
    workflows.save(wf.id, { name: 'x', nodes, edges })
    workflows.setOn(wf.id, true)
    return wf.id
  }
  const ticket = (over: Partial<Ticket> = {}): Ticket => {
    const t: Ticket = {
      id: 'k1',
      number: 7,
      title: 'Fix login',
      body: 'details',
      tag: 'bug',
      status: 'todo',
      assigneeId: 'm1',
      link: '',
      order: 0,
      createdAt: 0,
      updatedAt: 0,
      ...over,
    }
    tickets.set(t.id, t)
    return t
  }
  const fire = (ev: TicketEvent) => engine.onTicket(ev)
  /** 세션이 일하다 쉬게 만든다. */
  const finish = async (sessionId: string) => {
    statuses.set(sessionId, 'working')
    engine.onAgents()
    statuses.set(sessionId, 'idle')
    engine.onAgents()
    await flush()
  }
  const runs = () => workflows.snapshot().runs
  return { engine, workflows, add, ticket, fire, finish, runs, sent, patches, notices, statuses, tickets }
}

test('티켓이 In progress로 가면 맞는 워크플로우가 돌고, 에이전트는 일을 마쳐야 다음으로 간다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.ticket', { event: 'status', status: 'progress' }),
      n('b', 'agent.assign', { who: 'assignee', instructions: '{{ticket.key}} · {{ticket.title}}' }),
      n('c', 'action.status', { status: 'review' }),
    ],
    [e('a', 'b'), e('b', 'c')],
  )
  const t = r.ticket({ status: 'progress' })
  r.fire({ kind: 'status', ticket: t })
  await flush()
  expect(r.sent).toEqual([{ member: 'm1', ref: { hostId: 'h', worktreeId: 'wt' }, text: 'PIT-7 · Fix login' }])
  expect(r.runs()[0]).toMatchObject({ status: 'running', ticketId: 'k1', steps: { a: 'done', b: 'running' } })
  // 일을 시작하기 전의 쉼은 끝이 아니다.
  r.statuses.set('s-m1', 'idle')
  r.engine.onAgents()
  expect(r.runs()[0]!.steps.b).toBe('running')
  await r.finish('s-m1')
  expect(r.runs()[0]).toMatchObject({ status: 'done', steps: { a: 'done', b: 'done', c: 'done' } })
  expect(r.patches[0]?.[1]).toEqual({ status: 'review' })
})

test('조건이 맞지 않는 사건이나 꺼진 워크플로우는 돌지 않는다', async () => {
  const r = rig()
  const id = r.add([n('a', 'trigger.ticket', { event: 'status', status: 'progress', tag: 'release' })], [])
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress', tag: 'bug' }) })
  r.fire({ kind: 'created', ticket: r.ticket({ status: 'progress', tag: 'release' }) })
  r.workflows.setOn(id, false)
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress', tag: 'Release' }) })
  await flush()
  expect(r.runs()).toEqual([])
})

test('실행이 바꾼 티켓 사건은 같은 워크플로우를 다시 부르지 않는다', async () => {
  const r = rig()
  const id = r.add(
    [n('a', 'trigger.ticket', { event: 'status' }), n('b', 'action.status', { status: 'review' })],
    [e('a', 'b')],
  )
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  await flush()
  const by = r.patches[0]![2]!
  r.fire({ kind: 'status', ticket: r.tickets.get('k1')!, by })
  await flush()
  expect(r.runs().filter((x) => x.workflowId === id)).toHaveLength(1)
})

test('Human check는 결정을 기다리고 Reject면 reject 선으로 간다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('h', 'human.check', { prompt: 'Ship it?' }),
      n('ok', 'action.notify', { text: 'shipped' }),
      n('no', 'action.notify', { text: 'rejected' }),
    ],
    [e('a', 'h'), e('h', 'ok', 'Approve'), e('h', 'no', 'Reject')],
  )
  const wf = r.workflows.list()[0]!
  r.engine.start(wf.id)
  await flush()
  const run = r.runs()[0]!
  expect(run).toMatchObject({
    status: 'waiting',
    need: { nodeId: 'h', prompt: 'Ship it?', options: ['Approve', 'Reject'] },
  })
  expect(() => r.engine.decide(run.id, 'Maybe')).toThrow(/Maybe/)
  r.engine.decide(run.id, 'Reject')
  await flush()
  expect(r.notices).toEqual(['rejected'])
  expect(r.runs()[0]).toMatchObject({ status: 'done', steps: { h: 'done', no: 'done' } })
  expect(r.runs()[0]!.need).toBeUndefined()
})

test('Parallel 뒤 합류 노드는 두 갈래가 다 끝나야 한 번 돈다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('p', 'flow.parallel'),
      n('x', 'agent.assign', { who: 'm1', instructions: 'x' }),
      n('y', 'agent.assign', { who: 'm2', instructions: 'y' }),
      n('j', 'action.notify', { text: 'joined' }),
    ],
    [e('a', 'p'), e('p', 'x'), e('p', 'y'), e('x', 'j'), e('y', 'j')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.sent.map((s) => s.member)).toEqual(['m1', 'm2'])
  await r.finish('s-m1')
  expect(r.notices).toEqual([])
  await r.finish('s-m2')
  expect(r.notices).toEqual(['joined'])
  expect(r.runs()[0]!.status).toBe('done')
})

test('기본 스페이스도 묶인 세션도 없으면 에이전트 단계가 이유를 남기고 실패한다', async () => {
  const r = rig({ teams: [team({ defaultSpace: null })] })
  r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1', instructions: 'x' })], [e('a', 'b')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.runs()[0]).toMatchObject({ status: 'failed', steps: { b: 'failed' } })
  expect(r.runs()[0]!.error).toContain('스페이스')
  expect(r.sent).toEqual([])
})

test('열려 있는 메인 대화에 끼어들지 않고, 같은 실행의 다음 단계는 앞 단계의 세션에 잇는다', async () => {
  const main = { hostId: 'h', worktreeId: 'home', sessionId: 'main' }
  const r = rig({ members: [member('m1', main)] })
  r.statuses.set('main', 'working')
  r.add(
    [
      n('a', 'trigger.manual'),
      n('b', 'agent.assign', { who: 'm1', instructions: 'x' }),
      n('c', 'agent.assign', { who: 'previous', instructions: 'y' }),
    ],
    [e('a', 'b'), e('b', 'c')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  // 메인 대화가 쉬어도 맡긴 단계가 끝난 것이 아니다.
  r.statuses.set('main', 'idle')
  r.engine.onAgents()
  expect(r.runs()[0]!.steps.b).toBe('running')
  await r.finish('s-m1')
  const work = { hostId: 'h', worktreeId: 'wt', sessionId: 's-m1' }
  const ref = { hostId: 'h', worktreeId: 'wt' }
  expect(r.sent).toEqual([
    { member: 'm1', ref, text: 'x' },
    { member: 'm1', ref, text: 'y', open: work },
  ])
  await r.finish('s-m1')
  expect(r.runs()[0]).toMatchObject({
    status: 'done',
    sessions: [
      { ...work, memberId: 'm1', nodeId: 'b' },
      { ...work, memberId: 'm1', nodeId: 'c' },
    ],
  })
  // 다음 실행은 새 세션에서 한다.
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.sent.at(-1)).toEqual({ member: 'm1', ref, text: 'x' })
})

test('티켓 없이 담당(assignee)을 찾으면 실패한다', async () => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'assignee', instructions: 'x' })], [e('a', 'b')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.runs()[0]!.status).toBe('failed')
})

test('Loop는 max번 again으로 돌고 그 뒤 done으로 간다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('l', 'flow.loop', { max: 2 }),
      n('body', 'action.notify', { text: 'tick' }),
      n('end', 'action.notify', { text: 'end' }),
    ],
    [e('a', 'l'), e('l', 'body', 'again'), e('body', 'l'), e('l', 'end', 'done')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.notices).toEqual(['tick', 'tick', 'end'])
  expect(r.runs()[0]!.status).toBe('done')
})

test('끝없는 고리는 방문 100번을 넘으면 실패한다', async () => {
  const r = rig()
  r.add(
    [n('a', 'trigger.manual'), n('x', 'flow.parallel'), n('y', 'flow.parallel')],
    [e('a', 'x'), e('x', 'y'), e('y', 'x')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.runs()[0]!.status).toBe('failed')
  expect(r.runs()[0]!.error).toContain('100')
})

test('Wait는 시간이 지나야 다음으로 간다', async () => {
  const r = rig()
  r.add(
    [n('a', 'trigger.manual'), n('w', 'flow.wait', { seconds: 30 }), n('z', 'action.notify', { text: 'later' })],
    [e('a', 'w'), e('w', 'z')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.notices).toEqual([])
  await vi.advanceTimersByTimeAsync(30_000)
  expect(r.notices).toEqual(['later'])
})

test('에이전트 단계가 제한 시간을 넘기면 실패한다', async () => {
  const r = rig()
  r.add(
    [n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1', instructions: 'x', timeoutMin: 1 })],
    [e('a', 'b')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  r.engine.tick(Date.now() + 61_000)
  expect(r.runs()[0]).toMatchObject({ status: 'failed', steps: { b: 'failed' } })
})

test('Condition은 티켓 태그로 yes/no 가지를 고른다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.ticket', { event: 'created' }),
      n('c', 'flow.condition', { field: 'tag', equals: 'bug' }),
      n('y', 'action.notify', { text: 'yes' }),
      n('no', 'action.notify', { text: 'no' }),
    ],
    [e('a', 'c'), e('c', 'y', 'yes'), e('c', 'no', 'no')],
  )
  r.fire({ kind: 'created', ticket: r.ticket({ tag: 'Bug' }) })
  await flush()
  expect(r.notices).toEqual(['yes'])
})

test('Git·PR·셸 동작은 직전 에이전트 단계의 팀원에게 맡긴다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('b', 'agent.assign', { who: 'm2', instructions: 'work' }),
      n('c', 'action.shell', { command: 'pnpm check' }),
    ],
    [e('a', 'b'), e('b', 'c')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  await r.finish('s-m2')
  expect(r.sent[1]).toMatchObject({ member: 'm2' })
  expect(r.sent[1]!.text).toContain('pnpm check')
})

test('팀원 워크플로우는 그 팀원에게 배정될 때만 돈다', async () => {
  const r = rig()
  r.add(
    [n('a', 'trigger.ticket', { event: 'assigned' }), n('z', 'action.notify', { text: 'mine' })],
    [e('a', 'z')],
    'member',
    'm2',
  )
  r.fire({ kind: 'assigned', ticket: r.ticket({ assigneeId: 'm1' }) })
  r.fire({ kind: 'assigned', ticket: r.ticket({ assigneeId: 'm2' }) })
  await flush()
  expect(r.notices).toEqual(['mine'])
})

test('Schedule 매일 09:00은 그 분에 한 번만 돈다', async () => {
  const r = rig()
  r.add([n('a', 'trigger.schedule', { daily: '09:00' }), n('z', 'action.notify', { text: 'morning' })], [e('a', 'z')])
  const at = new Date(2026, 11, 19, 9, 0, 5).getTime()
  r.engine.tick(at)
  r.engine.tick(at + 20_000)
  r.engine.tick(new Date(2026, 11, 19, 9, 1, 0).getTime())
  await flush()
  expect(r.notices).toEqual(['morning'])
})

test('취소하면 실행이 canceled로 닫히고 이후 에이전트 상태를 무시한다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('b', 'agent.assign', { who: 'm1', instructions: 'x' }),
      n('z', 'action.notify', { text: 'z' }),
    ],
    [e('a', 'b'), e('b', 'z')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  r.engine.cancel(r.runs()[0]!.id)
  await r.finish('s-m1')
  expect(r.runs()[0]!.status).toBe('canceled')
  expect(r.notices).toEqual([])
})

test('워크플로우를 지우면 돌던 실행이 canceled로 닫힌다', async () => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('h', 'human.check')], [e('a', 'h')])
  const id = r.workflows.list()[0]!.id
  r.engine.start(id)
  await flush()
  r.workflows.delete(id)
  expect(r.runs()[0]!.status).toBe('canceled')
})

test('recover는 돌던 실행을 failed로 닫는다', async () => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('h', 'human.check')], [e('a', 'h')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  const fresh = new WorkflowEngine({
    workflows: r.workflows,
    tickets: { find: () => undefined, patch: () => {} },
    teams: { snapshot: () => ({ teams: [], members: [] }) },
    agents: { dispatch: async () => ({ hostId: 'h', worktreeId: 'w', sessionId: 's' }), status: () => undefined },
    newId: () => 'x',
    now: () => 0,
    fetch,
    log: () => {},
  })
  fresh.recover()
  expect(r.runs()[0]).toMatchObject({ status: 'failed', error: '서버가 다시 시작돼 멈췄다' })
})

test('실행 못 하는 노드가 있으면 손 실행도 거절한다', () => {
  const r = rig()
  const snap = r.workflows.ensure('team', 't1')
  const id = snap.workflows[0]!.id
  r.workflows.save(id, { name: 'x', nodes: [n('a', 'trigger.manual'), n('p', 'trigger.pr')], edges: [] })
  expect(() => r.engine.start(id)).toThrow(/p\(trigger\.pr\)/)
})

test('일하던 세션이 목록에서 잠깐 빠지거나 unknown이면 끝으로 보지 않는다(idle만 끝)', async () => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1', instructions: 'x' })], [e('a', 'b')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  r.statuses.set('s-m1', 'working')
  r.engine.onAgents()
  r.statuses.delete('s-m1')
  r.engine.onAgents()
  r.statuses.set('s-m1', 'unknown')
  r.engine.onAgents()
  expect(r.runs()[0]!.steps.b).toBe('running')
  r.statuses.set('s-m1', 'idle')
  r.engine.onAgents()
  expect(r.runs()[0]!.status).toBe('done')
})

test('리뷰 1: 갈래 하나가 바로 끝나도 나머지 갈래를 돌린 뒤에 닫는다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('p', 'flow.parallel'),
      n('quick', 'action.notify', { text: 'quick' }),
      n('slow', 'agent.assign', { who: 'm1', instructions: 'x' }),
    ],
    [e('a', 'p'), e('p', 'quick'), e('p', 'slow')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.sent.map((s) => s.member)).toEqual(['m1'])
  expect(r.runs()[0]!.status).toBe('running')
  await r.finish('s-m1')
  expect(r.runs()[0]!.status).toBe('done')
})

test('리뷰 2: 합류 노드는 앞 경로 어디든 아직 돌면 기다리고 한 번만 돈다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('p', 'flow.parallel'),
      n('x', 'agent.assign', { who: 'm1', instructions: 'x' }),
      n('w', 'flow.wait', { seconds: 10 }),
      n('y', 'agent.assign', { who: 'm2', instructions: 'y' }),
      n('j', 'action.notify', { text: 'JOIN' }),
    ],
    [e('a', 'p'), e('p', 'x'), e('x', 'w'), e('w', 'j'), e('p', 'y'), e('y', 'j')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  await r.finish('s-m2')
  expect(r.notices).toEqual([])
  await r.finish('s-m1')
  expect(r.notices).toEqual([])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(r.notices).toEqual(['JOIN'])
  expect(r.runs()[0]!.status).toBe('done')
})

test('리뷰 3: 워크플로우끼리 티켓 상태를 주고받아도 끝없이 부르지 않는다', async () => {
  const r = rig({ teams: [team(), team({ id: 't2' })] })
  r.add(
    [n('a', 'trigger.ticket', { event: 'status', status: 'progress' }), n('b', 'action.status', { status: 'review' })],
    [e('a', 'b')],
  )
  r.add(
    [n('a', 'trigger.ticket', { event: 'status', status: 'review' }), n('b', 'action.status', { status: 'progress' })],
    [e('a', 'b')],
    'team',
    't2',
  )
  const t = r.ticket({ status: 'progress' })
  // 시험 rig의 patch는 사건을 내지 않으니, 실행이 낸 사건을 직접 이어 준다.
  let guard = 0
  const relay = () => {
    while (r.patches.length > guard && guard < 50) {
      const [id, , by] = r.patches[guard++]!
      r.fire({ kind: 'status', ticket: r.tickets.get(id)!, ...(by ? { by } : {}) })
    }
  }
  r.fire({ kind: 'status', ticket: t })
  relay()
  await flush()
  expect(r.patches.length).toBeLessThanOrEqual(4)
})

test('리뷰 4: 같은 팀원의 에이전트 단계는 차례로 보낸다', async () => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.manual'),
      n('p', 'flow.parallel'),
      n('x', 'agent.assign', { who: 'm1', instructions: 'first' }),
      n('y', 'agent.assign', { who: 'm1', instructions: 'second' }),
    ],
    [e('a', 'p'), e('p', 'x'), e('p', 'y')],
  )
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.sent.map((s) => s.text)).toEqual(['first'])
  await r.finish('s-m1')
  expect(r.sent.map((s) => s.text)).toEqual(['first', 'second'])
  expect(r.runs()[0]!.status).toBe('running')
  await r.finish('s-m1')
  expect(r.runs()[0]!.status).toBe('done')
})

test('리뷰 4: Schedule은 같은 워크플로우 실행이 돌고 있으면 건너뛴다', async () => {
  const r = rig()
  r.add([n('a', 'trigger.schedule', { everyMinutes: 1 }), n('h', 'human.check')], [e('a', 'h')])
  const t0 = Date.now()
  r.engine.tick(t0)
  r.engine.tick(t0 + 60_000)
  r.engine.tick(t0 + 120_000)
  await flush()
  expect(r.runs()).toHaveLength(1)
})

test('캘린더가 티켓을 전달하고 실행 중이거나 꺼진 워크플로의 중복 실행을 막는다', async () => {
  const r = rig()
  const id = r.add(
    [n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'assignee', instructions: '{{ticket.title}}' })],
    [e('a', 'b')],
  )
  const t = r.ticket()
  r.engine.startScheduled(id, t.id, 'event1', '09:30')
  await flush()
  expect(r.sent[0]?.text).toBe(t.title)
  expect(r.runs()[0]?.trigger).toBe('Calendar event1')
  expect(() => r.engine.startScheduled(id, t.id, 'event2', '09:30')).toThrow()
  await r.finish('s-m1')
  r.workflows.setOn(id, false)
  expect(() => r.engine.startScheduled(id, t.id, 'event3', '09:30')).toThrow()
  expect(r.runs()).toHaveLength(1)
})

test('캘린더에서 팀원에게 직접 예약하면 제목과 메모를 전달하고 실행 이력을 남긴다', async () => {
  const r = rig()
  const job = { memberId: 'm1', id: 'event-a', ticketId: '', title: '개발 내역 정리', note: '지난주 변경만 확인해 줘' }
  r.engine.startCalendarAgent(job)
  await flush()
  expect(r.sent[0]).toMatchObject({ member: 'm1', text: '개발 내역 정리\n\n지난주 변경만 확인해 줘' })
  expect(() => r.engine.startCalendarAgent(job)).toThrow()
  await r.finish('s-m1')
  expect(r.runs()[0]).toMatchObject({ status: 'done', trigger: 'Calendar event-a' })
  expect(r.workflows.list()).toEqual([])
})

test('라벨로 가져가는 팀은 팀 이름과 같은 라벨의 티켓만 받는다', () => {
  const r = rig()
  r.add([n('a', 'trigger.ticket', { event: 'status' })], [])
  r.fire({ kind: 'status', ticket: r.ticket({ tag: 'docs' }) })
  r.fire({ kind: 'status', ticket: r.ticket({ tag: '' }) })
  expect(r.workflows.snapshot().runs).toHaveLength(0)
  r.fire({ kind: 'status', ticket: r.ticket({ tag: 'BUG' }) })
  expect(r.workflows.snapshot().runs).toHaveLength(1)
})

test('한도에 닿은 엔진의 일은 같은 팀의 다른 엔진에 넘기고 알린다', async () => {
  const other = { ...member('m2'), engine: 'codex' as const }
  const r = rig({ members: [member('m1'), other], allowance: (_h, engine) => (engine === 'claude' ? 'full' : 'ok') })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  expect(r.sent.map((s) => s.member)).toEqual(['m2'])
  expect(r.notices).toEqual(['m1의 한도가 차서 m2에게 넘겼어요.'])
})

test('넘길 엔진이 없으면 맡은 팀원에게 그대로 보낸다', async () => {
  const r = rig({ allowance: () => 'full' })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  expect(r.sent.map((s) => s.member)).toEqual(['m1'])
})

test('새 일을 멈춘 엔진에는 첫 단계를 맡기지 않는다', async () => {
  const r = rig({ allowance: () => 'paused' })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  expect(r.sent).toEqual([])
  expect(r.workflows.snapshot().runs[0]).toMatchObject({ status: 'failed' })
})

/** 가짜 렌더. end로 끝낸다. */
function fakeVideo() {
  const started: { episode: string; final: boolean }[] = []
  const canceled: string[] = []
  const ends = new Map<string, (r: Awaited<ReturnType<VideoPort['wait']>>) => void>()
  const port: VideoPort = {
    start: (q) => {
      if (q.episode.includes('missing')) throw new Error(`episode.json 파일이 없다: ${q.episode}`)
      started.push(q)
      return `v${started.length}`
    },
    wait: (id, signal) =>
      new Promise((resolve) => {
        ends.set(id, resolve)
        signal.addEventListener('abort', () => resolve({ status: 'aborted' }), { once: true })
      }),
    cancel: (id) => void canceled.push(id),
  }
  return { port, started, canceled, end: (id: string, r: Awaited<ReturnType<VideoPort['wait']>>) => ends.get(id)!(r) }
}

const videoFlow = (config: Record<string, unknown>): [WorkflowNode[], WorkflowEdge[]] => [
  [
    n('a', 'trigger.ticket', { event: 'status', status: 'progress' }),
    n('v', 'action.video', config),
    n('z', 'action.notify', { text: 'rendered' }),
  ],
  [e('a', 'v'), e('v', 'z')],
]

test('action.video: 티켓 변수로 경로를 채워 렌더하고, 끝나야 다음 노드로 간다', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: ' /v/{{ticket.key}}/episode.json ', final: true }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  expect(video.started).toEqual([{ episode: '/v/PIT-7/episode.json', final: true }])
  expect(r.runs()[0]!.steps.v).toBe('running')
  expect(r.notices).toEqual([])
  video.end('v1', { status: 'done' })
  await flush()
  expect(r.notices).toEqual(['rendered'])
  expect(r.runs()[0]!.status).toBe('done')
  expect(video.canceled).toEqual([])
})

test('action.video: 렌더가 실패하거나 누가 취소하면 실행이 실패로 끝난다', async () => {
  for (const [end, said] of [
    [{ status: 'failed', error: '장면 3: 모르는 필드' }, '장면 3: 모르는 필드'],
    [{ status: 'canceled' }, '렌더가 취소됐다'],
  ] as const) {
    const video = fakeVideo()
    const r = rig({ video: video.port })
    r.add(...videoFlow({ episode: '/v/episode.json' }))
    r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
    video.end('v1', end)
    await flush()
    expect(r.runs()[0]!.status).toBe('failed')
    expect(r.runs()[0]!.error).toBe(`v(v): ${said}`)
    expect(r.notices).toEqual([])
  }
})

test('action.video: 실행을 취소하면 렌더도 취소한다', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: '/v/episode.json' }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  r.engine.cancel(r.runs()[0]!.id)
  await flush()
  expect(video.canceled).toEqual(['v1'])
  expect(r.runs()[0]!.status).toBe('canceled')
  expect(r.runs()[0]!.steps.v).toBe('skipped')
})

test('action.video: 제한 시간이 지나면 렌더를 멈추고 실패로 끝난다', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: '/v/episode.json', timeoutMin: 2 }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  await vi.advanceTimersByTimeAsync(119_000)
  expect(r.runs()[0]!.status).toBe('running')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(video.canceled).toEqual(['v1'])
  expect(r.runs()[0]!.status).toBe('failed')
  expect(r.runs()[0]!.error).toBe('v(v): 2분 안에 끝나지 않아 렌더를 멈췄다')
})

test('action.video: 경로가 없거나 틀리거나 엔진이 없으면 시작하지 못하고 실패한다', async () => {
  const cases: [Record<string, unknown>, boolean, string][] = [
    [{ episode: '' }, true, '회차 파일(episode.json) 경로가 없다'],
    [{ episode: '/v/missing/episode.json' }, true, 'episode.json 파일이 없다: /v/missing/episode.json'],
    [{ episode: '/v/episode.json', timeoutMin: 0 }, true, '기다릴 시간이 잘못됐다: 0'],
    [{ episode: '/v/episode.json' }, false, '이 서버에는 영상 엔진이 없다'],
  ]
  for (const [config, has, said] of cases) {
    const video = fakeVideo()
    const r = rig(has ? { video: video.port } : {})
    r.add(...videoFlow(config))
    r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
    await flush()
    expect(r.runs()[0]!.error).toBe(`v(v): ${said}`)
    expect(video.started).toEqual([])
  }
})

function reviewRig(answers: string[]) {
  const order: string[] = [],
    prompts: string[] = []
  const r = rig({
    work: async (m, ref, prompt) => {
      order.push(m.name + '@' + ref.worktreeId)
      prompts.push(prompt)
      return answers.shift() ?? '[수정 1]\n계속 실패'
    },
  })
  const id = r.add(
    [
      n('start', 'trigger.manual'),
      n('fix', 'agent.assign', { who: 'm1', chatOnly: false }),
      n('test', 'agent.assign', { who: 'm2', chatOnly: false }),
      n('qa', 'agent.assign', { who: 'm2', chatOnly: false, reviewTargets: ['fix'] }),
    ],
    [e('start', 'fix'), e('fix', 'test'), e('test', 'qa')],
  )
  return { ...r, id, order, prompts }
}
test('수정 담당자에게 검수 의견을 전달하고 회귀 검증과 재검수까지 완료한다', async () => {
  const r = reviewRig([
    '초안',
    '테스트',
    '[수정 1]\n입력 오류',
    '수정 완료',
    '테스트 통과',
    '[통과]\n재현되지 않습니다.',
  ])
  r.engine.start(r.id)
  await flush()
  await flush()
  expect(r.order).toEqual(['m1@wt', 'm2@wt', 'm2@wt', 'm1@wt', 'm2@wt', 'm2@wt'])
  expect(r.prompts[3]).toContain('입력 오류')
  expect(r.runs()[0]?.status).toBe('done')
  expect(r.runs()[0]?.replies?.at(-1)?.text).toContain('재검수 통과')
})
test.each(['문제가 있습니다', '[수정 2]\n범위 밖', '[수정 1]'])(
  '모호하거나 허용되지 않은 검수 결과를 거절한다 %s',
  async (answer) => {
    const r = reviewRig(['초안', '검증', answer])
    r.engine.start(r.id)
    await flush()
    expect(r.runs()[0]?.status).toBe('failed')
    expect(r.order).toHaveLength(3)
  },
)
test('수정 세 번 이후에도 실패하면 완료하지 않는다', async () => {
  const r = reviewRig([])
  r.engine.start(r.id)
  for (let i = 0; i < 6; i++) await flush()
  expect(r.runs()[0]?.status).toBe('failed')
  expect(r.runs()[0]?.reworks).toHaveLength(3)
  expect(r.order).toHaveLength(12)
})
