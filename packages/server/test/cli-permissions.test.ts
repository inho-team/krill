import { beforeEach, expect, test } from 'vitest'
import { createCliRoutes } from '../src/cli/cli-access.js'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { ChatHalt } from '../src/tasks/chat-halt.js'
import { CliSessions } from '../src/tasks/cli-sessions.js'
import { CliMessages } from '../src/callers/cli-messages.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import { CliTerminals } from '../src/cli/cli-terminals.js'
import { TaskStore, taskView } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { TeamsService } from '../src/teams/teams.js'
import { TicketsService } from '../src/teams/tickets.js'
import { agent, from, rig, term, wt } from './cli-fixture.js'

// The permission table of the design. Who (local, a blocked device, an allowed device) can do what on which device.
const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const on = (name: string) => ({
  name,
  worktrees: [wt(`/p/${name}`)],
  agents: [agent({ sessionId: `s-${name}`, worktreeId: `r1::/p/${name}` })],
  terminals: [term(`t-${name}`, { worktreeId: `r1::/p/${name}` })],
})

const taskViewOf = (t: SavedTask) => taskView(t, 'x', 'ok')

/** orca calls that change something or read a terminal. */
let touched: string[]
let call: (
  by: 'local' | 'kept' | 'free',
  method: string,
  path: string,
  body?: object,
) => Promise<{ status: number; message?: string }>
let ids: string[]

beforeEach(async () => {
  touched = []
  const mark =
    <T>(what: string, r: T) =>
    async () => (touched.push(what), r)
  const t = await rig([{ ...on('mac'), local: true }, on('mini')], 2000, {
    sendToAgent: async (_c, a) => (touched.push('send'), { sessionId: a.id, delivery: 'queued' as const }),
    createEmptyAgentSession: mark('agent', undefined),
    stopAgent: mark('stop', undefined),
    closeAgentSession: mark('end', undefined),
    createTerminalOnce: mark('terminal', { handle: 'made' }),
    readTerminal: mark('read', { lines: [], limited: false, screenUnavailable: false }),
    sendToTerminal: mark('input', undefined),
    closeTerminalChecked: mark('close', true),
    terminalOccupant: async () => 'none',
    waitForAgent: async () => ({ status: 'done', outcome: 'success', shared: false }),
    readAgent: async () => ({ kind: 'chat', entries: [], limited: false }),
  })
  ids = t.ids
  // The terminals of both devices count as made by Pitter, so that the reason for blocking is not "Pitter did not make it".
  for (const [i, n] of ['mac', 'mini'].entries())
    t.store.cliTerminals.save(n, { requestId: n, hostId: ids[i]!, handle: `t-${n}`, digest: 'x' }, 1)
  const teams = new TeamsService(t.store)
  const callers: Record<string, CliCaller> = {
    local: t.lookup.local(),
    kept: from(ids[1]!),
    free: from(ids[1]!, true),
  }
  const messages = new CliMessages(t.hosts, t.lookup, t.deps, () => undefined)
  const saved = new TaskStore(t.store)
  const watch = {
    check: () => {},
    halt: async () => ({ outcome: 'unconfirmed' as const, queued: false }),
    view: taskViewOf,
    wait: async () => ({ task: taskViewOf(saved.all()[0]!), timedOut: true }),
  }
  const halts = new ChatHalt({
    hosts: t.hosts,
    // After a stop is sent it shows as idle.
    watcher: {
      find: (hostId, sessionId) => ({
        hostId,
        sessionId,
        worktreeId: 'w',
        agent: 'claude',
        title: '',
        updatedAt: 1,
        status: touched.includes('stop') ? ('idle' as const) : ('working' as const),
      }),
      ready: () => true,
    },
    deps: t.deps,
    note: () => undefined,
  })
  const sessions = new CliSessions({
    hosts: t.hosts,
    lookup: t.lookup,
    messages,
    deps: t.deps,
    halts,
    store: t.store,
    tasks: saved,
    assistant: () => undefined,
  })
  const app = createCliRoutes(
    {
      tickets: new TicketsService(t.store, teams),
      teams,
      lookup: t.lookup,
      messages,
      sessions,
      tasks: new CliTasks(t.hosts, t.lookup, messages, t.deps, saved, watch),
      terminals: new CliTerminals(t.hosts, t.lookup, t.deps, t.store, () => undefined),
      browser: {} as never,
      computer: {} as never,
      video: {} as never,
      scenes: {} as never,
      design: {} as never,
      capture: {} as never,
    },
    (token) => (token === undefined ? undefined : callers[token]),
  )
  call = async (by, method, path, body) => {
    const r = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${by}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const b = (await r.json()) as { message?: string }
    return { status: r.status, ...(b.message ? { message: b.message } : {}) }
  }
})

const here = { cwd: '/p/mini', real: '/p/mini' }
const msg = { requestId: ID, body: 'hello', from: { here } }
const start = (n: string) => ['POST', '/sessions', { ...msg, agent: 'claude', worktreeId: `r1::/p/${n}` }] as const
const task = (n: string) =>
  ['POST', '/tasks', { ...msg, title: 'Task', agent: 'claude', worktreeId: `r1::/p/${n}` }] as const
