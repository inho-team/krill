import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import {
  ClaimRequest,
  RemoteSettingsPatch,
  type ApiError,
  type PairCode,
  type RemoteStatus,
  type WhoAmI,
} from '@krill/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { cookieValue, createApi } from './http.js'
import type { TeamsService } from './teams.js'
import type { TicketsService } from './tickets.js'
import type { WorkflowsService } from './workflows.js'
import type { WorkflowRunner } from './teams-routes.js'
import type { BrowserAgents } from './browser-agent.js'
import { mountBrowserRoutes } from './browser-routes.js'
import type { ComputerControl } from './computer-control.js'
import { mountComputerRoutes } from './computer-routes.js'
import type { BrowserService } from './browser.js'
import type { DeviceService } from './devices.js'
import type { HostsService } from './hosts-service.js'
import { ClaimRefused, type RemoteAccess } from './remote.js'
import type { Store } from './store.js'
import type { Tailscale } from './tailscale.js'
import type { WsIdentity } from './ws.js'
import { mountPushRoutes, type PushService } from './push.js'

const COOKIE = 'krill_device'
const YEAR = 365 * 24 * 3600

const noCache: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('cache-control', 'no-cache')
}

const htmlNoCache: MiddlewareHandler = async (c, next) => {
  await next()
  if (c.res.headers.get('content-type')?.startsWith('text/html')) c.header('cache-control', 'no-cache')
}

/** Cloudflare 포트용: Access JWT(Cf-Access-Jwt-Assertion)를 검사한다. */
export type ListenerGate = (jwt: string | undefined) => Promise<boolean>
export type Listener = { port: number; close(): Promise<void> }

type WsHandler = {
  handleUpgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void
  closeDevice(id: string): void
  close(): void
}

export type ExternalOptions = {
  store: Store
  remote: RemoteAccess
  tailscale: Tailscale
  hosts: HostsService
  teams: TeamsService
  tickets: TicketsService
  workflows: WorkflowsService
  runner: WorkflowRunner
  /** 기기 칸. 폰도 기기 탭을 열고 조작한다. */
  devices?: DeviceService
  push?: PushService
  /** 에이전트 공간. 폰에서 이어받고 돌려준다. */
  browser?: { service: BrowserService; agents: BrowserAgents }
  /** 앱 조작. 폰에서 답하고 멈춘다. */
  computer?: ComputerControl
  /** 외부 포트용 WebSocket 처리기를 만든다(기기 쿠키 인증, 외부 출처만). */
  createWs(authorize: (req: IncomingMessage) => WsIdentity | undefined, origins: () => string[]): WsHandler
  /** 외부 로컬 포트. 기본 47801, 0이면 빈 포트. */
  port: number
  webRoot?: string
  log(line: string): void
}

/**
 * 외부 접속(설계 6.2). 켜면 127.0.0.1의 외부 전용 포트를 열고 `tailscale serve`가 https로 내보낸다.
 * 외부 포트는 기기 쿠키만 받는다(세션 토큰 무시). 기기 등록·원격 설정은 로컬 창 API로만 한다.
 */
export class ExternalAccess {
  private main: Listener | undefined
  private port: number | undefined
  private url: string | undefined
  private tailscaleState: Pick<RemoteStatus, 'tailscale' | 'error'> = { tailscale: 'missing' }
  private readonly handlers = new Set<WsHandler>()
  private altUrl: (() => string | undefined) | undefined

  constructor(private readonly opts: ExternalOptions) {
    opts.remote.on('revoked', (id: string) => {
      for (const h of this.handlers) h.closeDevice(id)
    })
  }

  /** Tailscale 주소가 없을 때 등록 코드에 쓸 다른 외부 주소(Cloudflare). */
  setAltUrl(f: () => string | undefined): void {
    this.altUrl = f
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
    if (p.keepPhoneSize !== undefined) this.opts.store.setSetting('keepPhoneSize', p.keepPhoneSize)
    if (p.restoreMinutes !== undefined) this.opts.store.setSetting('restoreMinutes', p.restoreMinutes)
    if (p.enabled !== undefined) {
      this.opts.store.setSetting('remoteEnabled', p.enabled)
      if (p.enabled) await this.open()
      else await this.shut()
    }
    return this.status()
  }

