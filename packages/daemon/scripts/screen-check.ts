/**
 * 화면 모듈을 맥북에서 확인하는 도구. 저장소 루트에서 Node 24로 돌린다.
 *   node --import tsx packages/daemon/scripts/screen-check.ts <등록 코드> [--mbps <n>]
 * 127.0.0.1에 확인 화면(screen-check.html)을 열고 데몬의 /v1/screen과 잇는다. 측정은 화면의 `window.check`로 한다.
 * 토큰은 이 프로세스의 메모리에만 둔다. 출력에는 주소, 코드, 입력한 글자를 남기지 않는다.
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
/** 데몬은 화면 연결에 5초마다 ping을 보낸다. 이만큼 조용하면 끊긴 것으로 본다. */
const SILENCE_MS = 20_000
const CHUNK_BYTES = 4096
const USAGE = '사용법: node --import tsx packages/daemon/scripts/screen-check.ts <등록 코드> [--mbps <n>]'

const Mbps = z.number().min(0.1).max(1000)
/** 확인 화면이 이 도구에 시키는 일. 나머지는 ScreenInput이며 데몬으로 간다. */
const Control = z.discriminatedUnion('check', [
  /** null이면 제한을 푼다. */
  z.object({ check: z.literal('throttle'), mbps: Mbps.nullable() }),
  /** cut은 닫기 프레임 없이 TCP를 끊고, silent는 연결을 둔 채 읽기와 답을 멈춘다. */
  z.object({ check: z.literal('drop'), mode: z.enum(['cut', 'silent']) }),
  z.object({ check: z.literal('rtt') }),
  z.object({ check: z.literal('end') }),
])

/**
 * 데몬까지의 TCP 연결. 받는 쪽은 정한 속도보다 빨리 소켓을 읽지 않는다.
 * 그래서 나머지는 커널 버퍼와 보내는 쪽에 쌓이고, 느린 망처럼 실제로 밀린다.
 */
class Line extends Duplex {
  private readonly socket: Socket
  frozen = false
  /** 다음 읽기를 기다리는 중 */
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
          // 타이머가 늦은 만큼만 몰아 읽는다.
          if (this.mbps) this.readAt = Math.max(this.readAt, now - 20) + (size * 8) / (this.mbps * 1000)
          // 다음 읽기는 _read가 정한다.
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

  /** 읽기와 답을 모두 멈춘다. 상대에게는 연결이 살아 있는 것처럼 보인다. */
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
    // onread가 false로 멈춘 뒤에 다시 읽도록 늘 다음 차례로 미룬다. 제한이 없을 때는 타이머(1ms)도 느리다.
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

/** 일회용 코드를 토큰으로 바꾼다. 오류 글에는 주소가 들어 있어 쓰지 않는다. */
async function claim(code: DaemonCode): Promise<string | undefined> {
  try {
    const res = await call(code, '/v1/claim', { method: 'POST', body: JSON.stringify({ code: code.secret }) })
    if (res.ok) return z.object({ token: z.string() }).parse(await res.json()).token
    say(`데몬이 등록을 거절했다(${res.status}). 코드를 새로 만든다`)
  } catch {
    say('데몬에 등록하지 못했다. 답을 받지 못한 것이라면 등록이 남았을 수 있으니 데몬의 clients 명령으로 확인한다')
  }
  return undefined
}

async function deregister(code: DaemonCode, token: string): Promise<boolean> {
  const res = await call(code, '/v1/self', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }).catch(
    () => undefined,
  )
  // 401은 데몬에서 이미 해제한 것이다.
  const gone = res?.ok === true || res?.status === 401
  say(gone ? '등록을 해제했다' : '등록을 해제하지 못했다. 데몬의 clients와 revoke 명령으로 지운다')
  return gone
}

/** 확인 화면 하나를 데몬의 화면 연결 하나와 잇는다. */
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
  /** 앞서 보낸 입력이 데몬에 닿은 뒤에 답이 온다. */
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
    say(m.mode === 'cut' ? '닫기 없이 연결을 끊었다' : '연결을 둔 채 읽기와 답을 멈췄다')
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
    say(`데몬이 화면 연결을 거절했다: ${res.statusCode}`)
    tell({ event: 'refused', status: res.statusCode })
    up.terminate()
  })
  up.on('error', () => undefined)
  up.on('close', (closed) => {
    clearTimeout(silence)
    if (page.readyState !== page.OPEN) return
    say(`데몬과의 화면 연결이 닫혔다: ${closed}`)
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
  // silent로 멈춘 연결은 데몬이 스스로 알아챌 때까지 둔다.
  page.on('close', () => {
    if (!line.frozen) up.terminate()
  })
  return up
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { mbps: { type: 'string' } } })
  const mbps = values.mbps === undefined ? null : Mbps.parse(Number(values.mbps))
  if (positionals.length !== 1) throw new Error('등록 코드 하나가 필요하다')
  const code = decodeCode(positionals[0]!)

  const secret = randomBytes(24).toString('base64url')
  const http = createServer()
  const pages = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 })
  const lines = new Set<Line>()

  // 등록하는 중에 끝내도 받은 토큰을 해제하도록 신호부터 받는다.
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
    // 오류 글에는 주소나 경로가 섞일 수 있어 종류만 쓴다.
    say(`예상하지 못한 오류로 끝낸다: ${(e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? 'unknown'}`)
    void finish(true)
  }
  process.on('uncaughtException', crashed)
  process.on('unhandledRejection', crashed)
  process.stdout.on('error', () => undefined)

  const claiming = claim(code)
  const token = await claiming
  if (token === undefined) return finish(true)
  if (ending) return
  say('데몬에 등록했다')

  await new Promise<void>((ok, fail) => http.once('error', fail).listen(0, '127.0.0.1', ok))
  const host = `127.0.0.1:${(http.address() as AddressInfo).port}`
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'content-security-policy': `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ws://${host}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  }
  // 다른 웹 페이지가 주소를 바꿔치기(DNS rebinding)하거나 추측해 붙지 못하게 Host와 비밀을 함께 본다.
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
  say(`확인 화면: http://${host}/${secret}/`)
  say('끝내려면 Ctrl+C를 누르거나 화면의 끝내기를 누른다')
}

main().catch(() => {
  say(USAGE)
  process.exit(2)
})
