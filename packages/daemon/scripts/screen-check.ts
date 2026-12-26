/**
 * A tool for checking the screen module from the local Mac. Run it with Node 24 from the repository root.
 *   node --import tsx packages/daemon/scripts/screen-check.ts <pairing code> [--mbps <n>]
 * Opens a check page (screen-check.html) on 127.0.0.1 and connects it to the daemon's /v1/screen. Measure with `window.check` on the page.
 * The token stays only in this process's memory. The output contains no addresses, codes or typed characters.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { Duplex } from 'node:stream'
import { parseArgs } from 'node:util'
import { ScreenInput } from '@pitter/protocol'
import WebSocket, { WebSocketServer } from 'ws'
import * as z from 'zod'
import { decodeCode, type DaemonCode } from '../src/protocol.js'

const CALL_MS = 10_000
/** The daemon pings the screen connection every 5 seconds. If it is silent this long, treat it as dropped. */
const SILENCE_MS = 20_000
const CHUNK_BYTES = 4096
const USAGE = 'Usage: node --import tsx packages/daemon/scripts/screen-check.ts <pairing code> [--mbps <n>]'

const Mbps = z.number().min(0.1).max(1000)
/** What the check page asks this tool to do. Everything else is ScreenInput and goes to the daemon. */
const Control = z.discriminatedUnion('check', [
  /** null removes the limit. */
  z.object({ check: z.literal('throttle'), mbps: Mbps.nullable() }),
  /** cut drops TCP without a close frame; silent keeps the connection but stops reading and replying. */
  z.object({ check: z.literal('drop'), mode: z.enum(['cut', 'silent']) }),
  z.object({ check: z.literal('rtt') }),
  z.object({ check: z.literal('end') }),
])

/**
 * TCP connection to the daemon. The receiving side does not read the socket faster than the set speed.
 * The rest piles up in kernel buffers and at the sender, so it really falls behind as on a slow network.
 */
class Line extends Duplex {
  private readonly socket: Socket
  frozen = false
  /** Waiting for the next read */
  private waiting = false
  private readAt = 0

  constructor(
    { address, port }: DaemonCode,
    public mbps: number | null,
  ) {
    super({ readableHighWaterMark: CHUNK_BYTES })
    this.socket = connect({
      host: address,
      port,
      noDelay: true,
      onread: {
        buffer: Buffer.alloc(CHUNK_BYTES),
        callback: (size, buffer) => {
          const now = performance.now()
          // Read in a burst only as much as the timer was late.
          if (this.mbps) this.readAt = Math.max(this.readAt, now - 20) + (size * 8) / (this.mbps * 1000)
          // _read decides the next read.
          this.push(Buffer.from(buffer.subarray(0, size)))
          return false
        },
      },
    })
    this.socket.on('error', () => undefined)
    this.socket.on('close', () => {
      if (!this.destroyed) this.push(null)
    })
  }

  /** Stops both reading and replying. To the other side the connection looks alive. */
  freeze(): void {
    this.frozen = true
    this.socket.pause()
  }

  override _read(): void {
    if (this.waiting) return
    this.waiting = true
    const read = () => {
      this.waiting = false
      if (!this.frozen && !this.destroyed) this.socket.resume()
    }
    // Always defer to the next turn so reading resumes after onread has stopped it with false. Without a limit, even a timer (1 ms) is too slow.
    const wait = this.mbps ? this.readAt - performance.now() : 0
    if (wait < 1) setImmediate(read)
    else setTimeout(read, wait)
  }
  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (e?: Error | null) => void): void {
    if (this.frozen) done()
    else this.socket.write(chunk, done)
  }
  override _final(done: () => void): void {
    if (!this.frozen) this.socket.end()
    done()
  }
  override _destroy(error: Error | null, done: (e: Error | null) => void): void {
    this.socket.destroy()
    done(error)
  }
}

const say = (line: string) => console.log(line)
const call = (code: DaemonCode, path: string, init: RequestInit) =>
  fetch(`http://${code.address}:${code.port}${path}`, { ...init, signal: AbortSignal.timeout(CALL_MS) })

/** Exchanges the one-time code for a token. The error text contains the address, so it is not used. */
async function claim(code: DaemonCode): Promise<string | undefined> {
  try {
    const res = await call(code, '/v1/claim', { method: 'POST', body: JSON.stringify({ code: code.secret }) })
    if (res.ok) return z.object({ token: z.string() }).parse(await res.json()).token
    say(`The daemon refused the registration (${res.status}). Make a new code`)
  } catch {
    say(
      "Could not register with the daemon. If no reply was received, the registration may remain, so check with the daemon's clients command",
    )
  }
  return undefined
}

async function deregister(code: DaemonCode, token: string): Promise<boolean> {
  const res = await call(code, '/v1/self', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }).catch(
    () => undefined,
  )
  // 401 means the daemon has already revoked it.
  const gone = res?.ok === true || res?.status === 401
  say(
    gone
      ? 'Registration revoked'
      : "Could not revoke the registration. Remove it with the daemon's clients and revoke commands",
  )
  return gone
}

