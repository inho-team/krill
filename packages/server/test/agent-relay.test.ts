import type { AgentItem, ServerMessage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { withImages } from '@pitter/orca-client'
import { AgentRelay } from '../src/agents/agent-relay.js'
import type { Viewer } from '../src/terminals/terminal-relay.js'
import { fakeOrca } from './fake-orca.js'

function viewer(): Viewer & { got: ServerMessage[] } {
  const v = { got: [] as ServerMessage[], send: (m: ServerMessage) => v.got.push(m), bufferedAmount: () => 0 }
  return v
}
const it = (id: string, revision: number, text = id): AgentItem => ({ id, revision, kind: 'assistant', text })
const setup = (caps: string[] = ['agent-session.subscribe-installs-host.v1']) => {
  const fake = fakeOrca()
  const relay = new AgentRelay({
    deps: fake.deps,
    connection: () => ({}),
    capabilities: () => caps,
    clientId: 'krill-desktop',
    log: () => {},
  })
  return { fake, relay }
}

test('shares one orca subscription and late viewer gets current items', async () => {
  const { fake, relay } = setup()
  const a = viewer()
  const b = viewer()
  await relay.attach(a, 'h', 's1')
  fake.agentStreams[0]!.sink.onPage({ items: [it('x', 0)], fence: 2, working: true, turnId: 't' })
  fake.agentStreams[0]!.sink.onBatch({ items: [it('y', 0)], removed: [] })
  await relay.attach(b, 'h', 's1')
  expect(fake.agentStreams).toHaveLength(1)
  expect(a.got.map((m) => m.type)).toEqual(['agent.snapshot', 'agent.items'])
  expect(b.got).toEqual([
    { v: 1, type: 'agent.snapshot', hostId: 'h', sessionId: 's1', items: [it('x', 0), it('y', 0)], working: true },
  ])
})

test('keeps higher revision and applies removed', async () => {
  const { fake, relay } = setup()
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [it('x', 3, 'new')], fence: 1, working: false })
  sink.onBatch({ items: [it('x', 2, 'old'), it('z', 0)], removed: [] })
  sink.onBatch({ items: [], removed: ['z'], working: true, contextPercent: 40 })
  const late = viewer()
  await relay.attach(late, 'h', 's1')
  expect(late.got[0]).toMatchObject({ items: [it('x', 3, 'new')], working: true })
  // An old revision is not sent to the screen.
  expect(a.got[1]).toMatchObject({ type: 'agent.items', items: [it('z', 0)] })
  expect(a.got[2]).toMatchObject({ type: 'agent.items', items: [], removed: ['z'], working: true, contextPercent: 40 })
})

test('closes orca stream when last viewer leaves and reports end', async () => {
  const { fake, relay } = setup()
  const a = viewer()
  const b = viewer()
  await relay.attach(a, 'h', 's1')
  await relay.attach(b, 'h', 's1')
  relay.detach(a, 'h', 's1')
  expect(fake.agentStreams[0]!.closed).toBe(false)
  relay.detachAll(b)
  expect(fake.agentStreams[0]!.closed).toBe(true)
  const c = viewer()
  await relay.attach(c, 'h', 's1')
  fake.agentStreams[1]!.sink.onEnd({ error: 'gone' })
  expect(c.got.at(-1)).toEqual({ v: 1, type: 'agent.ended', hostId: 'h', sessionId: 's1', reason: 'gone' })
  // A late end notice from the closed old subscription is ignored.
  fake.agentStreams[0]!.sink.onEnd({ reason: 'end' })
  expect(c.got.filter((m) => m.type === 'agent.ended')).toHaveLength(1)
})

test('send uses latest fence and stores reply fence', async () => {
  const { fake, relay } = setup()
  await relay.attach(viewer(), 'h', 's1')
  fake.agentStreams[0]!.sink.onPage({ items: [], fence: 2, working: false })
  fake.agentStreams[0]!.sink.onBatch({ items: [], removed: [], fence: 4, turnId: 't9' })
  await relay.send('h', 's1', 'continue')
  expect(fake.agentCalls.at(-1)).toEqual({ method: 'send', args: ['s1', 4, 'continue'] })
  expect(relay.state('h', 's1')).toMatchObject({ fence: 5, turnId: 't9' })
})

test.each(['/clear', ' /CLEAR \n'])('%j clears the conversation instead of being sent as text', async (text) => {
  const { fake, relay } = setup()
  await relay.attach(viewer(), 'h', 's1')
  fake.agentStreams[0]!.sink.onPage({ items: [], fence: 4, working: false })
  await relay.send('h', 's1', text)
  expect(fake.agentCalls).toEqual([{ method: 'clear', args: ['s1', 4] }])
  expect(relay.state('h', 's1').fence).toBe(6)
})

test.each(['/clear and continue', '/clear\ncontinue'])('%j is not sent and the reason is given', async (text) => {
  const { fake, relay } = setup()
  await expect(relay.send('h', 's1', text)).rejects.toThrow('/clear')
  expect(fake.agentCalls).toEqual([])
})

