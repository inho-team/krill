import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { DeviceSummary } from '@pitter/protocol'
import { ClaimRefused, OneTimeCodes } from '../shared/one-time-codes.js'
import type { Store } from '../storage/store.js'

export { ClaimRefused }

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Phone registration (design 6.2). The desktop shows a one-time code, and the phone gets a device token with it.
 * Only the token's SHA-256 is stored. Revoking emits 'revoked' so open connections are cut.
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
    if (!this.codes.take(code))
      throw new ClaimRefused('The code is wrong or has expired. Show a new code on the desktop.')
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
