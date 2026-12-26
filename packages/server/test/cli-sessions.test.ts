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
const NAME = 'mac / krill / main / claude (세션 me)'
const CLEAR: AgentLoad = { working: false, asks: 0, queued: 0, background: 0 }
const unknown = () => Promise.reject(new OrcaRpcError('agent.show', 'agent_unknown', '없음'))

/** 맥의 me가 맥미니의 you를 멈추고 닫는 상황. 정지는 상태를 after로 바꾸고, 닫기는 목록에서 뺀다. */
async function setup(o: { you?: Parameters<typeof agent>[0]; over?: Partial<OrcaDeps>; mini?: Partial<Fake> } = {}) {
  const you = agent({ sessionId: 'you', title: '한도가 찬 일', ...o.you })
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
  /** orca에 보낸 것. */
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

test('멈추기: 확인한 뒤 답하고, 채팅은 남고, 누가 했는지 남긴다', async () => {
  const t = await setup()
  expect(await t.stop()).toEqual({
    hostId: t.ids[1],
    host: 'mini',
    sessionId: 'you',
    title: '한도가 찬 일',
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

test('쉬는 채팅에는 정지를 보내지 않고 기록하지도 않는다', async () => {
  const t = await setup({ you: { status: 'idle' } })
  expect((await t.stop()).outcome).toBe('idle')
  expect([t.did, t.sessions.marks('you')]).toEqual([[], []])
})

test('멈춘 것을 확인하지 못하면 그렇게 답하고, close --stop도 닫지 않는다', async () => {
  const t = await setup()
  t.w.after = () => undefined
  expect((await t.stop()).outcome).toBe('unstopped')
  expect((await t.close(true)).outcome).toBe('unstopped')
  expect(t.did).toEqual(['stop 1 you', 'stop 1 you'])
  expect(t.sessions.marks('you').map((m) => m.done)).toEqual([false, false])
})

test('멈추면서 목록에서 빠진 채팅은 열린 곳이 없을 때만 멈춘 것이다', async () => {
  const t = await setup()
  t.w.after = () => void (t.w.minis.length = 0)
  expect((await t.stop()).outcome).toBe('stopped')
  const u = await setup({ over: { agentPlaces: async () => 1 } })
  u.w.after = () => void (u.w.minis.length = 0)
  expect((await u.stop()).outcome).toBe('unstopped')
})

test('사람을 기다리던 채팅과 남은 글, 백그라운드 작업을 알리고, 모르면 모른다고 한다', async () => {
  const t = await setup({ you: { status: 'attention' } })
  t.w.load = { ...CLEAR, queued: 2, background: 1 }
  expect(await t.stop()).toMatchObject({ outcome: 'stopped', waited: true, queued: 2, background: 1 })
  // 정지하면 함께 끝난 백그라운드 작업도 알린다.
  const v = await setup()
  v.w.load = { ...CLEAR, background: 3 }
  v.w.after = () => {
    v.you.status = 'idle'
    v.w.load = { ...CLEAR, background: 1 }
  }
  expect(await v.close(true)).toMatchObject({ outcome: 'closed', background: 1, ended: 2 })
  const u = await setup()
  u.w.load = new Error('읽지 못함')
  expect(await u.stop()).toMatchObject({ outcome: 'stopped', queued: null, background: null, ended: null })
})

test('백그라운드 작업 목록이 정지보다 늦게 비어도 함께 끝났다고 답한다', async () => {
  const t = await setup()
  let reads = 0
  // 정지 전에 한 번, 정지 직후에 한 번은 아직 있다고 한다.
  t.deps.agentLoad = async () => ({ ...CLEAR, background: ++reads <= 2 ? 1 : 0 })
  expect(await t.stop()).toMatchObject({ outcome: 'stopped', background: 0, ended: 1 })
})

test('기다리는 상태가 남은 채팅은 도는 차례와 물음이 모두 없다고 할 때만 멈춘 것이다', async () => {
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

test('쉬는 채팅을 닫는다', async () => {
  const t = await setup({ you: { status: 'idle' } })
  t.w.load = { ...CLEAR, queued: 1 }
  expect(await t.close()).toMatchObject({ outcome: 'closed', queued: 1, worktreeId: 'r1::/p/krill' })
  expect(t.did).toEqual(['close 1 you'])
  expect(t.sessions.marks('you')).toMatchObject([{ act: 'close', done: true, by: NAME }])
})

test('일하는 중이거나, 사람을 기다리거나, 백그라운드 작업이 돌면 닫지 않는다', async () => {
  for (const [you, load, why] of [
    [{ status: 'working' }, CLEAR, '아직 일하는 중이다'],
    [{ status: 'attention' }, CLEAR, '사람의 답(승인이나 질문)을 기다리는 채팅이다'],
    [{ status: 'idle' }, { ...CLEAR, background: 2 }, '백그라운드 작업 2개가 돈다'],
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

test('--stop이면 멈춘 것을 확인한 뒤 닫는다', async () => {
  const t = await setup({ you: { status: 'attention' } })
  expect(await t.close(true)).toMatchObject({ outcome: 'closed', waited: true })
  expect(t.did).toEqual(['stop 1 you', 'close 1 you'])
  expect(t.sessions.marks('you').map((m) => [m.act, m.done])).toEqual([
    ['stop', true],
    ['close', true],
  ])
})

test('닫힌 것을 확인하지 못하면 그렇게 답한다', async () => {
  const t = await setup({ you: { status: 'idle' } })
  t.w.closes = false
  expect((await t.close()).outcome).toBe('unclosed')
  expect(t.sessions.marks('you')).toMatchObject([{ act: 'close', done: false }])
})

test('이미 닫힌 채팅은 그렇게 답하고, 모르는 채팅과 멈추기는 없다고 답한다', async () => {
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

test('자기 자신은 멈추거나 닫지 못한다(/clear한 채팅도)', async () => {
  const t = await setup()
  expect((await failure(t.stop('me'))).message).toBe('자기 자신은 멈출 수 없다.')
  expect((await failure(t.close(true, 'me'))).message).toBe('자기 자신은 닫을 수 없다.')
  // 지금 ID는 me-2, 목록의 ID는 me.
  const u = await setup({ over: { agentRoot: async (_c, id) => (id === 'me-2' ? 'me' : id) } })
  expect((await failure(u.stop('me', undefined, { ...mine, me: 'me-2' }))).message).toContain('자기 자신')
  // 자신이 누구인지 확인하지 못하면 하지 않는다.
  const v = await setup({ over: { agentRoot: () => Promise.reject(new Error('x')) } })
  v.w.macs[0]!.sessionId = 'other'
  expect((await failure(v.stop('other'))).status).toBe(502)
  expect([t.did, u.did, v.did]).toEqual([[], [], []])
})

test('비서의 메인 대화는 멈추거나 닫지 못한다(/clear한 뒤에도)', async () => {
  const t = await setup({ over: { agentRoot: async (_c, id) => (id === 'main-2' ? 'you' : id) } })
  for (const sessionId of ['you', 'main-2']) {
    t.w.main = { hostId: t.ids[1]!, worktreeId: 'w', sessionId } as AssistantBinding
    expect((await failure(t.stop())).message).toBe('비서의 메인 대화는 멈출 수 없다.')
    expect((await failure(t.close(true))).message).toBe('비서의 메인 대화는 닫을 수 없다.')
  }
  expect(t.did).toEqual([])
})

test('터미널 에이전트는 이유를 답하고 건드리지 않는다', async () => {
  const t = await setup({ you: { kind: 'terminal' } })
  for (const act of [() => t.stop(), () => t.close(true)]) {
    const e = await failure(act())
    expect(e.status).toBe(400)
    expect(e.message).toContain('터미널에서 도는 에이전트')
  }
  expect(t.did).toEqual([])
})

test('허용하지 않은 기기는 자기 기기의 채팅에만 쓴다', async () => {
  const t = await setup()
  t.w.macs.push(agent({ sessionId: 'far' }))
  const by = remote(t.ids[1]!)
  for (const act of [() => t.stop('far', by), () => t.close(true, 'far', by)])
    expect((await failure(act())).status).toBe(403)
  expect(t.did).toEqual([])
  expect((await t.stop('you', by)).outcome).toBe('stopped')
  t.w.after = () => void (t.w.macs[1]!.status = 'idle')
  expect((await t.stop('far', remote(t.ids[1]!, true))).outcome).toBe('stopped')
  // 닫힌 채팅이라도 다른 기기의 것은 알려 주지 않는다.
  t.w.macs.length = 1
  const gone = await setup({ mini: { root: unknown } })
  expect((await failure(gone.close(false, 'closed', remote(gone.ids[1]!)))).status).toBe(403)
})

test('여러 기기에 있으면 고르지 않고, 연결이 끊긴 기기에는 보내지 않는다', async () => {
  const t = await setup()
  t.w.macs.push(agent({ sessionId: 'you' }))
  expect((await failure(t.stop())).message).toContain('--host')
  const u = await setup({ mini: { state: down } })
  expect((await failure(u.stop())).status).toBe(404)
  expect([t.did, u.did]).toEqual([[], []])
})

test('보내지 못한 것이 확실하면 기록을 지우고, 모르면 남긴다', async () => {
  for (const [e, status, marks] of [
    [new OrcaRpcError('agentSession.cancel', 'x', '안 된다'), 502, 0],
    [new SendOutcomeUnknown('agentSession.cancel', new Error('끊김')), 504, 1],
  ] as const) {
    const t = await setup({ over: { stopAgent: () => Promise.reject(e) } })
    expect((await failure(t.stop())).status).toBe(status)
    expect(t.sessions.marks('you')).toHaveLength(marks)
  }
})

const task = (hostId: string, owner: SavedTask['owner'], state: SavedTask['state']): SavedTask => ({
  id: 'tk_1',
  title: '일',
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

test('자신이 맡긴 일의 채팅은 task 명령으로 하게 하고, 닫으면 작업에도 남긴다', async () => {
  const t = await setup()
  t.tasks.save(task(t.ids[1]!, { hostId: t.ids[0], sessionId: 'me', chat: true }, 'working'))
  expect((await failure(t.stop())).message).toContain('pitter task stop tk_1')
  expect((await failure(t.close(true))).message).toContain('pitter task close tk_1')
  expect(t.did).toEqual([])
  t.tasks.update('tk_1', { owner: { hostId: t.ids[0], sessionId: 'boss', chat: true } })
  expect((await t.close(true)).outcome).toBe('closed')
  expect(t.tasks.get('tk_1')!.chatClosed).toBe(true)
})

test('경로: 명령으로 멈추고 닫으며, 닫힌 채팅을 조회하면 누가 닫았는지 답한다', async () => {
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
      throw new Error('없음')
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
  expect(gone.body.message).toMatch(/^세션이 없다: you\. 마지막 기록: \d{4}-\d\d-\d\d \d\d:\d\d Closed: /)
})
