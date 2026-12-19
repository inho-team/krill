import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError, type HostState, type OpenAgent, type OrcaRepo, type OrcaWorktree } from '@krill/orca-client'
import type { RemoteStatus } from '@krill/protocol'
import { afterEach, expect, test } from 'vitest'
import { CliLookup, LookupError } from '../src/cli-lookup.js'
import { HostsService } from '../src/hosts-service.js'
import { startKrillServer } from '../src/index.js'
import type { OrcaDeps } from '../src/orca-deps.js'
import { openStore } from '../src/store.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f()
})

const agent = (over: Partial<OpenAgent> = {}): OpenAgent => ({
  sessionId: 's1',
  kind: 'chat',
  agent: 'claude',
  status: 'working',
  worktreeId: 'r1::/p/krill',
  workspace: 'krill',
  repo: 'krill',
  title: '제목',
  lastMessage: '비밀 답변',
  updatedAt: 1,
  ...over,
})
const repo = (over: Partial<OrcaRepo> = {}): OrcaRepo => ({
  id: 'r1',
  name: 'krill',
  path: '/p/krill',
  hidden: false,
  ...over,
})
const wt = (path: string, over: Partial<OrcaWorktree> = {}): OrcaWorktree => ({
  id: `r1::${path}`,
  repoId: 'r1',
  branch: 'main',
  path,
  isMain: false,
  ...over,
})

type Fake = {
  name: string
  local?: boolean
  state?: HostState
  agents?: OpenAgent[] | (() => Promise<never>)
  repos?: OrcaRepo[]
  worktrees?: OrcaWorktree[]
  truncated?: boolean
  /** agent.show의 답(대화의 첫 ID). */
  root?: (id: string) => Promise<string>
}

/** 기기마다 다른 응답을 하는 가짜 orca. 주소(endpoint)로 기기를 가른다. */
function fakeDeps(hosts: Fake[]): OrcaDeps {
  const of = (conn: unknown) => hosts[Number((conn as { endpoint: string }).endpoint.split('/').at(-1))]!
  const { deps } = fakeOrca()
  const connect = deps.hostConnection
  return {
    ...deps,
    pairFromCode: async (code) =>
      ({
        connection: { endpoint: `ws://secret-address/${code}` },
        status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
      }) as never,
    hostConnection: (conn) => {
      const c = connect(conn)
      const state = of(conn).state
      if (state) c.start = () => void (c.state = state)
      return c
    },
    listRepos: async (conn) => of(conn).repos ?? [repo()],
    listWorktrees: async (conn) => ({
      worktrees: of(conn).worktrees ?? [wt('/p/krill', { isMain: true })],
      truncated: of(conn).truncated ?? false,
    }),
    agentRoot: async (conn, id) => (of(conn).root ? await of(conn).root!(id) : id),
    listOpenAgents: async (conn) => {
      const a = of(conn).agents ?? []
      return { agents: typeof a === 'function' ? await a() : a, truncated: of(conn).truncated ?? false }
    },
  }
}

async function rig(list: Fake[], timeoutMs?: number) {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-lookup-')))
  const logs: string[] = []
  const hosts = new HostsService(store, fakeDeps(list), (l) => logs.push(l))
  cleanup.push(
    () => store.close(),
    () => hosts.stop(),
  )
  const ids: string[] = []
  for (const [i, h] of list.entries()) ids.push((await hosts.addFromCode(h.name, String(i), h.local)).id)
  return { lookup: new CliLookup(hosts, (l) => logs.push(l), timeoutMs), ids, logs }
}

/** 실패한 조회의 상태와 문구. */
async function failure(p: Promise<unknown>) {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  )
  expect(e).toBeInstanceOf(LookupError)
  return { status: (e as LookupError).status, message: (e as LookupError).message }
}

const down: HostState = { kind: 'disconnected', reason: 'connect ws://secret-address/1', retryAt: 0 } as HostState

