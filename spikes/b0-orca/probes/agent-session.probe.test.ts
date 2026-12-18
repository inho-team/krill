import { afterAll, beforeAll, expect, test } from 'vitest'
import { closeChat, createChat, openChatStream, type ChatStream } from '../src/agent-session.js'
import { loadHost } from '../src/hosts.js'
import { observe, probeHost } from './observe.js'

const hostName = probeHost()
const host = loadHost(hostName)
const worktree = process.env.B0_WORKTREE
if (!worktree) throw new Error('B0_WORKTREE 환경 변수로 시험 워크트리 ID를 지정한다.')
let sessionId = ''
let stream: ChatStream | undefined

beforeAll(async () => {
  sessionId = await createChat(host, worktree, 'claude', 'Reply with exactly: krill-b0-ok')
}, 60_000)
afterAll(async () => {
  stream?.close()
  if (sessionId) await closeChat(host, sessionId).catch(() => undefined)
})

test('agentSession.subscribe delivers events for the new session', async () => {
  stream = await openChatStream(host, sessionId)
  const first = await stream.firstEvent
  observe(hostName, 'chat-first-event', stream.shapes().slice(0, 3))
  expect(first).toBeTruthy()
})

test('sent message gets an assistant reply containing the marker', async () => {
  stream ??= await openChatStream(host, sessionId)
  // 사용자 메시지에도 마커가 들어 있으므로 assistant 쪽 글만 본다.
  await stream.waitForAssistantText('krill-b0-ok', 120_000)
  observe(hostName, 'chat-events', { kinds: stream.kinds(), shapes: stream.shapes().slice(0, 40) })
}, 150_000)
