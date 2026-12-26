import type { ChannelService } from '../channels/channels.js'
import type { BotTools } from '../channels/bot-tools.js'
import type { CalendarService } from '../schedule/calendar.js'
import type { ReadImage } from '../agents/visual-routes.js'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { httpTimeouts } from '../shared/http-timeouts.js'
import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import {
  API_VERSION,
  ClaimRequest,
  RemoteSettingsPatch,
  UNLOCK_HEADER,
  type ApiError,
  type AppPaired,
  type PairCode,
  type RemoteStatus,
  type WhoAmI,
  BrowserSend,
} from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { createApi } from './http.js'
import { cookieValue } from '../shared/http.js'
import type { VideoService } from '../video/video.js'
import type { KnowledgeService } from '../knowledge/knowledge.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'
import type { WorkflowsService } from '../workflows/workflows.js'
import type { WorkflowRunner } from '../workflows/workflow-routes.js'
import type { BrowserAgents } from '../browser/browser-agent.js'
import type { LentTabs } from '../browser/browser-lent.js'
import { mountMineRoutes } from '../browser/browser-mine-routes.js'
import type { RemotePicker } from '../browser/browser-pick-at.js'
import { mountBrowserRoutes } from '../browser/browser-routes.js'
import type { ComputerControl } from '../computer/computer-control.js'
import { mountComputerRoutes } from '../computer/computer-routes.js'
import type { BrowserService } from '../browser/browser.js'
import type { DeviceService } from '../devices/devices.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { ClaimRefused, type RemoteAccess } from '../remote/remote.js'
import type { Store } from '../storage/store.js'
import type { Tailscale } from '../remote/tailscale.js'
import type { WsIdentity } from './ws.js'
import { mountPushRoutes, type PushService } from '../remote/push.js'
import type { HeldFiles } from '../agents/agent-files.js'
import type { AdminLock } from '../remote/admin-lock.js'
import {
  guardCut,
  mountLocked,
  mountUnlockRoutes,
  originOf,
  unlockedOnly,
  type Via,
} from '../remote/admin-lock-routes.js'
import type { CloudflareAccess, Listener, ListenerGate } from '../remote/cloudflare.js'
import { mountReviewRoutes, type ReviewDeps } from '../git/review-routes.js'
import { mountMachineRoutes } from '../hosts/machine-routes.js'
import { mountWorktreeRoutes } from '../git/worktree-routes.js'
import { mountConnectionRoutes } from '../connections/connection-routes.js'
import { mountRemoteFileRoutes, type FileServices } from '../connections/remote-file-routes.js'
import type { ConnectionsStore } from '../connections/connections-store.js'
import type { SshTerminals } from '../connections/ssh-terminals.js'
import type { WorktreeService } from '../git/worktree-service.js'
import { mountAwakeRoutes, type Awake } from '../agents/awake-routes.js'
import { mountLogRoutes } from '../devices/log-routes.js'
import type { LogService } from '../devices/logs.js'

const COOKIE = 'pitter_device'
/** Cookie of phones registered before the rename. Still accepted so they do not have to register again. */
const OLD_COOKIE = 'krill_device'
const YEAR = 365 * 24 * 3600

/**
 * Device token. The app sends it in the Authorization header, the web in a cookie.
 * If the header is present, only its value counts. A wrong header does not fall back to the cookie.
 */
function deviceToken(authorization: string | undefined, cookie: string | undefined): string | undefined {
  if (authorization === undefined) return cookieValue(cookie, COOKIE) ?? cookieValue(cookie, OLD_COOKIE)
  return /^Bearer (\S+)$/.exec(authorization)?.[1]
}

const noCache: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('cache-control', 'no-cache')
}

const htmlNoCache: MiddlewareHandler = async (c, next) => {
  await next()
  if (c.res.headers.get('content-type')?.startsWith('text/html')) c.header('cache-control', 'no-cache')
}

