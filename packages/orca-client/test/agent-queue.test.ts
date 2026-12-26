import { expect, test } from 'vitest'
import { fileReference } from '../src/agent-files.js'
import { parseQueue, publicQueue } from '../src/agent-queue.js'

const parse = (frame: Record<string, unknown>) => parseQueue('agentSession.subscribe', 's1', frame)
const card = (over: Record<string, unknown> = {}, text = 'hello') => ({
  messageId: 'm1',
  position: 1,
  state: 'waiting',
  body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
  ...over,
})

test('a missing field means unchanged, and null and an empty array mean an empty queue', () => {
  expect(parse({})).toBeUndefined()
  expect(parse({ queuedMessages: null })).toEqual({ cards: [], paused: false })
  expect(parse({ queuedMessages: [], queuePause: { reason: 'stopped' } })).toEqual({ cards: [], paused: true })
})

test('orders by send order, and a card that is not sent automatically is held', () => {
  const q = parse({
    queuedMessages: [
      card({ messageId: 'b', position: 2, paused: true, pausedReason: 'send_failed', state: 'returned' }),
      card({ messageId: 'a' }),
    ],
  })!
  expect(q.cards.map((c) => [c.id, c.held, c.state])).toEqual([
    ['a', false, 'waiting'],
    ['b', true, 'returned'],
  ])
  expect(q.cards[0]!.version).toMatch(/^[0-9a-f]{64}$/)
})

test('attachment references appear by name, and paths are not sent to the screen', () => {
  const tail = `\n\n${fileReference('/o/agent-session-attachments/s/a.pdf')}`
  const q = parse({ queuedMessages: [card({}, `please look${tail}`)] })!
  expect(q.cards[0]).toMatchObject({ text: 'please look', files: ['a.pdf'], tail })
  expect(JSON.stringify(publicQueue(q))).not.toContain('/o/')
})

test('commands and unknown blocks cannot be edited', () => {
  const body = card().body
  const editable = (b: object) => parse({ queuedMessages: [card({ body: { ...body, ...b } })] })!.cards[0]!.editable
  expect(editable({})).toBe(true)
  expect(editable({ command: 'compact' })).toBe(false)
  expect(editable({ blocks: [{ type: 'x' }] })).toBe(false)
})

test('an unknown shape is an error that carries the method name', () => {
  expect(() => parse({ queuedMessages: 'x' })).toThrow(/agentSession\.subscribe/)
  expect(() => parse({ queuedMessages: [{}] })).toThrow(/agentSession\.subscribe/)
  expect(() => parse({ queuedMessages: [card({ state: 'later' })] })).toThrow(/agentSession\.subscribe/)
})

test('decides whether it can be sent from the command, autorun and target info sent by the device, not from the text', () => {
  const body = card().body
  const read = (over: Record<string, unknown>) =>
    publicQueue(parse({ queuedMessages: [card(over, '/compact')] })!).messages[0]!
  expect(read({})).not.toHaveProperty('command')
  expect(read({ body: { ...body, command: 'compact' }, targetAgent: 'codex' })).toMatchObject({
    command: true,
    targetAgent: 'codex',
  })
  expect(read({ body: { ...body, origin: 'automation-run' } })).toMatchObject({ automationRun: true })
})
