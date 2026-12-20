import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  AGENT_CLIENT_CAPABILITIES,
  closeAgentSession,
  createEmptyAgentSession,
  readAgent,
  sendToAgent,
  waitForAgent,
  type OrcaConnection,
} from '../src/index.js'
import { callOrcaRaw, resultOf } from '../src/rpc.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// 채팅 그림의 전제: krill로 만든 채팅도 그림 폴더를 받고, 그 그림과 이미지를 krill의 연결로 읽는다.
const hostName = process.env.KRILL_CONFORMANCE_HOST
if (!hostName) throw new Error('KRILL_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
const AGENT = process.env.KRILL_CONFORMANCE_AGENT ?? 'claude'

let conn: OrcaConnection
let base: string
const sessions: string[] = []

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  base = (await prepareScratchWorktree(conn)).id
})

afterAll(async () => {
  for (const id of sessions) {
    console.log(`시험 채팅 닫기: ${id}`)
    await closeAgentSession(conn, id).catch(() => undefined)
  }
  if (conn) await destroyScratchWorktrees(conn)
})

const call = async (method: string, params: unknown) =>
  resultOf(method, await callOrcaRaw(conn, method, params, { capabilities: AGENT_CLIENT_CAPABILITIES }))

async function turn(sessionId: string, text: string, rounds = 6): Promise<string> {
  const requestId = randomUUID()
  await sendToAgent(conn, { id: sessionId, text, requestId })
  let status = 'waiting'
  for (let i = 0; i < rounds && status !== 'done'; i++)
    status = (await waitForAgent(conn, { requestId, timeoutMs: 50_000 })).status
  expect(status).toBe('done')
  const { entries } = await readAgent(conn, { id: sessionId, limit: 30 })
  const last = entries.filter((e) => e.kind === 'message' && e.role === 'assistant').at(-1)
  return last?.kind === 'message' ? last.text : ''
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const ask = (file: string) =>
  `Run exactly this one shell command and nothing else: ` +
  `printf '%s' '${PNG}' | base64 -d > "$ORCA_CHAT_SCRATCH_DIR/probe.png" && ` +
  `printf '%s' '<h1>probe</h1><img src="probe.png">' > "$ORCA_CHAT_SCRATCH_DIR/${file}"\n` +
  `Then reply with only this line:\n::orca-visual{file="${file}" title="Probe"}`

test('시험 채팅이 만든 그림과 이미지를 읽는다', { timeout: 900_000 }, async () => {
  const sessionId = `krill-${randomUUID()}`
  await createEmptyAgentSession(conn, { sessionId, worktreeId: base, agent: AGENT })
  sessions.push(sessionId)
  const answer = await turn(sessionId, ask('probe.html'))
  expect(answer).toMatch(/^::orca-visual\{file="probe\.html"/m)
  expect(await call('agentSession.readVisual', { sessionId, file: 'probe.html' })).toMatchObject({
    ok: true,
    html: expect.stringContaining('probe.png'),
  })
  expect(await call('agentSession.readVisualImage', { sessionId, src: 'probe.png' })).toMatchObject({
    ok: true,
    mimeType: 'image/png',
    offset: 0,
  })

  // /clear 앞뒤의 그림은 읽히는지만 적는다(설계: 한쪽이 안 되면 이유를 보인다).
  await sendToAgent(conn, { id: sessionId, text: '/clear', requestId: randomUUID() }).catch((e: Error) =>
    console.log(`/clear 보내기: ${e.name}`),
  )
  await new Promise((r) => setTimeout(r, 8000))
  await turn(sessionId, ask('after.html'), 2).catch((e: Error) =>
    console.log(`/clear 뒤 차례: ${e.message.slice(0, 120)}`),
  )
  for (const file of ['probe.html', 'after.html']) {
    const r = (await call('agentSession.readVisual', { sessionId, file })) as { ok: boolean; error?: string }
    console.log(`/clear 뒤 ${file}: ${r.ok ? 'ok' : r.error}`)
  }
})
