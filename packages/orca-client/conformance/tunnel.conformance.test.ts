import { randomInt } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { openTunnel, TunnelOpenError, type OrcaConnection, type OrcaTunnel } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// This test process opens the echo server. It is reachable through the tunnel only when the host is the same device (macbook).
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const sameMachine = hostName === 'macbook'
if (!sameMachine)
  console.log(
    `Skipping the tunnel conformance test: ${hostName} is not this device, so the echo server cannot be reached (runs only on macbook).`,
  )

let conn: OrcaConnection
let tunnel: OrcaTunnel | undefined
let server: Server | undefined
const sockets = new Set<Socket>()
let echoPort = 0

beforeAll(async () => {
  if (!sameMachine) return
  prepareDevHome()
  conn = loadDevHost(hostName)
  server = createServer((s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
    s.on('error', () => s.destroy())
    s.pipe(s)
  })
  echoPort = 40000 + randomInt(20000)
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject)
    server!.listen(echoPort, '127.0.0.1', resolve)
  })
  tunnel = await openTunnel(conn)
})

afterAll(() => {
  tunnel?.close()
  for (const s of sockets) s.destroy()
  server?.close()
})

test.skipIf(!sameMachine)('round-trips 1MB with the echo server', async () => {
  const stream = await tunnel!.open(echoPort)
  const payload = Buffer.alloc(1024 * 1024)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 7) & 0xff
  const chunks: Buffer[] = []
  let got = 0
  const done = new Promise<void>((resolve, reject) => {
    stream.on('data', (c: Buffer) => {
      chunks.push(c)
      got += c.length
      if (got >= payload.length) resolve()
    })
    stream.once('error', reject)
  })
  stream.write(payload)
  await done
  expect(Buffer.concat(chunks).equals(payload)).toBe(true)
  stream.destroy()
})

test('a port with no listener is refused with destination_error', async () => {
  prepareDevHome()
  const t = await openTunnel(loadDevHost(hostName))
  try {
    for (const host of ['localhost', '127.0.0.1']) {
      const err = await t.open(1, host).then(
        () => undefined,
        (e: unknown) => e,
      )
      expect((err as TunnelOpenError).code).toBe('destination_error')
    }
  } finally {
    t.close()
  }
})

test.skipIf(!sameMachine)('a server listening only on ::1 is reachable under the name localhost', async () => {
  const six = createServer((s) => s.end('six'))
  await new Promise<void>((resolve, reject) => {
    six.once('error', reject)
    six.listen(0, '::1', resolve)
  })
  try {
    const { port } = six.address() as { port: number }
    const text = await new Promise<string>((resolve, reject) => {
      tunnel!.open(port, 'localhost').then((s) => {
        s.once('data', (c: Buffer) => resolve(String(c)))
        s.once('error', reject)
      }, reject)
    })
    expect(text).toBe('six')
    const err = await tunnel!.open(port).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect((err as TunnelOpenError).code).toBe('destination_error')
  } finally {
    six.close()
  }
})

test.skipIf(!sameMachine)('the orca runtime port is refused with destination_blocked', async () => {
  const endpoint = String((conn as { endpoint?: unknown }).endpoint)
  const port = Number(new URL(endpoint).port)
  expect(port).toBeGreaterThan(0)
  const err = await tunnel!.open(port).then(
    (s) => (s.destroy(), null),
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(TunnelOpenError)
  expect((err as TunnelOpenError).code).toBe('destination_blocked')
})
