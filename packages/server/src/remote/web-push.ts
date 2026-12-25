import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'

/** 웹 푸시(RFC 8291 aes128gcm)와 VAPID(RFC 8292). 새 의존성 없이 node:crypto로 만든다. */

export type VapidKeys = { publicKey: string; privateKey: string }
export type UaKeys = { p256dh: string; auth: string }

const RS = 4096

/** VAPID 키 한 쌍(공개키는 압축하지 않은 65바이트, 비밀키 32바이트, base64url). */
export function generateVapidKeys(): VapidKeys {
  const e = createECDH('prime256v1')
  e.generateKeys()
  // getPrivateKey()는 앞자리 0을 떼므로 32바이트로 채운다.
  const d = e.getPrivateKey()
  const priv = Buffer.concat([Buffer.alloc(32 - d.length), d])
  return { publicKey: e.getPublicKey().toString('base64url'), privateKey: priv.toString('base64url') }
}

/**
 * 푸시 본문 암호화. 레코드 하나(4096바이트 안)만 쓴다.
 * fixed는 시험용(RFC 8291 부록 A의 salt와 보내는 쪽 비밀키).
 */
export function encryptPayload(plain: Buffer, ua: UaKeys, fixed?: { salt: Buffer; asPrivate: Buffer }): Buffer {
  const uaPub = Buffer.from(ua.p256dh, 'base64url')
  const auth = Buffer.from(ua.auth, 'base64url')
  if (uaPub.length !== 65 || uaPub[0] !== 4) throw new Error('p256dh 키 형식이 맞지 않다')
  if (auth.length < 16) throw new Error('auth 비밀 값이 짧다')
  if (plain.length > RS - 17 - 86) throw new Error('푸시 본문이 너무 길다')
  const as = createECDH('prime256v1')
  if (fixed) as.setPrivateKey(fixed.asPrivate)
  else as.generateKeys()
  const asPub = as.getPublicKey()
  const salt = fixed?.salt ?? randomBytes(16)
  const secret = as.computeSecret(uaPub)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub])
  const ikm = Buffer.from(hkdfSync('sha256', secret, auth, info, 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const c = createCipheriv('aes-128-gcm', cek, nonce)
  // 마지막 레코드 구분자 0x02.
  const rec = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()])
  const head = Buffer.alloc(21)
  salt.copy(head, 0)
  head.writeUInt32BE(RS, 16)
  head[20] = asPub.length
  return Buffer.concat([head, asPub, rec])
}

/** VAPID Authorization 헤더 값. 대상(aud)은 구독 주소의 출처, 12시간 유효. */
export function vapidAuth(endpoint: string, keys: VapidKeys, subject: string, nowSec: number): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = enc({ typ: 'JWT', alg: 'ES256' })
  const claims = enc({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: subject })
  const pub = Buffer.from(keys.publicKey, 'base64url')
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  })
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `vapid t=${head}.${claims}.${sig}, k=${keys.publicKey}`
}
