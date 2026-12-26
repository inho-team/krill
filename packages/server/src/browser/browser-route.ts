import { randomBytes, timingSafeEqual } from 'node:crypto'
import { Agent, createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pipeline, type Duplex } from 'node:stream'
import { TunnelOpenError, type OrcaTunnel } from '@pitter/orca-client'

/** refused: nothing listens on that port. blocked: a port the device blocks. unreachable: the device was not reached. */
export type RouteFailure = 'refused' | 'blocked' | 'unreachable'
/** An HTTP proxy on this computer that sends a page's localhost requests to another device. */
export type RouteProxy = { port: number; user: string; password: string; failed(): RouteFailure | undefined }
/** Header saying the proxy itself failed. Removed if it came from the device's server. */
export const ROUTE_HEADER = 'x-pitter-route'

const USER = 'pitter'
/** With no traffic for this long, the connection to the device is closed. It reconnects on the next request. */
const IDLE_MS = 60_000
/** Headers that matter only on this hop and are not passed on. */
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
 * One proxy per device. Chromium cannot attach authentication to SOCKS, so orca checks the owner of the connecting process,
 * but an HTTP proxy can authenticate, so a random password limits it to this app.
 */
export class BrowserRoutes {
  private readonly routes = new Map<string, Promise<Route>>()

  constructor(
    private readonly opts: {
      /** Whether it is another registered device. False for this computer and unknown places. */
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
  /** Connections taken over through CONNECT. The server's `closeAllConnections` does not close them. */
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
    // Do not cut long requests (SSE, long responses).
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

  /** Keeps the connection to the device until one request ends. */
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
    // A request that checks whether the session goes through this proxy.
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
        // The server closed an idle connection first. A request without a body is sent once more on a new connection.
        if (again && bare && up.reusedSocket && !res.headersSent) return send(false)
        if (res.headersSent) return void res.destroy()
        res.writeHead(502, { [ROUTE_HEADER]: this.last ?? 'refused' }).end()
      })
      if (bare) up.end()
      else pipeline(req, up, () => {})
    }
    send(true)
  }

  /** https and WebSocket are joined byte for byte. */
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

/** The device accepts only three names for itself. Names like `app.localhost` also mean the device itself. */
const dialHost = (host: string) => (/(^|\.)localhost$/i.test(host) ? 'localhost' : host)

function passed(raw: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < raw.length; i += 2) if (!HOP.has(raw[i]!.toLowerCase())) out.push(raw[i]!, raw[i + 1]!)
  return out
}

/** Node's HTTP calls things that exist only on net.Socket. For the tunnel there is nothing to do. */
function likeSocket(stream: Duplex): Duplex {
  const none = () => stream
  return Object.assign(stream, { setKeepAlive: none, setNoDelay: none, setTimeout: none, ref: none, unref: none })
}
