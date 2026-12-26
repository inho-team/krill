import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import {
  UNLOCK_MS,
  type AdminLockStatus,
  type PasskeyAssertion,
  type PasskeyCreated,
  type PasskeyOptions,
  type Unlocked,
  type UnlockStatus,
} from '@pitter/protocol'
import { LockRefused, verifyAssertion, verifyCreated, type Expected, type Passkey } from './passkey.js'
import type { RemoteAccess } from './remote.js'
import type { Store } from '../storage/store.js'

const MAX_WRONG = 5
const PIN_KEY = 'adminPin'

/** 패스키 질문값을 쓸 수 있는 시간. */
const CHALLENGE_MS = 5 * 60_000

type Asked = { kind: 'create' | 'get'; challenge: string; origin: string; expiresAt: number }
type SavedPin = { salt: string; hash: string }
type DeviceLock = { id: string; fails: number; passkeys: Passkey[] }

const derive = promisify(scrypt) as (pin: string, salt: Buffer, length: number) => Promise<Buffer>
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * 원격 관리의 추가 잠금(설계: 원격 동등화 7절). 등록한 기기가 PIN이나 패스키로 풀면 10분 동안 관리 API를 쓴다.
 * PIN은 해시만 저장한다. 풀린 상태는 메모리에만 있어 앱을 끄면 다시 잠긴다.
 */
export class AdminLock {
  private readonly unlocked = new Map<string, { deviceId: string; expiresAt: number }>()
  /** 기기마다 마지막으로 낸 패스키 질문값 하나. */
  private readonly asked = new Map<string, Asked>()
  /** PIN을 바꾸거나 없애 풀린 잠금이 모두 다시 걸렸다. */
  onReset: () => void = () => {}

  constructor(
    private readonly store: Store,
    private readonly remote: RemoteAccess,
    private readonly now: () => number = Date.now,
  ) {
    remote.on('revoked', (id: string) => {
      this.lock(id)
      this.asked.delete(id)
    })
  }

  async setPin(pin: string): Promise<void> {
    const salt = randomBytes(16)
    const hash = await derive(pin, salt, 32)
    this.store.transaction(() => {
      this.store.setSetting(PIN_KEY, {
        salt: salt.toString('base64'),
        hash: hash.toString('base64'),
      } satisfies SavedPin)
      for (const d of this.docs()) this.save({ ...d, fails: 0 })
    })
    this.unlocked.clear()
    this.onReset()
  }

  /** PIN을 없앤다. 원격 관리가 꺼진다. */
  clearPin(): void {
    this.store.setSetting(PIN_KEY, null)
    this.unlocked.clear()
    this.onReset()
  }

  /** 맥 창에서 잠긴 PIN을 푼다. */
  resetDevice(deviceId: string): void {
    const d = this.find(deviceId)
    if (d) this.save({ ...d, fails: 0 })
  }

  status(): AdminLockStatus {
    return {
      pinSet: !!this.pin(),
      devices: this.remote.list().map(({ id }) => {
        const d = this.find(id)
        return { id, pinLocked: (d?.fails ?? 0) >= MAX_WRONG, passkeys: d?.passkeys.length ?? 0 }
      }),
    }
  }

  unlockStatus(deviceId: string, rpId?: string): UnlockStatus {
    const d = this.find(deviceId)
    const triesLeft = Math.max(0, MAX_WRONG - (d?.fails ?? 0))
    const pinSet = !!this.pin()
    return {
      pinSet,
      pinLocked: triesLeft === 0,
      triesLeft,
      passkey: pinSet && !!d?.passkeys.some((k) => k.rpId === rpId),
    }
  }

  async unlockWithPin(deviceId: string, pin: string): Promise<Unlocked> {
    const saved = this.needPin()
    const before = this.find(deviceId) ?? { id: deviceId, fails: 0, passkeys: [] }
    if (before.fails >= MAX_WRONG) throw new LockRefused('pin_locked', 'PIN이 잠겼다. 맥북 Pitter에서 푼다.')
    // 확인하는 동안 온 다른 요청도 횟수에 들어가게 먼저 센다.
    this.save({ ...before, fails: before.fails + 1 })
    const hash = await derive(pin, Buffer.from(saved.salt, 'base64'), 32)
    // 확인하는 사이 PIN이 바뀌었거나 기기가 해제됐으면(기록이 지워진다) 풀지 않는다.
    const after = this.find(deviceId)
    if (!after || this.pin()?.hash !== saved.hash || !timingSafeEqual(hash, Buffer.from(saved.hash, 'base64')))
      throw new LockRefused('pin_wrong', 'PIN이 맞지 않다.')
    this.save({ ...after, fails: 0 })
    return this.open(deviceId)
  }