test.each(['/clearing', '/compact', 'text /clear'])('%j is sent as text unchanged', async (text) => {
  const { fake, relay } = setup()
  await relay.send('h', 's1', text)
  expect(fake.agentCalls).toEqual([{ method: 'send', args: ['s1', 0, text] }])
})

test('holds existing session on old host before subscribing', async () => {
  const { fake, relay } = setup([])
  await relay.attach(viewer(), 'h', 's1')
  expect(fake.agentCalls.map((c) => c.method)).toEqual(['hold'])
  expect(fake.agentStreams).toHaveLength(1)
})

test('fence from create is kept until the first viewer attaches', async () => {
  const { fake, relay } = setup()
  relay.setFence('h', 's9', 6)
  expect(relay.state('h', 's9').fence).toBe(6)
  await relay.attach(viewer(), 'h', 's9')
  expect(relay.state('h', 's9').fence).toBe(6)
  fake.agentStreams[0]!.sink.onPage({ items: [], fence: 8, working: false })
  expect(relay.state('h', 's9').fence).toBe(8)
})

const card = (id: string, text = id) => ({
  id,
  text,
  version: `v-${id}`,
  state: 'waiting' as const,
  held: false,
  editable: true,
  tail: '\n\n@/store/a.pdf',
})
const QUEUE = ['agent-session.subscribe-installs-host.v1', 'agent-session.queued-messages.v2']

test('a frame without a queue field does not clear the queue, and a newly attached screen gets the current queue', async () => {
  const { fake, relay } = setup([
    ...QUEUE,
    'agent-session.queued-message-edit.v1',
    'agent-session.queued-message-reorder.v1',
  ])
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [], fence: 1, working: true })
  sink.onBatch({ items: [], removed: [], queue: { cards: [card('m1')], paused: false } })
  sink.onBatch({ items: [it('x', 0)], removed: [] })
  const { tail: _, ...shown } = card('m1')
  expect(a.got[1]).toMatchObject({ queue: { messages: [shown], paused: false, movable: true } })
  expect(a.got[2]).not.toHaveProperty('queue')
  const late = viewer()
  await relay.attach(late, 'h', 's1')
  expect(late.got[0]).toMatchObject({ queue: { messages: [shown], paused: false } })
  expect(JSON.stringify([a.got, late.got])).not.toContain('/store/')
})

test('an edited text gets its attachment references back, and a message that is gone is reported instead of sent', async () => {
  const { fake, relay } = setup(QUEUE)
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  fake.agentStreams[0]!.sink.onPage({
    items: [],
    fence: 4,
    working: true,
    queue: { cards: [card('m1')], paused: true },
  })
  // A device that does not know editing.
  expect(a.got[0]).not.toHaveProperty('queue.movable')
  expect(a.got[0]).toMatchObject({ queue: { messages: [{ editable: false }], paused: true } })
  await relay.changeQueue('h', 's1', { op: 'edit', messageId: 'm1', version: 'v-m1', text: 'new text' })
  expect(fake.agentCalls.at(-1)).toEqual({
    method: 'queue',
    args: ['s1', 4, { op: 'edit', messageId: 'm1', version: 'v-m1', text: 'new text\n\n@/store/a.pdf' }],
  })
  const calls = fake.agentCalls.length
  await expect(
    relay.changeQueue('h', 's1', { op: 'edit', messageId: 'gone', version: 'v', text: 'x' }),
  ).rejects.toThrow('already delivered')
  expect(fake.agentCalls).toHaveLength(calls)
})

test('asks to queue only on devices that know the queue', async () => {
  const modern = setup(QUEUE)
  await modern.relay.send('h', 's1', 'later', [], true)
  expect(modern.fake.agentCalls.at(-1)?.args).toEqual(['s1', 0, 'later', [], { queue: true }])
  await modern.relay.send('h', 's1', 'now')
  expect(modern.fake.agentCalls.at(-1)?.args).toEqual(['s1', 5, 'now'])
  const old = setup()
  await old.relay.send('h', 's1', 'later', [], true)
  expect(old.fake.agentCalls.at(-1)?.args).toEqual(['s1', 0, 'later'])
})

test('when a conversation reset arrives, both the start of the earlier history and the conversation in progress are cleared', async () => {
  const { relay, fake } = setup()
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [it('before', 1)], older: { epoch: 'e', sequence: 12 }, fence: 1, working: false })
  expect(a.got[0]).toMatchObject({ older: { epoch: 'e', sequence: 12 } })
  sink.onBatch({ items: [it('after', 1)], removed: [], cleared: true })
  expect(a.got.at(-1)).toMatchObject({ type: 'agent.snapshot', items: [it('after', 1)] })
  expect(a.got.at(-1)).not.toHaveProperty('older')
})

