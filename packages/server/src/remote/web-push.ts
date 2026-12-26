import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'

/** Web push (RFC 8291 aes128gcm) and VAPID (RFC 8292). Built on node:crypto without new dependencies. */

export type VapidKeys = { publicKey: string; privateKey: string }
export type UaKeys = { p256dh: string; auth: string }

const RS = 4096

/** A VAPID key pair (uncompressed 65-byte public key, 32-byte private key, base64url). */
export function generateVapidKeys(): VapidKeys {
  const e = createECDH('prime256v1')
  e.generateKeys()
  // getPrivateKey() drops leading zeros, so pad to 32 bytes.
  const d = e.getPrivateKey()
  const priv = Buffer.concat([Buffer.alloc(32 - d.length), d])
  return { publicKey: e.getPublicKey().toString('base64url'), privateKey: priv.toString('base64url') }
}

/**
 * Encrypts the push body. Uses only one record (within 4096 bytes).
 * fixed is for tests (salt and sender private key of RFC 8291 Appendix A).
 */
export function encryptPayload(plain: Buffer, ua: UaKeys, fixed?: { salt: Buffer; asPrivate: Buffer }): Buffer {
  const uaPub = Buffer.from(ua.p256dh, 'base64url')
  const auth = Buffer.from(ua.auth, 'base64url')
  if (uaPub.length !== 65 || uaPub[0] !== 4) throw new Error('the p256dh key is not in the right format')
  if (auth.length < 16) throw new Error('the auth secret is too short')
  if (plain.length > RS - 17 - 86) throw new Error('the push body is too long')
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
  // The delimiter of the last record, 0x02.
  const rec = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()])
  const head = Buffer.alloc(21)
  salt.copy(head, 0)
  head.writeUInt32BE(RS, 16)
  head[20] = asPub.length
  return Buffer.concat([head, asPub, rec])
}

/** The VAPID Authorization header value. The audience (aud) is the origin of the subscription address; valid for 12 hours. */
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
