import type { AgentItem, ServerMessage } from '@krill/protocol'
import { expect, test } from 'vitest'
import { AgentRelay } from '../src/agent-relay.js'
import type { Viewer } from '../src/terminal-relay.js'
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
  // 옛 revision은 화면에 보내지 않는다.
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
  // 닫은 옛 구독의 늦은 끝 알림은 무시한다.
  fake.agentStreams[0]!.sink.onEnd({ reason: 'end' })
  expect(c.got.filter((m) => m.type === 'agent.ended')).toHaveLength(1)
})

test('send uses latest fence and stores reply fence', async () => {
  const { fake, relay } = setup()
  await relay.attach(viewer(), 'h', 's1')
  fake.agentStreams[0]!.sink.onPage({ items: [], fence: 2, working: false })
  fake.agentStreams[0]!.sink.onBatch({ items: [], removed: [], fence: 4, turnId: 't9' })
  await relay.send('h', 's1', '계속')
  expect(fake.agentCalls.at(-1)).toEqual({ method: 'send', args: ['s1', 4, '계속'] })
  expect(relay.state('h', 's1')).toMatchObject({ fence: 5, turnId: 't9' })
})

test.each(['/clear', ' /CLEAR \n'])('%j는 글로 보내지 않고 대화를 비운다', async (text) => {
  const { fake, relay } = setup()
  await relay.attach(viewer(), 'h', 's1')
  fake.agentStreams[0]!.sink.onPage({ items: [], fence: 4, working: false })
  await relay.send('h', 's1', text)
  expect(fake.agentCalls).toEqual([{ method: 'clear', args: ['s1', 4] }])
  expect(relay.state('h', 's1').fence).toBe(6)
})

test.each(['/clear 그리고 계속', '/clear\n계속'])('%j는 보내지 않고 이유를 알린다', async (text) => {
  const { fake, relay } = setup()
  await expect(relay.send('h', 's1', text)).rejects.toThrow('/clear')
  expect(fake.agentCalls).toEqual([])
})

test.each(['/clearing', '/compact', '글 /clear'])('%j는 그대로 글로 보낸다', async (text) => {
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
