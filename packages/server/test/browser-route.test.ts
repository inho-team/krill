import { TunnelOpenError } from '@pitter/orca-client'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { BrowserRoutes, ROUTE_HEADER, type RouteProxy } from '../src/browser/browser-route.js'

// Gives a socket of this computer instead of a tunnel. All the proxy sees is a Duplex.
let site: Server
let port: number
let dials: string[]
let opened: number
let closed: boolean
let down: boolean
let routes: BrowserRoutes
let proxy: RouteProxy
const seen: IncomingMessage[] = []
const sockets = new Set<Socket>()

beforeEach(async () => {
  dials = []
  opened = 0
  closed = false
  down = false
  seen.length = 0
  site = createServer((req, res) => {
    seen.push(req)
    if (req.url === '/bye') return void req.socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok')
    const body: Buffer[] = []
    req.on('data', (c: Buffer) => body.push(c))
    req.on('end', () => {
      res.setHeader('set-cookie', ['a=1', 'b=2'])
      res.setHeader(ROUTE_HEADER, 'refused')
      res.setHeader('content-type', 'text/plain; charset=utf-8')
      res.end(`${req.method} ${req.url} ${Buffer.concat(body)}`)
    })
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  port = (site.address() as AddressInfo).port
  routes = new BrowserRoutes({
    remote: () => true,
    idleMs: 50,
    open: async () => {
      if (down) throw new Error('unreachable')
      opened++
      closed = false
      return {
        get closed() {
          return closed
        },
        close: () => void (closed = true),
        open: (p, host) =>
          new Promise<Duplex>((resolve, reject) => {
            dials.push(`${host}:${p}`)
            const s = connect(p, '127.0.0.1')
            sockets.add(s)
            s.once('connect', () => resolve(s))
            s.once('error', () => reject(new TunnelOpenError('destination_error', 'none')))
          }),
      }
    },
  })
  proxy = await routes.at('h2')
})
afterEach(async () => {
  await routes.close()
  for (const s of sockets) s.destroy()
  sockets.clear()
  site.closeAllConnections()
  site.close()
})

const auth = () => `Basic ${Buffer.from(`${proxy.user}:${proxy.password}`).toString('base64')}`
function ask(url: string, o: { method?: string; body?: string; auth?: string | undefined } = { auth: auth() }) {
  return new Promise<{ status: number; headers: IncomingMessage['headers']; text: string }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: proxy.port,
        path: url,
        method: o.method ?? 'GET',
        headers: { host: URL.parse(url)?.host ?? 'x', ...(o.auth ? { 'proxy-authorization': o.auth } : {}) },
      },
      (r) => {
        let text = ''
        r.on('data', (c) => (text += c))
        r.on('end', () => resolve({ status: r.statusCode!, headers: r.headers, text }))
      },
    )
    req.on('error', reject)
    req.end(o.body)
  })
}

test('a request without the password does not go to the device', async () => {
  for (const wrong of [undefined, 'Basic cGl0dGVyOng='])
    expect((await ask(`http://localhost:${port}/`, { auth: wrong })).status).toBe(407)
  expect(opened).toBe(0)
})

test('passes the request and the answer through unchanged, without the password or the headers of this hop', async () => {
  const got = await ask(`http://app.localhost:${port}/a?q=1`, { method: 'POST', body: 'café', auth: auth() })
  expect(got).toMatchObject({ status: 200, text: 'POST /a?q=1 café' })
  expect(got.headers['set-cookie']).toEqual(['a=1', 'b=2'])
  // The server on the device cannot imitate a failure of the proxy.
  expect(got.headers[ROUTE_HEADER]).toBeUndefined()
  expect(seen[0]!.headers['proxy-authorization']).toBeUndefined()
  expect(seen[0]!.headers.host).toBe(`app.localhost:${port}`)
  // The device does not accept the name app.localhost.
  expect(dials).toEqual([`localhost:${port}`])
})

