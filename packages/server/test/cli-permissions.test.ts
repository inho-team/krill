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

// 설계의 권한 표. 누가(로컬, 막힌 기기, 푼 기기) 어느 기기에 무엇을 할 수 있는가.
const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const on = (name: string) => ({
  name,
  worktrees: [wt(`/p/${name}`)],
  agents: [agent({ sessionId: `s-${name}`, worktreeId: `r1::/p/${name}` })],
  terminals: [term(`t-${name}`, { worktreeId: `r1::/p/${name}` })],
})

const taskViewOf = (t: SavedTask) => taskView(t, 'x', 'ok')

/** 무엇을 바꾸거나 터미널을 읽는 orca 호출. */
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
  // 두 기기의 터미널을 모두 Pitter가 만든 것으로 둔다. 막는 이유가 '만들지 않아서'가 아니게 한다.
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
    // 정지를 보낸 뒤에는 쉬는 것으로 보인다.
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
const msg = { requestId: ID, body: '안녕', from: { here } }
const start = (n: string) => ['POST', '/sessions', { ...msg, agent: 'claude', worktreeId: `r1::/p/${n}` }] as const
const task = (n: string) =>
  ['POST', '/tasks', { ...msg, title: '일', agent: 'claude', worktreeId: `r1::/p/${n}` }] as const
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
  ['POST', '/tickets', { title: '새 티켓' }],
  ['GET', '/tickets'],
  ['PATCH', '/tickets/PIT-1', { status: 'done' }],
]
test.each(ANYWHERE)('막힌 기기도 된다: %s %s', async (method, path, body) => {
  await call('local', 'POST', '/tickets', { title: '있던 티켓' })
  for (const by of ['local', 'kept', 'free'] as const)
    expect(await call(by, method, path, body), by).toEqual({ status: 200 })
})

const OWN = (n: string): [string, readonly [string, string, object?], string][] => [
  ['채팅 시작', start(n), 'agent'],
  ['일 맡기기', task(n), 'agent'],
  ['채팅 멈추기', ['POST', `/sessions/s-${n}/stop`, { from: { here } }], 'stop'],
  ['채팅 닫기', ['POST', `/sessions/s-${n}/close`, { from: { here }, stop: true }], 'end'],
  ['터미널 만들기', create(n), 'terminal'],
  ['터미널 읽기', ['GET', `/terminals/t-${n}/output?limit=5`], 'read'],
  ['터미널 입력', ['POST', `/terminals/t-${n}/input`, keys], 'input'],
  ['터미널 닫기', ['POST', `/terminals/t-${n}/close`, {}], 'close'],
]
test.each(OWN('mini').map((own, i) => [own[0], own, OWN('mac')[i]!] as const))(
  '자기 기기에서만 된다: %s',
  async (_name, [, own, effect], [, mac]) => {
    for (const host of [undefined, 'mac', ids[0]!]) {
      touched.length = 0
      const [method, path, body] = mac
      const at = host && body ? { ...body, host } : body
      const url = host && !body ? `${path}&host=${host}` : path
      const r = await call('kept', method, url, at)
      expect(r.status).toBe(403)
      expect(r.message).toContain('자기 기기')
      expect(touched).toEqual([])
    }
    expect((await call('kept', ...own)).status).toBe(200)
    if (effect !== 'agent' && effect !== 'terminal') expect(touched).toContain(effect)
    for (const by of ['local', 'free'] as const) {
      touched.length = 0
      // 같은 요청 ID로 앞에서 만든 것과 겹치지 않게 새 ID를 쓴다.
      const requestId = crypto.randomUUID()
      const [method, path, body] = mac
      const b = body && 'requestId' in body ? { ...body, requestId } : body
      expect((await call(by, method, path, b)).status, by).toBe(200)
      expect(touched.length, by).toBeGreaterThan(0)
    }
  },
)

test('맥북에서 만든 터미널의 요청 ID로 그 터미널을 알아내지 못한다', async () => {
  const requestId = crypto.randomUUID()
  const body = { requestId, retry: false, worktreeId: 'r1::/p/mac' }
  expect((await call('local', 'POST', '/terminals', body)).status).toBe(200)
  expect((await call('kept', 'POST', '/terminals', { ...body, retry: true })).status).toBe(403)
})

test('없는 기기를 넣어도 실행되지 않고, 브라우저는 풀어도 안 된다', async () => {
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
        message: '브라우저 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
      })
})

test('영상 명령은 앱이 있는 컴퓨터에서만 받는다', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/video/status'],
      ['GET', '/video/jobs'],
      ['POST', '/video/jobs'],
      ['POST', '/video/jobs/x/cancel'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: '영상 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
      })
})

test('3D 장면 명령은 앱이 있는 컴퓨터에서만 받는다', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/scenes'],
      ['POST', '/scenes'],
      ['GET', '/scenes/x/files'],
      ['POST', '/scenes/x/shot'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: '3D 장면 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
      })
})

test('UI 검사 명령은 앱이 있는 컴퓨터에서만 받는다', async () => {
  for (const by of ['kept', 'free'] as const)
    expect(await call(by, 'POST', '/design/check', {})).toEqual({
      status: 403,
      message: 'UI 검사 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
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
