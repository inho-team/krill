import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  callOrca,
  changeQueue,
  closeAgentSession,
  createAgentSession,
  openAgentStream,
  OrcaStatusShape,
  QueuedChanged,
  QueuedGone,
  sendAgentMessage,
  stopAgent,
  type OrcaConnection,
  type QueueState,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Checks that messages sent while working wait on the device and only the edited one is delivered. Sessions created are closed at the end.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'
let conn: OrcaConnection
let worktreeId: string
let caps: readonly string[] = []
const sessions: string[] = []

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
  caps = (await callOrca(conn, 'status.get', undefined, OrcaStatusShape)).capabilities ?? []
})
afterAll(async () => {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

async function busy(seconds: number) {
  const { sessionId, fence } = await createAgentSession(conn, {
    worktreeId,
    agent: AGENT,
    // Runs only sleep in the test worktree. Avoids waiting for approval.
    permissionMode: 'full-access',
    text: `Run exactly this shell command in the foreground and wait for it: sleep ${seconds}. Then reply with only DONE.`,
  })
  sessions.push(sessionId)
  const s = {
    fence,
    working: true,
    turnId: '',
    queue: undefined as QueueState | undefined,
    tools: 0,
    heard: '',
    said: '',
  }
  const take = (items: { kind: string; text?: string }[]) => {
    for (const i of items) {
      if (i.kind === 'tool') s.tools++
      if (i.kind === 'user') s.heard += `${i.text}\n`
      if (i.kind === 'assistant') s.said += `${i.text}\n`
    }
  }
  const stream = await openAgentStream(conn, sessionId, {
    onPage: (p) => {
      take(p.items)
      s.fence = Math.max(s.fence, p.fence)
      s.queue = p.queue ?? s.queue
      s.turnId = p.turnId ?? s.turnId
    },
    onBatch: (b) => {
      take(b.items)
      s.fence = Math.max(s.fence, b.fence ?? 0)
      s.queue = b.queue ?? s.queue
      s.turnId = b.turnId ?? s.turnId
      s.working = b.working ?? s.working
    },
    onEnd: () => undefined,
  })
  const poll = (read: () => unknown) => expect.poll(read, { timeout: 60_000, interval: 200 })
  await poll(() => s.tools).toBeGreaterThan(0)
  const send = (text: string) => sendAgentMessage(conn, sessionId, s.fence, text, [], { queue: true })
  const act = (a: Parameters<typeof changeQueue>[3]) => changeQueue(conn, sessionId, s.fence, a)
  const texts = () => s.queue?.cards.map((c) => c.text)
  return { sessionId, s, stream, poll, send, act, texts }
}

test('of messages edited and removed while working, only the edited one arrives', { timeout: 150_000 }, async () => {
  expect(caps).toContain('agent-session.queued-messages.v2')
  const t = await busy(12)
  try {
    await t.send('Reply with only FIRST-1.')
    await t.send('Reply with only SECOND-2.')
    await t.poll(t.texts).toEqual(['Reply with only FIRST-1.', 'Reply with only SECOND-2.'])
    const [one, two] = t.s.queue!.cards
    expect(one).toMatchObject({ state: 'waiting', held: false, editable: true })

    await t.act({ op: 'edit', messageId: one!.id, version: one!.version, text: 'Reply with only EDITED-9.' })
    await t.poll(t.texts).toEqual(['Reply with only EDITED-9.', 'Reply with only SECOND-2.'])
    // Editing from an old version does not overwrite.
    const stale = t.act({ op: 'edit', messageId: one!.id, version: one!.version, text: 'STALE' })
    await expect(stale).rejects.toBeInstanceOf(QueuedChanged)
    await t.act({ op: 'remove', messageId: two!.id })
    await t.poll(t.texts).toEqual(['Reply with only EDITED-9.'])

    await t.poll(() => t.s.said).toMatch(/EDITED-9/)
    await t.poll(t.texts).toEqual([])
    expect(t.s.heard).not.toMatch(/FIRST-1|SECOND-2|STALE/)
    await expect(t.act({ op: 'remove', messageId: one!.id })).rejects.toBeInstanceOf(QueuedGone)
  } finally {
    t.stream.close()
  }
})

test('reordering the queue delivers in the new order', { timeout: 150_000 }, async () => {
  expect(caps).toContain('agent-session.queued-message-reorder.v1')
  const t = await busy(15)
  try {
    const [a, b, c] = ['Reply with only MOVE-A.', 'Reply with only MOVE-B.', 'Reply with only MOVE-C.'] as const
    for (const text of [a, b, c]) await t.send(text)
    await t.poll(t.texts).toEqual([a, b, c])
    const id = (text: string) => t.s.queue!.cards.find((x) => x.text === text)!.id
    const [idA, idB, idC] = [id(a), id(b), id(c)]
    await t.act({ op: 'move', messageId: idC, side: 'before', anchorId: idA })
    await t.poll(t.texts).toEqual([c, a, b])
    await t.act({ op: 'move', messageId: idA, side: 'after', anchorId: idB })
    await t.poll(t.texts).toEqual([c, b, a])
    // If it is already in that place, nothing happens.
    await t.act({ op: 'move', messageId: idA, side: 'after', anchorId: idB })
    await t.act({ op: 'remove', messageId: idB })
    await t.poll(t.texts).toEqual([c, a])
    await expect(t.act({ op: 'move', messageId: idA, side: 'after', anchorId: idB })).rejects.toBeInstanceOf(
      QueuedChanged,
    )
    await expect(t.act({ op: 'move', messageId: idB, side: 'after', anchorId: idA })).rejects.toBeInstanceOf(QueuedGone)

    await t.poll(() => t.s.heard).toMatch(/MOVE-C[^]*MOVE-A/)
    expect(t.s.heard).not.toMatch(/MOVE-B/)
  } finally {
    t.stream.close()
  }
})

test('stopping pauses the queue, and resuming delivers it', { timeout: 150_000 }, async () => {
  const t = await busy(40)
  try {
    await t.send('Reply with only AFTER-STOP.')
    await t.poll(t.texts).toHaveLength(1)
    await stopAgent(conn, t.sessionId, t.s.fence, {
      turnId: t.s.turnId,
      conversationStop: caps.includes('agent-session.conversation-stop.v1'),
    })
    await t.poll(() => t.s.queue?.paused).toBe(true)
    expect(t.texts()).toHaveLength(1)
    await t.act({ op: 'resume' })
    await t.poll(() => t.s.said).toMatch(/AFTER-STOP/)
    expect(t.s.queue).toMatchObject({ cards: [], paused: false })
  } finally {
    t.stream.close()
  }
})

test('send now delivers before the current work ends', { timeout: 150_000 }, async () => {
  const t = await busy(40)
  try {
    await t.send('Reply with only RIGHT-NOW.')
    await t.poll(t.texts).toHaveLength(1)
    const before = Date.now()
    await t.act({ op: 'send', messageId: t.s.queue!.cards[0]!.id })
    await t.poll(t.texts).toEqual([])
    await t.poll(() => t.s.heard).toMatch(/RIGHT-NOW/)
    console.log(`[${hostName} ${AGENT}] send now: ${Date.now() - before}ms, stopped ${!t.s.working}`)
  } finally {
    t.stream.close()
  }
})
