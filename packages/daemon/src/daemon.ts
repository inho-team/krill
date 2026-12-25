import { mkdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { SCREEN_CLOSE, ScreenInput } from '@pitter/protocol'
import * as z from 'zod'
import { WebSocketServer, type WebSocket } from 'ws'
import { Clients } from './clients.js'
import { Connection } from './connection.js'
import { applyUpdate, MAX_APP_BYTES } from './install/update.js'
import { noTerminals, type TerminalPort } from './no-terminals.js'
import { CLOSE, type ScreenInfo } from './protocol.js'
import { errorCode, ScreenHub, type ScreenLauncher } from './screen-module/hub.js'
import { ScreenSetting } from './screen-module/setting.js'
import { SessionManager } from './session-manager.js'
import type { Shell } from './shells.js'

const MAX_MESSAGE_BYTES = 2 * 1024 * 1024
const MAX_BODY_BYTES = 4096
const PING_MS = 15_000
/** 말없이 끊긴 화면의 눌린 키를 빨리 떼려고 더 자주 묻는다. */
const SCREEN_PING_MS = 5000
/** 출력이 밀리면 답이 늦게 온다. 이만큼 잇달아 답이 없어야 끊긴 것으로 본다(터미널 30~45초, 화면 10~15초). */
const MAX_MISSED = 2
const REVOKE_CHECK_MS = 1000
const CLOSE_GRACE_MS = 500
const REOPEN_MS = [1000, 2000, 5000, 10_000]

export type DaemonOptions = {
  dir: string
  /** 터미널 호스트 실행 파일. 없으면 호스트를 띄우지 않고 터미널을 맡지 않는다(화면 전용). */
  binary?: string
  conptyDllPath?: string
  /** 127.0.0.1에만 연다. 0이면 빈 포트(시험). */
  port: number
  /** 화면 앱을 띄우는 방법. 없으면 화면을 맡지 않는다. */
  screen?: ScreenLauncher
  /** 없으면 이 기기의 기본 셸. */
  shell?: Shell
  /** 살아 있는지 묻는 간격. 터미널과 화면 모두에 쓴다. 시험에서 짧게 줄인다. */
  pingMs?: number
  /** launcher가 띄웠을 때의 설치 폴더와 자기 버전. 있어야 새 버전을 받을 수 있다. */
  install?: { root: string; app: string; build?: number }
  log(line: string): void
}

/** 터미널과 화면을 맡고 등록한 Pitter 서버의 연결을 받는다. */
export async function startDaemon(opts: DaemonOptions): Promise<{ port: number; close(): Promise<void> }> {
  mkdirSync(opts.dir, { recursive: true, mode: 0o700 })
  const clients = new Clients(opts.dir)
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES })
  const open = new Map<WebSocket, { clientId: string; missed: number; screen: boolean }>()
  const links = new Set<Connection>()
  let manager: TerminalPort | undefined
  let closing = false
  const setting = new ScreenSetting(opts.dir, opts.log)
  const hub =
    opts.screen &&
    new ScreenHub({
      dir: opts.dir,
      launcher: opts.screen,
      log: opts.log,
      onPermission: (p) => {
        setting.setPermission(p)
        tellScreen()
      },
    })
  let started = false
  /** 데몬이 마지막으로 알아챈 켜짐 상태. */
  let screenOn = false
  /** 화면 모듈이 없으면 없다. 권한은 마지막으로 확인한 값이다. */
  const screenInfo = (): ScreenInfo | undefined => {
    if (!hub) return undefined
    const permission = setting.permission()
    return { enabled: screenOn, ...(permission ? { permission } : {}) }
  }
  /** 마지막으로 알린 상태. 같은 값은 되풀이해 보내지 않는다. */
  let told = ''
  function tellScreen(): void {
    const info = screenInfo()
    if (!info || told === JSON.stringify(info)) return
    told = JSON.stringify(info)
    for (const link of links) link.sendScreen(info)
  }
  /** `screen` 명령이 바꾼 설정을 따라간다. */
  const syncScreen = () => {
    if (!hub) return
    const on = setting.get()
    if (on === screenOn) return
    screenOn = on
    tellScreen()
    opts.log(on ? '화면을 켰다' : '화면을 껐다')
    if (on) hub.askPermission().catch((e) => opts.log(`화면 권한을 확인하지 못했다: ${errorCode(e)}`))
    else void hub.stop(SCREEN_CLOSE.disabled)
  }

  const http = createServer(
    (req, res) =>
      void answer(clients, opts, req, res, {
        hub,
        setting,
        started: () => started,
        set: (on) => {
          setting.set(on)
          syncScreen()
        },
      }),
  )
  http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const refuse = (status: string) =>
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.on('error', () => undefined)
    if (req.headers.origin !== undefined) return refuse('403 Forbidden')
    const path = req.url?.split('?')[0]
    const screen = hub !== undefined && path === '/v1/screen'
    if (path !== '/v1/ws' && !screen) return refuse('404 Not Found')
    let clientId: string | undefined
    try {
      clientId = verify(clients, req)
    } catch (e) {
      opts.log((e as Error).message)
      return refuse('503 Service Unavailable')
    }
    if (!clientId) return refuse('401 Unauthorized')
    const ready = manager
    if (!ready) return refuse('503 Service Unavailable')
    if (screen) {
      // 1초마다 하는 확인을 기다리지 않는다. 끈 화면은 한 번도 내보내지 않는다.
      syncScreen()
      if (!screenOn) return refuse('403 Forbidden')
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const state = { clientId, missed: 0, screen }
      open.set(ws, state)
      for (const heard of ['pong', 'message']) ws.on(heard, () => (state.missed = 0))
      ws.on('error', () => undefined)
      ws.once('close', () => open.delete(ws))
      if (screen) watchScreen(ws, hub)
      else {
        const screenNow = screenInfo()
        const link = new Connection(ws, ready, opts.shell, opts.install, {
          terminals: binary !== undefined,
          ...(screenNow ? { screen: screenNow } : {}),
        })
        links.add(link)
        ws.once('close', () => links.delete(link))
      }
    })
  })
  // 포트를 이미 쓰고 있으면 다른 데몬이 켜져 있는 것이다. 호스트를 건드리기 전에 멈춘다.
  await new Promise<void>((ok, fail) => http.once('error', fail).listen(opts.port, '127.0.0.1', ok))

  const binary = opts.binary
  const openManager = (): Promise<TerminalPort> =>
    SessionManager.open({
      dir: opts.dir,
      binary: binary as string,
      ...(opts.conptyDllPath ? { conptyDllPath: opts.conptyDllPath } : {}),
      onHostLost: (reason) => void reopen(reason),
    })
  /** 호스트가 끝나면 셸도 모두 끝난 것이다. 기록을 남기고 새 호스트로 계속한다. */
  const reopen = async (reason: string) => {
    opts.log(`터미널 호스트를 잃었다: ${reason}`)
    manager?.destroy()
    manager = undefined
    for (const [ws, { screen }] of open) if (!screen) ws.close(CLOSE.restarting)
    for (let i = 0; !closing && !manager; i++) {
      await new Promise((r) => setTimeout(r, REOPEN_MS[Math.min(i, REOPEN_MS.length - 1)]))
      if (closing) return
      try {
        manager = await openManager()
        if (closing) manager.destroy()
        else opts.log('새 터미널 호스트로 다시 시작했다')
      } catch (e) {
        opts.log(`터미널 호스트를 다시 시작하지 못했다: ${(e as Error).message}`)
      }
    }
  }
  try {
    // 포트를 잡은 뒤라서 남은 소켓은 끝난 데몬의 것이다.
    await hub?.listen()
    screenOn = hub !== undefined && setting.get()
    manager = binary === undefined ? noTerminals() : await openManager()
    started = true
  } catch (e) {
    // 시작하는 동안 호스트를 잃었으면 reopen이 이미 기다리고 있다. 포트 없이 남지 않게 멈춘다.
    closing = true
    await hub?.close()
    await new Promise((r) => http.close(r))
    throw e
  }

  const ping = (screen: boolean) => {
    for (const [ws, state] of open) {
      if (state.screen !== screen) continue
      if (state.missed >= MAX_MISSED) {
        ws.terminate()
        continue
      }
      state.missed++
      ws.ping()
    }
  }
  const pings = [
    setInterval(() => ping(false), opts.pingMs ?? PING_MS),
    setInterval(() => ping(true), opts.pingMs ?? SCREEN_PING_MS),
  ]
  const revoked = setInterval(() => {
    syncScreen()
    try {
      for (const [ws, { clientId }] of open) {
        if (ws.readyState !== ws.OPEN || clients.has(clientId)) continue
        closeSoon(ws, CLOSE.revoked)
      }
    } catch (e) {
      opts.log((e as Error).message)
    }
  }, REVOKE_CHECK_MS)

  return {
    port: (http.address() as AddressInfo).port,
    close: async () => {
      closing = true
      for (const timer of pings) clearInterval(timer)
      clearInterval(revoked)
      for (const ws of open.keys()) ws.terminate()
      http.closeAllConnections()
      // 앱이 끝나기를 기다리는 동안 새 연결을 받지 않게 포트부터 닫는다.
      await Promise.all([new Promise((r) => http.close(r)), hub?.close()])
      await manager?.detach()
    },
  }
}

