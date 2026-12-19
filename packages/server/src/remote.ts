import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { DeviceSummary } from '@krill/protocol'
import type { Store } from './store.js'

/** 혼동 글자(0·1·O·I)를 뺀 코드 글자. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_TTL = 5 * 60_000
const MAX_WRONG = 5

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

export class ClaimRefused extends Error {}

/**
 * 폰 등록(설계 6.2). 데스크톱이 일회용 코드를 띄우고, 폰이 그 코드로 기기 토큰을 받는다.
 * 토큰은 SHA-256만 저장한다. 해제하면 'revoked'를 내서 열린 연결을 끊게 한다.
 */
export class RemoteAccess extends EventEmitter {
  private codes = new Map<string, number>()
  private wrong = 0

  constructor(private readonly store: Store) {
    super()
  }

  createCode(): { code: string; expiresAt: number } {
    let code = ''
    for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)]
    const expiresAt = Date.now() + CODE_TTL
    this.codes.set(code, expiresAt)
    this.wrong = 0
    return { code, expiresAt }
  }

  claim(code: string, name: string): { token: string; device: DeviceSummary } {
    const expiresAt = this.codes.get(code)
    if (expiresAt === undefined || expiresAt < Date.now()) {
      this.codes.delete(code)
      // 틀린 코드가 5번이면 살아 있는 코드를 모두 버린다(맞혀 보기 막기).
      if (++this.wrong >= MAX_WRONG) this.codes.clear()
      throw new ClaimRefused('코드가 맞지 않거나 만료됐다. 데스크톱에서 새 코드를 띄우세요.')
    }
    this.codes.delete(code)
    const token = randomBytes(32).toString('base64url')
    const device: DeviceSummary = { id: randomUUID(), name, createdAt: Date.now() }
    this.store.saveDevice({ ...device, tokenHash: hash(token) })
    this.emit('changed')
    return { token, device }
  }

  verify(token: string | undefined): DeviceSummary | undefined {
    if (!token) return undefined
    const d = this.store.findDeviceByHash(hash(token))
    if (d) this.store.touchDevice(d.id, Date.now())
    return d
  }

  list(): DeviceSummary[] {
    return this.store.listDevices()
  }

  revoke(id: string): void {
    this.store.deleteDevice(id)
    this.emit('revoked', id)
    this.emit('changed')
  }
}