const create = (n: string) =>
  ['POST', '/terminals', { requestId: ID, retry: false, worktreeId: `r1::/p/${n}` }] as const
const keys = { text: 'ls', enter: true, interrupt: false }

const ANYWHERE: [string, string, object?][] = [
  ['GET', '/hosts'],
  ['GET', '/worktrees'],
  ['GET', '/sessions'],
  ['GET', '/sessions/s-mac'],
  ['GET', '/sessions/s-mac/entries?limit=5'],
  ['GET', `/requests/${ID}/wait?timeoutMs=1000`],
  ['GET', '/terminals'],
  ['GET', '/tasks?all=1'],
  ['POST', '/sessions/s-mac/messages', msg],
  ['POST', '/tickets', { title: 'New ticket' }],
  ['GET', '/tickets'],
  ['PATCH', '/tickets/PIT-1', { status: 'done' }],
]
test.each(ANYWHERE)('a blocked device can do this too: %s %s', async (method, path, body) => {
  await call('local', 'POST', '/tickets', { title: 'Existing ticket' })
  for (const by of ['local', 'kept', 'free'] as const)
    expect(await call(by, method, path, body), by).toEqual({ status: 200 })
})

const OWN = (n: string): [string, readonly [string, string, object?], string][] => [
  ['start a chat', start(n), 'agent'],
  ['hand out work', task(n), 'agent'],
  ['stop a chat', ['POST', `/sessions/s-${n}/stop`, { from: { here } }], 'stop'],
  ['close a chat', ['POST', `/sessions/s-${n}/close`, { from: { here }, stop: true }], 'end'],
  ['create a terminal', create(n), 'terminal'],
  ['read a terminal', ['GET', `/terminals/t-${n}/output?limit=5`], 'read'],
  ['type into a terminal', ['POST', `/terminals/t-${n}/input`, keys], 'input'],
  ['close a terminal', ['POST', `/terminals/t-${n}/close`, {}], 'close'],
]
test.each(OWN('mini').map((own, i) => [own[0], own, OWN('mac')[i]!] as const))(
  'only on its own device: %s',
  async (_name, [, own, effect], [, mac]) => {
    for (const host of [undefined, 'mac', ids[0]!]) {
      touched.length = 0
      const [method, path, body] = mac
      const at = host && body ? { ...body, host } : body
      const url = host && !body ? `${path}&host=${host}` : path
      const r = await call('kept', method, url, at)
      expect(r.status).toBe(403)
      expect(r.message).toContain('only on the device itself')
      expect(touched).toEqual([])
    }
    expect((await call('kept', ...own)).status).toBe(200)
    if (effect !== 'agent' && effect !== 'terminal') expect(touched).toContain(effect)
    for (const by of ['local', 'free'] as const) {
      touched.length = 0
      // Uses a new ID so that it does not collide with one made earlier under the same request ID.
      const requestId = crypto.randomUUID()
      const [method, path, body] = mac
      const b = body && 'requestId' in body ? { ...body, requestId } : body
      expect((await call(by, method, path, b)).status, by).toBe(200)
      expect(touched.length, by).toBeGreaterThan(0)
    }
  },
)

test('the request ID of a terminal made on the local Mac does not reveal that terminal', async () => {
  const requestId = crypto.randomUUID()
  const body = { requestId, retry: false, worktreeId: 'r1::/p/mac' }
  expect((await call('local', 'POST', '/terminals', body)).status).toBe(200)
  expect((await call('kept', 'POST', '/terminals', { ...body, retry: true })).status).toBe(403)
})

test('does not run with a missing device either, and the browser stays blocked even when allowed', async () => {
  touched.length = 0
  for (const [method, path, body] of [start('mac'), create('mac')])
    expect((await call('kept', method, path, { ...body, host: 'none' })).status).toBe(404)
  expect(touched).toEqual([])
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/browser/spaces'],
      ['POST', '/browser/spaces'],
      ['POST', '/browser/spaces/x/runs'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: 'Browser commands work only on the computer that has the Pitter app.',
      })
})

test('video commands are accepted only on the computer that has the app', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/video/status'],
      ['GET', '/video/jobs'],
      ['POST', '/video/jobs'],
      ['POST', '/video/jobs/x/cancel'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: 'Video commands work only on the computer that has the Pitter app.',
      })
})

test('3D scene commands are accepted only on the computer that has the app', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/scenes'],
      ['POST', '/scenes'],
      ['GET', '/scenes/x/files'],
      ['POST', '/scenes/x/shot'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: '3D scene commands work only on the computer that has the Pitter app.',
      })
})

test('UI check commands are accepted only on the computer that has the app', async () => {
  for (const by of ['kept', 'free'] as const)
    expect(await call(by, 'POST', '/design/check', {})).toEqual({
      status: 403,
      message: 'UI check commands work only on the computer that has the Pitter app.',
    })
})

test('accepts capture commands only on the computer with the app', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/capture/screens'],
      ['POST', '/capture/shot'],
      ['GET', '/capture/menu/app'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: 'Capture commands work only on the computer that runs the Pitter app.',
      })
})
