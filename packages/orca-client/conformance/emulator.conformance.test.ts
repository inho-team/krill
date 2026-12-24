import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import WebSocket from 'ws'
import { OrcaRpcError, openTunnel, orcaEmulator, type OrcaConnection, type OrcaTunnel } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// 시험용 시뮬레이터는 이 프로세스가 simctl로 직접 만들 수 있는 기기(macbook)에서만 쓴다.
// 원격 기기(macmini 등)는 simctl을 쓸 수 없어 krill-conf-sim- 접두어 기기가 이미 있을 때만 시험한다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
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
    skipReason = `${hostName}: iOS 시뮬레이터를 쓸 수 없다(${avail.platform}, ${avail.message})`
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
      skipReason = 'iPhone 기기 유형 또는 iOS 런타임이 없다'
      return
    }
    simName = `${PREFIX}${randomBytes(4).toString('hex')}`
    udid = simctl('create', simName, type.identifier, runtime.identifier).trim()
  } else {
    const found = (await orcaEmulator.listDevices(conn)).find((d) => d.backend === 'ios' && d.name.startsWith(PREFIX))
    if (!found) {
      skipReason = `${hostName}: ${PREFIX} 접두어 기기가 없어 건너뛴다(원격은 simctl로 만들 수 없다)`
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
  // 지우기 전에 대상을 출력하고, 접두어가 맞을 때만 지운다(udid는 가린다).
  console.log(`정리 대상: ${PREFIX}* 시험 기기`)
  try {
    await orcaEmulator.shutdown(conn, udid)
  } catch (e) {
    // orca 원문에는 기기 id가 섞일 수 있어 종류만 남긴다.
    const kind = e instanceof OrcaRpcError ? `OrcaRpcError/${e.code}` : e instanceof Error ? e.name : typeof e
    console.log(`shutdown 건너뜀: ${kind}`)
  }
  if (local && simName.startsWith(PREFIX)) {
    try {
      simctl('shutdown', udid)
    } catch {
      // 이미 꺼져 있다.
    }
    simctl('delete', udid)
  }
}, 60_000)

test('availability와 listDevices가 시험 기기를 보여 준다', async (ctx) => {
  if (skipReason) {
    console.log(`건너뜀: ${skipReason}`)
    return ctx.skip()
  }
  const devices = await orcaEmulator.listDevices(conn)
  expect(devices.some((d) => d.id === udid)).toBe(true)
})

test('attach 후 터널로 JPEG 3장 이상 받고 스와이프를 보낸다', async (ctx) => {
  if (skipReason) return ctx.skip()
  const a = await orcaEmulator.attach(conn, { device: udid!, backend: 'ios' })
  expect(a.codec).toBe('mjpeg')
  expect(a.streamPort).toBeGreaterThan(0)
  expect(a.inputPath).toBeTruthy()

  // MJPEG: 터널 스트림에 HTTP GET을 직접 써서 JPEG(FFD8…FFD9)를 센다.
  const stream = await tunnel!.open(a.streamPort!)
  stream.write(`GET ${a.streamPath} HTTP/1.1\r\nHost: 127.0.0.1:${a.streamPort}\r\nConnection: keep-alive\r\n\r\n`)
  let buf = Buffer.alloc(0)
  let frames = 0
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`JPEG ${frames}장만 받았다`)), 60_000)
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

  // 입력 WS: 0x03 + JSON 터치 프레임. 터널 스트림 위에서 WebSocket을 연다.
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
