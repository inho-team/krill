import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ServerMessage } from '@pitter/protocol'
import { TerminalRelay, type Viewer } from '../src/terminals/terminal-relay.js'
import { fakeOrca } from './fake-orca.js'

function viewer(buffered = 0): Viewer & { got: ServerMessage[]; buffered: number } {
  const v = {
    got: [] as ServerMessage[],
    buffered,
    send: (m: ServerMessage) => v.got.push(m),
    bufferedAmount: () => v.buffered,
  }
  return v
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => void vi.useRealTimers())

const conn = { endpoint: 'ws://fake' }
const relayWith = (fake = fakeOrca()) => ({
  fake,
  relay: new TerminalRelay({ deps: fake.deps, connection: () => conn, clientId: 'krill-desktop' }),
})
const tick = () => new Promise((r) => setTimeout(r, 0))

test('two screens share one orca subscription', async () => {
  const { fake, relay } = relayWith()
  const a = viewer()
  const b = viewer()
  await relay.attach(a, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'S', cols: 80, rows: 24, cwd: '/p/src' })
  fake.streams[0]!.sink.onData('x')
  await relay.attach(b, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onData('y')
  expect(fake.streams).toHaveLength(1)
  expect(a.got.map((m) => m.type)).toEqual(['terminal.snapshot', 'terminal.data', 'terminal.data'])
  // A screen that comes later gets the snapshot and the output after it.
  expect(b.got).toEqual([
    {
      v: 1,
      type: 'terminal.snapshot',
      hostId: 'h',
      terminalId: 'term-1',
      serialized: 'S',
      cols: 80,
      rows: 24,
      cwd: '/p/src',
    },
    { v: 1, type: 'terminal.data', hostId: 'h', terminalId: 'term-1', data: 'x' },
    { v: 1, type: 'terminal.data', hostId: 'h', terminalId: 'term-1', data: 'y' },
  ])
})

test('closes the orca subscription when the last screen leaves', async () => {
  const { fake, relay } = relayWith()
  const a = viewer()
  const b = viewer()
  await relay.attach(a, 'h', 'term-1', 80, 24)
  await relay.attach(b, 'h', 'term-1', 80, 24)
  relay.detach(a, 'h', 'term-1')
  expect(fake.streams[0]!.closed).toBe(false)
  relay.detach(b, 'h', 'term-1')
  expect(fake.streams[0]!.closed).toBe(true)
})

test('cuts a slow screen and tells it slow-client (attaching again gives a new snapshot)', async () => {
  const { fake, relay } = relayWith()
  const slow = viewer()
  const fast = viewer()
  await relay.attach(slow, 'h', 'term-1', 80, 24)
  await relay.attach(fast, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'S', cols: 80, rows: 24 })
  slow.buffered = 5 * 1024 * 1024
  fake.streams[0]!.sink.onData('big')
  expect(slow.got.at(-1)).toEqual({
    v: 1,
    type: 'terminal.ended',
    hostId: 'h',
    terminalId: 'term-1',
    reason: 'slow-client',
  })
  fake.streams[0]!.sink.onData('more')
  expect(slow.got.filter((m) => m.type === 'terminal.data')).toHaveLength(0)
  expect(fast.got.filter((m) => m.type === 'terminal.data')).toHaveLength(2)
  slow.buffered = 0
  await relay.attach(slow, 'h', 'term-1', 80, 24)
  expect(slow.got.at(-3)).toMatchObject({ type: 'terminal.snapshot' })
})