type WsHandler = {
  handleUpgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void
  closeDevice(id: string): void
  close(): void
}

/** Routes of the app that the local window or a phone uses. The phone app is rebuilt each time external access opens. */
export type OnRoutes = (at: 'local' | 'phone', routes: readonly { method: string; path: string }[]) => void

export type ExternalOptions = {
  calendar?: CalendarService
  store: Store
  files: HeldFiles
  remote: RemoteAccess
  /** The extra lock for remote admin. */
  lock: AdminLock
  tailscale: Tailscale
  hosts: HostsService
  worktrees: WorktreeService
  /** Sleep prevention on this computer. Passed in by the desktop app. */
  awake?: Awake | undefined
  /** Recent logs of apps and simulators. */
  logs?: LogService | undefined
  review: ReviewDeps
  teams: TeamsService
  tickets: TicketsService
  workflows: WorkflowsService
  channels?: ChannelService
  /** Tools made by bots. On phones they are approved after the admin lock is opened. */
  botTools?: BotTools
  runner: WorkflowRunner
  /** Device pane. Phones can open and control device tabs too. */
  devices?: DeviceService
  push?: PushService
  /** Agent spaces. Phones can take them over and give them back. */
  browser?: {
    service: BrowserService
    agents: BrowserAgents
    lent: LentTabs
    picker: RemotePicker
    /** Sends the picked element to a chat. */
    send(m: BrowserSend): Promise<void>
  }
  suggestions?: (enabled: boolean) => void
  /** Images attached to chat messages. */
  chatImage: ReadImage
  /** App control. Phones answer and stop it. */
  computer?: ComputerControl
  /** Video jobs. Phones view, start and cancel them through the same API. */
  video?: VideoService
  /** Knowledge. On phones, only deleting and changing what is sent to AI sit behind the admin lock. */
  knowledge?: KnowledgeService
  /** Connection list and SSH terminals. On phones, edits and production connections sit behind the admin lock. */
  connections?: { store: ConnectionsStore; terminals: SshTerminals; files: FileServices }
  /** Creates the WebSocket handler for the external port (device cookie auth, external origins only). */
  createWs(authorize: (req: IncomingMessage) => WsIdentity | undefined, origins: () => string[]): WsHandler
  /** External local port. Default 47801; 0 for a free port. */
  port: number
  webRoot?: string
  onRoutes?: OnRoutes
  log(line: string): void
}

/**
 * External access (design 6.2). When on, opens an external-only port on 127.0.0.1 and `tailscale serve` publishes it over https.
 * The external port accepts only device tokens (Bearer for the app, cookie for the web) and ignores session tokens. Only a device that opened the extra lock can manage devices and access.
 */
export class ExternalAccess {
  private main: Listener | undefined
  private port: number | undefined
  private url: string | undefined
  private tailscaleState: Pick<RemoteStatus, 'tailscale' | 'error'> = { tailscale: 'missing' }
  private readonly handlers = new Set<WsHandler>()
  private altUrl: (() => string | undefined) | undefined
  private admin: { mount(app: Hono): void; cloudflare: CloudflareAccess } | undefined

  constructor(private readonly opts: ExternalOptions) {
    opts.remote.on('revoked', (id: string) => {
      for (const h of this.handlers) h.closeDevice(id)
    })
  }

  /** Another external address (Cloudflare) to use in registration codes when there is no Tailscale address. */
  setAltUrl(f: () => string | undefined): void {
    this.altUrl = f
  }

  /** Admin API shared with the Mac window. Every route attached here sits behind the lock. Called before the port opens. */
  setAdmin(mount: (app: Hono) => void, cloudflare: CloudflareAccess): void {
    this.admin = { mount, cloudflare }
  }

  /** Opens again if the setting is on at startup. */
  async resume(): Promise<void> {
    if (this.opts.store.getSetting('remoteEnabled', false))
      await this.open().catch((e: unknown) => this.opts.log(`could not open external access: ${(e as Error).message}`))
  }

