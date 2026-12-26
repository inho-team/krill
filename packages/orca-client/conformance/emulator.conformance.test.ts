import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import WebSocket from 'ws'
import {
  OrcaRpcError,
  openTunnel,
  orcaEmulator,
  serveSimVideoPath,
  serveSimVideoReader,
  type OrcaConnection,
  type OrcaTunnel,
  type ServeSimVideoPacket,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// A test simulator is used only on the device where this process can create one itself with simctl (macbook).
// Remote devices cannot be reached with simctl, so they are tested only if a device with the krill-conf-sim- prefix already exists.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const local = hostName === 'macbook'
const PREFIX = 'krill-conf-sim-'

let conn: OrcaConnection
let tunnel: OrcaTunnel | undefined
let udid: string | undefined
let simName: string | undefined
let skipReason: string | undefined

const simctl = (...args: string[]) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  const avail = await orcaEmulator.availability(conn)
  if (!avail.iosReady) {
    skipReason = `${hostName}: iOS simulators cannot be used (${avail.platform}, ${avail.message})`
    return
  }
  if (local) {
    const list = JSON.parse(simctl('list', '-j', 'devicetypes', 'runtimes')) as {
      devicetypes: { name: string; identifier: string }[]
      runtimes: { identifier: string; isAvailable: boolean; version: string }[]
    }
    const type =
      list.devicetypes.find((t) => t.name === 'iPhone 17 Pro') ??
      list.devicetypes.find((t) => t.name.startsWith('iPhone'))
    const runtime = list.runtimes
      .filter((r) => r.isAvailable && r.identifier.includes('.iOS-'))
      .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0]
    if (!type || !runtime) {
      skipReason = 'There is no iPhone device type or iOS runtime'
      return
    }
    simName = `${PREFIX}${randomBytes(4).toString('hex')}`
    udid = simctl('create', simName, type.identifier, runtime.identifier).trim()
  } else {
    const found = (await orcaEmulator.listDevices(conn)).find((d) => d.backend === 'ios' && d.name.startsWith(PREFIX))
    if (!found) {
      skipReason = `${hostName}: skipped because there is no device with the ${PREFIX} prefix (cannot be created with simctl on a remote device)`
      return
    }
    udid = found.id
    simName = found.name
  }
  tunnel = await openTunnel(conn)
}, 120_000)

afterAll(async () => {
  tunnel?.close()
  if (!udid || !simName) return
  // Prints the target before deleting, and deletes only if the prefix matches (the udid is masked).
  console.log(`To clean up: ${PREFIX}* test devices`)
  try {
    await orcaEmulator.shutdown(conn, udid)
  } catch (e) {
    // The original orca text may contain a device id, so only the kind is logged.
    const kind = e instanceof OrcaRpcError ? `OrcaRpcError/${e.code}` : e instanceof Error ? e.name : typeof e
    console.log(`shutdown skipped: ${kind}`)
  }
  if (local && simName.startsWith(PREFIX)) {
    try {
      simctl('shutdown', udid)
    } catch {
      // Already off.
    }
    simctl('delete', udid)
  }
}, 60_000)

test('availability and listDevices show the test device', async (ctx) => {
  if (skipReason) {
    console.log(`Skipped: ${skipReason}`)
    return ctx.skip()
  }
  const devices = await orcaEmulator.listDevices(conn)
  expect(devices.some((d) => d.id === udid)).toBe(true)
})

test('after attaching, receives at least 3 JPEGs through the tunnel and sends a swipe', async (ctx) => {
  if (skipReason) return ctx.skip()
  const a = await orcaEmulator.attach(conn, { device: udid!, backend: 'ios' })
  expect(a.codec).toBe('mjpeg')
  expect(a.streamPort).toBeGreaterThan(0)
  expect(a.inputPath).toBeTruthy()

  // MJPEG: writes an HTTP GET directly to the tunnel stream and counts JPEGs (FFD8…FFD9).
  const stream = await tunnel!.open(a.streamPort!)
  stream.write(`GET ${a.streamPath} HTTP/1.1\r\nHost: 127.0.0.1:${a.streamPort}\r\nConnection: keep-alive\r\n\r\n`)
  let buf = Buffer.alloc(0)
  let frames = 0
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Received only ${frames} JPEGs`)), 60_000)
    stream.on('data', (c: Buffer) => {
      buf = Buffer.concat([buf, c])
      for (;;) {
        const s = buf.indexOf(Buffer.from([0xff, 0xd8]))
        if (s < 0) break
        const e = buf.indexOf(Buffer.from([0xff, 0xd9]), s + 2)
        if (e < 0) break
        frames++
        buf = buf.subarray(e + 2)
      }
      if (frames >= 3) {
        clearTimeout(timer)
        resolve()
      }
    })
    stream.once('error', reject)
  })
  stream.destroy()
  expect(frames).toBeGreaterThanOrEqual(3)

  // Input WS: 0x03 + JSON touch frame. Opens a WebSocket over the tunnel stream.
  const input = await tunnel!.open(a.streamPort!)
  const ws = new WebSocket(`ws://127.0.0.1:${a.streamPort}${a.inputPath}`, { createConnection: () => input as never })
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
  const touch = (type: 'begin' | 'move' | 'end', x: number, y: number) =>
    ws.send(Buffer.concat([Buffer.from([0x03]), Buffer.from(JSON.stringify({ type, x, y }))]))
  touch('begin', 0.8, 0.5)
  for (let i = 1; i <= 5; i++) touch('move', 0.8 - i * 0.12, 0.5)
  touch('end', 0.2, 0.5)
  await new Promise((r) => setTimeout(r, 300))
  expect(ws.readyState).toBe(WebSocket.OPEN)
  ws.close()
}, 120_000)

