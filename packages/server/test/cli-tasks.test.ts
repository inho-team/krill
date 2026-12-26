import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError, SendOutcomeUnknown, SendRefused } from '@pitter/orca-client'
import type { CliTaskSend, CliTaskStart, RemoteStatus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { CliMessages, senderLine } from '../src/callers/cli-messages.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import { startPitterServer } from '../src/index.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { TaskStore, taskView } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { firstText, nextText } from '../src/tasks/task-text.js'
import { agent, at as folder, cleanup, failure, fakeDeps, from as remote, rig, wt, type Fake } from './cli-fixture.js'
import { TOKEN } from './helpers.js'

const uuid = (n: number) => `7d0e1c2a-0000-4000-8000-${String(n).padStart(12, '0')}`
const ID = uuid(1)
const TASK = `tk_${ID}`
const index = (conn: unknown) => Number((conn as { endpoint: string }).endpoint.split('/').at(-1))
const me = agent({ sessionId: 'me' })
const mac = (over: Partial<Fake> = {}): Fake => ({
  name: 'mac',
  local: true,
  agents: [me],
  worktrees: [wt('/p/krill', { isMain: true, branch: 'feat' })],
  ...over,
})
const mini = (over: Partial<Fake> = {}): Fake => ({ name: 'mini', worktrees: [wt('/m/krill')], ...over })
const q: CliTaskStart = {
  requestId: ID,
  title: 'secret title',
  body: 'secret body',
  agent: 'codex',
  from: { me: 'me', here: folder('/p/krill/src') },
}
const fresh = { ...q, fresh: { name: 'fix-login' } }
const sender = senderLine({ host: 'mac', repo: 'krill', branch: 'feat', agent: 'claude', sessionId: 'me' })
const lost = (method: string) => new SendOutcomeUnknown(method, new Error('ws://secret-address'))
const missing = async () => {
  throw new OrcaRpcError('agent.show', 'agent_unknown', 'none')
}

/** Collects the worktrees and chats created and the texts sent. A chat is open only once it is created. */
async function setup(list: Fake[] = [mac()], over: Partial<OrcaDeps> = {}) {
  const made: object[] = []
  const chats: { host: number; sessionId: string; worktreeId: string; agent: string; model?: string }[] = []
  const sent: { host: number; id: string; text: string; requestId: string }[] = []
  const t = await rig(list, 50, {
    agentRoot: async (_c, id) => {
      if (id.startsWith('krill-') && !chats.some((c) => c.sessionId === id)) return await missing()
      return id
    },
    createWorktree: async (c, a) => {
      made.push({ host: index(c), ...a })
      return { id: `r1::/p/${a.name}`, branch: a.name, path: `/p/${a.name}`, setupSkipped: false, baseChanged: false }
    },
    createEmptyAgentSession: async (c, a) => void chats.push({ host: index(c), ...a }),
    sendToAgent: async (c, a) => {
      sent.push({ host: index(c), ...a })
      return { sessionId: a.id, delivery: 'submitted' }
    },
    ...over,
  })
  const checked: string[] = []
  /** Whether the fake watcher confirms a stop, and whether it says a waiting text is left. */
  const halts = { confirm: true, queued: false }
  const build = () => {
    const saved = new TaskStore(t.store)
    const messages = new CliMessages(t.hosts, t.lookup, t.deps, (l) => t.logs.push(l))
    const watch = {
      check: (id: string) => void checked.push(id),
      halt: async (id: string, cancel: () => Promise<void>) => {
        await cancel()
        if (!halts.confirm) return { outcome: 'unconfirmed' as const, queued: false }
        saved.update(id, { state: 'halted' })
        return { outcome: 'halted' as const, queued: halts.queued }
      },
      view: (x: SavedTask) => taskView(x, 'mac', 'ok'),
      wait: async (id: string) => ({ task: taskView(saved.get(id)!, 'mac', 'ok'), timedOut: true }),
    }
    return { saved, tasks: new CliTasks(t.hosts, t.lookup, messages, t.deps, saved, watch) }
  }
  const { saved, tasks } = build()
  const start = (x: CliTaskStart = q, by = t.lookup.local()) => tasks.start(x, by)
  return { ...t, made, chats, sent, checked, halts, build, saved, tasks, start }
}

test('starts in the current worktree when no place is given', async () => {
  const t = await setup()
  const r = await t.start({ ...q, model: 'm1' })
  expect(r).toMatchObject({
    tell: 'chat',
    left: 0,
    setupSkipped: false,
    baseChanged: false,
    task: { id: TASK, state: 'working', sessionId: `krill-${ID}`, worktreeId: 'r1::/p/krill', made: false },
  })
  expect(t.made).toEqual([])
  expect(t.chats).toEqual([
    { host: 0, sessionId: `krill-${ID}`, worktreeId: 'r1::/p/krill', agent: 'codex', model: 'm1' },
  ])
  const text = firstText({ sender, id: TASK, title: q.title, body: q.body })
  expect(t.sent).toEqual([{ host: 0, id: `krill-${ID}`, text, requestId: ID }])
  expect(t.checked).toEqual([TASK])
})

test('a new worktree branches from the repository and branch of the calling worktree and tells how many changes are left out', async () => {
  const t = await setup()
  const change = (path: string, area: 'staged' | 'unstaged') => ({ path, status: 'M' as const, area })
  const status = t.deps.git.status
  t.deps.git.status = async (c, id) => ({
    ...(await status(c, id)),
    changes: [change('a', 'staged'), change('a', 'unstaged'), change('b', 'unstaged')],
  })
  const r = await t.start(fresh)
  expect(t.made).toEqual([
    { host: 0, repoId: 'r1', name: 'fix-login', baseBranch: 'feat', requestId: ID, replay: false },
  ])
  expect(r).toMatchObject({ left: 2, task: { worktreeId: 'r1::/p/fix-login', made: true } })
  expect(t.chats[0]!.worktreeId).toBe('r1::/p/fix-login')
})

test('reports null and goes on when the changes cannot be counted', async () => {
  const t = await setup()
  t.deps.git.status = async () => {
    throw new Error('x')
  }
  expect((await t.start(fresh)).left).toBeNull()
})

test('asks for --base and creates nothing when there is no branch', async () => {
  const t = await setup([mac({ worktrees: [wt('/p/krill', { branch: '' })] })])
  expect(await failure(t.start(fresh))).toEqual({
    status: 400,
    message: 'This worktree has no branch. Set the base with --base.',
  })
  expect([t.made, t.saved.all()]).toEqual([[], []])
  await t.start({ ...q, fresh: { name: 'fix', base: 'main' } })
  expect(t.made).toMatchObject([{ baseBranch: 'main' }])
})

test('creates on another device when --from is on that device', async () => {
  const t = await setup([mac(), mini()])
  await t.start({ ...q, fresh: { name: 'fix', from: 'r1::/m/krill' } })
  expect(t.made).toMatchObject([{ host: 1, baseBranch: 'main' }])
  expect(t.chats).toMatchObject([{ host: 1 }])
  expect(t.sent).toMatchObject([{ host: 1 }])
})

test('cannot hand out work while doing handed-out work, and can again when it is done', async () => {
  const t = await setup()
  await t.start()
  const child = { ...q, requestId: uuid(2), from: { ...q.from, me: `krill-${ID}` } }
  expect(await failure(t.start(child))).toEqual({
    status: 403,
    message: 'You cannot hand work to another agent while doing work that was handed to you.',
  })
  t.saved.update(TASK, { state: 'done' })
  await t.start(child)
  expect(t.chats).toHaveLength(2)
})

test('one chat hands out at most four at a time (even when called all at once)', async () => {
  const t = await setup([mac({ agents: [me, agent({ sessionId: 'other' })] })])
  const all = await Promise.allSettled([1, 2, 3, 4, 5].map((n) => t.start({ ...q, requestId: uuid(n) })))
  expect(all.filter((r) => r.status === 'rejected')).toHaveLength(1)
  expect(await failure(t.start({ ...q, requestId: uuid(6) }))).toEqual({
    status: 403,
    message:
      'Up to four tasks can be handed out at the same time. Check on finished ones, or clear them with pitter task drop.',
  })
  await t.start({ ...q, requestId: uuid(7), from: { ...q.from, me: 'other' } })
  t.saved.update(t.saved.all()[0]!.id, { state: 'dropped' })
  await t.start({ ...q, requestId: uuid(8) })
})

test('says it cannot be told by chat when it is a terminal agent or does not know its own ID', async () => {
  const t = await setup([mac({ agents: [agent({ sessionId: 'me', kind: 'terminal' })] })])
  expect((await t.start()).tell).toBe('wait')
  expect((await t.start({ ...q, requestId: uuid(2), from: { here: q.from.here } })).tell).toBe('wait')
})

test('a device without permission cannot hand work to another device', async () => {
  const t = await setup([mac(), mini()])
  const far = { ...fresh, fresh: { name: 'x', from: 'r1::/p/krill' }, from: { here: folder('/m/krill') } }
  expect(await failure(t.start(far, remote(t.ids[1]!)))).toMatchObject({ status: 403 })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
  await t.start(far, remote(t.ids[1]!, true))
  expect(t.made).toHaveLength(1)
})

test('leaves nothing when the worktree cannot be created', async () => {
  const t = await setup([mac()], {
    createWorktree: async () => {
      throw new OrcaRpcError('worktree.create', 'runtime_error', 'already exists')
    },
  })
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).toContain('Could not create the worktree')
  expect([t.chats, t.saved.all()]).toEqual([[], []])
})