test('기기 목록은 주소와 끊긴 원문 이유를 담지 않는다', async () => {
  const t = await rig([
    { name: 'mac', local: true },
    { name: 'mini', state: down },
  ])
  expect(t.lookup.hosts()).toEqual([
    { id: t.ids[0], name: 'mac', isLocal: true, state: 'connected', appVersion: '1.4.310' },
    { id: t.ids[1], name: 'mini', isLocal: false, state: 'disconnected' },
  ])
})

test('모든 기기의 세션을 사람이 필요한 것부터 합친다', async () => {
  const t = await rig([
    {
      name: 'mac',
      agents: [
        agent({ sessionId: 'idle', status: 'idle', updatedAt: 9 }),
        agent({ sessionId: 'old', updatedAt: 1 }),
        agent({ sessionId: 'new', updatedAt: 3 }),
      ],
    },
    { name: 'mini', agents: [agent({ sessionId: null, status: 'attention', kind: 'terminal', updatedAt: 2 })] },
  ])
  const r = await t.lookup.sessions({})
  expect(r.hosts).toEqual([
    { id: t.ids[0], name: 'mac' },
    { id: t.ids[1], name: 'mini' },
  ])
  expect(r.sessions.map((s) => [s.host, s.id])).toEqual([
    ['mini', null],
    ['mac', 'new'],
    ['mac', 'old'],
    ['mac', 'idle'],
  ])
  expect(r.sessions[1]).toEqual({
    hostId: t.ids[0],
    host: 'mac',
    id: 'new',
    kind: 'chat',
    agent: 'claude',
    status: 'working',
    repo: 'krill',
    workspace: 'krill',
    worktreeId: 'r1::/p/krill',
    title: '제목',
    updatedAt: 3,
  })
  expect((await t.lookup.sessions({ status: 'idle' })).sessions.map((s) => s.id)).toEqual(['idle'])
  expect((await t.lookup.sessions({ worktree: 'r1::/other' })).sessions).toEqual([])
})

test('읽지 못한 기기를 이유와 함께 알리고 나머지는 낸다', async () => {
  const t = await rig(
    [
      { name: 'mac', agents: [agent()], truncated: true },
      { name: 'down', state: down },
      { name: 'joining', state: { kind: 'connecting' } },
      { name: 'silent', agents: () => new Promise<never>(() => undefined) },
      { name: 'old', agents: () => Promise.reject(new OrcaRpcError('agent.list', 'method_not_found', 'x')) },
      { name: 'bad', agents: () => Promise.reject(new OrcaRpcError('agent.list', 'busy', '바쁘다')) },
      { name: 'odd', agents: () => Promise.reject(new Error('connect ws://secret-address/6')) },
    ],
    50,
  )
  const r = await t.lookup.sessions({})
  expect(r.sessions).toHaveLength(1)
  expect(r.hosts.map((h) => [h.name, h.error ?? h.truncated])).toEqual([
    ['mac', true],
    ['down', '연결이 끊겼다.'],
    ['joining', '아직 연결 중이다.'],
    ['silent', '0.05초 안에 답하지 않았다.'],
    ['old', 'orca가 이 조회를 모른다. 그 기기의 orca를 업데이트한다.'],
    ['bad', 'agent.list: busy: 바쁘다'],
    ['odd', '읽지 못했다.'],
  ])
  expect(JSON.stringify(r) + t.logs.filter((l) => l.startsWith('조회')).join()).not.toContain('secret-address')
})

test('모든 기기나 지정한 기기를 읽지 못하면 실패한다', async () => {
  const t = await rig([{ name: 'mac' }, { name: 'mini', state: down }])
  expect(await failure(t.lookup.sessions({ host: 'mini' }))).toEqual({ status: 502, message: 'mini: 연결이 끊겼다.' })
  expect(await failure(t.lookup.worktrees({ host: t.ids[1]! }))).toMatchObject({ status: 502 })
  const all = await rig([
    { name: 'a', state: down },
    { name: 'b', state: { kind: 'connecting' } },
  ])
  expect(await failure(all.lookup.sessions({}))).toEqual({
    status: 502,
    message: 'a: 연결이 끊겼다. / b: 아직 연결 중이다.',
  })
})

