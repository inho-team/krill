import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { CliDevice } from '@pitter/protocol'
import * as z from 'zod'
import type { CliCaller } from '../callers/cli-caller.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { ClaimRefused, OneTimeCodes } from '../shared/one-time-codes.js'
import type { Store } from '../storage/store.js'

/** Interval for recording the last use. */
const TOUCH_MS = 60_000
const Saved = CliDevice.extend({ tokenHash: z.string() })
type Saved = z.infer<typeof Saved>

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Other devices registered to use the pitter command (design: krill-cli-remote). One registration per device, and only the token's hash is stored.
 * Emits 'changed' when registrations change, and 'revoked' (device ID) when a token in use is cut off.
 */
export class CliDevices extends EventEmitter {
  private readonly codes = new OneTimeCodes<string>()

  constructor(
    private readonly store: Store,
    hosts: HostsService,
  ) {
    super()
    hosts.on('hosts', () => this.prune())
    this.prune()
  }

  createCode(hostId: string): { code: string; expiresAt: number } {
    this.codes.drop((h) => h === hostId)
    const made = this.codes.create(hostId)
    this.emit('changed')
    return made
  }

  claim(code: string): { token: string; hostId: string } {
    const hostId = this.codes.take(code)
    if (hostId === undefined)
      throw new ClaimRefused('The code is wrong or has expired. Get a new code in Pitter settings.')
    const token = randomBytes(32).toString('base64url')
    const had = this.find(hostId)
    this.save({ hostId, createdAt: Date.now(), lastUsedAt: null, everywhere: false, tokenHash: hash(token) })
    if (had) this.emit('revoked', hostId)
    this.emit('changed')
    return { token, hostId }
  }

  verify(token: string | undefined): CliCaller | undefined {
    if (!token) return undefined
    const digest = hash(token)
    const d = this.saved().find((x) => x.tokenHash === digest)
    if (!d) return undefined
    const now = Date.now()
    if (d.lastUsedAt === null || now - d.lastUsedAt > TOUCH_MS) this.save({ ...d, lastUsedAt: now })
    return { hostId: d.hostId, local: false, everywhere: d.everywhere }
  }

  list(): CliDevice[] {
    return this.saved().map(({ tokenHash: _hash, ...d }) => d)
  }

  setEverywhere(hostId: string, on: boolean): void {
    const d = this.find(hostId)
    if (!d) return
    this.save({ ...d, everywhere: on })
    this.emit('changed')
  }

  revoke(hostId: string): void {
    this.codes.drop((h) => h === hostId)
    if (this.find(hostId)) {
      this.store.cliDevices.delete(hostId)
      this.emit('revoked', hostId)
    }
    this.emit('changed')
  }

  /** There is a registration or a live code. Without one, there is no reason to keep the outside door open. */
  get needed(): boolean {
    return this.codes.live || this.saved().length > 0
  }

  /** Removes registrations of devices deleted in Pitter. The connection list is empty while turning on and off, so this goes by the saved devices. */
  private prune(): void {
    const known = new Set(this.store.listHosts().map((h) => h.id))
    this.codes.drop((h) => !known.has(h))
    for (const d of this.saved()) if (!known.has(d.hostId)) this.revoke(d.hostId)
  }

  private find(hostId: string): Saved | undefined {
    return this.saved().find((d) => d.hostId === hostId)
  }

  private save(d: Saved): void {
    this.store.cliDevices.save(d.hostId, d, d.createdAt)
  }

  private saved(): Saved[] {
    return this.store.cliDevices.list().flatMap((d) => {
      const r = Saved.safeParse(d)
      return r.success ? [r.data] : []
    })
  }
}
