import { createECDH } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { PushService, pushPayload } from '../src/remote/push.js'
import { openStore } from '../src/storage/store.js'

function ua() {
  const e = createECDH('prime256v1')
  e.generateKeys()
  return { p256dh: e.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') }
}

function setup(reply: (url: string) => number | Promise<number> = () => 201) {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-push-')))
  const calls: { url: string; headers: Record<string, string>; body: Buffer }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: Buffer.from(init.body as Uint8Array) })
    return new Response(null, { status: await reply(url) })
  }) as unknown as typeof globalThis.fetch
  const logs: string[] = []
  const push = new PushService({ store, keyDir: '/nonexistent', fetch, log: (l) => logs.push(l), now: () => 1_000_000 })
  return { store, push, calls, logs }
}

const sub = (n: string, lang: 'en' | 'ko' = 'en') => ({ endpoint: `https://push.test/${n}`, keys: ua(), lang })

test('VAPID 키는 한 번 만들고 다시 켜도 같다', () => {
  const t = setup()
  const key = t.push.publicKey()
  expect(Buffer.from(key, 'base64url').length).toBe(65)
  const again = new PushService({ store: t.store, keyDir: '/nonexistent', fetch, log: () => {} })
  expect(again.publicKey()).toBe(key)
})

test('기기마다 구독 하나, 다시 구독하면 바꾸고 해제하면 지운다', async () => {
  const t = setup()
  expect(t.push.status('d1')).toMatchObject({ subscribed: false })
  t.push.subscribe('d1', sub('a'))
  t.push.subscribe('d1', sub('b'))
  t.push.subscribe('d2', sub('c'))
  expect(t.push.status('d1').subscribed).toBe(true)
  await t.push.send({ kind: 'test', tag: 'x' })
  expect(t.calls.map((c) => c.url).sort()).toEqual(['https://push.test/b', 'https://push.test/c'])
  t.push.unsubscribe('d1')
  t.push.dropDevice('d2')
  expect(t.push.has()).toBe(false)
})

test('보낼 때 VAPID·암호화 헤더를 붙이고 기기 언어로 쓴다', async () => {
  const t = setup()
  t.push.subscribe('d1', sub('a', 'ko'))
  await t.push.send({ kind: 'needsYou', name: '서하', tag: 's1' })
  const c = t.calls[0]!
  expect(c.headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '3600', urgency: 'high' })
  expect(c.headers.authorization).toMatch(/^vapid t=.+, k=/)
  expect(c.body.readUInt32BE(16)).toBe(4096)
})

test('푸시에 공간 id를 담는다', () => {
  const alert = { kind: 'needsYou', name: '서하', detail: 'example.com', ask: 'login', tag: 't' } as const
  expect(JSON.parse(pushPayload({ ...alert, space: 'sp_a' }, 'ko'))).toEqual({
    title: '서하 님이 기다려요',
    body: expect.stringContaining('example.com'),
    tag: 't',
    kind: 'needsYou',
    space: 'sp_a',
  })
  expect(JSON.parse(pushPayload(alert, 'en'))).not.toHaveProperty('space')
  const chat = { hostId: 'h', sessionId: 's' }
  expect(JSON.parse(pushPayload({ ...alert, chat }, 'en')).chat).toEqual(chat)
})

test('410·404면 구독을 지우고 한 기기가 멈춰도 다른 기기는 받는다', async () => {
  const t = setup((url) => (url.endsWith('/gone') ? 410 : url.endsWith('/slow') ? new Promise(() => {}) : 201))
  t.push.subscribe('d1', sub('gone'))
  t.push.subscribe('d2', sub('slow'))
  t.push.subscribe('d3', sub('ok'))
  const sent = t.push.send({ kind: 'test', tag: 'x' }, { timeoutMs: 50 })
  await sent
  expect(t.push.status('d1').subscribed).toBe(false)
  expect(t.push.status('d2').subscribed).toBe(true)
  expect(t.calls.map((c) => c.url)).toContain('https://push.test/ok')
  // 로그에 구독 주소 전체를 남기지 않는다.
  expect(t.logs.join('\n')).not.toContain('/gone')
})

test('only로 한 기기에만 보낸다', async () => {
  const t = setup()
  t.push.subscribe('d1', sub('a'))
  t.push.subscribe('d2', sub('b'))
  await t.push.send({ kind: 'test', tag: 'x' }, { only: 'd2' })
  expect(t.calls.map((c) => c.url)).toEqual(['https://push.test/b'])
})

test('리뷰 2: 본문이 길어도 잘라서 보낸다', async () => {
  const t = setup()
  t.push.subscribe('d1', sub('a', 'ko'))
  await t.push.send({ kind: 'phone', detail: '가'.repeat(5000), tag: 'x' })
  expect(t.calls).toHaveLength(1)
  expect(t.logs).toEqual([])
})