  pairCode(): PairCode {
    const c = this.opts.remote.createCode()
    const base = this.url ?? this.altUrl?.()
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
    }
  }

  private device(c: Context) {
    return this.opts.remote.verify(cookieValue(c.req.header('cookie'), COOKIE))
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
   * 기기 쿠키로 인증하는 외부 리스너를 127.0.0.1에 연다. gate가 있으면 모든 요청과
   * WebSocket 업그레이드에서 먼저 Access JWT를 확인한다(Cloudflare 포트).
   */
  async listen(port: number, origins: (port: number) => string[], gate?: ListenerGate): Promise<Listener> {
    const app = createApi(this.opts.hosts, {
      auth: (c) => this.device(c) !== undefined,
      log: this.opts.log,
      store: this.opts.store,
      teams: this.opts.teams,
      tickets: this.opts.tickets,
      workflows: this.opts.workflows,
      runner: this.opts.runner,
      ...(this.opts.devices ? { devices: this.opts.devices, phoneClient: true } : {}),
      before: (a: Hono) => {
        if (gate)
          a.use('*', async (c, next) => {
            if (await gate(c.req.header('cf-access-jwt-assertion'))) return next()
            return c.json({ code: 'forbidden', message: 'Cloudflare Access 인증이 필요하다.' } satisfies ApiError, 403)
          })
        // 폰은 orca 기기를 더하거나 지우지 못한다(설정은 맥 창에서만).
        // git 동작(/api/v1/hosts/:id/git/*)은 막지 않는다(모바일 Changes 화면).
        a.on(['POST', 'DELETE'], ['/api/v1/hosts', '/api/v1/hosts/local', '/api/v1/hosts/:id'], (c) =>
          c.json({ code: 'forbidden', message: '폰에서는 기기를 더하거나 지울 수 없다.' } satisfies ApiError, 403),
        )
        a.post('/api/v1/pair', async (c) => {
          const body = ClaimRequest.safeParse(await c.req.json().catch(() => null))
          if (!body.success)
            return c.json({ code: 'bad_request', message: '코드와 기기 이름이 필요하다.' } satisfies ApiError, 400)
          try {
            const { token, device } = this.opts.remote.claim(body.data.code, body.data.name)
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
    if (this.opts.push) mountPushRoutes(app, this.opts.push, (c) => this.device(c)!.id)
    const { browser, computer } = this.opts
    if (browser) mountBrowserRoutes(app, browser.service, browser.agents, { phone: true })
    if (computer) mountComputerRoutes(app, computer)
    if (this.opts.webRoot) {
      // 설치한 앱(PWA)이 새 빌드를 바로 받도록 서비스 워커·매니페스트는 매번 확인하게 한다.
      // 화면 껍데기(HTML, SPA 대체 응답 포함)도 HTTP 캐시에 남지 않게 한다.
      app.use('/*', htmlNoCache)
      app.use('/sw.js', noCache)
      app.use('/manifest.webmanifest', noCache)
      app.use('/*', serveStatic({ root: this.opts.webRoot }))
      app.get('*', serveStatic({ root: this.opts.webRoot, path: 'index.html' }))
    }
    let bound = 0
    const ws = this.opts.createWs(
      (req) => {
        const d = this.opts.remote.verify(cookieValue(req.headers.cookie, COOKIE))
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

  private async stopListener(): Promise<void> {
    const l = this.main
    this.main = undefined
    this.port = undefined
    await l?.close()
  }
}

/** 로컬 창 API에 원격 설정·기기 관리를 붙인다. */
export function mountRemoteRoutes(app: Hono, ext: ExternalAccess, remote: RemoteAccess): void {
  app.get('/api/v1/whoami', (c) => c.json({ kind: 'local' } satisfies WhoAmI))
  app.get('/api/v1/remote', async (c) => c.json(await ext.status()))
  app.patch('/api/v1/remote', async (c) => {
    const body = RemoteSettingsPatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '설정 값이 맞지 않다.' } satisfies ApiError, 400)
    return c.json(await ext.patch(body.data))
  })
  app.post('/api/v1/remote/code', (c) => c.json(ext.pairCode()))
  app.get('/api/v1/devices', (c) => c.json(remote.list()))
  app.delete('/api/v1/devices/:id', (c) => {
    remote.revoke(c.req.param('id'))
    return c.json({ ok: true })
  })
}