test('등록한 기기가 없으면 그렇게 알린다', async () => {
  const t = await rig([])
  expect(t.lookup.hosts()).toEqual([])
  const none = { status: 404, message: '등록한 기기가 없다. krill에서 기기를 먼저 연결한다.' }
  expect(await failure(t.lookup.sessions({}))).toEqual(none)
  expect(await failure(t.lookup.worktrees({}))).toEqual(none)
})

test('기기는 ID나 이름으로 고르고, 같은 이름이면 ID를 요구한다', async () => {
  const t = await rig([
    { name: 'mac', agents: [agent()] },
    { name: 'twin' },
    { name: 'twin', agents: [agent({ sessionId: 's3' })] },
  ])
  expect((await t.lookup.sessions({ host: 'mac' })).hosts).toEqual([{ id: t.ids[0], name: 'mac' }])
  expect((await t.lookup.sessions({ host: t.ids[2]! })).sessions.map((s) => s.id)).toEqual(['s3'])
  const dup = await failure(t.lookup.sessions({ host: 'twin' }))
  expect(dup.status).toBe(400)
  expect(dup.message).toContain(t.ids[1])
  expect(dup.message).toContain(t.ids[2])
  expect((await failure(t.lookup.sessions({ host: 'nope' }))).status).toBe(404)
})

test('워크트리 목록은 숨긴 저장소를 빼고 저장소로 거른다', async () => {
  const t = await rig([
    {
      name: 'mac',
      repos: [repo(), repo({ id: 'r2', name: 'docs' }), repo({ id: 'r3', name: 'old', hidden: true })],
      worktrees: [
        wt('/w/feat', { branch: 'feat/x' }),
        wt('/p/krill', { isMain: true, displayName: '본체' }),
        wt('/p/docs', { id: 'r2::/p/docs', repoId: 'r2' }),
        wt('/p/old', { id: 'r3::/p/old', repoId: 'r3' }),
      ],
    },
  ])
  const all = (await t.lookup.worktrees({})).worktrees
  expect(all.map((w) => w.path)).toEqual(['/p/krill', '/w/feat', '/p/docs'])
  expect(all[0]).toEqual({
    hostId: t.ids[0],
    host: 'mac',
    id: 'r1::/p/krill',
    repo: 'krill',
    name: '본체',
    branch: 'main',
    path: '/p/krill',
    isMain: true,
  })
  expect(all[1]!.name).toBe('feat/x')
  for (const r of ['docs', 'r2'])
    expect((await t.lookup.worktrees({ repo: r })).worktrees.map((w) => w.path)).toEqual(['/p/docs'])
})

test('현재 폴더를 품는 가장 깊은 워크트리를 찾는다', async () => {
  const t = await rig([
    { name: 'mini', worktrees: [wt('/p/krill/src/deep')] },
    {
      name: 'mac',
      local: true,
      repos: [repo(), repo({ id: 'r3', hidden: true, name: 'old' })],
      worktrees: [
        wt('/p/krill'),
        wt('/p/krill/nested'),
        wt('/p/..odd'),
        wt('/p/old', { id: 'r3::/p/old', repoId: 'r3' }),
        wt('/p/same', { id: 'a' }),
        wt('/p/same', { id: 'b' }),
      ],
    },
  ])
  const at = async (p: string) => (await t.lookup.current(p)).path
  expect(await at('/p/krill')).toBe('/p/krill')
  expect(await at('/p/krill/src/deep')).toBe('/p/krill')
  expect(await at('/p/krill/nested/a')).toBe('/p/krill/nested')
  expect(await at('/p/old/x')).toBe('/p/old')
  expect(await at('/p/..odd/x')).toBe('/p/..odd')
  for (const p of ['/p/krill-old', '/p', '/'])
    expect(await failure(t.lookup.current(p))).toEqual({
      status: 404,
      message: '현재 폴더는 orca가 관리하는 워크트리가 아니다.',
    })
  expect(await failure(t.lookup.current('/p/same'))).toEqual({
    status: 400,
    message: '같은 폴더의 워크트리가 여럿이다: a, b',
  })
})