/** 닫기에 답하지 않으면 그동안에도 입력이 들어오므로 곧 끊는다. */
function closeSoon(ws: WebSocket, code: number): void {
  ws.close(code)
  setTimeout(() => ws.terminate(), CLOSE_GRACE_MS)
}

/** 화면을 보는 연결 하나. 어떻게 끊기든 `close`가 오고, 그때 눌린 키를 뗀다. */
function watchScreen(ws: WebSocket, hub: ScreenHub): void {
  const viewer = hub.add({
    send: (data) => {
      if (ws.readyState === ws.OPEN) ws.send(data instanceof Uint8Array ? data : JSON.stringify(data))
    },
    close: (code) => closeSoon(ws, code),
  })
  ws.on('message', (raw) => {
    if (ws.readyState !== ws.OPEN) return
    const input = parseInput(String(raw))
    if (input) viewer.input(input)
  })
  ws.once('close', () => viewer.remove())
}

/** 모르는 입력은 무시한다. 누른 키가 남지 않게 로그에도 쓰지 않는다. */
function parseInput(text: string): ScreenInput | undefined {
  try {
    return ScreenInput.safeParse(JSON.parse(text)).data
  } catch {
    return undefined
  }
}

function verify(clients: Clients, req: IncomingMessage): string | undefined {
  return clients.verify(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])
}

