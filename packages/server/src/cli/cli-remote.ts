import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { httpTimeouts } from '../shared/http-timeouts.js'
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

/** Whether a tailscale serve entry was turned on. An entry left by an app that quit without registrations is removed next time. */
const SERVING = 'cliRemoteServing'

/** The install command cannot be made. */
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
  /** Local port. Default 47803; 0 for a free port. */
  port: number
  /** Command bundle folder. Without it, installing on other devices is not possible. */
  bundleDir: string | undefined
  /** How often to retry when devices are registered but opening failed. */
  retryMs: number
  log(line: string): void
}

/**
 * The door where the pitter command on other devices comes in (design: krill-cli-remote). It has only the command routes and install files, no screen.
 * Only while there is a registration or a live code, it opens a dedicated port on 127.0.0.1 and publishes it to the tailnet with tailscale serve.
 */
export class CliRemote {
  private open: { port: number; url: string; close(): Promise<void> } | undefined
  private files: InstallFiles | undefined
  private work: Promise<void> = Promise.resolve()
  private expiry: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private lastError = ''
  private closed = false
  /** Connections of requests in progress. Cut on revoke. */
  private readonly active = new Map<string, Set<Socket>>()

  constructor(private readonly o: CliRemoteOptions) {
    o.devices.on('changed', () => void this.sync())
    o.devices.on('revoked', (hostId: string) => {
      for (const s of this.active.get(hostId) ?? []) s.destroy()
    })
  }

  /** Makes the command to run on the device. Without a way in, no code is created. */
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

  /** Opens or closes the door to match the registrations. The app keeps running if it fails, and it retries because Tailscale may start late. */
  async sync(): Promise<void> {
    clearTimeout(this.retry)
    try {
      await this.run(() => (this.o.devices.needed ? this.start() : this.stop()))
      this.lastError = ''
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (message !== this.lastError) this.o.log(`command access from other devices failed: ${message}`)
      this.lastError = message
      if (this.closed || (e instanceof InstallRefused && e.code === 'cli_no_bundle')) return
      clearTimeout(this.retry)
      this.retry = setTimeout(() => void this.sync(), this.o.retryMs)
      this.retry.unref()
    }
  }

  /** Server shutdown. With registrations, the serve entry stays so the next run uses the same address. */
  async close(): Promise<void> {
    this.closed = true
    clearTimeout(this.expiry)
    clearTimeout(this.retry)
    await this.work
    await this.open?.close()
    this.open = undefined
  }

  /** Opens and closes one at a time. */
  private run(step: () => Promise<void>): Promise<void> {
    const next = this.work.then(() => (this.closed ? undefined : step()))
    this.work = next.catch(() => undefined)
    return next
  }

  private load(): InstallFiles {
    try {
      if (this.o.bundleDir !== undefined) return (this.files ??= readInstallFiles(this.o.bundleDir))
    } catch (e) {
      this.o.log(`could not read the command bundle: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`)
    }
    throw new InstallRefused('cli_no_bundle', 'This Pitter does not include the command to install on other devices.')
  }

  /** If already open, leaves it. When creating a code (fresh), asks Tailscale again whether the address is still right. */
  private async start(fresh = false): Promise<void> {
    if (this.open && !fresh) return
    const files = this.load()
    const ts = await this.o.tailscale.status()
    if (!ts.ok)
      throw new InstallRefused(
        `cli_tailscale_${ts.reason}`,
        ts.error ?? 'Tailscale is missing. Install the Tailscale app and sign in.',
      )
    if (fresh && ts.stopped) throw new InstallRefused('cli_tailscale_error', 'Tailscale is off or signed out.')
    if (this.open?.url === ts.url) return
    // The device name changed. The old address no longer works, so open again at the new one.
    await this.open?.close()
    this.open = undefined
    const server = createServer(httpTimeouts, getRequestListener(this.app(files, ts.url).fetch))
    await new Promise<void>((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) =>
        reject(
          e.code === 'EADDRINUSE'
            ? new InstallRefused('cli_port_busy', `Another program is using port ${this.o.port}.`)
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
    this.o.log(`command port for other devices open: 127.0.0.1:${port}`)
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
    // Use only the address Tailscale reported, not the one in the request header.
    text('/install.sh', files.sh.replaceAll('__PITTER_URL__', url))
    text('/install.ps1', files.ps1.replaceAll('__PITTER_URL__', url))
    text('/pitter.mjs', files.bundle.files['krill.mjs']!)
    app.get('/bundle', (c) => c.json(files.bundle))
    app.post('/claim', async (c) => {
      const body = z.object({ code: z.string() }).safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'A code is required.' } satisfies ApiError, 400)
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
    app.notFound((c) => c.json({ code: 'not_found', message: 'Unknown path.' } satisfies ApiError, 404))
    return app as unknown as Hono
  }
}

/** Installing the command on other devices, its permitted scope, and revoking it. Phones must open the lock. */
export function mountCliDeviceRoutes(app: Hono, hosts: HostsService, devices: CliDevices, remote: CliRemote): void {
  const path = '/api/v1/hosts/:id/cli'
  app.get('/api/v1/cli-devices', (c) => c.json({ devices: devices.list() }))
  app.post(path, async (c) => {
    const id = c.req.param('id')
    try {
      hosts.connection(id)
      if (hosts.summaries().find((h) => h.id === id)?.isLocal)
        return c.json({ code: 'bad_request', message: 'This computer already has it.' } satisfies ApiError, 400)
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
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'The setting value is not valid.' } satisfies ApiError, 400)
    devices.setEverywhere(c.req.param('id'), body.data.everywhere)
    return c.json({ ok: true })
  })
  app.delete(path, async (c) => {
    devices.revoke(c.req.param('id'))
    await remote.sync()
    return c.json({ ok: true })
  })
}