test('링크를 거친 경로로도 현재 워크트리를 찾는다', async () => {
  const real = realpathSync(mkdtempSync(join(tmpdir(), 'krill-real-')))
  mkdirSync(join(real, 'repo/src'), { recursive: true })
  symlinkSync(join(real, 'repo'), join(real, 'link'))
  const byLink = await rig([{ name: 'mac', local: true, worktrees: [wt(join(real, 'link'))] }])
  expect((await byLink.lookup.current(join(real, 'repo/src'))).path).toBe(join(real, 'link'))
  const byReal = await rig([{ name: 'mac', local: true, worktrees: [wt(join(real, 'repo'))] }])
  expect((await byReal.lookup.current(join(real, 'link/src'))).path).toBe(join(real, 'repo'))
})

test('목록에 없는 연결 워크트리를 바깥 워크트리로 답하지 않는다', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'krill-hidden-')))
  const dir = (p: string, git?: string) => {
    mkdirSync(join(root, p, 'src'), { recursive: true })
    if (git) writeFileSync(join(root, p, '.git'), `gitdir: ${git}\n`)
    return join(root, p)
  }
  const scratch = dir('.claude/worktrees/a', join(root, '.git/worktrees/a'))
  const sub = dir('vendor/lib', '../../.git/modules/lib')
  mkdirSync(join(dir('clone'), '.git'))
  const t = await rig([{ name: 'mac', local: true, worktrees: [wt(root)] }])
  expect(await failure(t.lookup.current(join(scratch, 'src')))).toEqual({
    status: 404,
    message: `현재 폴더의 워크트리가 orca 목록에 없다(숨긴 워크트리일 수 있다): ${scratch}`,
  })
  // submodule과 안에 둔 다른 저장소는 바깥 워크트리에 속한다.
  expect((await t.lookup.current(join(sub, 'src'))).path).toBe(root)
  expect((await t.lookup.current(join(root, 'clone/src'))).path).toBe(root)
  const listed = await rig([{ name: 'mac', local: true, worktrees: [wt(root), wt(scratch)] }])
  expect((await listed.lookup.current(join(scratch, 'src'))).path).toBe(scratch)
})

test('목록이 잘렸으면 관리하지 않는 폴더라고 단정하지 않는다', async () => {
  const t = await rig([{ name: 'mac', local: true, truncated: true }])
  expect((await t.lookup.current('/p/krill')).path).toBe('/p/krill')
  expect(await failure(t.lookup.current('/elsewhere'))).toEqual({
    status: 502,
    message: 'mac: 워크트리 목록이 길어 일부만 읽었다. 현재 워크트리를 확정할 수 없다.',
  })
})

test('내 세션은 /clear 전 첫 ID로 찾고, 모르면 모른다고 한다', async () => {
  const agents = [agent({ sessionId: 'first' }), agent({ sessionId: 'other' })]
  const unknown = () => Promise.reject(new OrcaRpcError('agent.show', 'unknown', 'x'))
  const cleared = await rig([{ name: 'mac', local: true, agents, root: async (id) => (id === 'now' ? 'first' : id) }])
  expect((await cleared.lookup.sessions({ me: 'now' })).self).toBe('first')
  expect((await cleared.lookup.session('other', undefined, 'now')).self).toBe('first')
  expect((await cleared.lookup.sessions({})).self).toBeNull()
  const failing = await rig([{ name: 'mac', local: true, agents, root: unknown }])
  expect((await failing.lookup.sessions({ me: 'now' })).self).toBeNull()
  // 물어보지 못해도 목록에 같은 ID가 있으면 그것이 나다.
  expect((await failing.lookup.sessions({ me: 'other' })).self).toBe('other')
  const remote = await rig([{ name: 'mini', agents }])
  expect((await remote.lookup.sessions({ me: 'now' })).self).toBeNull()
})

test('빈 워크트리 ID는 전체를 뜻하지 않는다', async () => {
  const t = await rig([{ name: 'mac', agents: [agent()] }])
  expect((await t.lookup.sessions({ worktree: '' })).sessions).toEqual([])
})

