import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { getRequestListener } from '@hono/node-server'
import {
  CLI_VERSION_HEADER,
  OLD_CLI_VERSION_HEADER,
  type ApiError,
  type CliClaimed,
  type CliInstall,
} from '@pitter/protocol'
import { Hono, type Context } from 'hono'
import * as z from 'zod'
import { createCliRoutes, type CliServices } from './cli-access.js'
import { readInstallFiles, type InstallFiles } from './cli-bundle.js'
import type { CliDevices } from './cli-devices.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'
import { ClaimRefused } from '../shared/one-time-codes.js'
import type { Store } from '../storage/store.js'
import type { Tailscale } from '../remote/tailscale.js'

/** tailscale serve 항목을 켜 두었는가. 등록 없이 꺼진 앱이 남긴 항목을 다음에 지운다. */
const SERVING = 'cliRemoteServing'

/** 설치 명령을 만들 수 없다. */
export class InstallRefused extends Error {
  constructor(
    readonly code: Extract<ApiError['code'], `cli_${string}`>,
    message: string,
  ) {
    super(message)
  }
}

export type CliRemoteOptions = {
  devices: CliDevices
  services: CliServices
  store: Store
  tailscale: Tailscale
  /** 로컬 포트. 기본 47803, 0이면 빈 포트. */
  port: number
  /** 명령 묶음 폴더. 없으면 다른 기기에 설치할 수 없다. */
  bundleDir: string | undefined
  /** 등록된 기기가 있는데 열지 못했을 때 다시 해 보는 간격. */
  retryMs: number
  log(line: string): void
}

/**
 * 다른 기기의 pitter 명령이 들어오는 문(설계: krill-cli-remote). 명령 경로와 설치 파일만 있고 화면은 없다.
 * 등록이나 살아 있는 코드가 있을 때만 127.0.0.1의 전용 포트를 열고 tailscale serve로 테일넷에 내보낸다.
 */
export class CliRemote {
  private open: { port: number; url: string; close(): Promise<void> } | undefined
  private files: InstallFiles | undefined
  private work: Promise<void> = Promise.resolve()
  private expiry: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private lastError = ''
  private closed = false
  /** 지금 처리 중인 요청의 연결. 해제하면 끊는다. */
  private readonly active = new Map<string, Set<Socket>>()

  constructor(private readonly o: CliRemoteOptions) {
    o.devices.on('changed', () => void this.sync())
    o.devices.on('revoked', (hostId: string) => {
      for (const s of this.active.get(hostId) ?? []) s.destroy()
    })
  }

  /** 기기에서 실행할 명령을 만든다. 들어올 길이 없으면 코드를 만들지 않는다. */
  async install(hostId: string): Promise<CliInstall> {
    this.load()
    await this.run(() => this.start(true))
    const { code, expiresAt } = this.o.devices.createCode(hostId)
    clearTimeout(this.expiry)
    this.expiry = setTimeout(() => void this.sync(), expiresAt - Date.now() + 1000)
    this.expiry.unref()
    const url = this.open!.url
    return {
      code,
      expiresAt,
      mac: `curl -fsS ${url}/install.sh | sh -s -- ${code}`,
      windows: `& ([scriptblock]::Create((irm ${url}/install.ps1))) ${code}`,
    }
  }

  /** 등록에 맞춰 문을 열거나 닫는다. 실패해도 앱은 계속 돌고, Tailscale이 늦게 켜질 수 있으므로 다시 해 본다. */
  async sync(): Promise<void> {
    clearTimeout(this.retry)
    try {
      await this.run(() => (this.o.devices.needed ? this.start() : this.stop()))
      this.lastError = ''
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (message !== this.lastError) this.o.log(`다른 기기의 명령 접속 실패: ${message}`)
      this.lastError = message
      if (this.closed || (e instanceof InstallRefused && e.code === 'cli_no_bundle')) return
      clearTimeout(this.retry)
      this.retry = setTimeout(() => void this.sync(), this.o.retryMs)
      this.retry.unref()
    }
  }

  /** 서버 종료. 등록이 있으면 serve 항목은 남겨 다음 실행이 같은 주소를 쓴다. */
  async close(): Promise<void> {
    this.closed = true
    clearTimeout(this.expiry)
    clearTimeout(this.retry)
    await this.work
    await this.open?.close()
    this.open = undefined
  }

  /** 열고 닫는 일을 하나씩 한다. */
  private run(step: () => Promise<void>): Promise<void> {
    const next = this.work.then(() => (this.closed ? undefined : step()))
    this.work = next.catch(() => undefined)
    return next
  }

  private load(): InstallFiles {
    try {
      if (this.o.bundleDir !== undefined) return (this.files ??= readInstallFiles(this.o.bundleDir))
    } catch (e) {
      this.o.log(`명령 묶음을 읽지 못했다: ${(e as NodeJS.ErrnoException).code ?? '알 수 없는 오류'}`)
    }
    throw new InstallRefused('cli_no_bundle', '이 Pitter에는 다른 기기에 설치할 명령이 들어 있지 않다.')
  }

