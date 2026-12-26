import { UNLOCK_HEADER, type PasskeyOptions, type Unlocked, type UnlockStatus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { AdminLock } from '../src/remote/admin-lock.js'
import { verifyAssertion, verifyCreated } from '../src/remote/passkey.js'
import { RemoteAccess } from '../src/remote/remote.js'
import { openStore } from '../src/storage/store.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pair, start } from './external-fixture.js'
import { authenticator, type Twist } from './passkey-fixture.js'

const want = { challenge: 'abcd', origin: 'https://mac.tail1.ts.net:47843', rpId: 'mac.tail1.ts.net' }
const failed = expect.objectContaining({ code: 'passkey_failed' })

test.each([-7, -257] as const)('a correct registration and check passes (%i)', (alg) => {
  const a = authenticator(alg)
  const key = verifyCreated(a.create(want), want)
  expect(key).toMatchObject({ id: a.id, rpId: want.rpId, counter: 0 })
  expect(verifyAssertion(a.get(want), key, want)).toBe(0)
  expect(verifyAssertion(a.get(want, { counter: 7 }), { ...key, counter: 6 }, want)).toBe(7)
})

const twists: [string, Twist][] = [
  ['another type', { type: 'payment.get' }],
  ['another challenge', { challenge: 'other' }],
  ['another origin', { origin: 'https://evil.example' }],
  ['inside a frame of another site', { crossOrigin: true }],
  ['another address', { rpId: 'evil.example' }],
  ['without the user present', { flags: 0x44 }],
  ['without verifying Face ID or a fingerprint', { flags: 0x41 }],
]
test.each(twists)('registration and check are both refused: %s', (_name, twist) => {
  const a = authenticator()
  const key = verifyCreated(a.create(want), want)
  expect(() => verifyCreated(a.create(want, twist), want)).toThrow(failed)
  expect(() => verifyAssertion(a.get(want, twist), key, want)).toThrow(failed)
})

test('registration: the id in authData and the public key must match', () => {
  const a = authenticator()
  const good = a.create(want)
  for (const bad of [
    a.create(want, { innerId: Buffer.alloc(20) }),
    a.create(want, { flags: 0x05 }),
    { ...good, alg: -257 as const },
    { ...good, publicKey: 'AAAA' },
    { ...good, authData: 'AAAA' },
    { ...good, clientData: 'AAAA' },
  ])
    expect(() => verifyCreated(bad, want)).toThrow(failed)
})

test('check: the signature and the counter must match', () => {
  const a = authenticator()
  const key = verifyCreated(a.create(want), want)
  const good = a.get(want)
  expect(() => verifyAssertion({ ...good, signature: authenticator().get(want).signature }, key, want)).toThrow(failed)
  expect(() => verifyAssertion({ ...good, signature: '' }, key, want)).toThrow(failed)
  expect(() => verifyAssertion({ ...good, authData: 'AAAA' }, key, want)).toThrow(failed)
  // A cloned authenticator: the counter did not grow.
  for (const counter of [0, 4, 5])
    expect(() => verifyAssertion(a.get(want, { counter }), { ...key, counter: 5 }, want)).toThrow(failed)
})

test('a challenge is used only once and within 5 minutes', async () => {
  let now = 1_000_000
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-passkey-')))
  store.saveDevice({ id: 'd1', name: 'd1', createdAt: 1, tokenHash: 'd1' })
  const lock = new AdminLock(store, new RemoteAccess(store), () => now)
  await lock.setPin('482913')
  await lock.unlockWithPin('d1', '482913')
  const a = authenticator()
  const ask = (kind: 'create' | 'get') => ({ ...want, ...lock.passkeyOptions('d1', want.origin, kind) })
  lock.registerPasskey('d1', want.origin, a.create(ask('create')))
  const late = ask('get')
  now += 5 * 60_000 + 1
  expect(() => lock.unlockWithPasskey('d1', want.origin, a.get(late))).toThrow(failed)
  // A challenge made for registration does not unlock.
  expect(() => lock.unlockWithPasskey('d1', want.origin, a.get(ask('create')))).toThrow(failed)
  expect(lock.unlockWithPasskey('d1', want.origin, a.get(ask('get'))).expiresAt).toBe(now + 600_000)
})

const PIN = '482913'
async function setup() {
  const t = await start('ok')
  const { port, url } = await t.enable()
  const setPin = () => t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: PIN }) })
  await setPin()
  const ext = `http://127.0.0.1:${port}`
  const phone = async () => {
    const { cookie } = await pair(t, ext)
    const call = async <T>(path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await fetch(`${ext}/api/v1/unlock${path}`, {
        ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
        headers: { cookie, 'content-type': 'application/json', origin: url!, ...headers },
      })
      return { status: r.status, body: (await r.json()) as T & { code?: string } }
    }
    const pin = async () => ({ [UNLOCK_HEADER]: (await call<Unlocked>('/pin', { pin: PIN })).body.token })
    const ask = async (path: string, headers?: Record<string, string>, origin = url!) => ({
      ...(await call<PasskeyOptions>(path, {}, { origin, ...headers })).body,
      origin,
    })
    const register = async (a: ReturnType<typeof authenticator>) => {
      const h = await pin()
      const r = await call('/passkey/register', a.create(await ask('/passkey/register/options', h)), h)
      expect(r.status).toBe(200)
    }
    return { call, pin, ask, register }
  }
  return { t, url: url!, port: port!, setPin, phone }
}

