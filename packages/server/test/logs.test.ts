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

test('gives only what follows the last received line, and starts over when another log is asked for', () => {
  const b = new LogBuffer()
  for (const t of ['a', 'b']) b.push(entry(t))
  const first = b.read()
  b.push(entry('c'))
  expect(b.read(first.log, 2).lines.map((l) => l.text)).toEqual(['c'])
  expect(b.read('another log', 2).lines).toHaveLength(3)
})

test('drops old lines and very long lines', () => {
  const b = new LogBuffer()
  for (let i = 0; i < 3000; i++) b.push(entry(String(i)))
  b.push(entry('x'.repeat(10_000)))
  const { lines } = b.read()
  expect(lines).toHaveLength(1000)
  expect(lines.at(-1)!.seq).toBe(3001)
  expect(lines.at(-1)!.text).toHaveLength(4001)
})

test('reads the iOS log format and skips notice lines', () => {
  expect(parseIosLine(ios('failed', 'Fault'))).toEqual({
    at: '00:00:29.527',
    level: 'error',
    from: 'App',
    text: 'failed',
  })
  for (const l of ['Filtering the log data using "…"', '{broken line', '{"finished":1}'])
    expect(parseIosLine(l)).toBeUndefined()
})

test('reads iOS only while it is being watched, and ends when no screen watches', async () => {
  vi.useFakeTimers()
  const { streams, texts } = rig()
  expect(await texts(phone)).toEqual([])
  streams[0]!.on.line(ios('hello'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await texts(phone)).toEqual(['hello'])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(streams).toMatchObject([{ args: [UDID, false], stopped: false }])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(streams[0]!.stopped).toBe(true)
  await texts(phone)
  expect(streams).toHaveLength(2)
})

test('tells the reason when reading ends, and starts again next time', async () => {
  const { logs, streams, texts } = rig()
  await texts(phone)
  streams[0]!.on.end('Unable to lookup in current state: Shutdown')
  await expect(texts(phone)).rejects.toThrow('Shutdown')
  expect(await texts(phone)).toEqual([])
  expect(streams).toHaveLength(2)
  logs.close()
  expect(streams[1]!.stopped).toBe(true)
})

test('runs no command when it is not a Mac or not a UDID', async () => {
  const win = rig({ mac: false })
  await expect(win.texts(phone)).rejects.toThrow('only on a Mac')
  const mac = rig()
  await expect(mac.texts({ kind: 'device', deviceId: 'ios:booted; rm' })).rejects.toThrow('id')
  expect([...win.streams, ...mac.streams]).toEqual([])
})

test('on Android, adds only new lines from the tail that was read again', async () => {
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

test('drops the console of a closed browser tab', async () => {
  const { logs, texts } = rig()
  logs.page('me-p1', { level: 'warn', text: 'warning' })
  const source: LogSource = { kind: 'page', pageId: 'me-p1' }
  expect(await texts(source)).toEqual(['warning'])
  logs.keepPages(['me-p2'])
  expect(await texts(source)).toEqual([])
})

test('tells about a bad question and why something could not be read', async () => {
  const { logs, streams } = rig({ mac: false })
  const app = new Hono()
  mountLogRoutes(app, logs)
  const read = (body: unknown) => app.request('/api/v1/logs/read', { method: 'POST', body: JSON.stringify(body) })
  logs.own('connection failed')
  expect(await (await read({ source: { kind: 'app' } })).json()).toMatchObject({
    lines: [{ seq: 1, text: 'connection failed' }],
  })
  expect((await read({ source: { kind: 'file', path: '/etc/passwd' } })).status).toBe(400)
  expect((await read({ source: { kind: 'device', deviceId: 'web:1' } })).status).toBe(400)
  expect((await read({ source: phone })).status).toBe(409)
  expect(streams).toEqual([])
})

test('a registered phone reads the app log on the external port and cannot read the log of my browser tabs', async () => {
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