  /** 패스키를 만들거나(create) 확인할(get) 질문값을 낸다. 앞서 낸 질문값은 버린다. */
  passkeyOptions(deviceId: string, origin: string, kind: Asked['kind']): PasskeyOptions {
    this.needPin()
    const challenge = randomBytes(32).toString('base64url')
    this.asked.set(deviceId, { kind, challenge, origin, expiresAt: this.now() + CHALLENGE_MS })
    const rpId = new URL(origin).hostname
    const keys = this.find(deviceId)?.passkeys ?? []
    return { challenge, rpId, ids: keys.filter((k) => k.rpId === rpId).map((k) => k.id) }
  }

  /** 새 패스키를 더한다. 잠금을 푼 기기인지는 경로가 먼저 확인한다. */
  registerPasskey(deviceId: string, origin: string, r: PasskeyCreated): void {
    const key = verifyCreated(r, this.take(deviceId, origin, 'create'))
    const d = this.find(deviceId)
    // PIN을 푼 적이 있으면 기록이 있다. 없으면 그사이 해제된 기기다.
    if (!d) throw new LockRefused('passkey_failed', '등록이 해제된 기기다.')
    this.save({ ...d, passkeys: [...d.passkeys.filter((k) => k.id !== key.id), key] })
  }

  /** 패스키로 푼다. PIN이 잠긴 기기도 풀 수 있다. */
  unlockWithPasskey(deviceId: string, origin: string, r: PasskeyAssertion): Unlocked {
    const want = this.take(deviceId, origin, 'get')
    const d = this.find(deviceId)
    const key = d?.passkeys.find((k) => k.id === r.id)
    if (!d || !key) throw new LockRefused('passkey_failed', '이 기기에 등록하지 않은 패스키다.')
    const counter = verifyAssertion(r, key, want)
    this.save({ ...d, passkeys: d.passkeys.map((k) => (k === key ? { ...k, counter } : k)) })
    return this.open(deviceId)
  }

  isUnlocked(deviceId: string, token: string | undefined): boolean {
    const u = token === undefined ? undefined : this.unlocked.get(digest(token))
    return !!u && u.deviceId === deviceId && u.expiresAt > this.now()
  }

  lock(deviceId: string): void {
    for (const [k, u] of this.unlocked) if (u.deviceId === deviceId) this.unlocked.delete(k)
  }

  private open(deviceId: string): Unlocked {
    for (const [k, u] of this.unlocked) if (u.expiresAt <= this.now()) this.unlocked.delete(k)
    const token = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + UNLOCK_MS
    this.unlocked.set(digest(token), { deviceId, expiresAt })
    return { token, expiresAt }
  }

  /** 낸 질문값을 꺼낸다. 맞든 틀리든 한 번만 쓴다. */
  private take(deviceId: string, origin: string, kind: Asked['kind']): Expected {
    this.needPin()
    const a = this.asked.get(deviceId)
    this.asked.delete(deviceId)
    if (!a || a.kind !== kind || a.origin !== origin || a.expiresAt <= this.now())
      throw new LockRefused('passkey_failed', '확인할 시간이 지났다. 다시 시도한다.')
    return { challenge: a.challenge, origin, rpId: new URL(origin).hostname }
  }

  private needPin(): SavedPin {
    const saved = this.pin()
    if (!saved) throw new LockRefused('pin_not_set', '맥북 Pitter에서 원격 관리 PIN을 먼저 정한다.')
    return saved
  }

  private pin(): SavedPin | null {
    return this.store.getSetting<SavedPin | null>(PIN_KEY, null)
  }

  private docs(): DeviceLock[] {
    return this.store.deviceLocks.list() as DeviceLock[]
  }

  private find(deviceId: string): DeviceLock | undefined {
    return this.docs().find((d) => d.id === deviceId)
  }

  private save(d: DeviceLock): void {
    this.store.deviceLocks.save(d.id, d, 0)
  }
}