  /** 이미 열려 있으면 둔다. 코드를 만들 때(fresh)는 주소가 아직 맞는지 Tailscale에 다시 묻는다. */
  private async start(fresh = false): Promise<void> {
    if (this.open && !fresh) return
    const files = this.load()
    const ts = await this.o.tailscale.status()
    if (!ts.ok)
      throw new InstallRefused(
        `cli_tailscale_${ts.reason}`,
        ts.error ?? 'Tailscale이 없다. Tailscale 앱을 설치하고 로그인한다.',
      )
    if (fresh && ts.stopped) throw new InstallRefused('cli_tailscale_error', 'Tailscale이 꺼져 있거나 로그인이 풀렸다.')
    if (this.open?.url === ts.url) return
    // 기기 이름이 바뀌었다. 앞 주소는 더 통하지 않으므로 새 주소로 다시 연다.
    await this.open?.close()
    this.open = undefined
    const server = createServer(getRequestListener(this.app(files, ts.url).fetch))
    await new Promise<void>((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) =>
        reject(
          e.code === 'EADDRINUSE'
            ? new InstallRefused('cli_port_busy', `다른 프로그램이 ${this.o.port} 포트를 쓰고 있다.`)
            : e,
        ),
      )
      server.listen(this.o.port, '127.0.0.1', () => {
        server.removeAllListeners('error')
        resolve()
      })
    })
    const close = async () => {
      server.closeAllConnections()
      await new Promise<void>((r) => server.close(() => r()))
    }
    const { port } = server.address() as AddressInfo
    try {
      this.o.store.setSetting(SERVING, true)
      await this.o.tailscale.serve(port)
    } catch (e) {
      await close()
      throw new InstallRefused('cli_tailscale_error', (e as Error).message)
    }
    this.open = { port, url: ts.url, close }
    this.o.log(`다른 기기용 명령 포트 열림: 127.0.0.1:${port}`)
  }

  private async stop(): Promise<void> {
    const open = this.open
    this.open = undefined
    await open?.close()
    if (!this.o.store.getSetting(SERVING, false)) return
    await this.o.tailscale.unserve()
    this.o.store.setSetting(SERVING, false)
  }

  private app(files: InstallFiles, url: string): Hono {
    const app = new Hono<{ Bindings: { incoming: IncomingMessage } }>()
    const { devices } = this.o
    const token = (c: Context) => /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    app.use('*', async (c, next) => {
      await next()
      c.header(CLI_VERSION_HEADER, files.bundle.version)
      c.header(OLD_CLI_VERSION_HEADER, files.bundle.version)
    })
    const text = (path: string, body: string) =>
      app.get(path, (c) => c.body(body, 200, { 'content-type': 'text/plain; charset=utf-8' }))
    // 주소는 요청 머리글이 아니라 Tailscale이 알려 준 것만 쓴다.
    text('/install.sh', files.sh.replaceAll('__PITTER_URL__', url))
    text('/install.ps1', files.ps1.replaceAll('__PITTER_URL__', url))
    text('/pitter.mjs', files.bundle.files['krill.mjs']!)
    app.get('/bundle', (c) => c.json(files.bundle))
    app.post('/claim', async (c) => {
      const body = z.object({ code: z.string() }).safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '코드가 필요하다.' } satisfies ApiError, 400)
      try {
        return c.json(devices.claim(body.data.code) satisfies CliClaimed)
      } catch (e) {
        if (!(e instanceof ClaimRefused)) throw e
        return c.json({ code: 'pairing_failed', message: e.message } satisfies ApiError, 400)
      }
    })
    app.use('/cli/v1/*', async (c, next) => {
      const hostId = devices.verify(token(c))?.hostId
      if (hostId === undefined) return next()
      const { socket } = c.env.incoming
      const mine = this.active.get(hostId) ?? new Set<Socket>()
      this.active.set(hostId, mine.add(socket))
      try {
        await next()
      } finally {
        mine.delete(socket)
      }
    })
    app.route(
      '/cli/v1',
      createCliRoutes(this.o.services, (t) => devices.verify(t)),
    )
    app.notFound((c) => c.json({ code: 'not_found', message: '모르는 경로다.' } satisfies ApiError, 404))
    return app as unknown as Hono
  }
}

/** 다른 기기의 명령 설치, 허용 범위, 해제. 폰에서는 잠금을 풀어야 한다. */
export function mountCliDeviceRoutes(app: Hono, hosts: HostsService, devices: CliDevices, remote: CliRemote): void {
  const path = '/api/v1/hosts/:id/cli'
  app.get('/api/v1/cli-devices', (c) => c.json({ devices: devices.list() }))
  app.post(path, async (c) => {
    const id = c.req.param('id')
    try {
      hosts.connection(id)
      if (hosts.summaries().find((h) => h.id === id)?.isLocal)
        return c.json({ code: 'bad_request', message: '이 컴퓨터에는 이미 있다.' } satisfies ApiError, 400)
      return c.json(await remote.install(id))
    } catch (e) {
      if (e instanceof InstallRefused) return c.json({ code: e.code, message: e.message } satisfies ApiError, 400)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.patch(path, async (c) => {
    const body = z
      .object({ everywhere: z.boolean() })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '설정 값이 맞지 않다.' } satisfies ApiError, 400)
    devices.setEverywhere(c.req.param('id'), body.data.everywhere)
    return c.json({ ok: true })
  })
  app.delete(path, async (c) => {
    devices.revoke(c.req.param('id'))
    await remote.sync()
    return c.json({ ok: true })
  })
}
