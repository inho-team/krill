import type { PushStatus, PushSubscribeInput } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { disablePush, enablePush, pushState, type PushEnv } from '../src/pwa/push.js'
import { swSource } from '../src/pwa/sw-source.js'

const KEY = Buffer.alloc(65, 4).toString('base64url')

function env(over: Partial<PushEnv> = {}) {
  let sub: { endpoint: string; unsubscribed?: boolean } | null = null
  const subscribeCalls: unknown[] = []
  const e: PushEnv = {
    supported: true,
    ios: false,
    standalone: false,
    permission: () => 'default',
    requestPermission: async () => 'granted',
    getSubscription: async () =>
      sub && {
        toJSON: () => ({ endpoint: sub!.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => {
          sub = null
          return true
        },
      },
    subscribe: async (opts) => {
      subscribeCalls.push(opts)
      sub = { endpoint: 'https://push.test/1' }
      return {
        toJSON: () => ({ endpoint: sub!.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => true,
      }
    },
    ...over,
  }
  const server = { subscribed: false, sent: [] as PushSubscribeInput[] }
  const api = {
    status: async (): Promise<PushStatus> => ({ publicKey: KEY, subscribed: server.subscribed }),
    subscribe: async (i: PushSubscribeInput) => {
      server.sent.push(i)
      server.subscribed = true
      return { publicKey: KEY, subscribed: true }
    },
    unsubscribe: async () => {
      server.subscribed = false
      return { publicKey: KEY, subscribed: false }
    },
  }
  return { e, api, server, subscribeCalls }
}

test('상태: 지원 안 함, iPhone 브라우저 탭은 설치 필요, 거절됨, 꺼짐', async () => {
  const a = env({ supported: false })
  expect(await pushState(a.e, a.api)).toBe('unsupported')
  const b = env({ supported: false, ios: true })
  expect(await pushState(b.e, b.api)).toBe('needsInstall')
  const c = env({ permission: () => 'denied' })
  expect(await pushState(c.e, c.api)).toBe('denied')
  const d = env()
  expect(await pushState(d.e, d.api)).toBe('off')
})

test('켜면 VAPID 키로 구독해 서버에 언어와 함께 보내고, 끄면 둘 다 지운다', async () => {
  const t = env()
  expect(await enablePush(t.e, t.api, 'ko')).toBe('on')
  expect(t.subscribeCalls).toHaveLength(1)
  const opts = t.subscribeCalls[0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array }
  expect(opts.userVisibleOnly).toBe(true)
  expect(opts.applicationServerKey.length).toBe(65)
  expect(t.server.sent).toEqual([{ endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' }, lang: 'ko' }])
  expect(await pushState(t.e, t.api)).toBe('on')
  expect(await disablePush(t.e, t.api)).toBe('off')
  expect(t.server.subscribed).toBe(false)
  expect(await t.e.getSubscription()).toBeNull()
})

test('권한을 거절하면 구독하지 않는다', async () => {
  const t = env({ requestPermission: async () => 'denied' })
  expect(await enablePush(t.e, t.api, 'en')).toBe('denied')
  expect(t.subscribeCalls).toEqual([])
})

test('서버는 구독을 잊었는데 브라우저에 남아 있으면 꺼짐으로 보고 켜면 다시 보낸다', async () => {
  const t = env()
  await enablePush(t.e, t.api, 'en')
  t.server.subscribed = false
  expect(await pushState(t.e, t.api)).toBe('off')
  expect(await enablePush(t.e, t.api, 'en')).toBe('on')
  expect(t.server.sent).toHaveLength(2)
})

function runSw() {
  const handlers: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; opts: Record<string, unknown> }[] = []
  const focused: string[] = []
  const posted: unknown[] = []
  const opened: string[] = []
  let windows: { url: string; focus: () => Promise<void>; postMessage(m: unknown): void }[] = []
  const self = {
    location: { origin: 'https://mac.ts.net:47843' },
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    skipWaiting: async () => {},
    registration: {
      showNotification: async (title: string, opts: Record<string, unknown>) => void shown.push({ title, opts }),
    },
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow: async (u: string) => void opened.push(u),
    },
  }
  new Function('self', 'caches', 'fetch', 'Request', swSource('v', ['/']))(self, {}, async () => {}, Request)
  const fire = async (type: string, e: object) => {
    const waits: Promise<unknown>[] = []
    handlers[type]!({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
  }
  return {
    fire,
    shown,
    opened,
    focused,
    posted,
    setWindows: (urls: string[]) =>
      (windows = urls.map((url) => ({
        url,
        focus: async () => void focused.push(url),
        postMessage: (m: unknown) => void posted.push(m),
      }))),
  }
}

test('서비스 워커는 푸시마다 알림을 띄우고, 누르면 열린 창을 앞으로 또는 새로 연다', async () => {
  const sw = runSw()
  await sw.fire('push', { data: { json: () => ({ title: 'Seoha needs you', body: 'Open', tag: 's1' }) } })
  expect(sw.shown).toEqual([
    { title: 'Seoha needs you', opts: expect.objectContaining({ body: 'Open', tag: 's1', icon: '/icon-192.png' }) },
  ])
  // 내용이 없거나 깨져도 알림은 띄운다(iOS는 안 띄우면 구독을 끊는다).
  await sw.fire('push', { data: { json: () => JSON.parse('{') } })
  expect(sw.shown[1]!.title).toBe('Pitter')
  const close = { closed: 0 }
  await sw.fire('notificationclick', { notification: { close: () => close.closed++ } })
  expect(sw.opened).toEqual(['/'])
  sw.setWindows(['https://mac.ts.net:47843/'])
  await sw.fire('notificationclick', { notification: { close: () => close.closed++ } })
  expect(sw.focused).toEqual(['https://mac.ts.net:47843/'])
  expect(close.closed).toBe(2)
})

test('리뷰 1: 같은 tag의 새 알림도 다시 울린다', async () => {
  const sw = runSw()
  await sw.fire('push', { data: { json: () => ({ title: 'a', body: 'b', tag: 's1' }) } })
  expect(sw.shown[0]!.opts).toMatchObject({ tag: 's1', renotify: true })
})

test('리뷰 3: 브라우저 구독이 다른 VAPID 키로 묶여 있으면 지우고 새로 구독한다', async () => {
  let old = true
  const t = env({
    getSubscription: async () =>
      old
        ? {
            options: { applicationServerKey: new Uint8Array(65).fill(9).buffer },
            toJSON: () => ({ endpoint: 'https://push.test/old', keys: { p256dh: 'p', auth: 'a' } }),
            unsubscribe: async () => {
              old = false
              return true
            },
          }
        : null,
  })
  expect(await enablePush(t.e, t.api, 'en')).toBe('on')
  expect(old).toBe(false)
  expect(t.subscribeCalls).toHaveLength(1)
  expect(t.server.sent[0]!.endpoint).toBe('https://push.test/1')
})

test('공간 알림을 누르면 열린 창에 알리고, 없으면 그 공간 주소로 연다', async () => {
  const sw = runSw()
  await sw.fire('push', { data: { json: () => ({ title: 'x', tag: 't', space: 'sp_a/1' }) } })
  expect(sw.shown[0]).toMatchObject({ opts: { data: { space: 'sp_a/1' } } })
  const click = { notification: { close() {}, data: { space: 'sp_a/1' } } }
  await sw.fire('notificationclick', click)
  expect(sw.opened).toEqual(['/?space=sp_a%2F1'])
  expect(sw.posted).toEqual([])
  sw.setWindows(['https://mac.ts.net:47843/'])
  await sw.fire('notificationclick', click)
  expect(sw.posted).toEqual([{ type: 'open-space', space: 'sp_a/1' }])
  expect(sw.focused).toHaveLength(1)
})

test('앱 조작 알림을 누르면 그 채팅을 연다', async () => {
  const sw = runSw()
  const chat = { hostId: 'h 1', sessionId: 's/1' }
  await sw.fire('push', { data: { json: () => ({ title: 'x', tag: 't', chat }) } })
  expect(sw.shown[0]).toMatchObject({ opts: { data: { chat } } })
  const click = { notification: { close() {}, data: { chat } } }
  await sw.fire('notificationclick', click)
  expect(sw.opened).toEqual(['/?chatHost=h%201&chat=s%2F1'])
  sw.setWindows(['https://mac.ts.net:47843/'])
  await sw.fire('notificationclick', click)
  expect(sw.posted).toEqual([{ type: 'open-chat', chat }])
})