test('tells only the image paths attached to messages of an open chat', async () => {
  const { fake, relay } = setup()
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  const item = withImages({ id: 'u1', revision: 0, kind: 'user', text: '', files: ['a.png'] }, ['/store/a.png'])
  fake.agentStreams[0]!.sink.onPage({ items: [item], fence: 1, working: false })
  expect(relay.imagePath('h', 's1', 'u1', 0)).toBe('/store/a.png')
  expect(relay.imagePath('h', 's1', 'u1', 1)).toBeUndefined()
  expect(relay.imagePath('h', 's1', 'x', 0)).toBeUndefined()
  expect(relay.imagePath('h', 's2', 'u1', 0)).toBeUndefined()
  expect(a.got[0]).toMatchObject({ items: [{ images: 1 }] })
  expect(JSON.stringify(a.got)).not.toContain('/store/')
})

test('subscribes to suggestions only for conversations the device supports and the user turned on, and leaves only watching when the last screen leaves', async () => {
  const { fake, relay } = setup(['agent-session.subscribe-installs-host.v1', 'agent-session.prompt-suggestions.v1'])
  const watch = viewer(),
    a = viewer(),
    b = viewer()
  await relay.attach(watch, 'h', 's')
  await relay.attach(a, 'h', 's', true)
  expect(fake.agentStreams.map((s) => s.suggestions)).toEqual([false])
  relay.setPromptSuggestions(true)
  await relay.attach(b, 'h', 's', true)
  expect(fake.agentStreams.map((s) => s.suggestions)).toEqual([false, true])
  expect(fake.agentStreams[0]!.closed).toBe(true)
  const sink = fake.agentStreams[1]!.sink
  sink.onPage({ items: [], working: false, fence: 2 })
  const promptSuggestion = { id: 'p', text: 'next question' }
  const update = { items: [], removed: [], promptSuggestion }
  sink.onBatch(update)
  expect(a.got.at(-1)).toMatchObject({ promptSuggestion })
  expect(watch.got.at(-1)).not.toHaveProperty('promptSuggestion')
  const late = viewer()
  await relay.attach(late, 'h', 's', true)
  expect(late.got[0]).toMatchObject({ promptSuggestion })
  relay.detach(late, 'h', 's')
  relay.detach(a, 'h', 's')
  expect(fake.agentStreams).toHaveLength(2)
  sink.onBatch({ ...update, working: true })
  expect(b.got.at(-1)).toMatchObject({ promptSuggestion: null })
  relay.detach(b, 'h', 's')
  expect(fake.agentStreams.map((s) => s.suggestions)).toEqual([false, true, false])
  expect(fake.agentStreams[1]!.closed).toBe(true)
  sink.onEnd({ reason: 'end' })
  expect(watch.got.at(-1)?.type).not.toBe('agent.ended')
  await relay.attach(a, 'h', 's', true)
  relay.setPromptSuggestions(false)
  expect(fake.agentStreams.at(-1)?.suggestions).toBe(false)
  expect(relay.state('h', 's').fence).toBe(2)
})
test('an older device keeps its existing subscription even when suggestions are turned on', async () => {
  const { fake, relay } = setup()
  relay.setPromptSuggestions(true)
  await relay.attach(viewer(), 'h', 's', true)
  expect(fake.agentStreams.map((s) => s.suggestions)).toEqual([false])
})

test('an image from earlier history cannot be opened again after the conversation is cleared, even if it arrives late', async () => {
  const { fake, relay } = setup()
  const a = viewer()
  await relay.attach(a, 'h', 's1')
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [], older: { epoch: 'e', sequence: 12 }, fence: 1, working: false })
  const item = withImages({ id: 'old', revision: 0, kind: 'user', text: '' }, ['/store/old.png'])
  const read = () => relay.older(a, 'h', 's1', 'e', async () => ({ items: [item] }))
  expect(JSON.stringify(await read())).not.toContain('/store/')
  expect(relay.imagePath('h', 's1', 'old', 0)).toBe('/store/old.png')
  const pending = read()
  sink.onBatch({ items: [], removed: [], cleared: true })
  await expect(pending).rejects.toThrow('conversation changed')
  expect(relay.imagePath('h', 's1', 'old', 0)).toBeUndefined()
  await expect(read()).rejects.toThrow('not a record')
})

test('a suggestion also goes to a newly attached screen, and is cleared when work starts or the conversation is cleared', async () => {
  const { fake, relay } = setup(['agent-session.prompt-suggestions.v1'])
  relay.setPromptSuggestions(true)
  const a = viewer()
  await relay.attach(a, 'h', 's1', true)
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [], working: false, fence: 1 })
  const promptSuggestion = { id: 'one', text: 'Review changes' }
  const batch = { items: [], removed: [] }
  sink.onBatch({ ...batch, promptSuggestion })
  const b = viewer()
  await relay.attach(b, 'h', 's1', true)
  expect(b.got[0]).toMatchObject({ promptSuggestion })
  sink.onBatch({ ...batch, working: true, startedAt: 123 })
  expect(b.got.at(-1)).toMatchObject({ working: true, startedAt: 123, promptSuggestion: null })
  sink.onBatch({ ...batch, working: false, promptSuggestion })
  sink.onBatch({ ...batch, cleared: true })
  expect(a.got.at(-1)).not.toHaveProperty('promptSuggestion')
  expect(a.got.at(-1)).not.toHaveProperty('startedAt')
})