test('이 컴퓨터가 연결돼 있지 않으면 현재 위치를 알 수 없다', async () => {
  const none = await rig([{ name: 'mini' }])
  expect(await failure(none.lookup.current('/p/krill'))).toEqual({
    status: 404,
    message: '이 컴퓨터의 orca가 krill에 연결돼 있지 않다.',
  })
  const off = await rig([{ name: 'mac', local: true, state: down }])
  expect(await failure(off.lookup.current('/p/krill'))).toEqual({ status: 502, message: 'mac: 연결이 끊겼다.' })
})

test('세션 하나는 마지막 답변까지 낸다', async () => {
  const t = await rig([
    { name: 'mac', agents: [agent(), agent({ worktreeId: 'r1::/w/2' }), agent({ sessionId: null })] },
    { name: 'mini', state: down },
  ])
  const r = await t.lookup.session('s1')
  expect(r.sessions.map((s) => [s.worktreeId, s.lastMessage])).toEqual([
    ['r1::/p/krill', '비밀 답변'],
    ['r1::/w/2', '비밀 답변'],
  ])
  expect(await failure(t.lookup.session('none'))).toEqual({
    status: 404,
    message: '세션이 없다: none. 읽지 못한 기기: mini',
  })
  expect(await failure(t.lookup.session('none', 'mac'))).toEqual({ status: 404, message: '세션이 없다: none' })
})

test('명령 경로로 조회하고, 토큰과 입력을 확인한다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-lookup-srv-'))
  const server = await startKrillServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: fakeDeps([{ name: 'mac', agents: [agent({ sessionId: 's/1' })] }]),
    log: () => undefined,
  })
  cleanup.push(() => server.close())
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  const send = (base: string, path: string, auth: string | undefined, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    })
  const added = await send(server.url, '/api/v1/hosts', TOKEN, {
    method: 'POST',
    body: JSON.stringify({ name: 'mac', pairingCode: '0' }),
  })
  const { id } = (await added.json()) as { id: string }
  const get = async (path: string, auth: string | undefined = token) => {
    const r = await send(server.url, `/cli/v1${path}`, auth)
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const hosts = [{ id, name: 'mac' }]
  expect((await get('/hosts')).body).toMatchObject({ hosts: [{ id, name: 'mac', state: 'connected' }] })
  expect((await get(`/worktrees?host=${id}&repo=krill`)).body).toMatchObject({
    hosts,
    worktrees: [{ path: '/p/krill' }],
  })
  const list = (await get('/sessions?status=working&me=s%2F1')).body
  expect(list).toMatchObject({ hosts, sessions: [{ id: 's/1' }], self: 's/1' })
  expect(JSON.stringify(list)).not.toContain('비밀 답변')
  expect((await get('/sessions/s%2F1?host=mac')).body).toMatchObject({
    hosts,
    sessions: [{ id: 's/1', lastMessage: '비밀 답변' }],
  })
  // 등록한 기기가 이 컴퓨터가 아니다.
  expect(await get('/worktrees/current?path=%2Fp%2Fkrill')).toMatchObject({
    status: 404,
    body: { code: 'not_found', message: '이 컴퓨터의 orca가 krill에 연결돼 있지 않다.' },
  })
  for (const bad of ['/sessions?status=done', '/worktrees/current', '/worktrees/current?path=src'])
    expect(await get(bad), bad).toMatchObject({ status: 400, body: { code: 'bad_request' } })
  for (const path of ['/hosts', '/worktrees', '/worktrees/current?path=%2Fp', '/sessions', '/sessions/x'])
    expect((await get(path, TOKEN)).status, path).toBe(401)

  const remote = (await (
    await send(server.url, '/api/v1/remote', TOKEN, { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
  ).json()) as RemoteStatus
  for (const path of ['/cli/v1/hosts', '/cli/v1/sessions'])
    expect((await send(`http://127.0.0.1:${remote.port}`, path, token)).status).toBe(404)
})
