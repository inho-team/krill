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
/** Asks more often, to quickly release keys held by a screen that dropped silently. */
const SCREEN_PING_MS = 5000
/** Replies come late when output is backed up. Only this many missed replies in a row count as a drop (terminal 30-45 s, screen 10-15 s). */
const MAX_MISSED = 2
const REVOKE_CHECK_MS = 1000
const CLOSE_GRACE_MS = 500
const REOPEN_MS = [1000, 2000, 5000, 10_000]

export type DaemonOptions = {
  dir: string
  /** Terminal host executable. Without it, no host is started and terminals are not handled (screen only). */
  binary?: string
  conptyDllPath?: string
  /** Opens only on 127.0.0.1. 0 means any free port (tests). */
  port: number
  /** How to start the screen app. Without it, the screen is not handled. */
  screen?: ScreenLauncher
  /** If missing, this device's default shell. */
  shell?: Shell
  /** Interval for liveness checks. Used for both terminals and screens. Tests shorten it. */
  pingMs?: number
  /** Install folder and own version when started by the launcher. Needed to receive new versions. */
  install?: { root: string; app: string; build?: number }
  log(line: string): void
}

/** Handles terminals and the screen, and accepts connections from registered Pitter servers. */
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
  /** The on/off state the daemon last noticed. */
  let screenOn = false
  /** Absent without a screen module. The permission is the last checked value. */
  const screenInfo = (): ScreenInfo | undefined => {
    if (!hub) return undefined
    const permission = setting.permission()
    return { enabled: screenOn, ...(permission ? { permission } : {}) }
  }
  /** The last reported state. The same value is not sent again. */
  let told = ''
  function tellScreen(): void {
    const info = screenInfo()
    if (!info || told === JSON.stringify(info)) return
    told = JSON.stringify(info)
    for (const link of links) link.sendScreen(info)
  }
  /** Follows the setting changed by the `screen` command. */
  const syncScreen = () => {
    if (!hub) return
    const on = setting.get()
    if (on === screenOn) return
    screenOn = on
    tellScreen()
    opts.log(on ? 'Screen turned on' : 'Screen turned off')
    if (on) hub.askPermission().catch((e) => opts.log(`Could not check the screen permission: ${errorCode(e)}`))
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
      // Does not wait for the once-a-second check. A screen that was turned off never sends anything.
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
  // If the port is already in use, another daemon is running. Stop before touching the host.
  await new Promise<void>((ok, fail) => http.once('error', fail).listen(opts.port, '127.0.0.1', ok))

  const binary = opts.binary
  const openManager = (): Promise<TerminalPort> =>
    SessionManager.open({
      dir: opts.dir,
      binary: binary as string,
      ...(opts.conptyDllPath ? { conptyDllPath: opts.conptyDllPath } : {}),
      onHostLost: (reason) => void reopen(reason),
    })
  /** If the host ended, all shells ended too. Keep the records and continue with a new host. */
  const reopen = async (reason: string) => {
    opts.log(`Lost the terminal host: ${reason}`)
    manager?.destroy()
    manager = undefined
    for (const [ws, { screen }] of open) if (!screen) ws.close(CLOSE.restarting)
    for (let i = 0; !closing && !manager; i++) {
      await new Promise((r) => setTimeout(r, REOPEN_MS[Math.min(i, REOPEN_MS.length - 1)]))
      if (closing) return
      try {
        manager = await openManager()
        if (closing) manager.destroy()
        else opts.log('Restarted with a new terminal host')
      } catch (e) {
        opts.log(`Could not restart the terminal host: ${(e as Error).message}`)
      }
    }
  }
  try {
    // We already hold the port, so a leftover socket belongs to a daemon that has ended.
    await hub?.listen()
    screenOn = hub !== undefined && setting.get()
    manager = binary === undefined ? noTerminals() : await openManager()
    started = true
  } catch (e) {
    // If the host was lost during startup, reopen is already waiting. Stop so we are not left without a port.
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
      // Close the port first so no new connections arrive while waiting for the app to end.
      await Promise.all([new Promise((r) => http.close(r)), hub?.close()])
      await manager?.detach()
    },
  }
}

/** If the peer does not answer the close, input keeps coming in meanwhile, so cut it off soon. */
function closeSoon(ws: WebSocket, code: number): void {
  ws.close(code)
  setTimeout(() => ws.terminate(), CLOSE_GRACE_MS)
}

/** One connection viewing the screen. However it drops, `close` arrives, and held keys are released then. */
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

/** Ignores unknown input. Not logged either, so pressed keys leave no trace. */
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

/** Register, revoke, update. Requests sent by a browser (Origin) are refused. */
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
      if (status === 202) log('Received a new version')
      if (status === 412) log('Refused a version older than the current one')
      return void reply(status)
    }
    if (req.method === 'PUT' && req.url === '/v1/screen') {
      if (!verify(clients, req)) return void reply(401)
      if (!screen.hub) return void reply(404)
      // The on/off state is not known yet during startup.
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
    // If the request was cut off while sending, there is nowhere to reply.
    if (!req.complete) return
    log(`Could not handle the request: ${(e as Error).message}`)
    reply(500)
  }
}

type ScreenRoute = { hub: ScreenHub | undefined; setting: ScreenSetting; started(): boolean; set(on: boolean): void }
const ScreenToggle = z.object({ enabled: z.boolean() })

class TooLarge extends Error {}

/** Past the limit, reads to the end while discarding the rest. Otherwise the sender would not get the reply. */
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
