import { TunnelOpenError } from '@pitter/orca-client'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { BrowserRoutes, ROUTE_HEADER, type RouteProxy } from '../src/browser/browser-route.js'

// 터널 대신 이 컴퓨터의 소켓을 준다. 프록시가 보는 것은 Duplex뿐이다.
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
      if (down) throw new Error('닿지 않는다')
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
            s.once('error', () => reject(new TunnelOpenError('destination_error', '없다')))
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

test('비밀번호를 모르는 요청은 기기로 가지 않는다', async () => {
  for (const wrong of [undefined, 'Basic cGl0dGVyOng='])
    expect((await ask(`http://localhost:${port}/`, { auth: wrong })).status).toBe(407)
  expect(opened).toBe(0)
})

test('요청과 답을 그대로 넘기고, 비밀번호와 이 구간의 머리말은 넘기지 않는다', async () => {
  const got = await ask(`http://app.localhost:${port}/a?q=1`, { method: 'POST', body: '몸', auth: auth() })
  expect(got).toMatchObject({ status: 200, text: 'POST /a?q=1 몸' })
  expect(got.headers['set-cookie']).toEqual(['a=1', 'b=2'])
  // 기기의 서버가 프록시의 실패를 흉내 내지 못한다.
  expect(got.headers[ROUTE_HEADER]).toBeUndefined()
  expect(seen[0]!.headers['proxy-authorization']).toBeUndefined()
  expect(seen[0]!.headers.host).toBe(`app.localhost:${port}`)
  // 기기는 app.localhost라는 이름을 받지 않는다.
  expect(dials).toEqual([`localhost:${port}`])
})

test('이어진 연결을 다시 쓰고, 쉬던 연결이 끊겼으면 새로 이어 보낸다', async () => {
  await ask(`http://127.0.0.1:${port}/1`)
  await ask(`http://127.0.0.1:${port}/2`)
  expect(dials).toHaveLength(1)
  site.closeIdleConnections()
  expect((await ask(`http://127.0.0.1:${port}/3`)).status).toBe(200)
  expect(dials).toHaveLength(2)
})

test('듣는 것이 없는 포트와 닿지 않는 기기를 가려 알린다', async () => {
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
  // 기기가 돌아오면 다음 요청이 다시 잇는다.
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

test('CONNECT는 바이트를 그대로 잇고, 이어진 동안은 기기와의 연결을 닫지 않는다', async () => {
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

test('쉬면 기기와의 연결을 닫고, 다음 요청 때 다시 잇는다', async () => {
  await ask(`http://localhost:${port}/`)
  await expect.poll(() => closed).toBe(true)
  expect((await ask(`http://localhost:${port}/`)).status).toBe(200)
  expect(opened).toBe(2)
})

test('자신을 거치는지 확인하는 요청에는 스스로 답한다', async () => {
  expect((await ask(`http://127.0.0.1:${proxy.port}/`)).status).toBe(204)
  expect((await ask('/x')).status).toBe(400)
  expect(opened).toBe(0)
})

test.for(['기기에 잇는 중인', '기기가 받지 않은', '비밀번호가 틀린'])(
  '%s CONNECT가 남아 있어도 닫힌다',
  async (when) => {
    const asked = Promise.withResolvers<void>()
    const slow = new BrowserRoutes({
      remote: () => true,
      open: () => {
        asked.resolve()
        return when === '기기에 잇는 중인' ? new Promise(() => {}) : Promise.reject(new Error('닿지 않는다'))
      },
    })
    const p = await slow.at('h2')
    const key = when === '비밀번호가 틀린' ? '틀림' : p.password
    // 답을 받고도 제 쪽을 닫지 않는 클라이언트.
    const c = connect({ host: '127.0.0.1', port: p.port, allowHalfOpen: true })
    sockets.add(c)
    c.on('error', () => {})
    const answered = new Promise((r) => c.once('data', r))
    c.write(
      `CONNECT localhost:1 HTTP/1.1\r\nHost: localhost:1\r\nProxy-Authorization: Basic ${Buffer.from(`${p.user}:${key}`).toString('base64')}\r\n\r\n`,
    )
    await (when === '기기에 잇는 중인' ? asked.promise : answered)
    expect(await Promise.race([slow.close().then(() => '닫힘'), new Promise((r) => setTimeout(r, 2000, '멈춤'))])).toBe(
      '닫힘',
    )
  },
)
