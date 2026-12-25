import type { Alert } from '@pitter/protocol'
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { NativePush, postHttp2, type AppSub, type Post } from '../src/remote/native-push.js'
import { PushService } from '../src/remote/push.js'
import { openStore } from '../src/storage/store.js'

const pem = (k: KeyObject) => k.export({ type: 'pkcs8', format: 'pem' }) as string
const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const google = generateKeyPairSync('rsa', { modulusLength: 2048 })
const temp = () => mkdtempSync(join(tmpdir(), 'pitter-push-'))

function keys(): string {
  const dir = temp()
  writeFileSync(join(dir, 'AuthKey_ABCDE12345.p8'), pem(apple.privateKey))
  writeFileSync(join(dir, 'apple-team.txt'), 'TEAM123456\n')
  writeFileSync(
    join(dir, 'firebase.json'),
    JSON.stringify({ project_id: 'demo', client_email: 'a@demo.test', private_key: pem(google.privateKey) }),
  )
  return dir
}
const phone: AppSub = { platform: 'ios', token: 'ab'.repeat(32), lang: 'ko', deviceId: 'd1', createdAt: 1 }
const droid: AppSub = { ...phone, platform: 'android', token: 'token:abcdefghijklmnopqrstuvwxyz' }
const alert: Alert = {
  kind: 'needsYou',
  name: '비밀 제목',
  detail: 'rm -rf 비밀',
  bot: '서하',
  session: { hostId: 'h', sessionId: 's' },
  tag: 'session-h-s',
}
const parts = (token: string) =>
  token
    .split('.')
    .slice(0, 2)
    .map((x) => JSON.parse(Buffer.from(x, 'base64url').toString()) as unknown)
const signed = (token: string, key: KeyObject) => {
  const [head, claims, sig] = token.split('.') as [string, string, string]
  return verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sig, 'base64url'),
  )
}

test('Apple에는 서명한 토큰과 종류, Bot 이름만 보낸다', async () => {
  const sent: { url: string; headers: Record<string, string>; body: string }[] = []
  let now = 1_000_000
  const push = new NativePush({
    keyDir: keys(),
    now: () => now,
    apns: async (url, headers, body) => (sent.push({ url, headers, body }), { status: 200, body: '' }),
  })
  expect(await push.send(phone, alert, 1000)).toEqual({ kind: 'ok' })
  const [{ url, headers, body }] = sent as [(typeof sent)[number]]
  expect(url).toBe(`https://api.push.apple.com/3/device/${phone.token}`)
  expect(headers).toMatchObject({ 'apns-topic': 'dev.pitter.mobile', 'apns-priority': '10' })
  expect(Buffer.byteLength(headers['apns-collapse-id']!)).toBeLessThanOrEqual(64)
  const token = headers.authorization!.replace('bearer ', '')
  expect(parts(token)).toEqual([
    { alg: 'ES256', kid: 'ABCDE12345' },
    { iss: 'TEAM123456', iat: 1000 },
  ])
  expect(signed(token, apple.publicKey)).toBe(true)
  expect(body).toContain('서하 님이 기다려요')
  expect(body).not.toContain('비밀')
  expect(JSON.parse(body)).toMatchObject({ body: { kind: 'needsYou', hostId: 'h', sessionId: 's' } })
  // 토큰은 40분 동안 다시 쓴다.
  now += 39 * 60_000
  await push.send(phone, alert, 1000)
  expect(sent[1]!.headers.authorization).toBe(headers.authorization)
  now += 60_000
  await push.send(phone, alert, 1000)
  expect(sent[2]!.headers.authorization).not.toBe(headers.authorization)
})

test('개발용 앱의 토큰은 시험용 서버로 다시 보내고, 둘 다 모르면 등록을 지우게 한다', async () => {
  const hosts: string[] = []
  const bad = { status: 400, body: '{"reason":"BadDeviceToken"}' }
  const make = (sandbox: { status: number; body: string }) =>
    new NativePush({
      keyDir: keys(),
      now: () => 0,
      apns: async (url) => {
        hosts.push(new URL(url).host)
        return url.includes('sandbox') ? sandbox : bad
      },
    })
  expect(await make({ status: 200, body: '' }).send(phone, alert, 1000)).toEqual({ kind: 'ok' })
  expect(hosts).toEqual(['api.push.apple.com', 'api.sandbox.push.apple.com'])
  expect(await make(bad).send(phone, alert, 1000)).toEqual({ kind: 'gone' })
  expect(await make({ status: 403, body: '{"reason":"InvalidProviderToken"}' }).send(phone, alert, 1000)).toEqual({
    kind: 'failed',
    why: 'APNs HTTP 403 InvalidProviderToken',
  })
})