test('reuses a live connection, and sends over a new one when an idle connection has dropped', async () => {
  await ask(`http://127.0.0.1:${port}/1`)
  await ask(`http://127.0.0.1:${port}/2`)
  expect(dials).toHaveLength(1)
  site.closeIdleConnections()
  expect((await ask(`http://127.0.0.1:${port}/3`)).status).toBe(200)
  expect(dials).toHaveLength(2)
})

test('tells a port with no listener apart from an unreachable device', async () => {
  const gone = createServer()
  await new Promise<void>((r) => gone.listen(0, '127.0.0.1', r))
  const free = (gone.address() as AddressInfo).port
  await new Promise((r) => gone.close(r))
  const refused = await ask(`http://localhost:${free}/`)
  expect([refused.status, refused.headers[ROUTE_HEADER]]).toEqual([502, 'refused'])
  expect(proxy.failed()).toBe('refused')
  closed = true
  down = true
  expect((await ask(`http://localhost:${port}/`)).headers[ROUTE_HEADER]).toBe('unreachable')
  // When the device comes back, the next request connects again.
  down = false
  expect((await ask(`http://localhost:${port}/`)).status).toBe(200)
  expect(proxy.failed()).toBeUndefined()
})

const tunnel = (credentials: string) =>
  new Promise<{ status: number; socket: Socket }>((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port: proxy.port,
      method: 'CONNECT',
      path: `localhost:${port}`,
      headers: { 'proxy-authorization': credentials },
    })
    req.on('connect', (r, socket) => resolve({ status: r.statusCode!, socket: socket as Socket }))
    req.on('error', reject)
    req.end()
  })

test('CONNECT passes the bytes through, and the connection to the device is not closed while it is open', async () => {
  expect((await tunnel('Basic x')).status).toBe(407)
  const { status, socket } = await tunnel(auth())
  expect(status).toBe(200)
  await new Promise((r) => setTimeout(r, 120))
  expect(closed).toBe(false)
  const text = await new Promise<string>((r) => {
    socket.once('data', (c) => r(String(c)))
    socket.write('GET /ws HTTP/1.1\r\nHost: x\r\n\r\n')
  })
  expect(text).toMatch(/^HTTP\/1.1 200/)
  socket.destroy()
  await expect.poll(() => closed).toBe(true)
})

test('closes the connection to the device when idle and connects again on the next request', async () => {
  await ask(`http://localhost:${port}/`)
  await expect.poll(() => closed).toBe(true)
  expect((await ask(`http://localhost:${port}/`)).status).toBe(200)
  expect(opened).toBe(2)
})

test('answers by itself the request that checks whether it goes through this proxy', async () => {
  expect((await ask(`http://127.0.0.1:${proxy.port}/`)).status).toBe(204)
  expect((await ask('/x')).status).toBe(400)
  expect(opened).toBe(0)
})

test.for(['still connecting to the device', 'refused by the device', 'with a wrong password'])(
  'closes even with a CONNECT left over: %s',
  async (when) => {
    const asked = Promise.withResolvers<void>()
    const slow = new BrowserRoutes({
      remote: () => true,
      open: () => {
        asked.resolve()
        return when === 'still connecting to the device'
          ? new Promise(() => {})
          : Promise.reject(new Error('unreachable'))
      },
    })
    const p = await slow.at('h2')
    const key = when === 'with a wrong password' ? 'wrong' : p.password
    // A client that does not close its side even after getting the answer.
    const c = connect({ host: '127.0.0.1', port: p.port, allowHalfOpen: true })
    sockets.add(c)
    c.on('error', () => {})
    const answered = new Promise((r) => c.once('data', r))
    c.write(
      `CONNECT localhost:1 HTTP/1.1\r\nHost: localhost:1\r\nProxy-Authorization: Basic ${Buffer.from(`${p.user}:${key}`).toString('base64')}\r\n\r\n`,
    )
    await (when === 'still connecting to the device' ? asked.promise : answered)
    expect(
      await Promise.race([slow.close().then(() => 'closed'), new Promise((r) => setTimeout(r, 2000, 'stuck'))]),
    ).toBe('closed')
  },
)
