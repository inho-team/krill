import { OrcaRpcError, SendOutcomeUnknown } from '@krill/orca-client'
import type { CliTaskStart } from '@krill/protocol'
import { expect, test } from 'vitest'
import { CliMessages, senderLine } from '../src/cli-messages.js'
import { CliTasks } from '../src/cli-tasks.js'
import type { OrcaDeps } from '../src/orca-deps.js'
import { TaskStore, taskView, type SavedTask } from '../src/task-store.js'
import { firstText } from '../src/task-text.js'
import { agent, at as folder, failure, from as remote, rig, wt, type Fake } from './cli-fixture.js'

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
  title: '비밀 제목',
  body: '비밀 본문',
  agent: 'codex',
  from: { me: 'me', here: folder('/p/krill/src') },
}
const fresh = { ...q, fresh: { name: 'fix-login' } }
const sender = senderLine({ host: 'mac', repo: 'krill', branch: 'feat', agent: 'claude', sessionId: 'me' })
const lost = (method: string) => new SendOutcomeUnknown(method, new Error('ws://secret-address'))
const missing = async () => {
  throw new OrcaRpcError('agent.show', 'agent_unknown', '없다')
}

/** 만든 워크트리와 채팅, 보낸 글을 모은다. 채팅은 만들어야 열린다. */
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
  const build = () => {
    const saved = new TaskStore(t.store)
    const messages = new CliMessages(t.hosts, t.lookup, t.deps, (l) => t.logs.push(l))
    const watch = {
      check: (id: string) => void checked.push(id),
      view: (x: SavedTask) => taskView(x, 'mac', 'ok'),
    }
    return { saved, tasks: new CliTasks(t.hosts, t.lookup, messages, t.deps, saved, watch) }
  }
  const { saved, tasks } = build()
  const start = (x: CliTaskStart = q, by = t.lookup.local()) => tasks.start(x, by)
  return { ...t, made, chats, sent, checked, build, saved, tasks, start }
}

