import { randomBytes, timingSafeEqual } from 'node:crypto'
import { Agent, createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pipeline, type Duplex } from 'node:stream'
import { TunnelOpenError, type OrcaTunnel } from '@pitter/orca-client'

/** refused: 그 포트에서 듣는 것이 없다. blocked: 기기가 막은 포트. unreachable: 기기에 닿지 못했다. */
export type RouteFailure = 'refused' | 'blocked' | 'unreachable'
/** 페이지의 localhost 요청을 다른 기기로 보내는, 이 컴퓨터의 HTTP 프록시. */
export type RouteProxy = { port: number; user: string; password: string; failed(): RouteFailure | undefined }
/** 프록시가 스스로 낸 실패임을 알리는 머리말. 기기의 서버가 보낸 것은 지운다. */
export const ROUTE_HEADER = 'x-pitter-route'

const USER = 'pitter'
/** 이만큼 오가는 것이 없으면 기기와의 연결을 닫는다. 다음 요청 때 다시 잇는다. */
const IDLE_MS = 60_000
/** 이 구간에서만 뜻이 있어 넘기지 않는 머리말. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'proxy-authenticate',
  'transfer-encoding',
  ROUTE_HEADER,
])

type Tunnel = Pick<OrcaTunnel, 'open' | 'close' | 'closed'>

/**
 * 기기마다 프록시 하나. Chromium은 SOCKS에 인증을 붙이지 못해 orca는 접속한 프로세스의 주인을 확인하지만,
 * HTTP 프록시는 인증할 수 있어 무작위 비밀번호로 이 앱만 쓰게 한다.
 */
export class BrowserRoutes {
  private readonly routes = new Map<string, Promise<Route>>()

  constructor(
    private readonly opts: {
      /** 등록한 다른 기기인지. 이 컴퓨터와 모르는 곳은 거짓이다. */
      remote: (hostId: string) => boolean
      open: (hostId: string) => Promise<Tunnel>
      idleMs?: number
    },
  ) {}

  remote(hostId: string): boolean {
    return this.opts.remote(hostId)
  }

  at(hostId: string): Promise<RouteProxy> {
    let route = this.routes.get(hostId)
    if (!route) {
      route = new Route(() => this.opts.open(hostId), this.opts.idleMs ?? IDLE_MS).listen()
      this.routes.set(hostId, route)
      route.catch(() => this.routes.delete(hostId))
    }
    return route.then((r) => r.proxy)
  }

  async close(): Promise<void> {
    const all = [...this.routes.values()]
    this.routes.clear()
    await Promise.all(all.map((r) => r.then((x) => x.close()).catch(() => {})))
  }
}

class Route {
  private readonly server: Server
  private readonly password = randomBytes(32).toString('base64url')
  private readonly expected = Buffer.from(`Basic ${Buffer.from(`${USER}:${this.password}`).toString('base64')}`)
  private readonly agent: Agent
  private readonly tunnels = new Set<Duplex>()
  /** CONNECT로 넘겨받은 연결. 서버의 `closeAllConnections`가 닫지 않는다. */
  private readonly joined = new Set<Duplex>()
  private tunnel: Promise<Tunnel> | undefined
  private busy = 0
  private idle: NodeJS.Timeout | undefined
  private last: RouteFailure | undefined
  private port = 0

  constructor(
    private readonly connect: () => Promise<Tunnel>,
    private readonly idleMs: number,
  ) {
    this.agent = new Agent({ keepAlive: true, maxFreeSockets: 16 })
    this.agent.createConnection = ((o: { host: string; port: number }, done: (e: unknown, s?: Duplex) => void) => {
      this.dial(o.host, Number(o.port)).then((s) => done(null, likeSocket(s)), done)
    }) as unknown as Agent['createConnection']
    this.server = createServer((req, res) => void this.forward(req, res))
    this.server.on('connect', (req, socket, head) => void this.join(req, socket, head))
    // 오래 걸리는 요청(SSE, 긴 응답)을 끊지 않는다.
    this.server.requestTimeout = 0
    this.server.on('clientError', (_e, socket) => socket.destroy())
  }

  get proxy(): RouteProxy {
    return { port: this.port, user: USER, password: this.password, failed: () => this.last }
  }

