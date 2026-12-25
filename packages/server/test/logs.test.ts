import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import type { OrcaLogEntry } from '@pitter/orca-client'
import type { LogSource } from '@pitter/protocol'
import { mountLogRoutes } from '../src/devices/log-routes.js'
import { LogBuffer, LogService, newTail, parseIosLine, type StreamIosLog } from '../src/devices/logs.js'
import { pair, start } from './external-fixture.js'

const UDID = '0D1858C1-AE2A-4548-87D4-000000000000'
const entry = (text: string) => ({ at: '', level: 'info' as const, text })
const ios = (eventMessage: string, messageType = 'Default') =>
  JSON.stringify({
    eventMessage,
    messageType,
    timestamp: '2026-12-25 00:00:29.527371+0900',
    processImagePath: '/x/Containers/Bundle/Application/1/App.app/App',
  })

function rig(opts: { logcat?: () => Promise<OrcaLogEntry[]>; mac?: boolean } = {}) {
  const streams: { args: [string, boolean]; on: Parameters<StreamIosLog>[2]; stopped: boolean }[] = []
  const logs = new LogService({
    logcat: opts.logcat ?? (async () => []),
    mac: opts.mac ?? true,
    iosStream: (udid, system, on) => {
      const s = { args: [udid, system] as [string, boolean], on, stopped: false }
      streams.push(s)
      return () => void (s.stopped = true)
    },
  })
  const texts = async (source: LogSource) => (await logs.read({ source })).lines.map((l) => l.text)
  return { logs, streams, texts }
}
const phone: LogSource = { kind: 'device', deviceId: `ios:${UDID}` }
afterEach(() => vi.useRealTimers())

test('마지막으로 받은 줄 뒤만 주고, 다른 기록을 물으면 처음부터 준다', () => {
  const b = new LogBuffer()
  for (const t of ['a', 'b']) b.push(entry(t))
  const first = b.read()
  b.push(entry('c'))
  expect(b.read(first.log, 2).lines.map((l) => l.text)).toEqual(['c'])
  expect(b.read('다른 기록', 2).lines).toHaveLength(3)
})

test('오래된 줄과 아주 긴 줄은 버린다', () => {
  const b = new LogBuffer()
  for (let i = 0; i < 3000; i++) b.push(entry(String(i)))
  b.push(entry('x'.repeat(10_000)))
  const { lines } = b.read()
  expect(lines).toHaveLength(1000)
  expect(lines.at(-1)!.seq).toBe(3001)
  expect(lines.at(-1)!.text).toHaveLength(4001)
})

test('iOS 로그의 형식을 읽고 안내 줄은 건너뛴다', () => {
  expect(parseIosLine(ios('실패', 'Fault'))).toEqual({ at: '00:00:29.527', level: 'error', from: 'App', text: '실패' })
  for (const l of ['Filtering the log data using "…"', '{깨진 줄', '{"finished":1}'])
    expect(parseIosLine(l)).toBeUndefined()
})

test('iOS는 보는 동안만 읽고, 보는 화면이 없으면 끝낸다', async () => {
  vi.useFakeTimers()
  const { streams, texts } = rig()
  expect(await texts(phone)).toEqual([])
  streams[0]!.on.line(ios('안녕'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await texts(phone)).toEqual(['안녕'])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(streams).toMatchObject([{ args: [UDID, false], stopped: false }])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(streams[0]!.stopped).toBe(true)
  await texts(phone)
  expect(streams).toHaveLength(2)
})

test('읽기가 끝나면 까닭을 알리고, 다음에 다시 시작한다', async () => {
  const { logs, streams, texts } = rig()
  await texts(phone)
  streams[0]!.on.end('Unable to lookup in current state: Shutdown')
  await expect(texts(phone)).rejects.toThrow('Shutdown')
  expect(await texts(phone)).toEqual([])
  expect(streams).toHaveLength(2)
  logs.close()
  expect(streams[1]!.stopped).toBe(true)
})

test('맥이 아니거나 UDID가 아니면 명령을 실행하지 않는다', async () => {
  const win = rig({ mac: false })
  await expect(win.texts(phone)).rejects.toThrow('맥에서만')
  const mac = rig()
  await expect(mac.texts({ kind: 'device', deviceId: 'ios:booted; rm' })).rejects.toThrow('id')
  expect([...win.streams, ...mac.streams]).toEqual([])
})

test('Android는 다시 읽은 꼬리에서 새 줄만 더한다', async () => {
  const all = [1, 2, 2, 3].map((n) => ({ timestamp: '12-25 01:02:03.004', level: 'W', tag: 'T', message: `m${n}` }))
  let from = 0
  let to = 3
  const { texts, logs } = rig({ logcat: async () => all.slice(from, to) })
  const source: LogSource = { kind: 'device', deviceId: 'android:avd' }
  expect(await texts(source)).toEqual(['m1', 'm2', 'm2'])
  ;[from, to] = [1, 4]
  expect(await texts(source)).toEqual(['m1', 'm2', 'm2', 'm3'])
  expect((await logs.read({ source })).lines[0]).toMatchObject({ at: '01:02:03.004', level: 'warn', from: 'T' })
  expect(newTail(['a'], ['b'])).toBe(0)
})

test('닫힌 브라우저 탭의 콘솔은 버린다', async () => {
  const { logs, texts } = rig()
  logs.page('me-p1', { level: 'warn', text: '경고' })
  const source: LogSource = { kind: 'page', pageId: 'me-p1' }
  expect(await texts(source)).toEqual(['경고'])
  logs.keepPages(['me-p2'])
  expect(await texts(source)).toEqual([])
})

test('잘못된 물음과 읽지 못한 까닭을 알린다', async () => {
  const { logs, streams } = rig({ mac: false })
  const app = new Hono()
  mountLogRoutes(app, logs)
  const read = (body: unknown) => app.request('/api/v1/logs/read', { method: 'POST', body: JSON.stringify(body) })
  logs.own('연결 실패')
  expect(await (await read({ source: { kind: 'app' } })).json()).toMatchObject({
    lines: [{ seq: 1, text: '연결 실패' }],
  })
  expect((await read({ source: { kind: 'file', path: '/etc/passwd' } })).status).toBe(400)
  expect((await read({ source: { kind: 'device', deviceId: 'web:1' } })).status).toBe(400)
  expect((await read({ source: phone })).status).toBe(409)
  expect(streams).toEqual([])
})

test('등록한 폰은 외부 포트에서 앱 로그를 읽고, 내 브라우저 탭의 로그는 읽지 못한다', async () => {
  const t = await start('ok')
  const { port } = await t.enable()
  const read = (source: LogSource, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${port}/api/v1/logs/read`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ source }),
    })
  expect((await read({ kind: 'app' })).status).toBe(401)
  const { cookie } = await pair(t, `http://127.0.0.1:${port}`)
  const got = await read({ kind: 'app' }, { cookie })
  expect(got.status).toBe(200)
  expect(await got.json()).toMatchObject({ lines: expect.any(Array) })
  expect((await read({ kind: 'page', pageId: 'p1' }, { cookie })).status).toBe(400)
})
