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
  /** 폰 앱에 보낼 때 쓰는 키의 폴더. 키는 사용자가 넣는다. */
  keyDir: string
  apns?: Post
  log(line: string): void
  now?: () => number
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const SUBJECT = 'https://krill.invalid'

/** 폰의 서비스 워커가 읽는 푸시 본문. 암호화 한 레코드에 들어가게 자른다(긴 결정 문구·알림 문구). */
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

/** 폰(기기)마다 등록 하나를 두고 알림을 기기 언어로 보낸다. 웹에는 암호화한 웹 푸시로, 앱에는 APNs와 FCM으로 간다. */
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

  /** 기기를 해제하면 구독도 지운다. */
  dropDevice(deviceId: string): void {
    this.unsubscribe(deviceId)
  }

  /** 모든 구독(또는 only 기기)에 보낸다. 한 기기가 느려도 다른 기기를 막지 않는다. */
  async send(alert: Alert, opts: { only?: string; timeoutMs?: number } = {}): Promise<void> {
    const targets = [...this.subs.values()].filter((s) => !opts.only || s.deviceId === opts.only)
    const timeoutMs = opts.timeoutMs ?? 10_000
    await Promise.all(targets.map((s) => (isApp(s) ? this.app(s, alert, timeoutMs) : this.one(s, alert, timeoutMs))))
  }

  /** 앱에 시험 알림을 보내고 결과를 돌려준다. */
  async testApp(deviceId: string): Promise<Sent | undefined> {
    const s = this.subs.get(deviceId)
    return s && isApp(s) ? this.app(s, { kind: 'test', tag: 'krill-test' }, 10_000) : undefined
  }

  private async app(s: AppSub, alert: Alert, timeoutMs: number): Promise<Sent> {
    const r = await this.native.send(s, alert, timeoutMs)
    if (r.kind === 'gone') {
      this.o.log(`앱 알림 등록이 만료돼 지운다(${s.platform})`)
      const now = this.subs.get(s.deviceId)
      if (now && isApp(now) && now.token === s.token) this.unsubscribe(s.deviceId)
    } else if (r.kind === 'failed') this.o.log(`앱 알림 보내기 실패(${s.platform}): ${r.why}`)
    return r
  }

  private async one(s: WebSub, alert: Alert, timeoutMs: number): Promise<void> {
    const host = new URL(s.endpoint).host
    try {
      const body = encryptPayload(Buffer.from(pushPayload(alert, s.lang)), s.keys)
      const urgent = alert.kind === 'needsYou' || alert.kind === 'inbox' || alert.kind === 'test'
      let timer: ReturnType<typeof setTimeout> | undefined
      // 신호를 따르지 않는 fetch도 막히지 않게 시간 제한을 함께 건다. 끝나면 타이머를 지운다.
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
          timer = setTimeout(() => reject(new Error('시간 초과')), timeoutMs)
        }),
      ]).finally(() => clearTimeout(timer))
      if (res.status === 404 || res.status === 410) {
        this.o.log(`푸시 구독이 만료돼 지운다(${host})`)
        // 그사이 같은 기기가 새로 구독했으면 그것은 남긴다.
        const now = this.subs.get(s.deviceId)
        if (now && !isApp(now) && now.endpoint === s.endpoint) this.unsubscribe(s.deviceId)
      } else if (!res.ok) this.o.log(`푸시 보내기 실패(${host}): HTTP ${res.status}`)
    } catch (e) {
      this.o.log(`푸시 보내기 실패(${host}): ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

/** 폰 전용 푸시 경로. deviceOf는 기기 쿠키로 찾은 기기 id(인증 뒤라 늘 있다). */
export function mountPushRoutes(app: Hono, push: PushService, deviceOf: (c: Context) => string): void {
  app.get('/api/v1/push', (c) => c.json(push.status(deviceOf(c))))
  app.post('/api/v1/push/subscribe', async (c) => {
    const body = PushSubscribeInput.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '푸시 구독 형식이 맞지 않다.' } satisfies ApiError, 400)
    push.subscribe(deviceOf(c), body.data)
    return c.json(push.status(deviceOf(c)))
  })
  app.delete('/api/v1/push/subscribe', (c) => {
    push.unsubscribe(deviceOf(c))
    return c.json(push.status(deviceOf(c)))
  })
  // 폰 앱. 웹 푸시와 주소를 나눠, 옛 서버에서는 404로 알 수 있게 한다.
  app.get('/api/v1/push/app', (c) => c.json(push.appStatus(deviceOf(c))))
  app.post('/api/v1/push/app', async (c) => {
    const body = AppPushInput.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '앱 알림 등록 형식이 맞지 않다.' } satisfies ApiError, 400)
    push.subscribe(deviceOf(c), body.data)
    return c.json(push.appStatus(deviceOf(c)))
  })
  app.delete('/api/v1/push/app', (c) => {
    push.unsubscribe(deviceOf(c))
    return c.json(push.appStatus(deviceOf(c)))
  })
  app.post('/api/v1/push/app/test', async (c) => {
    const r = await push.testApp(deviceOf(c))
    if (!r) return c.json({ code: 'bad_request', message: '이 기기는 알림을 켜지 않았다.' } satisfies ApiError, 400)
    if (r.kind === 'ok') return c.json({ ok: true })
    const message = r.kind === 'gone' ? '폰의 알림 주소가 더는 통하지 않는다. 알림을 다시 켠다.' : r.why
    return c.json({ code: 'push_failed', message } satisfies ApiError, 502)
  })
  app.post('/api/v1/push/test', async (c) => {
    const id = deviceOf(c)
    if (!push.status(id).subscribed)
      return c.json({ code: 'bad_request', message: '이 기기는 알림을 켜지 않았다.' } satisfies ApiError, 400)
    await push.send({ kind: 'test', tag: 'krill-test' }, { only: id })
    return c.json({ ok: true })
  })
}