  listen(): Promise<Route> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        this.port = (this.server.address() as AddressInfo).port
        resolve(this)
      })
    })
  }

  async close(): Promise<void> {
    clearTimeout(this.idle)
    for (const s of [...this.tunnels, ...this.joined]) s.destroy()
    this.hangUp()
    this.server.closeAllConnections()
    await new Promise<void>((r) => this.server.close(() => r()))
  }

  private hangUp(): void {
    this.agent.destroy()
    const old = this.tunnel
    this.tunnel = undefined
    void old?.then((t) => t.close()).catch(() => {})
  }

  /** 요청 하나가 끝날 때까지 기기와의 연결을 둔다. */
  private hold(): () => void {
    clearTimeout(this.idle)
    this.busy++
    let held = true
    return () => {
      if (!held) return
      held = false
      if (--this.busy > 0) return
      this.idle = setTimeout(() => this.hangUp(), this.idleMs)
      this.idle.unref()
    }
  }

  private async dial(host: string, port: number): Promise<Duplex> {
    try {
      const stream = await (await this.current()).open(port, dialHost(host))
      this.last = undefined
      return stream
    } catch (e) {
      const code = e instanceof TunnelOpenError ? e.code : ''
      this.last = code === 'destination_error' ? 'refused' : code === 'destination_blocked' ? 'blocked' : 'unreachable'
      throw e
    }
  }

  private async current(): Promise<Tunnel> {
    const known = this.tunnel
    if (known) {
      const t = await known
      if (!t.closed) return t
      if (this.tunnel === known) this.tunnel = undefined
    }
    if (!this.tunnel) {
      const made = this.connect()
      this.tunnel = made
      made.catch(() => {
        if (this.tunnel === made) this.tunnel = undefined
      })
    }
    return this.tunnel
  }

  private allowed(req: IncomingMessage): boolean {
    const got = Buffer.from(req.headers['proxy-authorization'] ?? '')
    return got.length === this.expected.length && timingSafeEqual(got, this.expected)
  }

  private async forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.allowed(req)) return void res.writeHead(407, { 'proxy-authenticate': 'Basic realm="pitter"' }).end()
    const to = /^http:/i.test(req.url ?? '') ? URL.parse(req.url!) : null
    if (!to) return void res.writeHead(400).end()
    const port = Number(to.port || 80)
    // 세션이 이 프록시를 거치는지 확인하는 요청.
    if (port === this.port) return void res.writeHead(204).end()
    const release = this.hold()
    res.once('close', release)
    const bare = !req.headers['content-length'] && !req.headers['transfer-encoding']
    const send = (again: boolean) => {
      const up = request({
        agent: this.agent,
        host: to.hostname.replace(/^\[|\]$/g, ''),
        port,
        method: req.method,
        path: to.pathname + to.search,
        headers: passed(req.rawHeaders),
        setHost: false,
      })
      const stop = () => up.destroy()
      res.once('close', stop)
      up.once('response', (r) => {
        res.sendDate = false
        res.writeHead(r.statusCode!, r.statusMessage, passed(r.rawHeaders))
        res.flushHeaders()
        pipeline(r, res, () => {})
      })
      up.once('error', () => {
        res.off('close', stop)
        if (res.destroyed) return
        // 쉬던 연결을 서버가 먼저 닫았다. 몸이 없는 요청은 새 연결로 한 번 더 보낸다.
        if (again && bare && up.reusedSocket && !res.headersSent) return send(false)
        if (res.headersSent) return void res.destroy()
        res.writeHead(502, { [ROUTE_HEADER]: this.last ?? 'refused' }).end()
      })
      if (bare) up.end()
      else pipeline(req, up, () => {})
    }
    send(true)
  }

  /** https와 WebSocket은 바이트를 그대로 잇는다. */
  private async join(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    this.joined.add(socket)
    socket.once('close', () => this.joined.delete(socket))
    socket.on('error', () => socket.destroy())
    const refuse = (line: string) =>
      void socket.end(`HTTP/1.1 ${line}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
    if (!this.allowed(req))
      return refuse('407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="pitter"')
    const to = URL.parse(`http://${req.url}`)
    if (!to) return refuse('400 Bad Request')
    const release = this.hold()
    socket.once('close', release)
    let stream: Duplex
    try {
      stream = await this.dial(to.hostname.replace(/^\[|\]$/g, ''), Number(to.port || 80))
    } catch {
      return refuse('502 Bad Gateway')
    }
    if (socket.destroyed) return void stream.destroy()
    this.tunnels.add(stream)
    stream.once('close', () => this.tunnels.delete(stream))
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if (head.length) stream.write(head)
    pipeline(socket, stream, () => {})
    pipeline(stream, socket, () => {})
  }
}

/** 기기는 자신의 이름 셋만 받는다. `app.localhost` 같은 이름도 그 기기 자신이다. */
const dialHost = (host: string) => (/(^|\.)localhost$/i.test(host) ? 'localhost' : host)

function passed(raw: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < raw.length; i += 2) if (!HOP.has(raw[i]!.toLowerCase())) out.push(raw[i]!, raw[i + 1]!)
  return out
}

/** Node의 HTTP가 net.Socket에만 있는 일을 시킨다. 터널에서는 할 것이 없다. */
function likeSocket(stream: Duplex): Duplex {
  const none = () => stream
  return Object.assign(stream, { setKeepAlive: none, setNoDelay: none, setTimeout: none, ref: none, unref: none })
}
