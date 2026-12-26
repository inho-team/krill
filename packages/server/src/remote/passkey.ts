import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import type { PasskeyAssertion, PasskeyCreated } from '@pitter/protocol'

/** One passkey. Registered separately for each access address (rpId). */
export type Passkey = { id: string; publicKey: string; rpId: string; counter: number }
export type Expected = { challenge: string; origin: string; rpId: string }

/** The lock could not be opened. */
export class LockRefused extends Error {
  constructor(
    readonly code: 'pin_not_set' | 'pin_wrong' | 'pin_locked' | 'passkey_failed',
    message: string,
  ) {
    super(message)
  }
}

const PRESENT = 0x01
const VERIFIED = 0x04
const HAS_KEY = 0x40
/** authData: rpIdHash 32 · flags 1 · counter 4. For a registration, aaguid 16 · id length 2 · id follow. */
const HEAD = 37

const bytes = (s: string) => Buffer.from(s, 'base64url')
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest()
const check = (ok: boolean, what: string) => {
  if (!ok) throw new LockRefused('passkey_failed', `Could not verify the passkey (${what}).`)
}

/** Checks that a new passkey answers this challenge and returns the values to save. The authenticator maker's proof (attestation) is not checked. */
export function verifyCreated(r: PasskeyCreated, want: Expected): Passkey {
  checkClient(bytes(r.clientData), 'webauthn.create', want)
  const auth = bytes(r.authData)
  const counter = checkAuth(auth, want)
  check((auth[32]! & HAS_KEY) !== 0 && auth.length >= HEAD + 18, 'registration data')
  const length = auth.readUInt16BE(HEAD + 16)
  check(length > 0 && auth.subarray(HEAD + 18, HEAD + 18 + length).equals(bytes(r.id)), 'id')
  const key = readKey(r.publicKey)
  const type = key.asymmetricKeyType
  check(
    r.alg === -7 ? type === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' : type === 'rsa',
    'public key type',
  )
  return { id: r.id, publicKey: r.publicKey, rpId: want.rpId, counter }
}

/** Checks that the signature is from the registered passkey and returns the new counter. */
export function verifyAssertion(r: PasskeyAssertion, key: Passkey, want: Expected): number {
  const client = bytes(r.clientData)
  checkClient(client, 'webauthn.get', want)
  const auth = bytes(r.authData)
  const counter = checkAuth(auth, want)
  check(r.id === key.id && key.rpId === want.rpId, 'different passkey')
  check(
    verify('sha256', Buffer.concat([auth, sha256(client)]), readKey(key.publicKey), bytes(r.signature)),
    'signature',
  )
  // An authenticator that uses the counter always increases it. If it is equal or lower, it may be a copy. Apple devices always send 0.
  check((counter === 0 && key.counter === 0) || counter > key.counter, 'counter')
  return counter
}

function checkClient(raw: Buffer, type: string, want: Expected): void {
  let c: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown } = {}
  try {
    c = (JSON.parse(raw.toString('utf8')) as typeof c | null) ?? {}
  } catch {
    // Refused below.
  }
  check(c.type === type, 'type')
  check(c.challenge === want.challenge, 'challenge')
  check(c.origin === want.origin, 'origin')
  check(c.crossOrigin === undefined || c.crossOrigin === false, 'opened inside another site')
}

function checkAuth(auth: Buffer, want: Expected): number {
  check(auth.length >= HEAD, 'length')
  check(auth.subarray(0, 32).equals(sha256(want.rpId)), 'address')
  check((auth[32]! & PRESENT) !== 0, 'user present')
  check((auth[32]! & VERIFIED) !== 0, 'user verified')
  return auth.readUInt32BE(33)
}

function readKey(spki: string): KeyObject {
  try {
    return createPublicKey({ key: bytes(spki), format: 'der', type: 'spki' })
  } catch {
    throw new LockRefused('passkey_failed', 'Could not verify the passkey (public key).')
  }
}