test('when orca reports the end, passes it on as terminal.ended and cleans up the subscription', async () => {
  const { fake, relay } = relayWith()
  const a = viewer()
  await relay.attach(a, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onEnd({ code: 1006, reason: 'orca restarting' })
  await tick()
  expect(a.got.at(-1)).toEqual({
    v: 1,
    type: 'terminal.ended',
    hostId: 'h',
    terminalId: 'term-1',
    reason: 'closed 1006 orca restarting',
  })
  await relay.attach(a, 'h', 'term-1', 80, 24)
  expect(fake.streams).toHaveLength(2)
})

test('when backed-up output passes the limit, subscribes again for the next screen to get a new snapshot', async () => {
  const { fake, relay } = relayWith()
  const a = viewer()
  await relay.attach(a, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'S', cols: 80, rows: 24 })
  fake.streams[0]!.sink.onData('z'.repeat(3 * 1024 * 1024))
  const b = viewer()
  await relay.attach(b, 'h', 'term-1', 80, 24)
  expect(fake.streams).toHaveLength(2)
  expect(fake.streams[0]!.closed).toBe(true)
})

test('ignores the end notice of a subscription we closed (no ended on the screen, no recheck of the device)', async () => {
  const fake = fakeOrca()
  const ends: string[] = []
  const relay = new TerminalRelay({
    deps: fake.deps,
    connection: () => conn,
    clientId: 'krill-desktop',
    onStreamEnd: (h) => ends.push(h),
  })
  const a = viewer()
  await relay.attach(a, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'S', cols: 80, rows: 24 })
  fake.streams[0]!.sink.onData('z'.repeat(3 * 1024 * 1024))
  const b = viewer()
  await relay.attach(b, 'h', 'term-1', 80, 24)
  // The old subscription, closed in order to subscribe again, reports its end late.
  fake.streams[0]!.sink.onEnd({ code: 1000, reason: '' })
  relay.detach(a, 'h', 'term-1')
  relay.detach(b, 'h', 'term-1')
  fake.streams[1]!.sink.onEnd({ code: 1000, reason: '' })
  expect(ends).toEqual([])
  expect([...a.got, ...b.got].some((m) => m.type === 'terminal.ended')).toBe(false)
})

test('when dropping a slow screen leaves no screens, closes the orca subscription and deletes the entry', async () => {
  const { fake, relay } = relayWith()
  const slow = viewer()
  await relay.attach(slow, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'S', cols: 80, rows: 24 })
  slow.buffered = 10 * 1024 * 1024
  fake.streams[0]!.sink.onData('x')
  expect(slow.got.at(-1)).toMatchObject({ type: 'terminal.ended', reason: 'slow-client' })
  expect(fake.streams[0]!.closed).toBe(true)
  // Attaching again opens a new subscription.
  slow.buffered = 0
  await relay.attach(slow, 'h', 'term-1', 80, 24)
  expect(fake.streams).toHaveLength(2)
})

