import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { CliDevice } from '@pitter/protocol'
import * as z from 'zod'
import type { CliCaller } from '../callers/cli-caller.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { ClaimRefused, OneTimeCodes } from '../shared/one-time-codes.js'
import type { Store } from '../storage/store.js'

/** 마지막 사용 시각을 적는 간격. */
const TOUCH_MS = 60_000
const Saved = CliDevice.extend({ tokenHash: z.string() })
type Saved = z.infer<typeof Saved>

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * pitter 명령을 쓰도록 등록한 다른 기기(설계: krill-cli-remote). 기기 하나에 등록 하나이고 토큰은 해시만 저장한다.
 * 등록이 바뀌면 'changed', 쓰던 토큰이 끊기면 'revoked'(기기 ID)를 낸다.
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
    if (hostId === undefined) throw new ClaimRefused('코드가 맞지 않거나 만료됐다. Pitter 설정에서 새 코드를 받는다.')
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

  /** 등록이나 살아 있는 코드가 있다. 없으면 바깥 문을 열어 둘 이유가 없다. */
  get needed(): boolean {
    return this.codes.live || this.saved().length > 0
  }

  /** Pitter에서 지운 기기의 등록을 없앤다. 연결 목록은 켜고 끌 때 비어 있으므로 저장된 기기로 따진다. */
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