test('when the chat cannot be created, names the worktree, and calling again continues in the same one', async () => {
  let broken = true
  const t = await setup()
  const create = t.deps.createEmptyAgentSession
  t.deps.createEmptyAgentSession = async (c, a) => {
    if (broken) throw new OrcaRpcError('agentSession.create', 'x', 'not allowed')
    await create(c, a)
  }
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).toContain('r1::/p/fix-login')
  expect(f.message).toContain(`--retry ${ID}`)
  broken = false
  expect((await t.start(fresh)).task).toMatchObject({ state: 'working', worktreeId: 'r1::/p/fix-login' })
  expect(t.made).toHaveLength(1)
  expect(t.chats).toHaveLength(1)
})

test('when it keeps failing, tells how to hand the work out again with the worktree that was made', async () => {
  const t = await setup([mac()], {
    createEmptyAgentSession: async () => {
      throw new OrcaRpcError('agentSession.create', 'x', 'not allowed')
    },
  })
  const f = await failure(t.start(fresh))
  expect(f.message).toContain(`pitter task drop ${TASK}`)
  expect(f.message).toContain('--worktree "r1::/p/fix-login"')
})

test('refuses an unknown agent before creating a worktree', async () => {
  const t = await setup()
  expect(await failure(t.start({ ...fresh, agent: 'codxe' }))).toEqual({
    status: 400,
    message: 'mac has no such agent: codxe. Available: claude, codex, pi',
  })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
})

