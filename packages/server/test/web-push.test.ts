import { createECDH, createPublicKey, hkdfSync, createDecipheriv, verify } from 'node:crypto'
import { expect, test } from 'vitest'
import { encryptPayload, generateVapidKeys, vapidAuth } from '../src/remote/web-push.js'

const b = (s: string) => Buffer.from(s, 'base64url')

test('encrypts exactly to the values of RFC 8291 appendix A', () => {
  const body = encryptPayload(
    Buffer.from('When I grow up, I want to be a watermelon'),
    {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    },
    { salt: b('DGv6ra1nlYgDCS1FRnbzlw'), asPrivate: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
  )
  expect(body.toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  )
})

test('the original text comes out when the receiver decrypts it', () => {
  const ua = createECDH('prime256v1')
  ua.generateKeys()
  const auth = Buffer.from('0123456789abcdef')
  const plain = Buffer.from(JSON.stringify({ title: 'Zoë is waiting', body: 'x'.repeat(300) }))
  const body = encryptPayload(plain, {
    p256dh: ua.getPublicKey().toString('base64url'),
    auth: auth.toString('base64url'),
  })
  const salt = body.subarray(0, 16)
  expect(body.readUInt32BE(16)).toBe(4096)
  const idlen = body[20]!
  const asPub = body.subarray(21, 21 + idlen)
  const ecdh = ua.computeSecret(asPub)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub])
  const ikm = Buffer.from(hkdfSync('sha256', ecdh, auth, info, 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const rec = body.subarray(21 + idlen)
  const d = createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(rec.subarray(rec.length - 16))
  const out = Buffer.concat([d.update(rec.subarray(0, rec.length - 16)), d.final()])
  expect(out[out.length - 1]).toBe(2)
  expect(out.subarray(0, out.length - 1).equals(plain)).toBe(true)
})

test('a VAPID token is verified with the public key, with the origin of the push service as its audience', () => {
  const keys = generateVapidKeys()
  expect(b(keys.publicKey).length).toBe(65)
  expect(b(keys.privateKey).length).toBe(32)
  const h = vapidAuth('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://krill.invalid', 1_000)
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(h)!
  expect(m[2]).toBe(keys.publicKey)
  const [head, claims, sig] = m[1]!.split('.') as [string, string, string]
  expect(JSON.parse(b(head).toString())).toEqual({ typ: 'JWT', alg: 'ES256' })
  expect(JSON.parse(b(claims).toString())).toEqual({
    aud: 'https://fcm.googleapis.com',
    exp: 1_000 + 12 * 3600,
    sub: 'https://krill.invalid',
  })
  const pub = b(keys.publicKey)
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  })
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, b(sig))).toBe(true)
})

test('review 10: the private key is always saved as 32 bytes even when it starts with 0', () => {
  for (let i = 0; i < 3000; i++) expect(b(generateVapidKeys().privateKey).length).toBe(32)
})