  async status(): Promise<RemoteStatus> {
    const enabled = this.opts.store.getSetting('remoteEnabled', false)
    return {
      enabled,
      ...(this.url ? { url: this.url } : {}),
      ...(this.port !== undefined ? { port: this.port } : {}),
      ...this.tailscaleState,
      keepPhoneSize: this.opts.store.getSetting('keepPhoneSize', false),
      restoreMinutes: this.opts.store.getSetting('restoreMinutes', 5),
    }
  }

  async patch(p: RemoteSettingsPatch): Promise<RemoteStatus> {
    this.opts.store.transaction(() => {
      if (p.keepPhoneSize !== undefined) this.opts.store.setSetting('keepPhoneSize', p.keepPhoneSize)
      if (p.restoreMinutes !== undefined) this.opts.store.setSetting('restoreMinutes', p.restoreMinutes)
      if (p.enabled !== undefined) this.opts.store.setSetting('remoteEnabled', p.enabled)
    })
    if (p.enabled !== undefined) {
      if (p.enabled) await this.open()
      else await this.shut()
    }
    return this.status()
  }

  pairCode(route?: string): PairCode | undefined {
    const base =
      route === 'tailscale' ? this.url : route === 'cloudflare' ? this.altUrl?.() : (this.url ?? this.altUrl?.())
    if (route !== undefined && (!base || !['tailscale', 'cloudflare'].includes(route))) return undefined
    const c = this.opts.remote.createCode()
    return { ...c, ...(base ? { url: `${base}/pair?code=${c.code}` } : {}) }
  }

  /** Closes the external listener (server shutdown). tailscale serve stays as configured so the next run uses the same address. */
  async close(): Promise<void> {
    await this.stopListener()
  }

  private async open(): Promise<void> {
    if (!this.main) await this.startListener()
    const ts = await this.opts.tailscale.status()
    if (!ts.ok) {
      this.url = undefined
      this.tailscaleState = { tailscale: ts.reason, ...(ts.error ? { error: ts.error } : {}) }
      return
    }
    try {
      await this.opts.tailscale.serve(this.port!)
      this.url = ts.url
      this.tailscaleState = { tailscale: 'ok' }
    } catch (e) {
      this.url = undefined
      this.tailscaleState = { tailscale: 'error', error: (e as Error).message }
    }
  }

  private async shut(): Promise<void> {
    if (this.tailscaleState.tailscale === 'ok')
      await this.opts.tailscale
        .unserve()
        .catch((e: unknown) => this.opts.log(`could not turn off tailscale serve: ${(e as Error).message}`))
    this.url = undefined
    await this.stopListener()
  }

  /** Device whoami: the name and the settings used for the phone-size notice. */
  private who(deviceName: string): WhoAmI {
    return {
      kind: 'device',
      deviceName,
      keepPhoneSize: this.opts.store.getSetting('keepPhoneSize', false),
      restoreMinutes: this.opts.store.getSetting('restoreMinutes', 5),
      appApi: API_VERSION,
    }
  }

  private device(c: Context) {
    return this.opts.remote.verify(deviceToken(c.req.header('authorization'), c.req.header('cookie')))
  }

  private async startListener(): Promise<void> {
    this.main = await this.listen(this.opts.port, (port) => [
      ...(this.url ? [this.url] : []),
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
    ])
    this.port = this.main.port
  }