test('a screen that attaches late to a Pitter terminal whose size changed gets a new snapshot', async () => {
  const { fake, relay } = relayWith()
  const [a, b] = [viewer(), viewer()]
  await relay.attach(a, 'h', 'krill:s1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'old', cols: 80, rows: 24, answered: true } as never)
  fake.streams[0]!.sink.onResize({ mode: 'krill', cols: 40, rows: 20 })
  await relay.attach(b, 'h', 'krill:s1', 40, 20)
  expect(fake.streams).toHaveLength(2)
  expect(b.got).toEqual([])
  fake.streams[1]!.sink.onSnapshot({ serialized: 'new', cols: 40, rows: 20, answered: true, gap: true } as never)
  for (const v of [a, b])
    expect(v.got.at(-1)).toMatchObject({ serialized: 'new', cols: 40, rows: 20, answered: true, gap: true })
})

/** Makes it look as if the snapshot was received long ago. */
const later = () => vi.setSystemTime(Date.now() + 60_000)

test('when the size changes right after the snapshot, even a single screen gets it again at the new size', async () => {
  const { fake, relay } = relayWith()
  const a = viewer()
  await relay.attach(a, 'h', 'krill:s1', 160, 45)
  // When the resize and the new attach go out together, a snapshot of the old size comes first.
  fake.streams[0]!.sink.onSnapshot({ serialized: 'old', cols: 100, rows: 30, answered: true } as never)
  fake.streams[0]!.sink.onResize({ mode: 'krill', cols: 160, rows: 45 })
  await vi.waitFor(() => expect(fake.streams).toHaveLength(2))
  fake.streams[1]!.sink.onSnapshot({ serialized: 'new', cols: 160, rows: 45, answered: true } as never)
  expect(a.got.at(-1)).toMatchObject({ serialized: 'new', cols: 160, rows: 45 })
})

test('when the size of a krill terminal changes, every screen watching along gets a snapshot of the new size', async () => {
  const { fake, relay } = relayWith()
  const [a, b] = [viewer(), viewer()]
  const snap = (cols: number) => ({ serialized: `${cols}`, cols, rows: 20, answered: true }) as never
  await relay.attach(a, 'h', 'krill:s1', 80, 20)
  fake.streams[0]!.sink.onSnapshot(snap(80))
  later()
  // A single screen has already changed its own size. It is not redrawn, so the scroll position is kept.
  fake.streams[0]!.sink.onResize({ mode: 'krill', cols: 90, rows: 20 })
  expect(fake.streams).toHaveLength(1)
  // Coming back from the phone size, it gets a new one even when alone.
  await relay.refresh('h', 'krill:s1')
  expect(fake.streams).toHaveLength(2)
  fake.streams[1]!.sink.onSnapshot(snap(90))
  await relay.refresh('h', 'krill:s1')
  expect(fake.streams).toHaveLength(2)
  await relay.attach(b, 'h', 'krill:s1', 40, 20)
  fake.streams[1]!.sink.onResize({ mode: 'krill', cols: 40, rows: 20 })
  await vi.waitFor(() => expect(fake.streams).toHaveLength(3))
  expect(fake.streams[1]!.closed).toBe(true)
  fake.streams[2]!.sink.onSnapshot(snap(40))
  for (const v of [a, b]) expect(v.got.at(-1)).toMatchObject({ serialized: '40', cols: 40 })
})

test('after the screen is switched, a newly attached window gets neither the earlier snapshot nor late output', async () => {
  const { relay, fake } = relayWith()
  const a = viewer(),
    b = viewer()
  await relay.attach(a, 'h', 't', 100, 42)
  const old = fake.streams[0]!
  old.sink.onSnapshot({ serialized: 'old', cols: 100, rows: 42 })
  old.sink.onData('hidden')
  await relay.refresh('h', 't', 'buffer')
  expect(old.closed).toBe(true)
  await relay.attach(b, 'h', 't', 80, 24)
  old.sink.onData('late')
  old.sink.onSnapshot({ serialized: 'late', cols: 80, rows: 24 })
  expect(b.got).toEqual([])
  const next = fake.streams[1]!
  expect(next).toMatchObject({ cols: 100, rows: 42 })
  next.sink.onSnapshot({ serialized: 'prompt', cols: 100, rows: 42 })
  next.sink.onData('ok')
  expect(b.got).toEqual(a.got.slice(2))
  expect(b.got).toMatchObject([{ serialized: 'prompt' }, { data: 'ok' }])
  const c = viewer()
  await relay.attach(c, 'h', 't', 100, 42)
  expect(c.got).toEqual(b.got)
})

test('when subscribing fails after a reset, tells the watching windows so that they can attach again', async () => {
  const { relay, fake } = relayWith()
  const a = viewer(),
    b = viewer()
  await relay.attach(a, 'h', 't', 80, 24)
  await relay.attach(b, 'h', 't', 80, 24)
  vi.spyOn(fake.deps, 'openTerminalStream').mockRejectedValueOnce(new Error('offline'))
  await expect(relay.refresh('h', 't', 'buffer')).rejects.toThrow('offline')
  expect(a.got).toMatchObject([{ type: 'terminal.ended', reason: 'refresh-failed' }])
  expect(b.got).toEqual(a.got)
  expect(relay.attached(a, 'h', 't')).toBe(false)
  await relay.attach(a, 'h', 't', 80, 24)
  expect(relay.attached(a, 'h', 't')).toBe(true)
})
