import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { DeviceSummary } from '@pitter/protocol'
import { ClaimRefused, OneTimeCodes } from '../shared/one-time-codes.js'
import type { Store } from '../storage/store.js'

export { ClaimRefused }

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * 폰 등록(설계 6.2). 데스크톱이 일회용 코드를 띄우고, 폰이 그 코드로 기기 토큰을 받는다.
 * 토큰은 SHA-256만 저장한다. 해제하면 'revoked'를 내서 열린 연결을 끊게 한다.
 */
export class RemoteAccess extends EventEmitter {
  private readonly codes = new OneTimeCodes<true>()

  constructor(private readonly store: Store) {
    super()
  }

  createCode(): { code: string; expiresAt: number } {
    return this.codes.create(true)
  }

  claim(code: string, name: string): { token: string; device: DeviceSummary } {
    if (!this.codes.take(code)) throw new ClaimRefused('코드가 맞지 않거나 만료됐다. 데스크톱에서 새 코드를 띄우세요.')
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
