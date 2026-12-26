import {
  alertText,
  AppPushInput,
  PushSubscribeInput,
  type Alert,
  type ApiError,
  type AppPushStatus,
  type PushStatus,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { NativePush, type AppSub, type Post, type Sent } from './native-push.js'
import type { Store } from '../storage/store.js'
import { encryptPayload, generateVapidKeys, vapidAuth, type VapidKeys } from './web-push.js'

type WebSub = PushSubscribeInput & { deviceId: string; createdAt: number }
type Sub = WebSub | AppSub
const isApp = (s: Sub): s is AppSub => 'platform' in s

export type PushOptions = {
  store: Pick<Store, 'getSetting' | 'setSetting' | 'pushSubscriptions'>
  fetch?: typeof globalThis.fetch
  /** Folder of the keys used to send to the phone app. The user puts the keys there. */
  keyDir: string
  apns?: Post
  log(line: string): void
  now?: () => number
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const SUBJECT = 'https://krill.invalid'

/** The push body read by the phone's service worker. Trimmed to fit one encrypted record (long decision and alert text). */
export function pushPayload(a: Alert, lang: 'en' | 'ko'): string {
  const t = alertText(lang, a)
  return JSON.stringify({
    title: clip(t.title, 120),
    body: clip(t.body, 400),
    tag: a.tag,
    kind: a.kind,
    ...(a.space ? { space: a.space } : {}),
    ...(a.chat ? { chat: a.chat } : {}),
  })
}

/** Keeps one registration per phone (device) and sends alerts in the device's language: encrypted web push for the web, APNs and FCM for the app. */
export class PushService {
  private readonly keys: VapidKeys
  private subs = new Map<string, Sub>()
  private readonly fetch: typeof globalThis.fetch
  private readonly now: () => number
  private readonly native: NativePush

  constructor(private readonly o: PushOptions) {
    this.fetch = o.fetch ?? globalThis.fetch
    this.now = o.now ?? Date.now
    this.native = new NativePush({
      keyDir: o.keyDir,
      now: this.now,
      ...(o.apns ? { apns: o.apns } : {}),
      ...(o.fetch ? { fetch: o.fetch } : {}),
    })
    let keys = o.store.getSetting<VapidKeys | null>('push.vapid', null)
    if (!keys) {
      keys = generateVapidKeys()
      o.store.setSetting('push.vapid', keys)
    }
    this.keys = keys
    for (const s of o.store.pushSubscriptions.list() as Sub[]) this.subs.set(s.deviceId, s)
  }

  publicKey(): string {
    return this.keys.publicKey
  }

  status(deviceId: string): PushStatus {
    return { publicKey: this.keys.publicKey, subscribed: this.subs.has(deviceId) }
  }

  appStatus(deviceId: string): AppPushStatus {
    const s = this.subs.get(deviceId)
    return {
      subscribed: !!s && isApp(s),
      ready: { ios: this.native.ready('ios'), android: this.native.ready('android') },
    }
  }

  has(): boolean {
    return this.subs.size > 0
  }

  subscribe(deviceId: string, input: PushSubscribeInput | AppPushInput): void {
    const s: Sub = { ...input, deviceId, createdAt: this.now() }
    this.o.store.pushSubscriptions.save(deviceId, s, s.createdAt)
    this.subs.set(deviceId, s)
  }

  unsubscribe(deviceId: string): void {
    if (!this.subs.has(deviceId)) return
    this.o.store.pushSubscriptions.delete(deviceId)
    this.subs.delete(deviceId)
  }

  /** Revoking a device also deletes its subscription. */
  dropDevice(deviceId: string): void {
    this.unsubscribe(deviceId)
  }

  /** Sends to every subscription (or only the `only` device). A slow device does not hold up the others. */
  async send(alert: Alert, opts: { only?: string; timeoutMs?: number } = {}): Promise<void> {
    const targets = [...this.subs.values()].filter((s) => !opts.only || s.deviceId === opts.only)
    const timeoutMs = opts.timeoutMs ?? 10_000
    await Promise.all(targets.map((s) => (isApp(s) ? this.app(s, alert, timeoutMs) : this.one(s, alert, timeoutMs))))
  }

  /** Sends a test notification to the app and returns the result. */
  async testApp(deviceId: string): Promise<Sent | undefined> {
    const s = this.subs.get(deviceId)
    return s && isApp(s) ? this.app(s, { kind: 'test', tag: 'krill-test' }, 10_000) : undefined
  }

  private async app(s: AppSub, alert: Alert, timeoutMs: number): Promise<Sent> {
    const r = await this.native.send(s, alert, timeoutMs)
    if (r.kind === 'gone') {
      this.o.log(`app notification registration expired, deleting it (${s.platform})`)
      const now = this.subs.get(s.deviceId)
      if (now && isApp(now) && now.token === s.token) this.unsubscribe(s.deviceId)
    } else if (r.kind === 'failed') this.o.log(`could not send app notification (${s.platform}): ${r.why}`)
    return r
  }

  private async one(s: WebSub, alert: Alert, timeoutMs: number): Promise<void> {
    const host = new URL(s.endpoint).host
    try {
      const body = encryptPayload(Buffer.from(pushPayload(alert, s.lang)), s.keys)
      const urgent = alert.kind === 'needsYou' || alert.kind === 'inbox' || alert.kind === 'test'
      let timer: ReturnType<typeof setTimeout> | undefined
      // Also set a time limit so a fetch that ignores the signal does not block. Clear the timer when done.
      const res = await Promise.race([
        this.fetch(s.endpoint, {
          method: 'POST',
          headers: {
            authorization: vapidAuth(s.endpoint, this.keys, SUBJECT, Math.floor(this.now() / 1000)),
            'content-encoding': 'aes128gcm',
            'content-type': 'application/octet-stream',
            ttl: '3600',
            urgency: urgent ? 'high' : 'normal',
          },
          body: new Uint8Array(body),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error',
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timed out')), timeoutMs)
        }),
      ]).finally(() => clearTimeout(timer))
      if (res.status === 404 || res.status === 410) {
        this.o.log(`push subscription expired, deleting it (${host})`)
        // If the same device subscribed anew meanwhile, keep that one.
        const now = this.subs.get(s.deviceId)
        if (now && !isApp(now) && now.endpoint === s.endpoint) this.unsubscribe(s.deviceId)
      } else if (!res.ok) this.o.log(`could not send push (${host}): HTTP ${res.status}`)
    } catch (e) {
      this.o.log(`could not send push (${host}): ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

/** Push routes for phones only. deviceOf is the device id found from the device cookie (always present, since this is after authentication). */
export function mountPushRoutes(app: Hono, push: PushService, deviceOf: (c: Context) => string): void {
  app.get('/api/v1/push', (c) => c.json(push.status(deviceOf(c))))
  app.post('/api/v1/push/subscribe', async (c) => {
    const body = PushSubscribeInput.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json(
        { code: 'bad_request', message: 'The push subscription is not in the right format.' } satisfies ApiError,
        400,
      )
    push.subscribe(deviceOf(c), body.data)
    return c.json(push.status(deviceOf(c)))
  })
  app.delete('/api/v1/push/subscribe', (c) => {
    push.unsubscribe(deviceOf(c))
    return c.json(push.status(deviceOf(c)))
  })
  // The phone app. Kept at a different address from web push, so older servers show a 404.
  app.get('/api/v1/push/app', (c) => c.json(push.appStatus(deviceOf(c))))
  app.post('/api/v1/push/app', async (c) => {
    const body = AppPushInput.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json(
        {
          code: 'bad_request',
          message: 'The app notification registration is not in the right format.',
        } satisfies ApiError,
        400,
      )
    push.subscribe(deviceOf(c), body.data)
    return c.json(push.appStatus(deviceOf(c)))
  })
  app.delete('/api/v1/push/app', (c) => {
    push.unsubscribe(deviceOf(c))
    return c.json(push.appStatus(deviceOf(c)))
  })
  app.post('/api/v1/push/app/test', async (c) => {
    const r = await push.testApp(deviceOf(c))
    if (!r)
      return c.json(
        { code: 'bad_request', message: 'Notifications are not turned on for this device.' } satisfies ApiError,
        400,
      )
    if (r.kind === 'ok') return c.json({ ok: true })
    const message =
      r.kind === 'gone' ? "The phone's notification address no longer works. Turn notifications on again." : r.why
    return c.json({ code: 'push_failed', message } satisfies ApiError, 502)
  })
  app.post('/api/v1/push/test', async (c) => {
    const id = deviceOf(c)
    if (!push.status(id).subscribed)
      return c.json(
        { code: 'bad_request', message: 'Notifications are not turned on for this device.' } satisfies ApiError,
        400,
      )
    await push.send({ kind: 'test', tag: 'krill-test' }, { only: id })
    return c.json({ ok: true })
  })
}