  /**
   * Opens an external listener on 127.0.0.1 that authenticates with device tokens. With gate, every request and
   * WebSocket upgrade must first pass the Access JWT check (Cloudflare port).
   */
  async listen(port: number, origins: (port: number) => string[], gate?: ListenerGate): Promise<Listener> {
    const deviceOf = (c: Context) => this.device(c)!.id
    const guard = unlockedOnly(this.opts.lock, deviceOf)
    const app = createApi(this.opts.hosts, {
      calendar: this.opts.calendar,
      phoneClient: true,
      auth: (c) => this.device(c) !== undefined,
      store: this.opts.store,
      files: this.opts.files,
      teams: this.opts.teams,
      tickets: this.opts.tickets,
      workflows: this.opts.workflows,
      ...(this.opts.channels ? { channels: this.opts.channels } : {}),
      ...(this.opts.botTools ? { botTools: this.opts.botTools } : {}),
      ...(this.opts.knowledge ? { knowledge: this.opts.knowledge } : {}),
      unlocked: (c) => this.opts.lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)),
      runner: this.opts.runner,
      suggestions: this.opts.suggestions,
      chatImage: this.opts.chatImage,
      ...(this.opts.devices ? { devices: this.opts.devices } : {}),
      ...(this.opts.video ? { video: this.opts.video } : {}),
      before: (a: Hono) => {
        if (gate)
          a.use('*', async (c, next) => {
            if (await gate(c.req.header('cf-access-jwt-assertion'))) return next()
            return c.json(
              { code: 'forbidden', message: 'Cloudflare Access authentication is required.' } satisfies ApiError,
              403,
            )
          })
        a.post('/api/v1/pair', async (c) => {
          const body = ClaimRequest.safeParse(await c.req.json().catch(() => null))
          if (!body.success)
            return c.json(
              { code: 'bad_request', message: 'A code and a device name are required.' } satisfies ApiError,
              400,
            )
          const native = body.data.client === 'app'
          // Receiving the token in the body is open only to the native app. A page in a browser attaches an origin.
          if (native && c.req.header('origin') !== undefined)
            return c.json(
              { code: 'forbidden', message: 'This registration is available only in the app.' } satisfies ApiError,
              403,
            )
          try {
            const { token, device } = this.opts.remote.claim(body.data.code, body.data.name)
            if (native) {
              c.header('cache-control', 'no-store')
              this.opts.log(`device registered (app): ${device.id}`)
              return c.json({ ...this.who(device.name), token } satisfies AppPaired)
            }
            c.header('set-cookie', `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${YEAR}`)
            this.opts.log(`device registered: ${device.id}`)
            return c.json(this.who(device.name))
          } catch (e) {
            if (e instanceof ClaimRefused)
              return c.json({ code: 'pairing_failed', message: e.message } satisfies ApiError, 400)
            throw e
          }
        })
      },
    })
    app.get('/api/v1/whoami', (c) => c.json(this.who(this.device(c)!.name)))
    // A device can only revoke its own registration. Others are revoked in /devices after opening the admin lock.
    app.delete('/api/v1/pair', (c) => {
      this.opts.remote.revoke(deviceOf(c))
      return c.json({ ok: true })
    })
    let bound = 0
    mountUnlockRoutes(
      app,
      this.opts.lock,
      deviceOf,
      originOf(() => origins(bound)),
    )
    this.mountAdmin(app, gate ? 'cloudflare' : 'tailscale', deviceOf, guard)
    if (this.opts.push) mountPushRoutes(app, this.opts.push, (c) => this.device(c)!.id)
    mountReviewRoutes(app, this.opts.review)
    mountWorktreeRoutes(app, this.opts.worktrees, (c) =>
      this.opts.lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)),
    )
    mountAwakeRoutes(app, this.opts.awake)
    if (this.opts.logs) mountLogRoutes(app, this.opts.logs, { phone: true })
    mountMachineRoutes(app, this.opts.hosts, (c) => this.opts.lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)))
    const { browser, computer, connections } = this.opts
    if (browser) {
      const { service, agents, lent, picker, send } = browser
      mountBrowserRoutes(app, service, agents, { phone: { lent, deviceOf, picker }, send })
      mountMineRoutes(app, service, lent, {
        unlocked: (c) => this.opts.lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)),
        deviceOf,
      })
    }
    if (computer) mountComputerRoutes(app, computer)
    if (connections) {
      const phone = {
        unlocked: (c: Context) => this.opts.lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)),
        deviceOf,
      }
      mountConnectionRoutes(app, connections.store, connections.terminals, phone)
      mountRemoteFileRoutes(app, connections.files, phone)
    }
    if (this.opts.webRoot) {
      // Make the service worker and manifest be checked every time so the installed app (PWA) gets a new build right away.
      // Keep the app shell (HTML, including the SPA fallback) out of the HTTP cache too.
      app.use('/*', htmlNoCache)
      app.use('/sw.js', noCache)
      app.use('/manifest.webmanifest', noCache)
      app.use('/*', serveStatic({ root: this.opts.webRoot }))
      app.get('*', serveStatic({ root: this.opts.webRoot, path: 'index.html' }))
    }
    this.opts.onRoutes?.('phone', app.routes)
    const ws = this.opts.createWs(
      (req) => {
        const d = this.opts.remote.verify(deviceToken(req.headers.authorization, req.headers.cookie))
        return d ? { kind: 'device', id: d.id } : undefined
      },
      () => origins(bound),
    )
    const server = createServer(httpTimeouts, getRequestListener(app.fetch))
    server.on(
      'upgrade',
      gate
        ? (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
            const h = req.headers['cf-access-jwt-assertion']
            void gate(Array.isArray(h) ? h[0] : h)
              .catch(() => false)
              .then((ok) => {
                if (ok) return ws.handleUpgrade(req, socket, head)
                socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
              })
              .catch(() => socket.destroy())
          }
        : ws.handleUpgrade,
    )
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    }).catch((e: unknown) => {
      ws.close()
      throw e
    })
    this.handlers.add(ws)
    bound = (server.address() as AddressInfo).port
    this.opts.log(`external port open: 127.0.0.1:${bound}`)
    return {
      port: bound,
      close: async () => {
        this.handlers.delete(ws)
        ws.close()
        server.closeAllConnections()
        await new Promise<void>((r) => server.close(() => r()))
      },
    }
  }

  private mountAdmin(app: Hono, via: Via, deviceOf: (c: Context) => string, guard: MiddlewareHandler): void {
    if (!this.admin) return
    const { mount, cloudflare } = this.admin
    mountLocked(
      app,
      (a) => {
        guardCut(a, {
          via,
          deviceOf,
          cloudflare: () => cloudflare.status(),
          patchRemote: (p) => this.patch(p),
          patchCloudflare: (p) => cloudflare.patch(p),
          remoteStatus: () => this.status(),
          cloudflareStatus: () => cloudflare.status(),
          log: this.opts.log,
        })
        mount(a)
      },
      guard,
    )
  }

  private async stopListener(): Promise<void> {
    const l = this.main
    this.main = undefined
    this.port = undefined
    await l?.close()
  }
}

/** Remote settings and registered device management. */
export function mountRemoteRoutes(app: Hono, ext: ExternalAccess, remote: RemoteAccess): void {
  app.get('/api/v1/remote', async (c) => c.json(await ext.status()))
  app.patch('/api/v1/remote', async (c) => {
    const body = RemoteSettingsPatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'The setting value is not valid.' } satisfies ApiError, 400)
    return c.json(await ext.patch(body.data))
  })
  app.post('/api/v1/remote/code', (c) => {
    const code = ext.pairCode(c.req.query('route'))
    if (!code)
      return c.json(
        { code: 'bad_request', message: 'The selected connection address cannot be used.' } satisfies ApiError,
        400,
      )
    return c.json(code)
  })
  app.get('/api/v1/devices', (c) => c.json(remote.list()))
  app.delete('/api/v1/devices/:id', (c) => {
    remote.revoke(c.req.param('id'))
    return c.json({ ok: true })
  })
}
