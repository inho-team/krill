import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import type { PasskeyAssertion, PasskeyCreated } from '@pitter/protocol'

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url')
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest()

/** Values to change when making a response that does not match. */
export type Twist = {
  type?: string
  challenge?: string
  origin?: string
  crossOrigin?: boolean
  rpId?: string
  flags?: number
  counter?: number
  /** The credential id inside authData. */
  innerId?: Buffer
}
type Want = { challenge: string; origin: string; rpId: string }

/** Imitates the device's own authenticator (Face ID or fingerprint). */
export function authenticator(alg: -7 | -257 = -7) {
  const { privateKey, publicKey } =
    alg === -7
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : generateKeyPairSync('rsa', { modulusLength: 2048 })
  const rawId = randomBytes(20)
  const id = b64(rawId)
  const client = (type: string, w: Want, t: Twist) =>
    Buffer.from(
      JSON.stringify({
        type: t.type ?? type,
        challenge: t.challenge ?? w.challenge,
        origin: t.origin ?? w.origin,
        crossOrigin: t.crossOrigin ?? false,
      }),
    )
  const head = (w: Want, t: Twist, flags: number) => {
    const n = Buffer.alloc(5)
    n[0] = t.flags ?? flags
    n.writeUInt32BE(t.counter ?? 0, 1)
    return Buffer.concat([sha(t.rpId ?? w.rpId), n])
  }
  return {
    id,
    create(w: Want, t: Twist = {}): PasskeyCreated {
      const inner = t.innerId ?? rawId
      const len = Buffer.alloc(2)
      len.writeUInt16BE(inner.length)
      return {
        id,
        clientData: b64(client('webauthn.create', w, t)),
        // The server does not read the CBOR public key that follows.
        authData: b64(Buffer.concat([head(w, t, 0x45), Buffer.alloc(16), len, inner, Buffer.from([0xa0])])),
        publicKey: b64(publicKey.export({ type: 'spki', format: 'der' })),
        alg,
      }
    },
    get(w: Want, t: Twist = {}): PasskeyAssertion {
      const clientData = client('webauthn.get', w, t)
      const authData = head(w, t, 0x05)
      const signature = sign('sha256', Buffer.concat([authData, sha(clientData)]), privateKey)
      return { id, clientData: b64(clientData), authData: b64(authData), signature: b64(signature) }
    },
  }
}
