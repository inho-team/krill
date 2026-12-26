import { afterAll, beforeAll, expect, test } from 'vitest'
import { closeChat, createChat, openChatStream, type ChatStream } from '../src/agent-session.js'
import { loadHost } from '../src/hosts.js'
import { observe, probeHost } from './observe.js'

const hostName = probeHost()
const host = loadHost(hostName)
const worktree = process.env.B0_WORKTREE
if (!worktree) throw new Error('Set the test worktree ID with the B0_WORKTREE environment variable.')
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
  // The user message also contains the marker, so look only at text on the assistant side.
  await stream.waitForAssistantText('krill-b0-ok', 120_000)
  observe(hostName, 'chat-events', { kinds: stream.kinds(), shapes: stream.shapes().slice(0, 40) })
}, 150_000)
