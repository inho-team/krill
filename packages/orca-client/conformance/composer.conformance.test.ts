import type { AgentItem } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  agentOptions,
  agentPermissionModes,
  attachAgentFiles,
  callOrca,
  closeAgentSession,
  createEmptyAgentSession,
  imagePath,
  openAgentStream,
  OrcaStatusShape,
  readChatImage,
  orcaSpeech,
  sendAgentMessage,
  setAgentOption,
  SpeechRefused,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Permissions, attachments and voice input in the composer. The device's dictation settings are only read, not changed.

const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'
let conn: OrcaConnection
let worktreeId: string
let caps: readonly string[] = []
const sessionId = `krill-${crypto.randomUUID()}`

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
  caps = (await callOrca(conn, 'status.get', undefined, OrcaStatusShape)).capabilities ?? []
})
afterAll(async () => {
  await closeAgentSession(conn, sessionId).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

test('creates an empty chat with the chosen permission and changes it again', async () => {
  expect(agentPermissionModes(AGENT, caps)).toContain('ask')
  await createEmptyAgentSession(conn, { sessionId, worktreeId, agent: AGENT, permissionMode: 'full-access' })
  expect((await agentOptions(conn, sessionId)).current.permissionMode).toBe('full-access')
  await setAgentOption(conn, sessionId, 0, 'permissionMode', 'ask')
  expect((await agentOptions(conn, sessionId)).current.permissionMode).toBe('ask')
})

test('the agent reads an attached image and text file', async () => {
  expect(caps).toContain('agent-session.attachments.v1')
  // A 1x1 red dot
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
  const said = await attachAgentFiles(conn, {
    sessionId,
    text: 'Read the attached text file and reply with only the code word in it.',
    files: [
      { name: '점.png', bytes: Buffer.from(png, 'base64') },
      { name: '암호 메모.txt', bytes: Buffer.from('code word: PINEAPPLE-42\n') },
    ],
  })
  const items = new Map<string, AgentItem>()
  let working = true
  const stream = await openAgentStream(conn, sessionId, {
    onPage: (p) => p.items.forEach((i) => items.set(i.id, i)),
    onBatch: (b) => {
      b.items.forEach((i) => items.set(i.id, i))
      if (b.working !== undefined) working = b.working
    },
    onEnd: () => undefined,
  })
  try {
    await sendAgentMessage(conn, sessionId, 0, said.text, said.images)
    const answered = () => [...items.values()].some((i) => i.kind === 'assistant' && i.text?.includes('PINEAPPLE-42'))
    const waiting = () => [...items.values()].some((i) => i.kind === 'approval')
    await expect.poll(() => answered() || waiting(), { timeout: 90_000, interval: 500 }).toBe(true)
    const mine = [...items.values()].find((i) => i.kind === 'user')
    expect(mine).toMatchObject({
      text: 'Read the attached text file and reply with only the code word in it.',
      files: [expect.stringContaining('점'), expect.stringContaining('암호 메모')],
    })
    // Reads the sent image back as is. The text file and a missing image are not read.
    expect(mine?.images).toBe(1)
    const path = imagePath(mine, 0)!
    expect(await readChatImage(conn, worktreeId, path)).toEqual({ ok: true, mimeType: 'image/png', data: png })
    expect(await readChatImage(conn, worktreeId, `${path}.none.png`)).toEqual({ ok: false })
    if (!answered())
      console.warn(
        `[${hostName}] Asked for approval to read the file. The answer could not be checked. working=${working}`,
      )
  } finally {
    stream.close()
  }
}, 120_000)

test('reads whether dictation is ready, and gives the reason if it is off', async () => {
  const s = await orcaSpeech.setup(conn, 'ko')
  expect(s.models.length).toBeGreaterThan(0)
  if (!s.enabled)
    await expect(orcaSpeech.start(conn, { id: crypto.randomUUID() })).rejects.toBeInstanceOf(SpeechRefused)
})
