// 앱을 시뮬레이터에서 볼 때 붙는 시험용 서버. 실제 pitter 서버 코드에 가짜 orca를 붙인다. 실사용 orca와 설정은 건드리지 않는다.
// 실행: pnpm --filter @pitter/mobile fake-server
// 조작: curl -X POST http://127.0.0.1:47990/<code|revoke|need|calm|cut|join>
import { mkdtempSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSummary, DeviceSummary, TeamsSnapshot } from '@pitter/protocol'
import WebSocket from 'ws'
import { startPitterServer } from '../../../packages/server/src/index.js'
import { fakeOrca } from '../../../packages/server/test/fake-orca.js'
import { members, sessions, teams, tickets, trees } from '../test/fixture.js'

const APP_PORT = 47991
const CONTROL_PORT = 47990
const TOKEN = 'fake-server'
const NAMES = ['laptop', 'pc'] as const

let nextSession = ''
const fake = fakeOrca({ createAgentSession: async () => ({ sessionId: nextSession, fence: 1 }) as never })
// 어느 기기인지 접속 주소로 구분한다.
fake.deps.pairFromCode = async (code) => ({
  connection: { endpoint: `ws://${code.split('?')[1]}` } as never,
  status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
})
const nameOf = (conn: { endpoint: string }) => NAMES.find((n) => conn.endpoint === `ws://${n}`)!
fake.deps.listRepos = async (conn) =>
  trees[nameOf(conn)]!.map((r) => ({ id: r.id, name: r.name, path: `/p/${r.name}`, hidden: false }))
fake.deps.listWorktrees = async (conn) => ({
  truncated: false,
  worktrees: trees[nameOf(conn)]!.flatMap((r) =>
    r.worktrees.map((w) => ({ id: w.id, repoId: r.id, branch: w.branch, path: `/p/${w.id}`, isMain: w.isMain })),
  ),
})
fake.deps.listTerminals = async (conn) =>
  trees[nameOf(conn)]!.flatMap((r) =>
    r.worktrees.flatMap((w) =>
      w.terminals.map((x) => ({ handle: x.id, worktreeId: w.id, title: x.title, live: true })),
    ),
  )

const server = await startPitterServer({
  dataDir: mkdtempSync(join(tmpdir(), 'pitter-fake-')),
  sessionToken: TOKEN,
  port: 0,
  externalPort: APP_PORT,
  cloudflarePort: 0,
  cliPort: 0,
  tailscale: null,
  orca: fake.deps,
  calendar: undefined as never,
})
const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${server.url}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return (await r.json()) as T
}
await call('PATCH', '/remote', { enabled: true })

const ids: Record<string, string> = {}
for (const [name, label] of [
  ['laptop', '노트북'],
  ['pc', '작업용 PC'],
])
  ids[name!] = (await call<{ id: string }>('POST', '/hosts', { name: label, pairingCode: `orca://pair?${name}` })).id

/** 팀원을 만들고 세션에 묶는다. 묶기는 화면이 하는 것처럼 WebSocket으로 한다. */
const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`)
await new Promise((r) => ws.once('open', r))
const made = new Map<string, string>()
for (const m of members) {
  // 만들기의 답은 팀과 팀원 전체 목록이다.
  const all = await call<TeamsSnapshot>('POST', '/members', {
    name: m.name,
    engine: m.engine,
    color: m.color,
    role: m.role,
  })
  const id = all.members.find((x) => x.name === m.name)!.id
  made.set(m.id, id)
  if (!m.session) continue
  nextSession = m.session.sessionId
  const done = new Promise((r) => ws.on('message', (d) => String(d).includes('agent.created') && r(undefined)))
  const { hostId, worktreeId } = m.session
  ws.send(
    JSON.stringify({
      v: 1,
      type: 'agent.create',
      reqId: m.id,
      hostId: ids[hostId],
      worktreeId,
      agent: 'claude',
      text: '시작',
      memberId: id,
    }),
  )
  await done
}
for (const x of teams) {
  const all = await call<TeamsSnapshot>('POST', '/teams', { name: x.name, color: x.color })
  const team = all.teams.find((v) => v.name === x.name)!
  await call('PATCH', `/teams/${team.id}`, {
    memberIds: x.memberIds.map((id) => made.get(id)),
    leadId: made.get(x.leadId!),
  })
}
for (const x of tickets)
  await call('POST', '/tickets', {
    title: x.title,
    status: x.status,
    assigneeId: x.assigneeId ? made.get(x.assigneeId) : null,
  })

const publish = (change: (s: AgentSummary) => AgentSummary = (s) => s) => {
  const all = sessions(Date.now())
  for (const name of NAMES)
    fake.statusSubs
      .findLast((s) => s.hostId === ids[name] && !s.closed)
      ?.sink.onSnapshot(all[name]!.map((s) => change({ ...s, hostId: ids[name]! })))
}
publish()

// 주소에서 받은 이름으로 고르므로 정해 둔 조작만 부르게 Map으로 둔다.
const actions = new Map<string, () => unknown>(
  Object.entries({
    code: () => call('POST', '/remote/code'),
    revoke: async () => {
      const list = await call<DeviceSummary[]>('GET', '/devices')
      for (const d of list) await call('DELETE', `/devices/${d.id}`)
      return { revoked: list.length }
    },
    devices: () => call('GET', '/devices'),
    need: () =>
      publish((s) => (s.sessionId === 'release' ? { ...s, status: 'attention', lastMessage: 'push할까요?' } : s)),
    calm: () => publish((s) => (s.status === 'attention' ? { ...s, status: 'idle' } : s)),
    /** 앱이 붙는 포트를 닫고 다시 연다. */
    cut: () => call('PATCH', '/remote', { enabled: false }),
    join: () => call('PATCH', '/remote', { enabled: true }),
  }),
)
createServer((req: IncomingMessage, res) => {
  const act = actions.get((req.url ?? '').slice(1))
  if (typeof act !== 'function') return void res.writeHead(404).end()
  Promise.resolve(act()).then(
    (v) => res.end(`${JSON.stringify(v ?? { ok: true })}\n`),
    (e: unknown) => res.writeHead(500).end(String(e)),
  )
}).listen(CONTROL_PORT, '127.0.0.1')
console.log(`앱 포트 ${APP_PORT}, 조작 포트 ${CONTROL_PORT}`)