/** Connects one check page to one screen connection of the daemon. */
function join(page: WebSocket, line: Line, code: DaemonCode, token: string, end: () => void): WebSocket {
  const tell = (event: object) => {
    if (page.readyState === page.OPEN) page.send(JSON.stringify({ type: 'check', ...event }))
  }
  const up = new WebSocket(`ws://${code.address}:${code.port}/v1/screen`, {
    headers: { authorization: `Bearer ${token}` },
    perMessageDeflate: false,
    createConnection: () => line,
  })
  let silence = setTimeout(() => up.terminate(), CALL_MS)
  const heard = () => {
    clearTimeout(silence)
    if (!line.frozen) silence = setTimeout(() => up.terminate(), SILENCE_MS)
  }
  /** The reply comes after the input sent earlier has reached the daemon. */
  const roundTrip = () =>
    new Promise<number | null>((done) => {
      if (up.readyState !== up.OPEN) return done(null)
      const from = performance.now()
      const timer = setTimeout(() => done(null), CALL_MS)
      up.once('pong', () => {
        clearTimeout(timer)
        done(performance.now() - from)
      })
      up.ping()
    })
  const control = async (m: z.infer<typeof Control>) => {
    if (m.check === 'end') return end()
    if (m.check === 'throttle') {
      line.mbps = m.mbps
      return tell({ event: 'mbps', mbps: m.mbps })
    }
    const ms = await roundTrip()
    if (m.check === 'rtt') return tell({ event: 'rtt', ms })
    if (ms === null) return tell({ event: 'drop_failed' })
    say(
      m.mode === 'cut'
        ? 'Dropped the connection without closing it'
        : 'Kept the connection but stopped reading and replying',
    )
    if (m.mode === 'cut') line.destroy()
    else line.freeze()
    clearTimeout(silence)
    tell({ event: 'dropped' })
    page.close()
  }

  tell({ event: 'mbps', mbps: line.mbps })
  up.on('open', heard)
  up.on('ping', heard)
  up.on('message', (data, binary) => {
    heard()
    if (page.readyState === page.OPEN) page.send(data, { binary })
  })
  up.on('unexpected-response', (_req, res) => {
    say(`The daemon refused the screen connection: ${res.statusCode}`)
    tell({ event: 'refused', status: res.statusCode })
    up.terminate()
  })
  up.on('error', () => undefined)
  up.on('close', (closed) => {
    clearTimeout(silence)
    if (page.readyState !== page.OPEN) return
    say(`The screen connection to the daemon closed: ${closed}`)
    tell({ event: 'closed', code: closed })
    page.close()
  })
  page.on('message', (raw) => {
    let value: unknown
    try {
      value = JSON.parse(String(raw))
    } catch {
      return tell({ event: 'bad_message' })
    }
    const input = ScreenInput.safeParse(value)
    if (input.success) {
      if (up.readyState === up.OPEN) up.send(JSON.stringify(input.data))
      return
    }
    const asked = Control.safeParse(value)
    if (asked.success) void control(asked.data)
    else tell({ event: 'bad_message' })
  })
  page.on('error', () => undefined)
  // A connection stopped with silent is left until the daemon notices by itself.
  page.on('close', () => {
    if (!line.frozen) up.terminate()
  })
  return up
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { mbps: { type: 'string' } } })
  const mbps = values.mbps === undefined ? null : Mbps.parse(Number(values.mbps))
  if (positionals.length !== 1) throw new Error('Exactly one pairing code is required')
  const code = decodeCode(positionals[0]!)

  const secret = randomBytes(24).toString('base64url')
  const http = createServer()
  const pages = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 })
  const lines = new Set<Line>()

  // Listen for signals first, so that the token is revoked even if stopped while registering.
  let ending = false
  const finish = async (failed = false) => {
    if (ending) return
    ending = true
    for (const page of pages.clients) page.terminate()
    for (const line of lines) line.destroy()
    http.close()
    http.closeAllConnections()
    const token = await claiming
    const gone = token === undefined || (await deregister(code, token))
    process.exit(failed || !gone ? 1 : 0)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void finish())
  const crashed = (e: unknown) => {
    // The error text may contain addresses or paths, so use only its type.
    say(`Stopped by an unexpected error: ${(e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? 'unknown'}`)
    void finish(true)
  }
  process.on('uncaughtException', crashed)
  process.on('unhandledRejection', crashed)
  process.stdout.on('error', () => undefined)

  const claiming = claim(code)
  const token = await claiming
  if (token === undefined) return finish(true)
  if (ending) return
  say('Registered with the daemon')

  await new Promise<void>((ok, fail) => http.once('error', fail).listen(0, '127.0.0.1', ok))
  const host = `127.0.0.1:${(http.address() as AddressInfo).port}`
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'content-security-policy': `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ws://${host}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  }
  // Checks both Host and the secret, so that other web pages cannot connect by swapping the address (DNS rebinding) or guessing.
  const allowed = (req: IncomingMessage, path: string) =>
    req.headers.host === host && req.url === `/${secret}/${path}` && req.method === 'GET'
  http.on('request', (req, res) => {
    const { origin } = req.headers
    if (!allowed(req, '') || (origin !== undefined && origin !== `http://${host}`)) return res.writeHead(404).end()
    res.writeHead(200, headers).end(readFileSync(new URL('screen-check.html', import.meta.url)))
  })
  http.on('upgrade', (req, socket, head) => {
    socket.on('error', () => undefined)
    if (!allowed(req, 'ws') || req.headers.origin !== `http://${host}`)
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    pages.handleUpgrade(req, socket, head, (page) => {
      const line = new Line(code, mbps)
      lines.add(line)
      line.once('close', () => lines.delete(line))
      join(page, line, code, token, () => void finish())
    })
  })
  say(`Check page: http://${host}/${secret}/`)
  say('To stop, press Ctrl+C or the End button on the page')
}

main().catch(() => {
  say(USAGE)
  process.exit(2)
})
