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

test('두 화면이 orca 구독 하나를 나눠 본다', async () => {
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
  // 나중에 온 화면은 스냅샷 + 그 뒤 출력을 받는다.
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

test('마지막 화면이 떠나면 orca 구독을 닫는다', async () => {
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

test('느린 화면은 끊고 slow-client로 알린다(다시 attach하면 새 스냅샷)', async () => {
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

test('orca가 끝을 알리면 terminal.ended로 전하고 구독을 정리한다', async () => {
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

test('밀린 출력이 한도를 넘으면 다음 화면을 위해 다시 구독해 새 스냅샷을 받는다', async () => {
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

test('우리가 닫은 구독의 끝 알림은 무시한다(화면에 ended·기기 재확인 없음)', async () => {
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
  // 다시 구독하느라 닫은 옛 구독이 늦게 끝을 알린다.
  fake.streams[0]!.sink.onEnd({ code: 1000, reason: '' })
  relay.detach(a, 'h', 'term-1')
  relay.detach(b, 'h', 'term-1')
  fake.streams[1]!.sink.onEnd({ code: 1000, reason: '' })
  expect(ends).toEqual([])
  expect([...a.got, ...b.got].some((m) => m.type === 'terminal.ended')).toBe(false)
})

test('느린 화면을 빼서 화면이 0개가 되면 orca 구독을 닫고 항목을 지운다', async () => {
  const { fake, relay } = relayWith()
  const slow = viewer()
  await relay.attach(slow, 'h', 'term-1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: 'S', cols: 80, rows: 24 })
  slow.buffered = 10 * 1024 * 1024
  fake.streams[0]!.sink.onData('x')
  expect(slow.got.at(-1)).toMatchObject({ type: 'terminal.ended', reason: 'slow-client' })
  expect(fake.streams[0]!.closed).toBe(true)
  // 다시 붙으면 새 구독을 연다.
  slow.buffered = 0
  await relay.attach(slow, 'h', 'term-1', 80, 24)
  expect(fake.streams).toHaveLength(2)
})

test('크기가 바뀐 Pitter 터미널에 늦게 붙은 화면은 새 스냅샷을 받는다', async () => {
  const { fake, relay } = relayWith()
  const [a, b] = [viewer(), viewer()]
  await relay.attach(a, 'h', 'krill:s1', 80, 24)
  fake.streams[0]!.sink.onSnapshot({ serialized: '옛', cols: 80, rows: 24, answered: true } as never)
  fake.streams[0]!.sink.onResize({ mode: 'krill', cols: 40, rows: 20 })
  await relay.attach(b, 'h', 'krill:s1', 40, 20)
  expect(fake.streams).toHaveLength(2)
  expect(b.got).toEqual([])
  fake.streams[1]!.sink.onSnapshot({ serialized: '새', cols: 40, rows: 20, answered: true, gap: true } as never)
  for (const v of [a, b])
    expect(v.got.at(-1)).toMatchObject({ serialized: '새', cols: 40, rows: 20, answered: true, gap: true })
})

/** 스냅샷을 받은 지 오래된 것으로 만든다. */
const later = () => vi.setSystemTime(Date.now() + 60_000)

test('스냅샷을 받자마자 크기가 바뀌면 혼자 보는 화면도 새 크기로 다시 받는다', async () => {
  const { fake, relay } = relayWith()
  const a = viewer()
  await relay.attach(a, 'h', 'krill:s1', 160, 45)
  // 크기 변경과 다시 붙기가 함께 나가면 옛 크기의 스냅샷이 먼저 온다.
  fake.streams[0]!.sink.onSnapshot({ serialized: '옛', cols: 100, rows: 30, answered: true } as never)
  fake.streams[0]!.sink.onResize({ mode: 'krill', cols: 160, rows: 45 })
  await vi.waitFor(() => expect(fake.streams).toHaveLength(2))
  fake.streams[1]!.sink.onSnapshot({ serialized: '새', cols: 160, rows: 45, answered: true } as never)
  expect(a.got.at(-1)).toMatchObject({ serialized: '새', cols: 160, rows: 45 })
})

test('krill 터미널의 크기가 바뀌면 함께 보는 화면은 모두 새 크기의 스냅샷을 받는다', async () => {
  const { fake, relay } = relayWith()
  const [a, b] = [viewer(), viewer()]
  const snap = (cols: number) => ({ serialized: `${cols}`, cols, rows: 20, answered: true }) as never
  await relay.attach(a, 'h', 'krill:s1', 80, 20)
  fake.streams[0]!.sink.onSnapshot(snap(80))
  later()
  // 혼자 보는 화면은 제 크기를 이미 바꿨다. 스크롤을 잃지 않게 다시 그리지 않는다.
  fake.streams[0]!.sink.onResize({ mode: 'krill', cols: 90, rows: 20 })
  expect(fake.streams).toHaveLength(1)
  // 폰 크기에서 돌아올 때는 혼자여도 새로 받는다.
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

test('화면 변경 뒤에는 새로 붙은 창에도 이전 스냅샷과 늦게 온 출력을 보내지 않는다', async () => {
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

test('초기화 뒤 구독에 실패하면 보고 있던 창들이 다시 붙을 수 있도록 알린다', async () => {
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