function googleReply(send: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return url.includes('oauth2') ? Response.json({ access_token: 'at', expires_in: 3600 }) : send()
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

test('Google에는 접근 토큰을 받아 보내고 한 시간 동안 다시 쓴다', async () => {
  const g = googleReply(() => Response.json({}))
  const push = new NativePush({ keyDir: keys(), now: () => 0, fetch: g.fetch })
  expect(await push.send(droid, alert, 1000)).toEqual({ kind: 'ok' })
  await push.send(droid, alert, 1000)
  expect(g.calls.map((c) => c.url)).toEqual([
    'https://oauth2.googleapis.com/token',
    'https://fcm.googleapis.com/v1/projects/demo/messages:send',
    'https://fcm.googleapis.com/v1/projects/demo/messages:send',
  ])
  const assertion = new URLSearchParams(g.calls[0]!.init.body as string).get('assertion')!
  expect(signed(assertion, google.publicKey)).toBe(true)
  const body = g.calls[1]!.init.body as string
  expect(body).not.toContain('비밀')
  expect(JSON.parse(body)).toMatchObject({
    message: { token: droid.token, data: { hostId: 'h' }, android: { priority: 'HIGH' } },
  })
})

test('앱을 지운 Android 폰은 gone, 다른 오류는 이유를 남긴다', async () => {
  const send = (r: Response) =>
    new NativePush({ keyDir: keys(), now: () => 0, fetch: googleReply(() => r).fetch }).send(droid, alert, 1000)
  expect(await send(new Response('{"errorCode":"UNREGISTERED"}', { status: 404 }))).toEqual({ kind: 'gone' })
  expect(await send(new Response('', { status: 503 }))).toEqual({ kind: 'failed', why: 'FCM HTTP 503' })
})

test('키가 없거나 깨졌으면 보낼 수 없다고 하고 키 내용은 말하지 않는다', async () => {
  const dir = temp()
  const push = new NativePush({ keyDir: dir, now: () => 0 })
  expect([push.ready('ios'), push.ready('android')]).toEqual([false, false])
  expect(await push.send(phone, alert, 1000)).toEqual({ kind: 'failed', why: 'APNs 키가 없다' })
  writeFileSync(join(dir, 'AuthKey_ABCDE12345.p8'), '비밀 내용')
  expect(await push.send(phone, alert, 1000)).toMatchObject({ why: 'apple-team.txt에 10자리 팀 ID가 없다' })
  writeFileSync(join(dir, 'apple-team.txt'), 'TEAM123456')
  expect(await push.send(phone, alert, 1000)).toEqual({
    kind: 'failed',
    why: 'AuthKey_ABCDE12345.p8의 키를 읽지 못했다',
  })
  writeFileSync(join(dir, 'firebase.json'), '{"비밀":1}')
  expect(await push.send(droid, alert, 1000)).toEqual({
    kind: 'failed',
    why: 'firebase.json이 서비스 계정 키가 아니다',
  })
})

const servers: { close(): void }[] = []
afterEach(() => servers.splice(0).forEach((s) => s.close()))

test('HTTP/2로 보내고 답을 읽는다. 답이 없으면 시간 초과다', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/slow') return
    let body = ''
    req.on('data', (d: Buffer) => (body += d.toString()))
    req.on('end', () => {
      res.writeHead(400)
      res.end(`${req.method} ${req.headers['apns-topic'] as string} ${body}`)
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  expect(await postHttp2(`${at}/3/device/x`, { 'apns-topic': 't' }, '안녕', 5000)).toEqual({
    status: 400,
    body: 'POST t 안녕',
  })
  await expect(postHttp2(`${at}/slow`, {}, '', 50)).rejects.toThrow('시간 초과')
})

test('앱과 웹의 등록은 섞이지 않고, 만료된 앱 등록은 지운다', async () => {
  const store = openStore(temp())
  let status = 200
  const apns: Post = async () => ({ status, body: '' })
  const make = () => new PushService({ store, keyDir: keys(), apns, log: () => {}, now: () => 0 })
  const push = make()
  push.subscribe('d1', { platform: 'ios', token: phone.token, lang: 'ko' })
  expect(push.appStatus('d1')).toEqual({ subscribed: true, ready: { ios: true, android: true } })
  // 다시 켜도 남는다.
  expect(make().appStatus('d1').subscribed).toBe(true)
  expect(await push.testApp('d1')).toEqual({ kind: 'ok' })
  expect(await push.testApp('없는 기기')).toBeUndefined()
  status = 410
  await push.send(alert)
  expect(push.appStatus('d1').subscribed).toBe(false)
})
