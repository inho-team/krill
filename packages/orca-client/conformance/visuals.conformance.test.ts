import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  clearAgentSession,
  closeAgentSession,
  createEmptyAgentSession,
  readAgent,
  readAgentVisual,
  sendToAgent,
  waitForAgent,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Assumptions of chat visuals: a chat created by Pitter also gets a visuals folder, and its visuals and images are read over Pitter's connection.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'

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
    console.log(`Closing test chat: ${id}`)
    await closeAgentSession(conn, id).catch(() => undefined)
  }
  if (conn) await destroyScratchWorktrees(conn)
})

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

test('reads the visual and images made by a test chat', { timeout: 900_000 }, async () => {
  const sessionId = `krill-${randomUUID()}`
  await createEmptyAgentSession(conn, { sessionId, worktreeId: base, agent: AGENT })
  sessions.push(sessionId)
  const answer = await turn(sessionId, ask('probe.html'))
  expect(answer).toMatch(/^::orca-visual\{file="probe\.html"/m)
  const visual = await readAgentVisual(conn, sessionId, 'probe.html', { lang: 'ko' })
  expect(visual).toMatchObject({ ok: true, isolated: true })
  expect(visual.ok && visual.html).toContain(`data:image/png;base64,${PNG}`)
  expect(await readAgentVisual(conn, sessionId, 'none.html', { lang: 'ko' })).toEqual({ ok: false, reason: 'missing' })

  // Even after clearing the conversation, both the earlier and the new visual are readable.
  await clearAgentSession(conn, sessionId, 0)
  await turn(sessionId, ask('after.html'))
  for (const file of ['probe.html', 'after.html'])
    expect(await readAgentVisual(conn, sessionId, file, { lang: 'ko' })).toMatchObject({ ok: true })
})
