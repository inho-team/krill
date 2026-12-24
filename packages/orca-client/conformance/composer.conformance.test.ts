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

// 입력창의 권한, 첨부, 음성 입력. 기기의 받아쓰기 설정은 읽기만 하고 바꾸지 않는다.

const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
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

test('고른 권한으로 빈 채팅을 만들고 다시 바꾼다', async () => {
  expect(agentPermissionModes(AGENT, caps)).toContain('ask')
  await createEmptyAgentSession(conn, { sessionId, worktreeId, agent: AGENT, permissionMode: 'full-access' })
  expect((await agentOptions(conn, sessionId)).current.permissionMode).toBe('full-access')
  await setAgentOption(conn, sessionId, 0, 'permissionMode', 'ask')
  expect((await agentOptions(conn, sessionId)).current.permissionMode).toBe('ask')
})

test('그림과 글 파일을 붙여 보내면 에이전트가 읽는다', async () => {
  expect(caps).toContain('agent-session.attachments.v1')
  // 1x1 빨간 점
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
    // 보낸 그림을 그대로 다시 읽는다. 글 파일과 없는 그림은 읽지 않는다.
    expect(mine?.images).toBe(1)
    const path = imagePath(mine, 0)!
    expect(await readChatImage(conn, worktreeId, path)).toEqual({ ok: true, mimeType: 'image/png', data: png })
    expect(await readChatImage(conn, worktreeId, path.replace(/[^\\/]+$/, 'none.png'))).toEqual({ ok: false })
    if (!answered()) console.warn(`[${hostName}] 파일 읽기 승인을 물었다. 답은 확인하지 못했다. working=${working}`)
  } finally {
    stream.close()
  }
}, 120_000)

test('받아쓰기 준비 상태를 읽고, 꺼져 있으면 이유를 준다', async () => {
  const s = await orcaSpeech.setup(conn, 'ko')
  expect(s.models.length).toBeGreaterThan(0)
  if (!s.enabled)
    await expect(orcaSpeech.start(conn, { id: crypto.randomUUID() })).rejects.toBeInstanceOf(SpeechRefused)
})
