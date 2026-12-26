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
    // The same as the default label of tickets (a team takes tickets by label).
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
  /** Makes a session work and then go idle. */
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

test('when a ticket moves to In progress the matching workflow runs, and an agent goes on only after finishing its work', async () => {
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
  // Idle before the work starts is not the end.
  r.statuses.set('s-m1', 'idle')
  r.engine.onAgents()
  expect(r.runs()[0]!.steps.b).toBe('running')
  await r.finish('s-m1')
  expect(r.runs()[0]).toMatchObject({ status: 'done', steps: { a: 'done', b: 'done', c: 'done' } })
  expect(r.patches[0]?.[1]).toEqual({ status: 'review' })
})

test('events that do not match and workflows that are off do not run', async () => {
  const r = rig()
  const id = r.add([n('a', 'trigger.ticket', { event: 'status', status: 'progress', tag: 'release' })], [])
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress', tag: 'bug' }) })
  r.fire({ kind: 'created', ticket: r.ticket({ status: 'progress', tag: 'release' }) })
  r.workflows.setOn(id, false)
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress', tag: 'Release' }) })
  await flush()
  expect(r.runs()).toEqual([])
})

test('a ticket event made by a run does not call the same workflow again', async () => {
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

test('Human check waits for a decision, and Reject follows the reject line', async () => {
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

test('a node that joins after Parallel runs once, only after both branches end', async () => {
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

test('an agent step fails with the reason when there is neither a default space nor a bound session', async () => {
  const r = rig({ teams: [team({ defaultSpace: null })] })
  r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1', instructions: 'x' })], [e('a', 'b')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.runs()[0]).toMatchObject({ status: 'failed', steps: { b: 'failed' } })
  expect(r.runs()[0]!.error).toContain('space')
  expect(r.sent).toEqual([])
})

test('does not break into an open main conversation, and the next step of the same run continues in the session of the earlier step', async () => {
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
  // The main conversation going idle does not mean that the handed-out step ended.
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
  // The next run uses a new session.
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.sent.at(-1)).toEqual({ member: 'm1', ref, text: 'x' })
})

test('looking for the assignee without a ticket fails', async () => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'assignee', instructions: 'x' })], [e('a', 'b')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  expect(r.runs()[0]!.status).toBe('failed')
})

test('Loop goes around again max times and then to done', async () => {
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

test('an endless loop fails after more than 100 visits', async () => {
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

test('Wait goes on only after the time passes', async () => {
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

test('an agent step fails when it passes the time limit', async () => {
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

test('Condition picks the yes or no branch by ticket tag', async () => {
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

test('Git, PR and shell actions go to the member of the last agent step', async () => {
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

test('a member workflow runs only when work is assigned to that member', async () => {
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

test('Schedule every day at 09:00 runs only once in that minute', async () => {
  const r = rig()
  r.add([n('a', 'trigger.schedule', { daily: '09:00' }), n('z', 'action.notify', { text: 'morning' })], [e('a', 'z')])
  const at = new Date(2026, 11, 19, 9, 0, 5).getTime()
  r.engine.tick(at)
  r.engine.tick(at + 20_000)
  r.engine.tick(new Date(2026, 11, 19, 9, 1, 0).getTime())
  await flush()
  expect(r.notices).toEqual(['morning'])
})

test('a cancel closes the run as canceled and ignores agent states after that', async () => {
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

test('deleting a workflow closes its running run as canceled', async () => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('h', 'human.check')], [e('a', 'h')])
  const id = r.workflows.list()[0]!.id
  r.engine.start(id)
  await flush()
  r.workflows.delete(id)
  expect(r.runs()[0]!.status).toBe('canceled')
})

test('recover closes running runs as failed', async () => {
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
  expect(r.runs()[0]).toMatchObject({ status: 'failed', error: 'Stopped because the server restarted' })
})

test('a manual run is refused too when there is a node that cannot run', () => {
  const r = rig()
  const snap = r.workflows.ensure('team', 't1')
  const id = snap.workflows[0]!.id
  r.workflows.save(id, { name: 'x', nodes: [n('a', 'trigger.manual'), n('p', 'trigger.pr')], edges: [] })
  expect(() => r.engine.start(id)).toThrow(/p\(trigger\.pr\)/)
})

test('a working session that leaves the list for a moment or is unknown does not count as ended (only idle ends)', async () => {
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

test('review 1: even when one branch ends at once, closes only after running the other branches', async () => {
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

test('review 2: a join node waits while anything on a path before it still runs, and runs only once', async () => {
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

test('review 3: workflows that pass ticket states back and forth do not call each other endlessly', async () => {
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
  // The patch of the test rig emits no events, so events from the run are passed on directly.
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

test('review 4: agent steps of the same member are sent one after another', async () => {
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

test('review 4: Schedule skips when a run of the same workflow is going', async () => {
  const r = rig()
  r.add([n('a', 'trigger.schedule', { everyMinutes: 1 }), n('h', 'human.check')], [e('a', 'h')])
  const t0 = Date.now()
  r.engine.tick(t0)
  r.engine.tick(t0 + 60_000)
  r.engine.tick(t0 + 120_000)
  await flush()
  expect(r.runs()).toHaveLength(1)
})

test('the calendar passes a ticket, and does not start a workflow that is running or off again', async () => {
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

test('scheduling a member directly from the calendar passes the title and note and leaves a run history', async () => {
  const r = rig()
  const job = {
    memberId: 'm1',
    id: 'event-a',
    ticketId: '',
    title: 'Sum up the development work',
    note: 'Check only the changes from last week',
  }
  r.engine.startCalendarAgent(job)
  await flush()
  expect(r.sent[0]).toMatchObject({
    member: 'm1',
    text: 'Sum up the development work\n\nCheck only the changes from last week',
  })
  expect(() => r.engine.startCalendarAgent(job)).toThrow()
  await r.finish('s-m1')
  expect(r.runs()[0]).toMatchObject({ status: 'done', trigger: 'Calendar event-a' })
  expect(r.workflows.list()).toEqual([])
})

test('a team that takes work by label gets only tickets with a label equal to the team name', () => {
  const r = rig()
  r.add([n('a', 'trigger.ticket', { event: 'status' })], [])
  r.fire({ kind: 'status', ticket: r.ticket({ tag: 'docs' }) })
  r.fire({ kind: 'status', ticket: r.ticket({ tag: '' }) })
  expect(r.workflows.snapshot().runs).toHaveLength(0)
  r.fire({ kind: 'status', ticket: r.ticket({ tag: 'BUG' }) })
  expect(r.workflows.snapshot().runs).toHaveLength(1)
})

test('work of an engine at its limit goes to another engine in the same team, with a notice', async () => {
  const other = { ...member('m2'), engine: 'codex' as const }
  const r = rig({ members: [member('m1'), other], allowance: (_h, engine) => (engine === 'claude' ? 'full' : 'ok') })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  expect(r.sent.map((s) => s.member)).toEqual(['m2'])
  expect(r.notices).toEqual(['m1 reached its limit, so the work went to m2.'])
})

test('without an engine to pass to, it goes to the assigned member as is', async () => {
  const r = rig({ allowance: () => 'full' })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  expect(r.sent.map((s) => s.member)).toEqual(['m1'])
})

test('does not hand the first step to an engine that stopped taking new work', async () => {
  const r = rig({ allowance: () => 'paused' })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  expect(r.sent).toEqual([])
  expect(r.workflows.snapshot().runs[0]).toMatchObject({ status: 'failed' })
})

/** A fake render. end finishes it. */
function fakeVideo() {
  const started: { episode: string; final: boolean }[] = []
  const canceled: string[] = []
  const ends = new Map<string, (r: Awaited<ReturnType<VideoPort['wait']>>) => void>()
  const port: VideoPort = {
    start: (q) => {
      if (q.episode.includes('missing')) throw new Error(`there is no episode.json file: ${q.episode}`)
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

test('action.video: fills the path with ticket variables and renders, and goes to the next node only when done', async () => {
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

test('action.video: when the render fails or someone cancels it, the run ends as failed', async () => {
  for (const [end, said] of [
    [{ status: 'failed', error: 'scene 3: unknown field' }, 'scene 3: unknown field'],
    [{ status: 'canceled' }, 'The render was canceled'],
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

test('action.video: cancelling the run cancels the render too', async () => {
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

test('action.video: when the time limit passes, stops the render and ends as failed', async () => {
  const video = fakeVideo()
  const r = rig({ video: video.port })
  r.add(...videoFlow({ episode: '/v/episode.json', timeoutMin: 2 }))
  r.fire({ kind: 'status', ticket: r.ticket({ status: 'progress' }) })
  await vi.advanceTimersByTimeAsync(119_000)
  expect(r.runs()[0]!.status).toBe('running')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(video.canceled).toEqual(['v1'])
  expect(r.runs()[0]!.status).toBe('failed')
  expect(r.runs()[0]!.error).toBe('v(v): The render did not finish within 2 minutes and was stopped')
})

test('action.video: with no path, a wrong path or no engine, it cannot start and fails', async () => {
  const cases: [Record<string, unknown>, boolean, string][] = [
    [{ episode: '' }, true, 'There is no path to the episode file (episode.json)'],
    [{ episode: '/v/missing/episode.json' }, true, 'there is no episode.json file: /v/missing/episode.json'],
    [{ episode: '/v/episode.json', timeoutMin: 0 }, true, 'The wait time is not valid: 0'],
    [{ episode: '/v/episode.json' }, false, 'This server has no video engine'],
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
      return answers.shift() ?? '[수정 1]\nstill failing'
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
test('passes the review comments to the assignee for fixes and completes the regression check and the re-review', async () => {
  const r = reviewRig([
    'First draft',
    'Test',
    '[수정 1]\nInput error',
    'Fixed',
    'Tests pass',
    '[통과]\nNot reproduced.',
  ])
  r.engine.start(r.id)
  await flush()
  await flush()
  expect(r.order).toEqual(['m1@wt', 'm2@wt', 'm2@wt', 'm1@wt', 'm2@wt', 'm2@wt'])
  expect(r.prompts[3]).toContain('Input error')
  expect(r.runs()[0]?.status).toBe('done')
  expect(r.runs()[0]?.replies?.at(-1)?.text).toContain('Re-review passed')
})
test.each(['There is a problem', '[수정 2]\nOut of scope', '[수정 1]'])(
  'refuses an ambiguous or disallowed review result: %s',
  async (answer) => {
    const r = reviewRig(['First draft', 'Verified', answer])
    r.engine.start(r.id)
    await flush()
    expect(r.runs()[0]?.status).toBe('failed')
    expect(r.order).toHaveLength(3)
  },
)
test('when it still fails after three fixes, it is not completed', async () => {
  const r = reviewRig([])
  r.engine.start(r.id)
  for (let i = 0; i < 6; i++) await flush()
  expect(r.runs()[0]?.status).toBe('failed')
  expect(r.runs()[0]?.reworks).toHaveLength(3)
  expect(r.order).toHaveLength(12)
})