/** 등록, 해제, 업데이트. 브라우저가 보낸 요청(Origin)은 받지 않는다. */
async function answer(
  clients: Clients,
  { install, log }: DaemonOptions,
  req: IncomingMessage,
  res: ServerResponse,
  screen: ScreenRoute,
): Promise<void> {
  const reply = (status: number, body: object = {}) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  try {
    if (req.headers.origin !== undefined) return void reply(403)
    if (req.method === 'POST' && req.url === '/v1/claim') {
      const { code } = JSON.parse(String(await readBody(req, MAX_BODY_BYTES))) as { code?: unknown }
      if (typeof code !== 'string') return void reply(400)
      const claimed = clients.claim(code)
      return void (claimed ? reply(200, claimed) : reply(403))
    }
    if (req.method === 'DELETE' && req.url === '/v1/self') {
      const id = verify(clients, req)
      return void reply(id && clients.revoke(id) ? 200 : 401)
    }
    if (req.method === 'POST' && req.url === '/v1/update') {
      if (!verify(clients, req)) return void reply(401)
      if (!install) return void reply(409)
      const data = await readBody(req, MAX_APP_BYTES)
      const status = applyUpdate(install.root, install, data, String(req.headers['x-krill-sha256']))
      if (status === 202) log('새 버전을 받았다')
      if (status === 412) log('지금보다 오래된 버전이라 받지 않았다')
      return void reply(status)
    }
    if (req.method === 'PUT' && req.url === '/v1/screen') {
      if (!verify(clients, req)) return void reply(401)
      if (!screen.hub) return void reply(404)
      // 시작하는 중에는 켜짐 상태를 아직 모른다.
      if (!screen.started()) return void reply(503)
      const body = ScreenToggle.safeParse(JSON.parse(String(await readBody(req, MAX_BODY_BYTES))))
      if (!body.success) return void reply(400)
      screen.set(body.data.enabled)
      const permission = screen.setting.permission()
      return void reply(200, { enabled: body.data.enabled, ...(permission ? { permission } : {}) })
    }
    reply(404)
  } catch (e) {
    if (e instanceof TooLarge) return void reply(413)
    if (e instanceof SyntaxError) return void reply(400)
    // 보내다 끊긴 요청이면 답할 곳이 없다.
    if (!req.complete) return
    log(`요청을 처리하지 못했다: ${(e as Error).message}`)
    reply(500)
  }
}

type ScreenRoute = { hub: ScreenHub | undefined; setting: ScreenSetting; started(): boolean; set(on: boolean): void }
const ScreenToggle = z.object({ enabled: z.boolean() })

class TooLarge extends Error {}

/** 한도를 넘으면 나머지는 버리면서 끝까지 읽는다. 그래야 보내는 쪽이 답을 받는다. */
async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size <= max) chunks.push(chunk)
    else chunks.length = 0
  }
  if (size > max) throw new TooLarge()
  return Buffer.concat(chunks)
}