test('a refused first text is sent with a new ID when called again', async () => {
  const t = await setup()
  const send = t.deps.sendToAgent
  t.deps.sendToAgent = async (c, a) => {
    await send(c, a)
    throw new SendRefused('agent.send', 'agent_session_busy', 'not now')
  }
  const f = await failure(t.start())
  expect(f).toMatchObject({ status: 502 })
  expect(f.message).toContain(`--retry ${ID}`)
  t.deps.sendToAgent = send
  expect((await t.start()).task.state).toBe('working')
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]!.text).toBe(t.sent[0]!.text)
  expect(t.sent[1]!.requestId).not.toBe(ID)
  expect(t.saved.get(TASK)!.round).toMatchObject({ requestId: ID, sendId: t.sent[1]!.requestId, sent: true })
})

test('leaves nothing when the chat cannot be created in an existing worktree', async () => {
  const t = await setup([mac()], {
    createEmptyAgentSession: async () => {
      throw new OrcaRpcError('agentSession.create', 'x', 'not allowed')
    },
  })
  expect((await failure(t.start())).status).toBe(502)
  expect(t.saved.all()).toEqual([])
})

test('when the result of the worktree is unknown, only checks the record, and creates nothing new without a record', async () => {
  const replays: boolean[] = []
  const t = await setup([mac()], {
    createWorktree: async (_c, a) => {
      replays.push(a.replay)
      throw a.replay ? new OrcaRpcError('worktree.create', 'retry_not_replayable', 'none') : lost('worktree.create')
    },
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [wt('/p/krill', { branch: 'feat' }), ...(replays.length ? [wt('/p/w/fix-login')] : [])],
    }),
  })
  expect((await failure(t.start(fresh))).status).toBe(504)
  expect(t.saved.all()).toHaveLength(1)
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(404)
  expect(f.message).toContain('--worktree "r1::/p/w/fix-login"')
  expect(replays).toEqual([false, true])
  expect([t.chats, t.saved.all()]).toEqual([[], []])
})

test('does not delete the record when a repeated call cannot connect', async () => {
  let n = 0
  const t = await setup([mac()], {
    createWorktree: async () => {
      throw n++ ? new Error('ws://secret-address') : lost('worktree.create')
    },
  })
  await failure(t.start(fresh))
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).not.toContain('secret')
  expect(t.saved.all()).toHaveLength(1)
})

test('when the result of the first text is unknown, sends the same text and ID even after a server restart and a branch change', async () => {
  const worktrees = [wt('/p/krill', { branch: 'feat' })]
  const t = await setup([mac({ worktrees })])
  const send = t.deps.sendToAgent
  let first = true
  t.deps.sendToAgent = async (c, a) => {
    const r = await send(c, a)
    if (!first) return r
    first = false
    throw lost('agent.send')
  }
  const f = await failure(t.start())
  expect(f.status).toBe(504)
  worktrees[0] = wt('/p/krill', { branch: 'other' })
  const again = t.build()
  expect((await again.tasks.start(q, t.lookup.local())).task.state).toBe('working')
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual(t.sent[0])
  expect(t.chats).toHaveLength(1)
})

test('calling a request that already started only tells the current state, and refuses different content', async () => {
  const t = await setup()
  const [a, b] = await Promise.all([t.start(), t.start()])
  expect(b).toEqual(a)
  expect(t.sent).toHaveLength(1)
  expect(await failure(t.start({ ...q, title: 'Another title' }))).toEqual({
    status: 400,
    message: 'Same request ID, but the content differs from the first time.',
  })
})

test('keeps only the last 200 finished tasks', async () => {
  const t = await setup()
  await t.start()
  const one = t.saved.get(TASK)!
  for (let i = 0; i < 205; i++) t.saved.save({ ...one, id: `tk_${i}`, state: 'done', updatedAt: i })
  const left = t.build().saved.all()
  expect(left).toHaveLength(201)
  expect(left.some((x) => x.id === TASK)).toBe(true)
  expect(left.some((x) => x.id === 'tk_4')).toBe(false)
})