test('only a device unlocked by PIN registers a passkey, and after that the passkey unlocks it', async () => {
  const { phone } = await setup()
  const p = await phone()
  const a = authenticator()
  expect((await p.call('/passkey/register/options', {})).body.code).toBe('locked')
  expect((await p.call('/passkey/register', a.create(want))).body.code).toBe('locked')
  await p.register(a)
  expect((await p.call<UnlockStatus>('')).body.passkey).toBe(true)
  const q = await p.ask('/passkey/options')
  expect(q).toMatchObject({ rpId: 'mac.tail1.ts.net', ids: [a.id] })
  const answer = a.get(q)
  const ok = await p.call<Unlocked>('/passkey', answer)
  expect(ok.status).toBe(200)
  expect((await p.call('/passkey/register/options', {}, { [UNLOCK_HEADER]: ok.body.token })).status).toBe(200)
  // Sending an intercepted response again does not unlock.
  expect(await p.call('/passkey', answer)).toMatchObject({ status: 403, body: { code: 'passkey_failed' } })
  expect((await p.call('/passkey', { id: 1 })).status).toBe(400)
})

test('the passkey of another device does not unlock', async () => {
  const { phone } = await setup()
  const [p, other] = [await phone(), await phone()]
  const a = authenticator()
  await p.register(a)
  const q = await other.ask('/passkey/options')
  expect(q.ids).toEqual([])
  expect((await other.call('/passkey', a.get(q))).body.code).toBe('passkey_failed')
})

test('once the PIN is removed the passkey does not unlock either', async () => {
  const { t, phone } = await setup()
  const p = await phone()
  const a = authenticator()
  await p.register(a)
  const q = await p.ask('/passkey/options')
  await t.local('/api/v1/admin-lock/pin', { method: 'DELETE' })
  expect((await p.call('/passkey', a.get(q))).body.code).toBe('pin_not_set')
  expect((await p.call('/passkey/options', {})).body.code).toBe('pin_not_set')
  expect((await p.call<UnlockStatus>('')).body.passkey).toBe(false)
})

test('a device with a locked PIN can still be unlocked with the passkey', async () => {
  const { phone } = await setup()
  const p = await phone()
  const a = authenticator()
  await p.register(a)
  for (let i = 0; i < 5; i++) await p.call('/pin', { pin: '000000' })
  expect((await p.call<UnlockStatus>('')).body).toMatchObject({ pinLocked: true, passkey: true })
  expect((await p.call('/passkey', a.get(await p.ask('/passkey/options')))).status).toBe(200)
  // Even after unlocking with a passkey, a locked PIN is released only on the local Mac.
  expect((await p.call<UnlockStatus>('')).body.pinLocked).toBe(true)
})

test('a passkey is used only at the address where it was registered, and origins that are not allowed are refused', async () => {
  const { phone, port } = await setup()
  const p = await phone()
  const a = authenticator()
  await p.register(a)
  const local = `http://localhost:${port}`
  expect(await p.ask('/passkey/options', {}, local)).toMatchObject({ rpId: 'localhost', ids: [] })
  expect((await p.call<UnlockStatus>('', undefined, { origin: local })).body.passkey).toBe(false)
  const evil = await p.call('/passkey/options', {}, { origin: 'https://evil.example' })
  expect(evil).toMatchObject({ status: 403 })
  // An answer from an address other than the one that got the challenge is not accepted.
  const q = await p.ask('/passkey/options')
  expect((await p.call('/passkey', a.get(q), { origin: local })).body.code).toBe('passkey_failed')
})

test('a status request where the browser sends no origin gets the address from Host', async () => {
  const { t, port } = await setup()
  const ext = `http://localhost:${port}`
  const { cookie } = await pair(t, ext)
  const a = authenticator()
  const post = (path: string, body: unknown, headers = {}) =>
    fetch(`${ext}/api/v1/unlock${path}`, {
      method: 'POST',
      headers: { cookie, origin: ext, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }).then((r) => r.json() as Promise<never>)
  const { token } = (await post('/pin', { pin: PIN })) as Unlocked
  const h = { [UNLOCK_HEADER]: token }
  await post(
    '/passkey/register',
    a.create({ ...((await post('/passkey/register/options', {}, h)) as PasskeyOptions), origin: ext }),
    h,
  )
  const status = async (base: string) =>
    ((await (await fetch(`${base}/api/v1/unlock`, { headers: { cookie } })).json()) as UnlockStatus).passkey
  expect(await status(ext)).toBe(true)
  expect(await status(`http://127.0.0.1:${port}`)).toBe(false)
})
