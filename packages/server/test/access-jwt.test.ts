import { createHmac, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { expect, test } from 'vitest'
import { createAccessVerifier } from '../src/shared/access-jwt.js'

const TEAM = 'myteam'
const AUD = 'a'.repeat(64)
const ISS = `https://${TEAM}.cloudflareaccess.com`
const NOW = 1_800_000_000

const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')

function keyPair(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } }
}

function jwt(key: { kid: string; privateKey: KeyObject }, claims: Record<string, unknown> = {}, header = {}) {
  const h = b64({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header })
  const p = b64({ iss: ISS, aud: [AUD], exp: NOW + 600, nbf: NOW - 10, iat: NOW - 10, ...claims })
  const s = sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key.privateKey).toString('base64url')
  return `${h}.${p}.${s}`
}

function setup(keys = [keyPair('k1')]) {
  const fetched: string[] = []
  let now = NOW
  let published = keys
  const v = createAccessVerifier({
    team: TEAM,
    aud: AUD,
    now: () => now,
    fetch: (async (url: string) => {
      fetched.push(url)
      return Response.json({ keys: published.map((k) => k.jwk) })
    }) as unknown as typeof fetch,
  })
  return {
    v,
    fetched,
    key: keys[0]!,
    tick: (s: number) => (now += s),
    publish: (k: typeof keys) => (published = k),
  }
}

test('lets through a valid token signed with a key from the configured team certs', async () => {
  const t = setup()
  expect(await t.v.verify(jwt(t.key))).toBe(true)
  expect(t.fetched).toEqual([`${ISS}/cdn-cgi/access/certs`])
})

test('accepts aud as a single string', async () => {
  const t = setup()
  expect(await t.v.verify(jwt(t.key, { aud: AUD }))).toBe(true)
})

test('rejects a missing or malformed token', async () => {
  const t = setup()
  expect(await t.v.verify(undefined)).toBe(false)
  expect(await t.v.verify('')).toBe(false)
  expect(await t.v.verify('a.b')).toBe(false)
  expect(await t.v.verify('!!.??.##')).toBe(false)
})

test('rejects a token with another iss or aud, an expired one and one not valid yet', async () => {
  const t = setup()
  expect(await t.v.verify(jwt(t.key, { iss: 'https://evil.cloudflareaccess.com' }))).toBe(false)
  expect(await t.v.verify(jwt(t.key, { aud: ['b'.repeat(64)] }))).toBe(false)
  expect(await t.v.verify(jwt(t.key, { exp: NOW - 120 }))).toBe(false)
  expect(await t.v.verify(jwt(t.key, { nbf: NOW + 120 }))).toBe(false)
  expect(await t.v.verify(jwt(t.key, { exp: undefined }))).toBe(false)
  // Within the 60-second tolerance it is accepted.
  expect(await t.v.verify(jwt(t.key, { exp: NOW - 30 }))).toBe(true)
})

test('rejects a token that is not RS256 or whose signature was changed', async () => {
  const t = setup()
  const good = jwt(t.key)
  const [h, p] = good.split('.')
  expect(await t.v.verify(`${b64({ alg: 'none', kid: 'k1' })}.${p}.`)).toBe(false)
  const hs = `${b64({ alg: 'HS256', kid: 'k1' })}.${p}`
  expect(await t.v.verify(`${hs}.${createHmac('sha256', 'x').update(hs).digest('base64url')}`)).toBe(false)
  const forged = b64({ iss: ISS, aud: [AUD], exp: NOW + 6000, nbf: NOW - 10, email: 'x' })
  expect(await t.v.verify(`${h}.${forged}.${good.split('.')[2]}`)).toBe(false)
  const other = keyPair('k1')
  expect(await t.v.verify(jwt(other))).toBe(false)
})

test('caches keys for 10 minutes and refetches for an unknown kid at most once a minute', async () => {
  const k1 = keyPair('k1')
  const t = setup([k1])
  await t.v.verify(jwt(k1))
  await t.v.verify(jwt(k1))
  expect(t.fetched).toHaveLength(1)
  const k2 = keyPair('k2')
  t.tick(5)
  expect(await t.v.verify(jwt(k2))).toBe(false)
  expect(t.fetched).toHaveLength(1)
  t.publish([k1, k2])
  t.tick(60)
  expect(await t.v.verify(jwt(k2))).toBe(true)
  expect(t.fetched).toHaveLength(2)
  t.tick(601)
  await t.v.verify(jwt(k1))
  expect(t.fetched).toHaveLength(3)
})

test('rejects when certs cannot be fetched (without throwing)', async () => {
  const v = createAccessVerifier({
    team: TEAM,
    aud: AUD,
    now: () => NOW,
    fetch: (async () => new Response('no', { status: 500 })) as unknown as typeof fetch,
  })
  expect(await v.verify(jwt(keyPair('k1')))).toBe(false)
})

test('rejects a token whose header or body is not an object, without throwing', async () => {
  const t = setup()
  const n = b64('null')
  expect(await t.v.verify(`${n}.${n}.x`)).toBe(false)
  expect(await t.v.verify(`${b64('1')}.${b64('"s"')}.x`)).toBe(false)
  const [h, , sig] = jwt(t.key).split('.')
  expect(await t.v.verify(`${h}.${n}.${sig}`)).toBe(false)
})
