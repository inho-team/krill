import { randomInt } from 'node:crypto'
import { createServer, type Server, type Socket } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { openTunnel, TunnelOpenError, type OrcaConnection, type OrcaTunnel } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// 에코 서버는 이 시험 프로세스가 연다. 호스트가 같은 기기(macbook)일 때만 터널로 닿는다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
const sameMachine = hostName === 'macbook'
if (!sameMachine)
  console.log(
    `터널 적합성 시험을 건너뛴다: ${hostName}는 이 기기가 아니라 에코 서버에 닿을 수 없다(macbook에서만 실행).`,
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

test.skipIf(!sameMachine)('에코 서버와 1MB를 왕복한다', async () => {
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

test.skipIf(!sameMachine)('orca 런타임 포트는 destination_blocked로 거절된다', async () => {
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