test('the logs hold neither the title nor the body', async () => {
  const t = await setup([mac()], {
    sendToAgent: async () => {
      throw new OrcaRpcError('agent.send', 'x', 'not allowed')
    },
  })
  expect((await failure(t.start())).status).toBe(502)
  expect(t.logs.length).toBeGreaterThan(0)
  expect(t.logs.join('\n')).not.toContain('secret')
})

const more: CliTaskSend = { requestId: uuid(20), body: 'This too', from: q.from }
/** There is one handed-out task and its chat is open. */
async function working(over: Partial<SavedTask> = {}, list?: Fake[]) {
  const kid = agent({ sessionId: `krill-${ID}`, status: 'idle' })
  const t = await setup(list ?? [mac({ agents: [me, agent({ sessionId: 'other' }), kid] })])
  await t.start()
  t.saved.update(TASK, over)
  const by = t.lookup.local()
  return { ...t, by, kid, send: (x = more, c = by) => t.tasks.send(TASK, x, c) }
}
const NOT_MINE = { status: 403, message: 'Only the chat that handed out this work can use it.' }

test('shows only the unfinished work of the chat that handed it out, and everything with all', async () => {
  const t = await working()
  await t.start({ ...q, requestId: uuid(2), from: { ...q.from, me: 'other' } })
  await t.start({ ...q, requestId: uuid(3) })
  t.saved.update(`tk_${uuid(3)}`, { state: 'done' })
  const ids = async (x: { all: boolean; me?: string }) => (await t.tasks.list(x, t.by)).map((r) => r.id)
  expect(await ids({ all: false, me: 'me' })).toEqual([TASK])
  expect((await ids({ all: true, me: 'me' })).sort()).toEqual([TASK, `tk_${uuid(2)}`, `tk_${uuid(3)}`])
  expect((await ids({ all: false })).sort()).toEqual([TASK, `tk_${uuid(2)}`])
  expect(await t.tasks.list({ all: false }, remote('elsewhere'))).toEqual([])
})

test('a chat after /clear still counts as the one that handed the work out', async () => {
  const t = await working({}, [
    mac({ agents: [me, agent({ sessionId: `krill-${ID}` })], root: async (id) => (id === 'now' ? 'me' : id) }),
  ])
  t.deps.agentRoot = async (_c, id) => (id === 'now' ? 'me' : id)
  expect(await t.tasks.list({ all: false, me: 'now' }, t.by)).toHaveLength(1)
  await t.tasks.drop(TASK, { me: 'now' }, t.by)
  expect(t.saved.get(TASK)!.state).toBe('dropped')
})

