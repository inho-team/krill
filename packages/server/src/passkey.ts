import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import type { PasskeyAssertion, PasskeyCreated } from '@pitter/protocol'

/** 패스키 하나. 접속 주소(rpId)마다 따로 등록한다. */
export type Passkey = { id: string; publicKey: string; rpId: string; counter: number }
export type Expected = { challenge: string; origin: string; rpId: string }

/** 잠금을 풀지 못했다. */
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
/** authData: rpIdHash 32 · flags 1 · counter 4. 등록이면 aaguid 16 · id 길이 2 · id가 이어진다. */
const HEAD = 37

const bytes = (s: string) => Buffer.from(s, 'base64url')
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest()
const check = (ok: boolean, what: string) => {
  if (!ok) throw new LockRefused('passkey_failed', `패스키를 확인하지 못했다(${what}).`)
}

/** 새 패스키가 이 질문에 대한 답인지 확인하고 저장할 값을 돌려준다. 인증기 제조사 증명(attestation)은 보지 않는다. */
export function verifyCreated(r: PasskeyCreated, want: Expected): Passkey {
  checkClient(bytes(r.clientData), 'webauthn.create', want)
  const auth = bytes(r.authData)
  const counter = checkAuth(auth, want)
  check((auth[32]! & HAS_KEY) !== 0 && auth.length >= HEAD + 18, '등록 정보')
  const length = auth.readUInt16BE(HEAD + 16)
  check(length > 0 && auth.subarray(HEAD + 18, HEAD + 18 + length).equals(bytes(r.id)), 'id')
  const key = readKey(r.publicKey)
  const type = key.asymmetricKeyType
  check(
    r.alg === -7 ? type === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' : type === 'rsa',
    '공개키 종류',
  )
  return { id: r.id, publicKey: r.publicKey, rpId: want.rpId, counter }
}

/** 등록한 패스키의 서명인지 확인하고 새 counter를 돌려준다. */
export function verifyAssertion(r: PasskeyAssertion, key: Passkey, want: Expected): number {
  const client = bytes(r.clientData)
  checkClient(client, 'webauthn.get', want)
  const auth = bytes(r.authData)
  const counter = checkAuth(auth, want)
  check(r.id === key.id && key.rpId === want.rpId, '다른 패스키')
  check(verify('sha256', Buffer.concat([auth, sha256(client)]), readKey(key.publicKey), bytes(r.signature)), '서명')
  // counter를 쓰는 인증기라면 늘 커진다. 그대로거나 줄면 복제본일 수 있다. Apple 기기는 늘 0이다.
  check((counter === 0 && key.counter === 0) || counter > key.counter, 'counter')
  return counter
}

function checkClient(raw: Buffer, type: string, want: Expected): void {
  let c: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown } = {}
  try {
    c = (JSON.parse(raw.toString('utf8')) as typeof c | null) ?? {}
  } catch {
    // 아래에서 거절한다.
  }
  check(c.type === type, '종류')
  check(c.challenge === want.challenge, '질문값')
  check(c.origin === want.origin, '출처')
  check(c.crossOrigin === undefined || c.crossOrigin === false, '다른 사이트 안에서 열림')
}

function checkAuth(auth: Buffer, want: Expected): number {
  check(auth.length >= HEAD, '길이')
  check(auth.subarray(0, 32).equals(sha256(want.rpId)), '주소')
  check((auth[32]! & PRESENT) !== 0, '사용자 있음')
  check((auth[32]! & VERIFIED) !== 0, '사용자 확인')
  return auth.readUInt32BE(33)
}

function readKey(spki: string): KeyObject {
  try {
    return createPublicKey({ key: bytes(spki), format: 'der', type: 'spki' })
  } catch {
    throw new LockRefused('passkey_failed', '패스키를 확인하지 못했다(공개키).')
  }
}
