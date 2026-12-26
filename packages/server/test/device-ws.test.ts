import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError } from '@pitter/orca-client'
import type { DeviceListResponse, DeviceStatus, RemoteStatus } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import { DeviceService } from '../src/devices/devices.js'
import { startPitterServer } from '../src/index.js'
import { deviceFakes, until } from './device-fakes.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function start() {
  const f = deviceFakes()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.adbDevices = [{ serial: 'emulator-5554', state: 'device' }]
  f.state.avdNames = { 'emulator-5554': 'Pixel_9' }
  const server = await startPitterServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-devws-')),
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    orca: fakeOrca(f.deps).deps,
    log: () => {},
    tailscale: async (args) => (args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
  })
  close = server.close
  const local = (path: string, init: RequestInit = {}) =>
    fetch(`${server.url}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers },
    })
  const host = (await (
    await local('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mini', pairingCode: 'orca://x' }) })
  ).json()) as { id: string }
  return { f, server, local, hostId: host.id }
}

type Conn = { ws: WebSocket; status: 'open'; got: (DeviceStatus | Buffer)[] } | { status: number }

function connect(url: string, headers: Record<string, string>) {
  return new Promise<Conn>((resolve) => {
    const ws = new WebSocket(url, { headers })
    const got: (DeviceStatus | Buffer)[] = []
    ws.on('message', (m, binary) => got.push(binary ? (m as Buffer) : (JSON.parse(String(m)) as DeviceStatus)))
    ws.once('open', () => resolve({ ws, status: 'open', got }))
    ws.once('unexpected-response', (_q, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}

const closeCode = (ws: WebSocket) => new Promise<number>((r) => ws.once('close', (code) => r(code)))
const enc = encodeURIComponent

test('rest lists, opens and shuts down devices', async () => {
  const t = await start()
  const list = (await (await t.local(`/api/v1/hosts/${t.hostId}/devices`)).json()) as DeviceListResponse
  expect(list.devices.map((d) => [d.id, d.state])).toEqual([['android:Pixel_9', 'booted']])
  const r = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/open`, {
    method: 'POST',
    body: JSON.stringify({ phone: true }),
  })
  expect(r.status).toBe(200)
  expect(((await r.json()) as { session: string }).session).toMatch(/./)
  await until(() => t.f.scrcpys[0], 'scrcpy')
  expect(t.f.scrcpys[0]!.opts.maxSize).toBe(1024)
  const off = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('ios:U1')}/shutdown`, { method: 'POST' })
  expect(off.status).toBe(204)
  expect(t.f.callsOf('shutdown')).toEqual([['U1']])
  // When no running emulator is found (orca refuses too), says so instead of pretending it was turned off.
  t.f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_device_not_found', 'not running')
  const missing = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Gone_AVD')}/shutdown`, {
    method: 'POST',
  })
  expect(missing.status).toBe(404)
  expect(await missing.json()).toEqual({ code: 'not_found', message: 'Could not find the running emulator' })
  const bad = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('nope')}/open`, { method: 'POST' })
  expect(bad.status).toBe(400)
  expect((await t.local(`/api/v1/hosts/missing/devices`)).status).toBe(404)
})

test('requires auth like api ws', async () => {
  const t = await start()
  const base = `${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=x`
  expect(await connect(base, { origin: t.server.url })).toEqual({ status: 401 })
  expect(await connect(`${base}&token=${TOKEN}`, { origin: 'https://evil.example' })).toEqual({ status: 403 })
})

test('unknown session closes with 4404', async () => {
  const t = await start()
  const c = await connect(`${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=nope&token=${TOKEN}`, {
    origin: t.server.url,
  })
  if (c.status !== 'open') throw new Error(`did not open ${c.status}`)
  expect(await closeCode(c.ws)).toBe(4404)
})

test('invalid input is ignored with error status', async () => {
  const t = await start()
  const r = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/open`, { method: 'POST' })
  const { session } = (await r.json()) as { session: string }
  const c = await connect(`${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=${session}&token=${TOKEN}`, {
    origin: t.server.url,
  })
  if (c.status !== 'open') throw new Error('did not open')
  await until(() => c.got.some((m) => !Buffer.isBuffer(m) && m.state === 'live'), 'live')
  // A session opened by the desktop is 1600.
  expect(t.f.scrcpys[0]!.opts.maxSize).toBe(1600)
  c.ws.send('{"type":"nope"}')
  c.ws.send('not json')
  const bad = await until(() => {
    const b = c.got.filter((m): m is DeviceStatus => !Buffer.isBuffer(m) && m.code === 'bad_input')
    return b.length >= 2 && b
  }, 'bad_input twice')
  expect(bad[0]).toMatchObject({ type: 'status', state: 'live', code: 'bad_input' })
  // The text for a failed input does not carry adb's own words (the serial).
  t.f.state.shellError = new Error('adb: device emulator-5554 offline')
  c.ws.send(JSON.stringify({ type: 'rotate' }))
  const failed = await until(
    () => c.got.find((m): m is DeviceStatus => !Buffer.isBuffer(m) && m.code === 'input_failed'),
    'input_failed',
  )
  expect(failed.state).toBe('live')
  expect(JSON.stringify(c.got.filter((m) => !Buffer.isBuffer(m)))).not.toContain('emulator-5554')
  c.ws.send(JSON.stringify({ type: 'button', name: 'back' }))
  await until(() => t.f.scrcpys[0]!.keys.length > 0, 'key input')
  expect(t.f.scrcpys[0]!.keys).toEqual([4])
  t.f.scrcpys[0]!.packet({ kind: 'config', ptsMs: 0, data: new Uint8Array([1, 2]) })
  await until(() => c.got.some((m) => Buffer.isBuffer(m)), 'binary frame')
  expect((c.got.find((m) => Buffer.isBuffer(m)) as Buffer)[0]).toBe(2)
  c.ws.close()
})

test('revoked phone device-ws closes', async () => {
  const t = await start()
  const { port } = (await (
    await t.local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
  ).json()) as RemoteStatus
  const ext = `http://127.0.0.1:${port}`
  const { code } = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as { code: string }
  const pr = await fetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'iPhone' }),
  })
  const cookie = (pr.headers.get('set-cookie') ?? '').split(';')[0]!
  // A session opened by a phone gets the phone size (1024) even without phone in the body.
  const r = await fetch(`${ext}/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/open`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: '{}',
  })
  const { session } = (await r.json()) as { session: string }
  await until(() => t.f.scrcpys[0], 'scrcpy')
  expect(t.f.scrcpys[0]!.opts.maxSize).toBe(1024)
  const c = await connect(`ws://127.0.0.1:${port}/api/v1/device-ws?session=${session}`, { origin: ext, cookie })
  if (c.status !== 'open') throw new Error(`did not open ${c.status}`)
  const closed = closeCode(c.ws)
  const [d] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })
  expect(await closed).toBe(4401)
})

test('the mark for being able to receive H.264 comes in the address', async () => {
  const t = await start()
  const attach = vi.spyOn(DeviceService.prototype, 'attachViewer')
  try {
    const base = `${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=nope&token=${TOKEN}`
    for (const url of [base, `${base}&h264=1`]) {
      const c = await connect(url, { origin: t.server.url })
      if (c.status !== 'open') throw new Error(`did not open ${c.status}`)
      await closeCode(c.ws)
    }
    expect(attach.mock.calls.map(([, v]) => v.h264)).toEqual([false, true])
  } finally {
    attach.mockRestore()
  }
})
