import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError, SendOutcomeUnknown, SendRefused } from '@pitter/orca-client'
import type { CliTaskSend, CliTaskStart, RemoteStatus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { CliMessages, senderLine } from '../src/cli-messages.js'
import { CliTasks } from '../src/cli-tasks.js'
import { startPitterServer } from '../src/index.js'
import type { OrcaDeps } from '../src/orca-deps.js'
import { TaskStore, taskView, type SavedTask } from '../src/task-store.js'
import { firstText, nextText } from '../src/task-text.js'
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
      wait: async (id: string) => ({ task: taskView(saved.get(id)!, 'mac', 'ok'), timedOut: true }),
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
    message: '동시에 맡길 수 있는 일은 네 개까지다. 끝난 일을 확인하거나 pitter task drop 으로 정리한다.',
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

test('계속 실패하면 만든 워크트리로 새로 맡기는 길을 알린다', async () => {
  const t = await setup([mac()], {
    createEmptyAgentSession: async () => {
      throw new OrcaRpcError('agentSession.create', 'x', '안 된다')
    },
  })
  const f = await failure(t.start(fresh))
  expect(f.message).toContain(`pitter task drop ${TASK}`)
  expect(f.message).toContain('--worktree "r1::/p/fix-login"')
})

test('모르는 에이전트는 워크트리를 만들기 전에 거부한다', async () => {
  const t = await setup()
  expect(await failure(t.start({ ...fresh, agent: 'codxe' }))).toEqual({
    status: 400,
    message: 'mac에 없는 에이전트다: codxe. 쓸 수 있는 것: claude, codex, pi',
  })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
})

test('거부된 첫 글은 다시 부르면 새 ID로 보낸다', async () => {
  const t = await setup()
  const send = t.deps.sendToAgent
  t.deps.sendToAgent = async (c, a) => {
    await send(c, a)
    throw new SendRefused('agent.send', 'agent_session_busy', '지금은 안 된다')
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

const more: CliTaskSend = { requestId: uuid(20), body: '이것도', from: q.from }
/** 맡긴 일 하나가 있고 맡은 채팅이 열려 있다. */
async function working(over: Partial<SavedTask> = {}, list?: Fake[]) {
  const kid = agent({ sessionId: `krill-${ID}`, status: 'idle' })
  const t = await setup(list ?? [mac({ agents: [me, agent({ sessionId: 'other' }), kid] })])
  await t.start()
  t.saved.update(TASK, over)
  const by = t.lookup.local()
  return { ...t, by, kid, send: (x = more, c = by) => t.tasks.send(TASK, x, c) }
}
const NOT_MINE = { status: 403, message: '이 일을 맡긴 채팅만 쓸 수 있다.' }

test('맡긴 채팅의 끝나지 않은 일만 보이고, all이면 모두 보인다', async () => {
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

test('/clear한 채팅도 자기가 맡긴 일로 본다', async () => {
  const t = await working({}, [
    mac({ agents: [me, agent({ sessionId: `krill-${ID}` })], root: async (id) => (id === 'now' ? 'me' : id) }),
  ])
  t.deps.agentRoot = async (_c, id) => (id === 'now' ? 'me' : id)
  expect(await t.tasks.list({ all: false, me: 'now' }, t.by)).toHaveLength(1)
  await t.tasks.drop(TASK, { me: 'now' }, t.by)
  expect(t.saved.get(TASK)!.state).toBe('dropped')
})

test('다른 채팅과 다른 기기는 쓰지 못하고, 자기 ID를 모르면 같은 기기인지만 본다', async () => {
  const t = await working()
  const other = { ...more, from: { ...q.from, me: 'other' } }
  expect(await failure(t.send(other))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.wait(TASK, { me: 'other', timeoutMs: 10 }, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.drop(TASK, { me: 'other' }, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.drop(TASK, {}, remote('elsewhere', true)))).toEqual(NOT_MINE)
  expect(await t.tasks.wait(TASK, { timeoutMs: 10 }, t.by)).toMatchObject({ timedOut: true })
  expect(await failure(t.tasks.drop('tk_x', {}, t.by))).toMatchObject({ status: 404 })
})

test('끝난 일에 보내면 다시 하는 중이 되고, 전하지 못한 소식은 받은 것으로 둔다', async () => {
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

test('보내지 못하면 그대로 두고, 닫힌 채팅에는 보내지 않는다', async () => {
  const t = await working({ state: 'question' })
  const before = t.saved.get(TASK)!
  t.deps.sendToAgent = async () => {
    throw new OrcaRpcError('agent.send', 'x', '안 된다')
  }
  expect((await failure(t.send())).status).toBe(502)
  expect(t.saved.get(TASK)).toMatchObject({ state: 'question', round: before.round })
  const u = await working({ state: 'question' }, [mac()])
  expect(await failure(u.send())).toEqual({
    status: 404,
    message: '맡은 채팅이 닫혀 있다. 다시 열거나 새 일로 맡긴다.',
  })
  expect(u.sent).toHaveLength(1)
})

test('보낸 결과를 모르면 같은 요청 ID로 같은 글을 다시 보내고, 본문이 다르면 거부한다', async () => {
  const t = await working({ state: 'question' })
  const send = t.deps.sendToAgent
  t.deps.sendToAgent = async (c, a) => {
    await send(c, a)
    throw lost('agent.send')
  }
  expect((await failure(t.send())).status).toBe(504)
  expect(t.saved.get(TASK)!.state).toBe('working')
  t.deps.sendToAgent = send
  expect((await failure(t.send({ ...more, body: '다른 글' }))).status).toBe(400)
  await t.send()
  await t.send()
  expect(t.sent).toHaveLength(3)
  expect(t.sent[2]).toEqual(t.sent[1])
})

test('결과를 모르던 글이 다시 보낼 때 거부되면 그다음은 새 ID로 보낸다', async () => {
  const t = await working({ state: 'question' })
  const send = t.deps.sendToAgent
  const fail = (e: Error) => async (c: never, a: never) => {
    await send(c, a)
    throw e
  }
  t.deps.sendToAgent = fail(lost('agent.send')) as never
  await failure(t.send())
  t.deps.sendToAgent = fail(new SendRefused('agent.send', 'x', '안 된다')) as never
  expect((await failure(t.send())).status).toBe(502)
  t.deps.sendToAgent = send
  await t.send()
  const ids = t.sent.slice(1).map((s) => s.requestId)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

test('끝난 일을 다시 열 때도 네 개 제한을 본다', async () => {
  const t = await working({ state: 'done' })
  for (let n = 2; n < 6; n++) await t.start({ ...q, requestId: uuid(n) })
  expect((await failure(t.send())).status).toBe(403)
  expect(t.saved.get(TASK)!.state).toBe('done')
})

test('허용하지 않은 기기는 다른 기기의 일에 이어서 맡기지 못한다', async () => {
  const t = await working()
  t.saved.update(TASK, { owner: { hostId: 'far', sessionId: null, chat: false } })
  expect((await failure(t.send(more, remote('far')))).message).toContain('자기 기기에서만')
  await t.send(more, remote('far', true))
})

test('그만 기다려도 에이전트와 워크트리를 건드리지 않는다', async () => {
  const t = await working()
  const before = [t.made.length, t.chats.length, t.sent.length]
  expect((await t.tasks.drop(TASK, { me: 'me' }, t.by)).state).toBe('dropped')
  expect([t.made.length, t.chats.length, t.sent.length]).toEqual(before)
})

/** 실제 서버. 맡은 쪽의 상태와 답을 밖에서 바꾼다. */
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

test('경로: 응답 모양, 입력 검사, 없는 일, 외부 포트', async () => {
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

test('대기 연결을 끊으면 소식이 채팅으로 온다', async () => {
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