test('other chats and other devices cannot use it, and without its own ID only the same device is checked', async () => {
  const t = await working()
  const other = { ...more, from: { ...q.from, me: 'other' } }
  expect(await failure(t.send(other))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.wait(TASK, { me: 'other', timeoutMs: 10 }, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.drop(TASK, { me: 'other' }, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.drop(TASK, {}, remote('elsewhere', true)))).toEqual(NOT_MINE)
  expect(await t.tasks.wait(TASK, { timeoutMs: 10 }, t.by)).toMatchObject({ timedOut: true })
  expect(await failure(t.tasks.drop('tk_x', {}, t.by))).toMatchObject({ status: 404 })
})

test('sending to finished work makes it active again, and news not yet delivered counts as received', async () => {
  const news = { requestId: 'n', state: 'done' as const, text: 't', answer: 'a', cut: false, how: 'held' as const }
  const t = await working({ state: 'done', told: 'k', news })
  expect(await t.send()).toMatchObject({ state: 'working', news: { held: false } })
  expect(t.sent.at(-1)).toEqual({
    host: 0,
    id: `krill-${ID}`,
    text: nextText({ sender, id: TASK, title: q.title, body: more.body }),
    requestId: more.requestId,
  })
  expect(t.saved.get(TASK)).toMatchObject({ told: 'k', round: { requestId: more.requestId, sent: true } })
  expect(t.saved.get(TASK)!.round.judged).toBeUndefined()
})

test('leaves everything as is when sending fails, and does not send to a closed chat', async () => {
  const t = await working({ state: 'question' })
  const before = t.saved.get(TASK)!
  t.deps.sendToAgent = async () => {
    throw new OrcaRpcError('agent.send', 'x', 'not allowed')
  }
  expect((await failure(t.send())).status).toBe(502)
  expect(t.saved.get(TASK)).toMatchObject({ state: 'question', round: before.round })
  const u = await working({ state: 'question' }, [mac()])
  expect(await failure(u.send())).toEqual({
    status: 404,
    message: `The chat that took the work is closed. Reopen it, or hand it out again to a new chat with pitter task retry ${TASK}.`,
  })
  expect(u.sent).toHaveLength(1)
})

test('when the result of sending is unknown, sends the same text again with the same request ID, and refuses a different body', async () => {
  const t = await working({ state: 'question' })
  const send = t.deps.sendToAgent
  t.deps.sendToAgent = async (c, a) => {
    await send(c, a)
    throw lost('agent.send')
  }
  expect((await failure(t.send())).status).toBe(504)
  expect(t.saved.get(TASK)!.state).toBe('working')
  t.deps.sendToAgent = send
  expect((await failure(t.send({ ...more, body: 'Another text' }))).status).toBe(400)
  await t.send()
  await t.send()
  expect(t.sent).toHaveLength(3)
  expect(t.sent[2]).toEqual(t.sent[1])
})

test('when a text with an unknown result is refused on resending, the next one goes with a new ID', async () => {
  const t = await working({ state: 'question' })
  const send = t.deps.sendToAgent
  const fail = (e: Error) => async (c: never, a: never) => {
    await send(c, a)
    throw e
  }
  t.deps.sendToAgent = fail(lost('agent.send')) as never
  await failure(t.send())
  t.deps.sendToAgent = fail(new SendRefused('agent.send', 'x', 'not allowed')) as never
  expect((await failure(t.send())).status).toBe(502)
  t.deps.sendToAgent = send
  await t.send()
  const ids = t.sent.slice(1).map((s) => s.requestId)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

test('reopening finished work also checks the limit of four', async () => {
  const t = await working({ state: 'done' })
  for (let n = 2; n < 6; n++) await t.start({ ...q, requestId: uuid(n) })
  expect((await failure(t.send())).status).toBe(403)
  expect(t.saved.get(TASK)!.state).toBe('done')
})

test('a device without permission cannot follow up on work on another device', async () => {
  const t = await working()
  t.saved.update(TASK, { owner: { hostId: 'far', sessionId: null, chat: false } })
  expect((await failure(t.send(more, remote('far')))).message).toContain('only on the device itself')
  await t.send(more, remote('far', true))
})

test('giving up waiting does not touch the agent or the worktree', async () => {
  const t = await working()
  const before = [t.made.length, t.chats.length, t.sent.length]
  expect((await t.tasks.drop(TASK, { me: 'me' }, t.by)).state).toBe('dropped')
  expect([t.made.length, t.chats.length, t.sent.length]).toEqual(before)
})

/** The real server. The state and the answer of the side that took the work are changed from outside. */
async function served() {
  const kid = agent({ sessionId: `krill-${ID}`, status: 'working' })
  const sent: { id: string; text: string }[] = []
  const state = { answer: '' }
  const dir = mkdtempSync(join(tmpdir(), 'krill-tasks-'))
  const base = fakeDeps([{ name: 'mac', local: true, agents: [me, kid] }])
  const server = await startPitterServer({
    dataDir: dir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: {
      ...base,
      localPairingCode: async () => '0',
      sendToAgent: async (_c, a) => {
        sent.push(a)
        return { sessionId: a.id, delivery: 'queued' }
      },
      waitForAgent: async () => ({ status: 'done', outcome: 'success', shared: false }),
      readAgent: async () => ({
        kind: 'chat',
        limited: false,
        entries: [{ kind: 'message', role: 'assistant', text: state.answer, shortened: false }],
      }),
    },
    log: () => {},
  })
  cleanup.push(() => server.close())
  const { token } = JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')) as { token: string }
  const ask = async (method: string, path: string, body?: unknown, o: { signal?: AbortSignal; base?: string } = {}) => {
    const r = await fetch(`${o.base ?? server.url}/cli/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(o.signal ? { signal: o.signal } : {}),
    })
    const text = await r.text()
    return { status: r.status, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Record<string, unknown> }
  }
  const api = (method: string, path: string, body?: unknown) =>
    fetch(`${server.url}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).then((r) => r.json())
  const finish = (answer: string) => {
    state.answer = answer
    kid.status = 'idle'
    kid.updatedAt++
  }
  return { server, sent, kid, ask, api, finish }
}

test('routes: response shapes, input checks, missing work and the external port', async () => {
  const t = await served()
  await t.api('POST', '/hosts', { name: 'mac', pairingCode: '0' })
  const from = { here: folder('/p/krill') }
  const one = { ...q, worktreeId: 'r1::/p/krill', from }
  expect(await t.ask('POST', '/tasks', one)).toMatchObject({
    status: 200,
    body: { started: { task: { id: TASK, state: 'working' }, tell: 'wait' } },
  })
  expect(await t.ask('GET', `/tasks/${TASK}`)).toMatchObject({ status: 200, body: { task: { id: TASK } } })
  expect(await t.ask('GET', '/tasks?all=1')).toMatchObject({ status: 200, body: { tasks: [{ id: TASK }] } })
  expect(await t.ask('POST', `/tasks/${TASK}/wait`, { timeoutMs: 5 })).toMatchObject({
    status: 200,
    body: { timedOut: true, task: { id: TASK } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/messages`, { ...more, from })).toMatchObject({
    status: 200,
    body: { task: { state: 'working' } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/drop`, {})).toMatchObject({ body: { task: { state: 'dropped' } } })
  for (const [path, body] of [
    ['/tasks', { ...one, title: '' }],
    [`/tasks/${TASK}/wait`, { timeoutMs: 0 }],
    [`/tasks/${TASK}/wait`, { timeoutMs: 50_001 }],
    [`/tasks/${TASK}/messages`, { ...more, body: ' ' }],
    [`/tasks/${TASK}/drop`, { all: true }],
  ] as const)
    expect((await t.ask('POST', path, body)).status, path).toBe(400)
  expect(await t.ask('GET', '/tasks/tk_x')).toMatchObject({ status: 404, body: { code: 'not_found' } })
  const { port } = (await t.api('PATCH', '/remote', { enabled: true })) as RemoteStatus
  expect((await t.ask('GET', '/tasks', undefined, { base: `http://127.0.0.1:${port}` })).status).not.toBe(200)
})

test('news arrives in the chat when the waiting connection is cut', async () => {
  const t = await served()
  await t.api('POST', '/hosts/local')
  const r = await t.ask('POST', '/tasks', { ...q, worktreeId: 'r1::/p/krill' })
  expect(r.status).toBe(200)
  const tell = (r.body.started as { tell: string }).tell
  const gone = new AbortController()
  const waiting = t.ask('POST', `/tasks/${TASK}/wait`, { me: 'me', timeoutMs: 20_000 }, { signal: gone.signal })
  setTimeout(() => gone.abort(), 100)
  await expect(waiting).rejects.toThrow()
  t.finish('pitter: 끝냄')
  expect(tell).toBe('chat')
  await expect.poll(() => t.sent.filter((s) => s.id === 'me').length, { timeout: 9000 }).toBe(1)
}, 15_000)

const NO_EFFORT = {
  id: 'm1',
  label: 'm1',
  isDefault: true,
  efforts: [
    { value: 'low', label: 'low' },
    { value: 'high', label: 'high' },
  ],
}
/** An orca that returns the effort given when the chat was created. With ignore it silently drops unknown values as orca does. */
function efforts(o: { catalog?: boolean; ignore?: boolean } = {}) {
  const closed: string[] = []
  const given = new Map<string, string | undefined>()
  const over: Partial<OrcaDeps> = {
    agentModelCatalog: async () => (o.catalog === false ? [] : [NO_EFFORT]),
    agentOptions: async (_c, id) => ({
      models: [NO_EFFORT],
      current: { model: 'm1', ...(given.get(id) && !o.ignore ? { effort: given.get(id)! } : {}) },
    }),
    closeAgentSession: async (_c, id) => void closed.push(id),
  }
  return { closed, given, over }
}
const withEffort = async (e: ReturnType<typeof efforts>, list?: Fake[]) => {
  const t = await setup(list, e.over)
  const create = t.deps.createEmptyAgentSession
  t.deps.createEmptyAgentSession = async (c, a) => {
    e.given.set(a.sessionId, a.effort)
    await create(c, a)
  }
  return t
}

test('passes the effort to the chat and checks that it started with that value', async () => {
  const e = efforts()
  const t = await withEffort(e)
  const r = await t.start({ ...q, model: 'm1', effort: 'high' })
  expect(r.task).toMatchObject({ state: 'working', effort: 'high' })
  expect(t.chats).toMatchObject([{ model: 'm1', effort: 'high' }])
  expect(e.closed).toEqual([])
})

test('refuses an effort that is not in the list before creating anything', async () => {
  const t = await withEffort(efforts())
  expect(await failure(t.start({ ...fresh, model: 'm1', effort: 'ultra' }))).toEqual({
    status: 400,
    message: 'mac: m1 does not accept effort ultra. Available: low, high',
  })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
})

test('when the list comes back empty, checks after creating the chat, and otherwise closes it without sending the text', async () => {
  const e = efforts({ catalog: false })
  const t = await withEffort(e)
  expect(await failure(t.start({ ...q, model: 'm1', effort: 'ultra' }))).toMatchObject({
    status: 400,
    message: 'mac: m1 does not accept effort ultra. Available: low, high',
  })
  expect(e.closed).toEqual([`krill-${ID}`])
  expect([t.sent, t.saved.all()]).toEqual([[], []])
})

test('notices even when orca silently drops the effort', async () => {
  const e = efforts({ catalog: false, ignore: true })
  const t = await withEffort(e)
  expect((await failure(t.start({ ...q, model: 'm1', effort: 'high' }))).status).toBe(400)
  expect(e.closed).toEqual([`krill-${ID}`])
  expect(t.sent).toEqual([])
})

test('a request without an effort counts as the same request as before', async () => {
  const t = await setup()
  await t.start()
  expect((await t.start()).task.state).toBe('working')
  expect(t.saved.get(TASK)!.body).toBe(q.body)
})

/** An orca that accepts a stop. */
async function stoppable(over: Partial<SavedTask> = {}, list?: Fake[]) {
  const stops: { id: string; fence: number; how: object }[] = []
  const closed: string[] = []
  const t = await working(over, list)
  t.deps.stopAgent = async (_c, id, fence, how) => void stops.push({ id, fence, how })
  t.deps.closeAgentSession = async (_c, id) => void closed.push(id)
  return { ...t, stops, closed, stop: (c = t.by) => t.tasks.stop(TASK, { me: 'me' }, c) }
}

test('a stop is sent without a fence and marks the task stopped', async () => {
  const t = await stoppable()
  const r = await t.stop()
  expect(r).toMatchObject({ outcome: 'halted', queued: false, task: { state: 'halted' } })
  expect(t.stops).toEqual([{ id: `krill-${ID}`, fence: 0, how: { conversationStop: false } }])
  // Stopped work leaves the limit of four.
  for (const n of [2, 3, 4, 5]) await t.start({ ...q, requestId: uuid(n) })
})

test('does not change the state when the stop cannot be confirmed', async () => {
  const t = await stoppable()
  t.halts.confirm = false
  expect(await t.stop()).toMatchObject({ outcome: 'unconfirmed', task: { state: 'working' } })
})

test('tells about texts left waiting', async () => {
  const t = await stoppable()
  t.halts.queued = true
  expect((await t.stop()).queued).toBe(true)
})

test('work that never started cannot be stopped, and work that is not running is left as is', async () => {
  const t = await stoppable({ state: 'starting' })
  expect((await failure(t.stop())).message).toContain(`--retry ${ID}`)
  const u = await stoppable({ state: 'question' })
  expect(await u.stop()).toMatchObject({ outcome: 'idle', task: { state: 'question' } })
  expect([t.stops, u.stops]).toEqual([[], []])
})

test('leaves everything as is when the stop cannot be sent', async () => {
  const t = await stoppable()
  t.deps.stopAgent = async () => {
    throw new OrcaRpcError('agentSession.cancel', 'x', 'not allowed')
  }
  expect((await failure(t.stop())).status).toBe(502)
  expect(t.saved.get(TASK)!.state).toBe('working')
})

test('only the chat that handed out the work can stop, close or hand it out again, and a device without permission cannot do so for work on another device', async () => {
  const t = await stoppable()
  const other = { me: 'other' }
  expect(await failure(t.tasks.stop(TASK, other, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.close(TASK, other, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.retry(TASK, { requestId: uuid(2), from: { ...q.from, me: 'other' } }, t.by))).toEqual(
    NOT_MINE,
  )
  t.saved.update(TASK, { owner: { hostId: 'far', sessionId: null, chat: false } })
  expect((await failure(t.stop(remote('far')))).message).toContain('only on the device itself')
  expect((await failure(t.tasks.close(TASK, {}, remote('far')))).message).toContain('only on the device itself')
  expect((await t.stop(remote('far', true))).outcome).toBe('halted')
})

test('keeps sending to stopped work even when its chat is not in the list', async () => {
  const t = await stoppable({}, [mac()])
  await t.stop()
  expect((await t.send()).state).toBe('working')
  expect(t.sent).toHaveLength(2)
})

test('closes the chat of finished work, and only once when called again', async () => {
  const t = await stoppable({ state: 'done' })
  expect(await t.tasks.close(TASK, { me: 'me' }, t.by)).toMatchObject({ state: 'done', chatClosed: true })
  expect((await t.tasks.close(TASK, { me: 'me' }, t.by)).chatClosed).toBe(true)
  expect(t.closed).toEqual([`krill-${ID}`])
  expect([t.made.length, t.saved.get(TASK)!.worktreeId]).toEqual([0, 'r1::/p/krill'])
})

test('does not close while it is working, and records nothing when closing fails', async () => {
  const t = await stoppable()
  expect((await failure(t.tasks.close(TASK, { me: 'me' }, t.by))).message).toBe(
    `It is still working. Stop it first with pitter task stop ${TASK}.`,
  )
  t.saved.update(TASK, { state: 'failed' })
  t.deps.closeAgentSession = async () => {
    throw new OrcaRpcError('agentSession.close', 'x', 'not allowed')
  }
  expect((await failure(t.tasks.close(TASK, { me: 'me' }, t.by))).status).toBe(502)
  expect(t.saved.get(TASK)!.chatClosed).toBeUndefined()
})

test('does not send to a closed chat even for stopped work, and tells how to hand it out again', async () => {
  const t = await stoppable({}, [mac()])
  await t.stop()
  await t.tasks.close(TASK, { me: 'me' }, t.by)
  expect((await failure(t.send())).message).toContain(`pitter task retry ${TASK}`)
})

const NEXT = `tk_${uuid(2)}`
const again = (over: object = {}) => ({ requestId: uuid(2), from: q.from, ...over })

test('handing out again sends the first body to a new chat in the same worktree and ends the earlier task', async () => {
  const t = await stoppable({ state: 'failed', model: 'm1' })
  const r = await t.tasks.retry(TASK, again(), t.by)
  expect(r).toMatchObject({
    tell: 'chat',
    task: { id: NEXT, state: 'working', worktreeId: 'r1::/p/krill', sessionId: `krill-${uuid(2)}`, retryOf: TASK },
  })
  expect(t.chats.at(-1)).toMatchObject({ sessionId: `krill-${uuid(2)}`, agent: 'codex', model: 'm1' })
  expect(t.sent.at(-1)).toEqual({
    host: 0,
    id: `krill-${uuid(2)}`,
    requestId: uuid(2),
    text: firstText({ sender, id: NEXT, title: q.title, body: q.body, again: true }),
  })
  expect(t.saved.get(TASK)).toMatchObject({ state: 'retried', retriedBy: NEXT })
  expect(t.closed).toEqual([])
  expect((await failure(t.tasks.retry(TASK, again({ requestId: uuid(3) }), t.by))).message).toBe(
    `This work was already handed out again. New task: ${NEXT}`,
  )
})

test('changing the agent when handing out again does not carry over the model and effort of the earlier task', async () => {
  const e = efforts()
  const t = await withEffort(e)
  await t.start({ ...q, model: 'm1', effort: 'high' })
  t.saved.update(TASK, { state: 'not_done' })
  t.deps.listAgents = async () => ['codex', 'claude']
  await t.tasks.retry(TASK, again({ agent: 'claude', body: 'New body' }), t.lookup.local())
  const made = t.chats.at(-1)!
  expect(made).toMatchObject({ agent: 'claude' })
  expect([made.model, (made as { effort?: string }).effort]).toEqual([undefined, undefined])
  expect(t.sent.at(-1)!.text).toContain('New body')
  expect(t.saved.get(NEXT)).toMatchObject({ body: 'New body' })
})

test('does not hand out again work that is running, or old work whose body is not stored', async () => {
  const t = await stoppable()
  expect((await failure(t.tasks.retry(TASK, again(), t.by))).message).toBe(
    `It is still working. Stop it first with pitter task stop ${TASK}.`,
  )
  const { body: _body, ...old } = t.saved.get(TASK)!
  t.saved.save({ ...old, state: 'failed' })
  expect((await failure(t.tasks.retry(TASK, again(), t.by))).message).toBe(
    'The body first handed out is no longer stored. Give a body with --body-file.',
  )
  expect(t.saved.all()).toHaveLength(1)
  await t.tasks.retry(TASK, again({ body: 'again' }), t.by)
})

test('when handing out again fails to create the chat, leaves the earlier task as is and continues with the same request', async () => {
  const t = await stoppable({ state: 'failed' })
  const create = t.deps.createEmptyAgentSession
  t.deps.createEmptyAgentSession = async () => {
    throw lost('agentSession.create')
  }
  expect((await failure(t.tasks.retry(TASK, again(), t.by))).status).toBe(504)
  expect(t.saved.get(TASK)!.state).toBe('failed')
  expect(t.saved.get(NEXT)!.state).toBe('starting')
  t.deps.createEmptyAgentSession = create
  expect((await failure(t.tasks.retry(TASK, again({ body: 'Another text' }), t.by))).message).toBe(
    'Same request ID, but the content differs from the first time.',
  )
  expect((await t.tasks.retry(TASK, again(), t.by)).task.state).toBe('working')
  expect(t.saved.get(TASK)!.state).toBe('retried')
})

test('handing out again does not count the earlier task toward the limit of four', async () => {
  const t = await stoppable({ state: 'failed' })
  for (const n of [5, 6, 7]) await t.start({ ...q, requestId: uuid(n) })
  expect((await failure(t.start({ ...q, requestId: uuid(8) }))).status).toBe(403)
  expect((await t.tasks.retry(TASK, again(), t.by)).task.state).toBe('working')
})

test('routes: stop, close and hand out again', async () => {
  const t = await served()
  await t.api('POST', '/hosts', { name: 'mac', pairingCode: '0' })
  const from = { here: folder('/p/krill') }
  await t.ask('POST', '/tasks', { ...q, worktreeId: 'r1::/p/krill', from })
  expect(await t.ask('POST', `/tasks/${TASK}/close`, {})).toMatchObject({ status: 400 })
  t.kid.status = 'idle'
  t.kid.updatedAt++
  expect(await t.ask('POST', `/tasks/${TASK}/stop`, {})).toMatchObject({
    status: 200,
    body: { outcome: 'idle', queued: false, task: { state: 'halted' } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/close`, {})).toMatchObject({
    status: 200,
    body: { task: { state: 'halted', chatClosed: true } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/retry`, { requestId: uuid(2), from })).toMatchObject({
    status: 200,
    body: { started: { task: { id: NEXT, retryOf: TASK, state: 'working' } } },
  })
  expect(await t.ask('GET', `/tasks/${TASK}`)).toMatchObject({ body: { task: { state: 'retried', retriedBy: NEXT } } })
  for (const [path, body] of [
    [`/tasks/${TASK}/stop`, { all: true }],
    [`/tasks/${TASK}/close`, { all: true }],
    [`/tasks/${TASK}/retry`, { requestId: 'x', from }],
    [`/tasks/${TASK}/retry`, { requestId: uuid(3), body: ' ', from }],
  ] as const)
    expect((await t.ask('POST', path, body)).status, path).toBe(400)
  expect((await t.ask('POST', '/tasks/tk_x/stop', {})).status).toBe(404)
})