test('장소를 정하지 않으면 지금 워크트리에서 시작한다', async () => {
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

test('새 워크트리는 부른 워크트리의 저장소와 브랜치에서 갈라지고 빠진 변경 수를 알린다', async () => {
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

test('변경을 세지 못하면 null로 알리고 계속한다', async () => {
  const t = await setup()
  t.deps.git.status = async () => {
    throw new Error('x')
  }
  expect((await t.start(fresh)).left).toBeNull()
})

test('브랜치가 없으면 --base를 요구하고 아무것도 만들지 않는다', async () => {
  const t = await setup([mac({ worktrees: [wt('/p/krill', { branch: '' })] })])
  expect(await failure(t.start(fresh))).toEqual({
    status: 400,
    message: '이 워크트리에는 브랜치가 없다. --base 로 기준을 정한다.',
  })
  expect([t.made, t.saved.all()]).toEqual([[], []])
  await t.start({ ...q, fresh: { name: 'fix', base: 'main' } })
  expect(t.made).toMatchObject([{ baseBranch: 'main' }])
})

test('--from이 다른 기기면 그 기기에 만든다', async () => {
  const t = await setup([mac(), mini()])
  await t.start({ ...q, fresh: { name: 'fix', from: 'r1::/m/krill' } })
  expect(t.made).toMatchObject([{ host: 1, baseBranch: 'main' }])
  expect(t.chats).toMatchObject([{ host: 1 }])
  expect(t.sent).toMatchObject([{ host: 1 }])
})

test('맡은 일을 하는 동안에는 맡기지 못하고, 끝나면 풀린다', async () => {
  const t = await setup()
  await t.start()
  const child = { ...q, requestId: uuid(2), from: { ...q.from, me: `krill-${ID}` } }
  expect(await failure(t.start(child))).toEqual({
    status: 403,
    message: '맡은 일을 하는 동안에는 다른 에이전트에게 맡길 수 없다.',
  })
  t.saved.update(TASK, { state: 'done' })
  await t.start(child)
  expect(t.chats).toHaveLength(2)
})

test('한 채팅이 동시에 네 개까지만 맡긴다(한꺼번에 불러도)', async () => {
  const t = await setup([mac({ agents: [me, agent({ sessionId: 'other' })] })])
  const all = await Promise.allSettled([1, 2, 3, 4, 5].map((n) => t.start({ ...q, requestId: uuid(n) })))
  expect(all.filter((r) => r.status === 'rejected')).toHaveLength(1)
  expect(await failure(t.start({ ...q, requestId: uuid(6) }))).toEqual({
    status: 403,
    message: '동시에 맡길 수 있는 일은 네 개까지다. 끝난 일을 확인하거나 krill task drop 으로 정리한다.',
  })
  await t.start({ ...q, requestId: uuid(7), from: { ...q.from, me: 'other' } })
  t.saved.update(t.saved.all()[0]!.id, { state: 'dropped' })
  await t.start({ ...q, requestId: uuid(8) })
})

test('터미널형이거나 자기 ID를 모르면 채팅으로 알릴 수 없다고 한다', async () => {
  const t = await setup([mac({ agents: [agent({ sessionId: 'me', kind: 'terminal' })] })])
  expect((await t.start()).tell).toBe('wait')
  expect((await t.start({ ...q, requestId: uuid(2), from: { here: q.from.here } })).tell).toBe('wait')
})

test('허용하지 않은 기기는 다른 기기에 맡기지 못한다', async () => {
  const t = await setup([mac(), mini()])
  const far = { ...fresh, fresh: { name: 'x', from: 'r1::/p/krill' }, from: { here: folder('/m/krill') } }
  expect(await failure(t.start(far, remote(t.ids[1]!)))).toMatchObject({ status: 403 })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
  await t.start(far, remote(t.ids[1]!, true))
  expect(t.made).toHaveLength(1)
})

test('워크트리를 만들지 못하면 아무것도 남기지 않는다', async () => {
  const t = await setup([mac()], {
    createWorktree: async () => {
      throw new OrcaRpcError('worktree.create', 'runtime_error', '이미 있다')
    },
  })
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).toContain('워크트리를 만들지 못했다')
  expect([t.chats, t.saved.all()]).toEqual([[], []])
})

test('채팅을 만들지 못하면 워크트리를 알리고, 다시 부르면 같은 워크트리에서 잇는다', async () => {
  let broken = true
  const t = await setup()
  const create = t.deps.createEmptyAgentSession
  t.deps.createEmptyAgentSession = async (c, a) => {
    if (broken) throw new OrcaRpcError('agentSession.create', 'x', '안 된다')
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

test('있는 워크트리에서 채팅을 만들지 못하면 남기지 않는다', async () => {
  const t = await setup([mac()], {
    createEmptyAgentSession: async () => {
      throw new OrcaRpcError('agentSession.create', 'x', '안 된다')
    },
  })
  expect((await failure(t.start())).status).toBe(502)
  expect(t.saved.all()).toEqual([])
})

test('워크트리의 결과를 모르면 기록만 확인하고, 기록이 없으면 새로 만들지 않는다', async () => {
  const replays: boolean[] = []
  const t = await setup([mac()], {
    createWorktree: async (_c, a) => {
      replays.push(a.replay)
      throw a.replay ? new OrcaRpcError('worktree.create', 'retry_not_replayable', '없다') : lost('worktree.create')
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

test('다시 부르다 연결이 안 되면 기록을 지우지 않는다', async () => {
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

test('첫 글의 결과를 모르면, 서버를 다시 켜고 브랜치가 바뀌어도 같은 글과 ID로 보낸다', async () => {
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

test('이미 시작한 요청을 다시 부르면 지금 상태만 알리고, 내용이 다르면 거부한다', async () => {
  const t = await setup()
  const [a, b] = await Promise.all([t.start(), t.start()])
  expect(b).toEqual(a)
  expect(t.sent).toHaveLength(1)
  expect(await failure(t.start({ ...q, title: '다른 제목' }))).toEqual({
    status: 400,
    message: '같은 요청 ID인데 내용이 처음과 다르다.',
  })
})

test('끝난 일은 최근 200개만 남긴다', async () => {
  const t = await setup()
  await t.start()
  const one = t.saved.get(TASK)!
  for (let i = 0; i < 205; i++) t.saved.save({ ...one, id: `tk_${i}`, state: 'done', updatedAt: i })
  const left = t.build().saved.all()
  expect(left).toHaveLength(201)
  expect(left.some((x) => x.id === TASK)).toBe(true)
  expect(left.some((x) => x.id === 'tk_4')).toBe(false)
})

test('로그에 제목과 본문이 없다', async () => {
  const t = await setup([mac()], {
    sendToAgent: async () => {
      throw new OrcaRpcError('agent.send', 'x', '안 된다')
    },
  })
  expect((await failure(t.start())).status).toBe(502)
  expect(t.logs.length).toBeGreaterThan(0)
  expect(t.logs.join('\n')).not.toContain('비밀')
})
