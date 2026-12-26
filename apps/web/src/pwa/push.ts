import type { PushStatus, PushSubscribeInput } from '@pitter/protocol'
import { isStandalone } from './standalone.js'

/** Phone notification state. needsInstall is an iPhone browser tab (push works only after adding to the home screen). */
export type PushState = 'unsupported' | 'needsInstall' | 'denied' | 'off' | 'on'

type SubLike = {
  options?: { applicationServerKey?: ArrayBuffer | null }
  toJSON(): { endpoint?: string; keys?: Record<string, string> }
  unsubscribe(): Promise<boolean>
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return true
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}

/** Browser features (replaced in tests). */
export type PushEnv = {
  supported: boolean
  ios: boolean
  standalone: boolean
  permission(): NotificationPermission
  requestPermission(): Promise<NotificationPermission>
  getSubscription(): Promise<SubLike | null>
  subscribe(opts: { userVisibleOnly: true; applicationServerKey: Uint8Array }): Promise<SubLike>
}

export type PushApi = {
  status(): Promise<PushStatus>
  subscribe(input: PushSubscribeInput): Promise<PushStatus>
  unsubscribe(): Promise<PushStatus>
}

/** The PushEnv of the current browser. */
export function browserPushEnv(): PushEnv {
  const supported =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window
  const reg = () => navigator.serviceWorker.ready
  return {
    supported,
    ios: typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent),
    standalone: isStandalone(),
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    getSubscription: async () => (await reg()).pushManager.getSubscription(),
    subscribe: async (opts) =>
      (await reg()).pushManager.subscribe({ ...opts, applicationServerKey: opts.applicationServerKey.slice().buffer }),
  }
}

function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

export async function pushState(env: PushEnv, api: PushApi): Promise<PushState> {
  if (!env.supported) return env.ios && !env.standalone ? 'needsInstall' : 'unsupported'
  if (env.permission() === 'denied') return 'denied'
  const [status, sub] = await Promise.all([api.status(), env.getSubscription()])
  return status.subscribed && sub ? 'on' : 'off'
}

/** Asks for permission, subscribes, and sends it to the server. If the browser already has a subscription, sends that again. */
export async function enablePush(env: PushEnv, api: PushApi, lang: 'en' | 'ko'): Promise<PushState> {
  if (!env.supported) return pushState(env, api)
  const perm = await env.requestPermission()
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off'
  const { publicKey } = await api.status()
  const key = keyBytes(publicKey)
  let sub = await env.getSubscription()
  // If Pitter's data on the Mac was deleted and the VAPID key changed, the push service rejects the old subscription. Delete it and create a new one.
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await env.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const j = sub.toJSON()
  if (!j.endpoint || !j.keys?.p256dh || !j.keys.auth) throw new Error('push subscription has no keys')
  const s = await api.subscribe({ endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, lang })
  return s.subscribed ? 'on' : 'off'
}

export async function disablePush(env: PushEnv, api: PushApi): Promise<PushState> {
  const sub = env.supported ? await env.getSubscription() : null
  await sub?.unsubscribe()
  await api.unsubscribe()
  return env.supported ? 'off' : pushState(env, api)
}
