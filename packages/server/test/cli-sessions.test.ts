import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError, SendOutcomeUnknown, type AgentLoad } from '@pitter/orca-client'
import type { AssistantBinding, RemoteStatus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { ChatHalt } from '../src/tasks/chat-halt.js'
import { CliMessages } from '../src/callers/cli-messages.js'
import { CliSessions } from '../src/tasks/cli-sessions.js'
import { startPitterServer } from '../src/index.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import type { SavedTask } from '../src/storage/records.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { agent, at as folder, cleanup, down, failure, fakeDeps, from as remote, rig, type Fake } from './cli-fixture.js'
import { TOKEN } from './helpers.js'

const index = (conn: unknown) => Number((conn as { endpoint: string }).endpoint.split('/').at(-1))
const mine = { me: 'me', here: folder('/p/krill/src') }
const NAME = 'mac / krill / main / claude (session me)'
const CLEAR: AgentLoad = { working: false, asks: 0, queued: 0, background: 0 }
const unknown = () => Promise.reject(new OrcaRpcError('agent.show', 'agent_unknown', 'none'))

/** me on the Mac stops and closes you on the remote Mac. A stop changes the status to after, and a close removes it from the list. */
async function setup(o: { you?: Parameters<typeof agent>[0]; over?: Partial<OrcaDeps>; mini?: Partial<Fake> } = {}) {
  const you = agent({ sessionId: 'you', title: 'Work that hit the limit', ...o.you })
  const macs = [agent({ sessionId: 'me', status: 'working' })]
  const minis = [you]
  const w = {
    macs,
    minis,
    after: (() => void (you.status = 'idle')) as () => void,
    load: CLEAR as AgentLoad | Error,
    closes: true,
    main: undefined as AssistantBinding | undefined,
    now: 0,
  }
  /** What was sent to orca. */
  const did: string[] = []
  const t = await rig(
    [
      { name: 'mac', local: true, agents: macs },
      { name: 'mini', agents: minis, ...o.mini },
    ],
    50,
    {
      stopAgent: async (c, id) => {
        did.push(`stop ${index(c)} ${id}`)
        w.after()
      },
      closeAgentSession: async (c, id) => {
        did.push(`close ${index(c)} ${id}`)
        if (w.closes) minis.length = 0
      },
      agentPlaces: async (c, id) => (index(c) ? minis : macs).filter((a) => a.sessionId === id).length,
      agentLoad: async () => {
        if (w.load instanceof Error) throw w.load
        return w.load
      },
      ...o.over,
    },
  )
  const messages = new CliMessages(t.hosts, t.lookup, t.deps, (l) => t.logs.push(l))
  const tasks = new TaskStore(t.store)
  const halts = new ChatHalt({
    hosts: t.hosts,
    watcher: { find: () => undefined, ready: () => true },
    deps: t.deps,
    now: () => w.now,
    sleep: async (ms) => void (w.now += ms),
    note: () => undefined,
  })
  const { hosts, lookup, deps, store } = t
  const sessions = new CliSessions({ hosts, lookup, messages, deps, halts, store, tasks, assistant: () => w.main })
  const local = lookup.local()
  return {
    ...t,
    w,
    you,
    did,
    tasks,
    sessions,
    stop: (id = 'you', by = local, from: typeof mine | { here: typeof mine.here } = mine) =>
      sessions.stop(id, { from }, by),
    close: (stop = false, id = 'you', by = local) => sessions.close(id, { from: mine, stop }, by),
  }
}

test('stop: answers after checking, the chat stays, and who did it is recorded', async () => {
  const t = await setup()
  expect(await t.stop()).toEqual({
    hostId: t.ids[1],
    host: 'mini',
    sessionId: 'you',
    title: 'Work that hit the limit',
    worktreeId: 'r1::/p/krill',
    outcome: 'stopped',
    waited: false,
    queued: 0,
    background: 0,
    ended: 0,
  })
  expect(t.did).toEqual(['stop 1 you'])
  expect(t.sessions.marks('you')).toEqual([{ act: 'stop', done: true, by: NAME, at: expect.any(Number) }])
})

test('does not send a stop to an idle chat and records nothing', async () => {
  const t = await setup({ you: { status: 'idle' } })
  expect((await t.stop()).outcome).toBe('idle')
  expect([t.did, t.sessions.marks('you')]).toEqual([[], []])
})

test('says so when the stop cannot be confirmed, and close --stop does not close either', async () => {
  const t = await setup()
  t.w.after = () => undefined
  expect((await t.stop()).outcome).toBe('unstopped')
  expect((await t.close(true)).outcome).toBe('unstopped')
  expect(t.did).toEqual(['stop 1 you', 'stop 1 you'])
  expect(t.sessions.marks('you').map((m) => m.done)).toEqual([false, false])
})

test('a chat that left the list while stopping counts as stopped only when it is open nowhere', async () => {
  const t = await setup()
  t.w.after = () => void (t.w.minis.length = 0)
  expect((await t.stop()).outcome).toBe('stopped')
  const u = await setup({ over: { agentPlaces: async () => 1 } })
  u.w.after = () => void (u.w.minis.length = 0)
  expect((await u.stop()).outcome).toBe('unstopped')
})

test('tells about a chat that was waiting for a person, texts left over and background tasks, and says unknown when it does not know', async () => {
  const t = await setup({ you: { status: 'attention' } })
  t.w.load = { ...CLEAR, queued: 2, background: 1 }
  expect(await t.stop()).toMatchObject({ outcome: 'stopped', waited: true, queued: 2, background: 1 })
  // Also tells about background tasks that ended with the stop.
  const v = await setup()
  v.w.load = { ...CLEAR, background: 3 }
  v.w.after = () => {
    v.you.status = 'idle'
    v.w.load = { ...CLEAR, background: 1 }
  }
  expect(await v.close(true)).toMatchObject({ outcome: 'closed', background: 1, ended: 2 })
  const u = await setup()
  u.w.load = new Error('could not read')
  expect(await u.stop()).toMatchObject({ outcome: 'stopped', queued: null, background: null, ended: null })
})

test('answers that they ended together even when the background task list empties later than the stop', async () => {
  const t = await setup()
  let reads = 0
  // Once before the stop and once right after it, it says they are still there.
  t.deps.agentLoad = async () => ({ ...CLEAR, background: ++reads <= 2 ? 1 : 0 })
  expect(await t.stop()).toMatchObject({ outcome: 'stopped', background: 0, ended: 1 })
})

test('a chat still marked waiting counts as stopped only when there is neither a running turn nor a question', async () => {
  for (const [load, outcome] of [
    [CLEAR, 'stopped'],
    [{ ...CLEAR, asks: 1 }, 'unstopped'],
    [{ ...CLEAR, working: true }, 'unstopped'],
    [{ ...CLEAR, working: null }, 'unstopped'],
    [{ ...CLEAR, asks: null }, 'unstopped'],
  ] as const) {
    const t = await setup({ you: { status: 'attention' } })
    t.w.after = () => undefined
    t.w.load = load
    expect((await t.stop()).outcome, JSON.stringify(load)).toBe(outcome)
  }
})

test('closes an idle chat', async () => {
  const t = await setup({ you: { status: 'idle' } })
  t.w.load = { ...CLEAR, queued: 1 }
  expect(await t.close()).toMatchObject({ outcome: 'closed', queued: 1, worktreeId: 'r1::/p/krill' })
  expect(t.did).toEqual(['close 1 you'])
  expect(t.sessions.marks('you')).toMatchObject([{ act: 'close', done: true, by: NAME }])
})

test('does not close while working, while waiting for a person or while background tasks run', async () => {
  for (const [you, load, why] of [
    [{ status: 'working' }, CLEAR, 'It is still working'],
    [{ status: 'attention' }, CLEAR, 'The chat is waiting for a person to answer (an approval or a question)'],
    [{ status: 'idle' }, { ...CLEAR, background: 2 }, 'Background tasks are running: 2'],
  ] as const) {
    const t = await setup({ you })
    t.w.load = load
    const e = await failure(t.close())
    expect(e.status).toBe(400)
    expect(e.message).toContain(why)
    expect(e.message).toContain('--stop')
    expect([t.did, t.sessions.marks('you')]).toEqual([[], []])
  }
})

test('with --stop, closes after confirming the stop', async () => {
  const t = await setup({ you: { status: 'attention' } })
  expect(await t.close(true)).toMatchObject({ outcome: 'closed', waited: true })
  expect(t.did).toEqual(['stop 1 you', 'close 1 you'])
  expect(t.sessions.marks('you').map((m) => [m.act, m.done])).toEqual([
    ['stop', true],
    ['close', true],
  ])
})

test('says so when the close cannot be confirmed', async () => {
  const t = await setup({ you: { status: 'idle' } })
  t.w.closes = false
  expect((await t.close()).outcome).toBe('unclosed')
  expect(t.sessions.marks('you')).toMatchObject([{ act: 'close', done: false }])
})

test('says so for a chat already closed, and answers missing for an unknown chat and for a stop', async () => {
  const t = await setup({
    over: { agentRoot: async (c, id) => (index(c) === (id === 'you' ? 1 : 0) ? id : unknown()) },
  })
  t.w.minis.length = 0
  expect(await t.close()).toMatchObject({ host: 'mini', outcome: 'already' })
  expect((await failure(t.stop())).status).toBe(404)
  const u = await setup({ over: { agentRoot: unknown } })
  expect((await failure(u.close(false, 'none'))).status).toBe(404)
  expect([t.did, u.did]).toEqual([[], []])
})

test('cannot stop or close itself (nor a chat after /clear)', async () => {
  const t = await setup()
  expect((await failure(t.stop('me'))).message).toBe('You cannot stop yourself.')
  expect((await failure(t.close(true, 'me'))).message).toBe('You cannot close yourself.')
  // The current ID is me-2, the ID in the list is me.
  const u = await setup({ over: { agentRoot: async (_c, id) => (id === 'me-2' ? 'me' : id) } })
  expect((await failure(u.stop('me', undefined, { ...mine, me: 'me-2' }))).message).toContain('yourself')
  // It does nothing when it cannot confirm who it is.
  const v = await setup({ over: { agentRoot: () => Promise.reject(new Error('x')) } })
  v.w.macs[0]!.sessionId = 'other'
  expect((await failure(v.stop('other'))).status).toBe(502)
  expect([t.did, u.did, v.did]).toEqual([[], [], []])
})

test('cannot stop or close the main conversation of the assistant (even after /clear)', async () => {
  const t = await setup({ over: { agentRoot: async (_c, id) => (id === 'main-2' ? 'you' : id) } })
  for (const sessionId of ['you', 'main-2']) {
    t.w.main = { hostId: t.ids[1]!, worktreeId: 'w', sessionId } as AssistantBinding
    expect((await failure(t.stop())).message).toBe("You cannot stop the assistant's main conversation.")
    expect((await failure(t.close(true))).message).toBe("You cannot close the assistant's main conversation.")
  }
  expect(t.did).toEqual([])
})

test('gives the reason for a terminal agent and does not touch it', async () => {
  const t = await setup({ you: { kind: 'terminal' } })
  for (const act of [() => t.stop(), () => t.close(true)]) {
    const e = await failure(act())
    expect(e.status).toBe(400)
    expect(e.message).toContain('an agent running in a terminal')
  }
  expect(t.did).toEqual([])
})

test('a device without permission writes only to chats on its own device', async () => {
  const t = await setup()
  t.w.macs.push(agent({ sessionId: 'far' }))
  const by = remote(t.ids[1]!)
  for (const act of [() => t.stop('far', by), () => t.close(true, 'far', by)])
    expect((await failure(act())).status).toBe(403)
  expect(t.did).toEqual([])
  expect((await t.stop('you', by)).outcome).toBe('stopped')
  t.w.after = () => void (t.w.macs[1]!.status = 'idle')
  expect((await t.stop('far', remote(t.ids[1]!, true))).outcome).toBe('stopped')
  // A closed chat is not told either when it belongs to another device.
  t.w.macs.length = 1
  const gone = await setup({ mini: { root: unknown } })
  expect((await failure(gone.close(false, 'closed', remote(gone.ids[1]!)))).status).toBe(403)
})

test('does not pick one when it is on several devices, and does not send to a disconnected device', async () => {
  const t = await setup()
  t.w.macs.push(agent({ sessionId: 'you' }))
  expect((await failure(t.stop())).message).toContain('--host')
  const u = await setup({ mini: { state: down } })
  expect((await failure(u.stop())).status).toBe(404)
  expect([t.did, u.did]).toEqual([[], []])
})

test('deletes the record when it certainly was not sent, and keeps it when unknown', async () => {
  for (const [e, status, marks] of [
    [new OrcaRpcError('agentSession.cancel', 'x', 'not allowed'), 502, 0],
    [new SendOutcomeUnknown('agentSession.cancel', new Error('disconnected')), 504, 1],
  ] as const) {
    const t = await setup({ over: { stopAgent: () => Promise.reject(e) } })
    expect((await failure(t.stop())).status).toBe(status)
    expect(t.sessions.marks('you')).toHaveLength(marks)
  }
})

const task = (hostId: string, owner: SavedTask['owner'], state: SavedTask['state']): SavedTask => ({
  id: 'tk_1',
  title: 'Task',
  agent: 'claude',
  state,
  owner,
  hostId,
  worktreeId: 'w',
  sessionId: 'you',
  round: { requestId: 'q', text: '', sent: true },
  input: '',
  told: null,
  news: null,
  createdAt: 1,
  updatedAt: 1,
})

test('the chat of work it handed out goes through the task command, and a close is recorded in the task too', async () => {
  const t = await setup()
  t.tasks.save(task(t.ids[1]!, { hostId: t.ids[0], sessionId: 'me', chat: true }, 'working'))
  expect((await failure(t.stop())).message).toContain('pitter task stop tk_1')
  expect((await failure(t.close(true))).message).toContain('pitter task close tk_1')
  expect(t.did).toEqual([])
  t.tasks.update('tk_1', { owner: { hostId: t.ids[0], sessionId: 'boss', chat: true } })
  expect((await t.close(true)).outcome).toBe('closed')
  expect(t.tasks.get('tk_1')!.chatClosed).toBe(true)
})

test('routes: stops and closes by command, and looking up a closed chat answers who closed it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-sessions-'))
  const agents = [agent({ sessionId: 'you', status: 'idle' })]
  const orca = {
    ...fakeDeps([{ name: 'mac', local: true, agents }]),
    closeAgentSession: async () => void (agents.length = 0),
  }
  const server = await startPitterServer({
    dataDir: dir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    cliPort: 0,
    tailscale: async () => {
      throw new Error('none')
    },
    orca,
  } as Parameters<typeof startPitterServer>[0] & { x?: RemoteStatus })
  cleanup.push(() => server.close())
  await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mac', pairingCode: '0' }),
  })
  const { url, token } = JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')) as { url: string; token: string }
  const call = async (path: string, body?: object) => {
    const r = await fetch(`${url}/cli/v1/sessions/you${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const from = { here: mine.here }
  expect((await call('/stop', { from, all: true })).status).toBe(400)
  expect(await call('/stop', { from })).toMatchObject({ status: 200, body: { halt: { outcome: 'idle' } } })
  expect(await call('')).toMatchObject({ status: 200, body: { marks: [] } })
  expect(await call('/close', { from, stop: false })).toMatchObject({ body: { halt: { outcome: 'closed' } } })
  const gone = await call('')
  expect(gone.status).toBe(404)
  expect(gone.body.message).toMatch(/^No such session: you\. Last record: \d{4}-\d\d-\d\d \d\d:\d\d Closed: /)
})
