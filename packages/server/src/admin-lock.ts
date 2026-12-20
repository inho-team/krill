import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { AdminLockStatus, Unlocked, UnlockStatus } from '@krill/protocol'
import type { RemoteAccess } from './remote.js'
import type { Store } from './store.js'

const MAX_WRONG = 5
const UNLOCK_MS = 10 * 60_000
const PIN_KEY = 'adminPin'
const KIND = 'device-lock'

/** 패스키 하나. 접속 주소(rpId)마다 따로 등록한다. */
export type Passkey = { id: string; publicKey: string; rpId: string; counter: number }
type SavedPin = { salt: string; hash: string }
type DeviceLock = { id: string; fails: number; passkeys: Passkey[] }

const derive = promisify(scrypt) as (pin: string, salt: Buffer, length: number) => Promise<Buffer>
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

/** 잠금을 풀지 못했다. */
export class LockRefused extends Error {
  constructor(
    readonly code: 'pin_not_set' | 'pin_wrong' | 'pin_locked' | 'passkey_failed',
    message: string,
  ) {
    super(message)
  }
}

/**
 * 원격 관리의 추가 잠금(설계: 원격 동등화 7절). 등록한 기기가 PIN이나 패스키로 풀면 10분 동안 관리 API를 쓴다.
 * PIN은 해시만 저장한다. 풀린 상태는 메모리에만 있어 앱을 끄면 다시 잠긴다.
 */
export class AdminLock {
  private readonly unlocked = new Map<string, { deviceId: string; expiresAt: number }>()

  constructor(
    private readonly store: Store,
    private readonly remote: RemoteAccess,
    private readonly now: () => number = Date.now,
  ) {
    remote.on('revoked', (id: string) => {
      this.lock(id)
      store.deleteDoc(KIND, id)
    })
  }

  async setPin(pin: string): Promise<void> {
    const salt = randomBytes(16)
    const hash = await derive(pin, salt, 32)
    this.store.setSetting(PIN_KEY, { salt: salt.toString('base64'), hash: hash.toString('base64') } satisfies SavedPin)
    this.unlocked.clear()
    for (const d of this.docs()) this.save({ ...d, fails: 0 })
  }

  /** PIN을 없앤다. 원격 관리가 꺼진다. */
  clearPin(): void {
    this.store.setSetting(PIN_KEY, null)
    this.unlocked.clear()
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
    const saved = this.pin()
    if (!saved) throw new LockRefused('pin_not_set', '맥북 krill에서 원격 관리 PIN을 먼저 정한다.')
    const before = this.find(deviceId) ?? { id: deviceId, fails: 0, passkeys: [] }
    if (before.fails >= MAX_WRONG) throw new LockRefused('pin_locked', 'PIN이 잠겼다. 맥북 krill에서 푼다.')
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

  private pin(): SavedPin | null {
    return this.store.getSetting<SavedPin | null>(PIN_KEY, null)
  }

  private docs(): DeviceLock[] {
    return this.store.listDocs(KIND) as DeviceLock[]
  }

  private find(deviceId: string): DeviceLock | undefined {
    return this.docs().find((d) => d.id === deviceId)
  }

  private save(d: DeviceLock): void {
    this.store.saveDoc(KIND, d.id, d, 0)
  }
}