test('H.264 video starts with the configuration and a keyframe on every new attach, and it can be asked whether input is blocked', async (ctx) => {
  if (skipReason) return ctx.skip()
  const a = await orcaEmulator.attach(conn, { device: udid!, backend: 'ios' })
  for (let i = 0; i < 2; i++) {
    const sock = await tunnel!.open(a.streamPort!)
    const got: ServeSimVideoPacket[] = []
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error(`Received only ${got.length} chunks`)), 30_000)
      const read = serveSimVideoReader((p) => {
        got.push(p)
        if (got.length < 4) return
        clearTimeout(timer)
        ok()
      })
      request(
        {
          host: '127.0.0.1',
          port: a.streamPort!,
          path: serveSimVideoPath(a.streamPath!)!,
          createConnection: () => sock as never,
        },
        (res) => res.on('data', (c: Buffer) => read(c)),
      )
        .on('error', fail)
        .end()
    })
    sock.destroy()
    expect(got.slice(0, 3).map((p) => p.kind)).toEqual(['config', 'key', 'delta'])
    expect(got[0]!.size!.height).toBeGreaterThan(got[0]!.size!.width)
  }
  // Device Hub is not attached to a device that was just created.
  expect(await orcaEmulator.inputBlocked(conn, udid!)).toBe(false)
}, 120_000)

test('pastes Korean even when attached without a worktree, and reports the rotation over the input connection', async (ctx) => {
  if (skipReason) return ctx.skip()
  if (!local) return ctx.skip()
  // A text field covering the screen. Sends what was typed back to the test.
  let value = ''
  const page = createServer((req, res) => {
    if (req.method === 'POST') {
      let body = ''
      req.on('data', (c: Buffer) => (body += c.toString('utf8')))
      req.on('end', () => {
        value = body
        res.end()
      })
      return
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<meta name=viewport content="width=device-width"><textarea style="position:fixed;inset:0;width:100%;height:100%;font-size:32px"
      oninput="fetch('/',{method:'POST',body:this.value})" onfocus="fetch('/',{method:'POST',body:'focus'})"></textarea>`)
  })
  await new Promise<void>((r) => page.listen(0, '127.0.0.1', () => r()))
  const until = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 200))
    if (!ok()) throw new Error(`${what}: ${JSON.stringify(value)}`)
  }
  const a = await orcaEmulator.attach(conn, { device: udid!, backend: 'ios' })
  const input = await tunnel!.open(a.streamPort!)
  const ws = new WebSocket(`ws://127.0.0.1:${a.streamPort}${a.inputPath}`, { createConnection: () => input as never })
  const seen: unknown[] = []
  ws.on('message', (m: Buffer) => {
    if (m[0] === 0x82) seen.push((JSON.parse(m.subarray(1).toString('utf8')) as { orientation?: unknown }).orientation)
  })
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
  try {
    // A simulator that was just started refuses until it is ready to open apps.
    simctl('bootstatus', udid!)
    const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/`
    for (let i = 0; ; i++) {
      try {
        simctl('openurl', udid!, url)
        break
      } catch (e) {
        if (i === 4) throw e
      }
    }
    const tap = () => {
      for (const type of ['begin', 'end'])
        ws.send(Buffer.concat([Buffer.from([0x03]), Buffer.from(JSON.stringify({ type, x: 0.5, y: 0.4 }))]))
    }
    for (let i = 0; i < 40 && value !== 'focus'; i++) {
      tap()
      await new Promise((r) => setTimeout(r, 1500))
    }
    await until(() => value === 'focus', 'Could not tap the text field')
    await orcaEmulator.paste(conn, udid!, `안녕 "it's" 😀`)
    await until(() => value === `안녕 "it's" 😀`, 'pasted text')
    await orcaEmulator.paste(conn, udid!, '\n둘째 줄')
    await until(() => value === `안녕 "it's" 😀\n둘째 줄`, 'line break')
    // In a session not attached to a worktree, emulator.type refuses Korean. Once it stops refusing, paste is not needed.
    await expect(orcaEmulator.type(conn, udid!, '가')).rejects.toMatchObject({ code: 'emulator_no_active' })
    await orcaEmulator.rotate(conn, udid!, 'landscape_left')
    await until(() => seen.at(-1) === 'landscape_left', 'orientation')
    console.log(`Reported orientations: ${seen.join(', ')}`)
    await orcaEmulator.rotate(conn, udid!, 'portrait')
  } finally {
    ws.close()
    page.close()
  }
}, 480_000)
