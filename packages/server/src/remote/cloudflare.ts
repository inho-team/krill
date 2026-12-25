// Cloudflare 공개(설계 6.2). 사용자 터널 토큰으로 cloudflared를 띄우고, 전용 외부 포트는
// 모든 요청에서 Cloudflare Access JWT를 확인한 뒤 Tailscale 경로와 같이 기기 쿠키를 요구한다.
import { CloudflarePatch, cloudflareIssue, type ApiError, type CloudflareStatus } from '@pitter/protocol'
import type { Hono } from 'hono'
import { createAccessVerifier, type AccessVerifier } from '../shared/access-jwt.js'
import type { Cloudflared } from './cloudflared.js'
import type { Store } from '../storage/store.js'

/** Cloudflare 포트용: Access JWT(Cf-Access-Jwt-Assertion)를 검사한다. */
export type ListenerGate = (jwt: string | undefined) => Promise<boolean>
export type Listener = { port: number; close(): Promise<void> }
/** 외부 접속 서버에서 이 파일이 쓰는 부분(external.ts가 채운다). */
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
  // 켜기·끄기·종료를 한 줄로 세워 겹친 요청이 서로의 상태를 덮지 않게 한다.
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
      /** 터널 서비스가 가리킬 로컬 포트(기본 47802, 0이면 빈 포트). */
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

  /** 켜져 있고 포트가 열렸을 때의 공개 주소. */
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
      throw new CloudflareRefused('호스트 이름, 팀 이름, AUD 태그, 터널 토큰을 모두 넣어야 켤 수 있다.')
    this.opts.store.transaction(() => {
      this.opts.store.setSetting(KEY, next)
      if (token !== undefined) this.opts.store.setSetting(TOKEN_KEY, token)
    })
    if (!next.enabled) await this.shut()
    else if (!this.listener) await this.open()
    else {
      // 켠 채로 바꾸면 검증기와 터널을 새 값으로 바꾼다.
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
      // 포트를 열지 못해도 켜짐 설정은 남긴다(상태에 오류로 보이고, 다시 시작할 때 다시 연다).
      this.openError = (e as Error).message
      this.opts.log(`Cloudflare 포트 열기 실패: ${this.openError}`)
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

/** Cloudflare 설정. 폰에서는 잠금을 풀어야 한다. */
export function mountCloudflareRoutes(app: Hono, cf: CloudflareAccess): void {
  app.get('/api/v1/remote/cloudflare', (c) => c.json(cf.status()))
  app.patch('/api/v1/remote/cloudflare', async (c) => {
    const body = CloudflarePatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) {
      const field = cloudflareIssue(body.error)
      return c.json(
        {
          code: 'bad_request',
          message: field ? `Cloudflare 설정 값이 맞지 않다: ${field}` : 'Cloudflare 설정 값이 맞지 않다.',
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
