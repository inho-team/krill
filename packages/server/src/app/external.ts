import type { ChannelService } from '../channels/channels.js'
import type { BotTools } from '../channels/bot-tools.js'
import type { CalendarService } from '../schedule/calendar.js'
import type { ReadImage } from '../agents/visual-routes.js'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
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
/** 이름을 바꾸기 전에 등록한 폰의 쿠키. 계속 받아 다시 등록하지 않게 한다. */
const OLD_COOKIE = 'krill_device'
const YEAR = 365 * 24 * 3600

/**
 * 기기 토큰. 앱은 Authorization 헤더로, 웹은 쿠키로 보낸다.
 * 헤더가 있으면 그 값만 본다. 틀린 헤더를 쿠키로 대신하지 않는다.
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
  /** 원격 관리의 추가 잠금. */
  lock: AdminLock
  tailscale: Tailscale
  hosts: HostsService
  worktrees: WorktreeService
  /** 이 컴퓨터의 잠자기 막기. 데스크톱 앱이 넘긴다. */
  awake?: Awake | undefined
  /** 앱과 시뮬레이터의 최근 로그. */
  logs?: LogService | undefined
  review: ReviewDeps
  teams: TeamsService
  tickets: TicketsService
  workflows: WorkflowsService
  channels?: ChannelService
  /** 봇이 만든 도구. 폰에서는 관리 잠금을 푼 뒤에 승인한다. */
  botTools?: BotTools
  runner: WorkflowRunner
  /** 기기 칸. 폰도 기기 탭을 열고 조작한다. */
  devices?: DeviceService
  push?: PushService
  /** 에이전트 공간. 폰에서 이어받고 돌려준다. */
  browser?: {
    service: BrowserService
    agents: BrowserAgents
    lent: LentTabs
    picker: RemotePicker
    /** 고른 요소를 채팅에 보낸다. */
    send(m: BrowserSend): Promise<void>
  }
  suggestions?: (enabled: boolean) => void
  /** 채팅 메시지에 붙인 그림. */
  chatImage: ReadImage
  /** 앱 조작. 폰에서 답하고 멈춘다. */
  computer?: ComputerControl
  /** 영상 작업. 폰에서도 같은 API로 보고 시작하고 취소한다. */
  video?: VideoService
  /** 지식. 폰에서는 지우기와 AI 전송 바꾸기만 관리 잠금 뒤에 둔다. */
  knowledge?: KnowledgeService
  /** 연결 목록과 SSH 터미널. 폰에서 고치기와 운영 연결은 관리 잠금 뒤에 둔다. */
  connections?: { store: ConnectionsStore; terminals: SshTerminals; files: FileServices }
  /** 외부 포트용 WebSocket 처리기를 만든다(기기 쿠키 인증, 외부 출처만). */
  createWs(authorize: (req: IncomingMessage) => WsIdentity | undefined, origins: () => string[]): WsHandler
  /** 외부 로컬 포트. 기본 47801, 0이면 빈 포트. */
  port: number
  webRoot?: string
  onRoutes?: OnRoutes
  log(line: string): void
}

/**
 * 외부 접속(설계 6.2). 켜면 127.0.0.1의 외부 전용 포트를 열고 `tailscale serve`가 https로 내보낸다.
 * 외부 포트는 기기 토큰(앱은 Bearer, 웹은 쿠키)만 받는다(세션 토큰 무시). 기기·접속 관리는 추가 잠금을 푼 기기만 한다.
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

  /** Tailscale 주소가 없을 때 등록 코드에 쓸 다른 외부 주소(Cloudflare). */
  setAltUrl(f: () => string | undefined): void {
    this.altUrl = f
  }

  /** 맥 창과 함께 쓰는 관리 API. 여기로 붙는 경로는 모두 잠금 뒤에 놓인다. 포트를 열기 전에 부른다. */
  setAdmin(mount: (app: Hono) => void, cloudflare: CloudflareAccess): void {
    this.admin = { mount, cloudflare }
  }

  /** 시작할 때 설정이 켜져 있으면 다시 연다. */
  async resume(): Promise<void> {
    if (this.opts.store.getSetting('remoteEnabled', false))
      await this.open().catch((e: unknown) => this.opts.log(`외부 접속 열기 실패: ${(e as Error).message}`))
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

  /** 외부 리스너를 닫는다(서버 종료). tailscale serve는 설정대로 남겨 다음 실행이 같은 주소를 쓴다. */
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
        .catch((e: unknown) => this.opts.log(`tailscale serve 끄기 실패: ${(e as Error).message}`))
    this.url = undefined
    await this.stopListener()
  }

  /** 기기 whoami: 이름과 폰 크기 안내에 쓸 설정. */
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
   * 기기 토큰으로 인증하는 외부 리스너를 127.0.0.1에 연다. gate가 있으면 모든 요청과
   * WebSocket 업그레이드에서 먼저 Access JWT를 확인한다(Cloudflare 포트).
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
            return c.json({ code: 'forbidden', message: 'Cloudflare Access 인증이 필요하다.' } satisfies ApiError, 403)
          })
        a.post('/api/v1/pair', async (c) => {
          const body = ClaimRequest.safeParse(await c.req.json().catch(() => null))
          if (!body.success)
            return c.json({ code: 'bad_request', message: '코드와 기기 이름이 필요하다.' } satisfies ApiError, 400)
          const native = body.data.client === 'app'
          // 토큰을 본문으로 받는 길은 네이티브 앱에만 연다. 브라우저의 페이지는 출처를 붙인다.
          if (native && c.req.header('origin') !== undefined)
            return c.json({ code: 'forbidden', message: '앱에서만 쓸 수 있는 등록이다.' } satisfies ApiError, 403)
          try {
            const { token, device } = this.opts.remote.claim(body.data.code, body.data.name)
            if (native) {
              c.header('cache-control', 'no-store')
              this.opts.log(`기기 등록(앱): ${device.id}`)
              return c.json({ ...this.who(device.name), token } satisfies AppPaired)
            }
            c.header('set-cookie', `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${YEAR}`)
            this.opts.log(`기기 등록: ${device.id}`)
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
    // 기기가 자기 등록만 해제한다. 다른 기기는 관리 잠금을 풀고 /devices에서 해제한다.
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
      // 설치한 앱(PWA)이 새 빌드를 바로 받도록 서비스 워커·매니페스트는 매번 확인하게 한다.
      // 화면 껍데기(HTML, SPA 대체 응답 포함)도 HTTP 캐시에 남지 않게 한다.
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
    const server = createServer(getRequestListener(app.fetch))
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
    this.opts.log(`외부 포트 열림: 127.0.0.1:${bound}`)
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

/** 원격 설정·등록 기기 관리. */
export function mountRemoteRoutes(app: Hono, ext: ExternalAccess, remote: RemoteAccess): void {
  app.get('/api/v1/remote', async (c) => c.json(await ext.status()))
  app.patch('/api/v1/remote', async (c) => {
    const body = RemoteSettingsPatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '설정 값이 맞지 않다.' } satisfies ApiError, 400)
    return c.json(await ext.patch(body.data))
  })
  app.post('/api/v1/remote/code', (c) => {
    const code = ext.pairCode(c.req.query('route'))
    if (!code)
      return c.json({ code: 'bad_request', message: '선택한 연결 주소를 사용할 수 없습니다.' } satisfies ApiError, 400)
    return c.json(code)
  })
  app.get('/api/v1/devices', (c) => c.json(remote.list()))
  app.delete('/api/v1/devices/:id', (c) => {
    remote.revoke(c.req.param('id'))
    return c.json({ ok: true })
  })
}
