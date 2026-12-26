// Cloudflare publishing (design 6.2). Runs cloudflared with the user's tunnel token; the dedicated external port
// checks the Cloudflare Access JWT on every request and then requires a device cookie, as on the Tailscale route.
import { CloudflarePatch, cloudflareIssue, type ApiError, type CloudflareStatus } from '@pitter/protocol'
import type { Hono } from 'hono'
import { createAccessVerifier, type AccessVerifier } from '../shared/access-jwt.js'
import type { Cloudflared } from './cloudflared.js'
import type { Store } from '../storage/store.js'

/** For the Cloudflare port: checks the Access JWT (Cf-Access-Jwt-Assertion). */
export type ListenerGate = (jwt: string | undefined) => Promise<boolean>
export type Listener = { port: number; close(): Promise<void> }
/** The part of the external access server this file uses (filled in by external.ts). */
export type ExternalPort = {
  setAltUrl(get: () => string | undefined): void
  listen(port: number, origins: (port: number) => string[], gate?: ListenerGate): Promise<Listener>
}

type Saved = { enabled?: boolean; hostname?: string; team?: string; aud?: string }
const KEY = 'cloudflare'
const TOKEN_KEY = 'cloudflare.token'

export class CloudflareRefused extends Error {}

export class CloudflareAccess {
  private listener: Listener | undefined
  private verifier: AccessVerifier | undefined
  private openError: string | undefined
  // Turning on, turning off and shutdown run in a single line, so overlapping requests do not overwrite each other's state.
  private queue: Promise<unknown> = Promise.resolve()

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f, f)
    this.queue = run.catch(() => {})
    return run
  }

  constructor(
    private readonly opts: {
      store: Store
      ext: ExternalPort
      cloudflared: Cloudflared
      /** Local port the tunnel service points to (default 47802, 0 for a free port). */
      port: number
      fetch?: typeof fetch
      log(line: string): void
    },
  ) {
    opts.ext.setAltUrl(() => this.url())
  }

  private saved(): Saved {
    return this.opts.store.getSetting<Saved>(KEY, {})
  }

  private token(): string | undefined {
    return this.opts.store.getSetting<string | undefined>(TOKEN_KEY, undefined)
  }

  /** The public address when it is on and the port is open. */
  url(): string | undefined {
    const s = this.saved()
    return s.enabled && this.listener && s.hostname ? `https://${s.hostname}` : undefined
  }

  async resume(): Promise<void> {
    await this.serial(async () => {
      if (this.saved().enabled) await this.open()
    })
  }

  status(): CloudflareStatus {
    const s = this.saved()
    const enabled = s.enabled === true
    const run = this.opts.cloudflared.status()
    const state = !enabled ? 'off' : this.listener ? run.state : 'error'
    const error = !enabled ? undefined : this.listener ? run.error : this.openError
    const url = this.url()
    return {
      enabled,
      ...(s.hostname ? { hostname: s.hostname } : {}),
      ...(s.team ? { team: s.team } : {}),
      ...(s.aud ? { aud: s.aud } : {}),
      tokenSet: !!this.token(),
      state,
      ...(error ? { error } : {}),
      ...(url ? { url } : {}),
      ...(this.listener ? { port: this.listener.port } : {}),
    }
  }

  patch(p: CloudflarePatch): Promise<CloudflareStatus> {
    return this.serial(() => this.apply(p))
  }

  private async apply(p: CloudflarePatch): Promise<CloudflareStatus> {
    const prev = this.saved()
    const prevToken = this.token()
    const { token, enabled, ...fields } = p as Omit<CloudflarePatch, 'enabled'> & { enabled?: boolean }
    const next: Saved = { ...prev, ...fields, ...(enabled !== undefined ? { enabled } : {}) }
    const nextToken = token ?? prevToken
    if (next.enabled && (!next.hostname || !next.team || !next.aud || !nextToken))
      throw new CloudflareRefused('The host name, team name, AUD tag and tunnel token are all required to turn it on.')
    this.opts.store.transaction(() => {
      this.opts.store.setSetting(KEY, next)
      if (token !== undefined) this.opts.store.setSetting(TOKEN_KEY, token)
    })
    if (!next.enabled) await this.shut()
    else if (!this.listener) await this.open()
    else {
      // If changed while on, switch the verifier and tunnel to the new values.
      if (next.team !== prev.team || next.aud !== prev.aud) this.verifier = this.makeVerifier(next)
      if (nextToken !== prevToken) this.opts.cloudflared.start(nextToken!)
    }
    return this.status()
  }

  close(): Promise<void> {
    return this.serial(() => this.stopAll())
  }

  private async stopAll(): Promise<void> {
    await this.opts.cloudflared.stop()
    const l = this.listener
    this.listener = undefined
    await l?.close()
  }

  private makeVerifier(s: Saved): AccessVerifier {
    return createAccessVerifier({ team: s.team!, aud: s.aud!, ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}) })
  }

  private async open(): Promise<void> {
    const s = this.saved()
    const token = this.token()
    if (!s.hostname || !s.team || !s.aud || !token) return
    this.verifier = this.makeVerifier(s)
    try {
      this.listener = await this.opts.ext.listen(
        this.opts.port,
        () => {
          const h = this.saved().hostname
          return h ? [`https://${h}`] : []
        },
        (jwt) => this.verifier?.verify(jwt) ?? Promise.resolve(false),
      )
      this.openError = undefined
    } catch (e) {
      // Even if the port cannot be opened, keep the on setting (the status shows the error, and it opens again on restart).
      this.openError = (e as Error).message
      this.opts.log(`could not open the Cloudflare port: ${this.openError}`)
      return
    }
    this.opts.cloudflared.start(token)
  }

  private async shut(): Promise<void> {
    this.verifier = undefined
    this.openError = undefined
    await this.stopAll()
  }
}

/** Cloudflare settings. Phones must open the lock. */
export function mountCloudflareRoutes(app: Hono, cf: CloudflareAccess): void {
  app.get('/api/v1/remote/cloudflare', (c) => c.json(cf.status()))
  app.patch('/api/v1/remote/cloudflare', async (c) => {
    const body = CloudflarePatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) {
      const field = cloudflareIssue(body.error)
      return c.json(
        {
          code: 'bad_request',
          message: field ? `Cloudflare setting is not valid: ${field}` : 'The Cloudflare settings are not valid.',
          ...(field ? { field } : {}),
        } satisfies ApiError,
        400,
      )
    }
    try {
      return c.json(await cf.patch(body.data))
    } catch (e) {
      if (e instanceof CloudflareRefused)
        return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
      throw e
    }
  })
}
