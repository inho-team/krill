import { EventEmitter } from 'node:events'
import { OrcaRpcError, type OrcaConnection } from '@pitter/orca-client'
import type { ApiErrorCode, HostComputer, HostComputerOff } from '@pitter/protocol'
import * as z from 'zod'
import { LookupError } from '../shared/errors.js'
import { reason } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'

/** 조작 권한이 든 연결. 평소 연결과 따로 두고 조작 명령만 쓴다. */
const Saved = z.object({
  hostId: z.string(),
  /** 이 컴퓨터라서 끌 때 Pitter가 해제까지 한다. */
  local: z.boolean(),
  platform: z.string(),
  connection: z.record(z.string(), z.unknown()),
})
type Saved = z.infer<typeof Saved>

export class ComputerRefused extends Error {
  constructor(
    readonly code: Extract<ApiErrorCode, `computer_${string}`>,
    message: string,
  ) {
    super(message)
  }
}

const field = (c: OrcaConnection, name: string) => (typeof c[name] === 'string' ? c[name] : undefined)
/** orca가 연결을 더 받지 않는다(그 기기에서 해제했다). */
export const isRevoked = (e: unknown) =>
  e instanceof OrcaRpcError && (e.code === 'unauthorized' || e.code === 'forbidden')
export const RECONNECT = '조작 연결이 해제됐다. Pitter 설정에서 앱 조작 허용을 끄고 다시 켠다.'

/** 기기마다 조작 전용 연결 하나. 끄거나 기기를 지우면 'off'(기기 ID)를 낸다. */
export class ComputerLinks extends EventEmitter {
  constructor(
    private readonly store: Store,
    private readonly hosts: HostsService,
    private readonly deps: Pick<OrcaDeps, 'pairFromCode' | 'localControlPairing' | 'revokeLocalPairing' | 'computer'>,
    private readonly log: (line: string) => void,
  ) {
    super()
    hosts.on('hosts', () => this.prune())
    this.prune()
  }

  get(hostId: string): { conn: OrcaConnection; platform: string } {
    const s = this.find(hostId)
    if (!s) throw new LookupError(403, '이 기기의 앱 조작이 꺼져 있다. 사용자가 Pitter 설정에서 켜야 한다.')
    return { conn: s.connection, platform: s.platform }
  }

  async status(hostId: string): Promise<HostComputer> {
    const usual = this.hosts.connection(hostId)
    const s = this.find(hostId)
    if (!s) {
      if (this.isLocal(hostId)) return { on: false }
      const address = URL.parse(field(usual, 'endpoint') ?? '')?.hostname ?? '<주소>'
      return { on: false, pair: `orca pair --address ${address} --grant-desktop-control --json` }
    }
    try {
      const { missing } = await this.deps.computer.info(s.connection)
      return { on: true, ...(missing.length ? { missing } : {}) }
    } catch (e) {
      return { on: true, error: isRevoked(e) ? RECONNECT : reason(e) }
    }
  }

  /** 코드는 메모리에서만 쓰고 오류와 기록에 넣지 않는다. */
  async enable(hostId: string, given?: string): Promise<HostComputer> {
    const usual = this.hosts.connection(hostId)
    const local = this.isLocal(hostId)
    const made = local ? await this.pairHere() : undefined
    const code = made?.code ?? /orca:\/\/pair\?[^\s"'\\]+/.exec(given ?? '')?.[0]
    if (!code)
      throw new ComputerRefused('computer_bad_code', '페어링 코드가 아니다. orca pair가 낸 글을 그대로 붙인다.')
    try {
      const { connection } = await this.deps.pairFromCode(code).catch((e: unknown) => {
        this.log(`조작 연결 실패: ${hostId.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`)
        throw new ComputerRefused('computer_bad_code', '이 코드로 연결하지 못했다. 만료됐을 수 있으니 새로 받는다.')
      })
      const key = field(connection, 'hostPublicKeyB64')
      if (!key || key !== field(usual, 'hostPublicKeyB64'))
        throw new ComputerRefused('computer_wrong_host', '다른 기기의 코드다.')
      const info = await this.check(connection)
      await this.drop(hostId)
      const saved: Saved = { hostId, local, platform: info.platform, connection }
      this.store.computerLinks.save(hostId, saved, Date.now())
      this.log(`앱 조작 켬: ${hostId.slice(0, 8)}`)
      return { on: true, ...(info.missing.length ? { missing: info.missing } : {}) }
    } catch (e) {
      if (made) await this.revokeHere(made.deviceId)
      throw e
    }
  }

  async disable(hostId: string): Promise<HostComputerOff> {
    const gone = await this.drop(hostId)
    const id = gone && field(gone.connection, 'pairedDeviceId')
    return id && !gone.local ? { revoke: `orca pair revoke ${id}` } : {}
  }

  /** 연결을 지우고 이 컴퓨터면 orca에서도 해제한다. 지운 것을 준다. */
  private async drop(hostId: string): Promise<Saved | undefined> {
    const s = this.find(hostId)
    if (!s) return undefined
    this.store.computerLinks.delete(hostId)
    this.log(`앱 조작 끔: ${hostId.slice(0, 8)}`)
    this.emit('off', hostId)
    const id = field(s.connection, 'pairedDeviceId')
    if (id && s.local) await this.revokeHere(id)
    return s
  }

  private async pairHere() {
    try {
      return await this.deps.localControlPairing()
    } catch (e) {
      this.log(`조작 연결 실패: ${e instanceof Error ? e.constructor.name : typeof e}`)
      throw new ComputerRefused('computer_pair_failed', '이 컴퓨터의 orca에서 페어링 코드를 받지 못했다.')
    }
  }

  private async revokeHere(id: string): Promise<void> {
    await this.deps
      .revokeLocalPairing(id)
      .catch((e: unknown) => this.log(`조작 페어링 해제 실패: ${e instanceof Error ? e.constructor.name : typeof e}`))
  }

  /** 앱 목록이 읽히는지 본다. */
  private async check(conn: OrcaConnection) {
    try {
      await this.deps.computer.apps(conn)
      return await this.deps.computer.info(conn)
    } catch (e) {
      if (e instanceof OrcaRpcError && e.code === 'forbidden')
        throw new ComputerRefused('computer_no_control', '조작 권한이 없는 코드다. --grant-desktop-control을 붙인다.')
      throw new ComputerRefused('computer_unreachable', `앱 목록을 읽지 못했다. ${reason(e)}`)
    }
  }

  private isLocal(hostId: string): boolean {
    return this.store.listHosts().some((h) => h.id === hostId && h.isLocal)
  }

  /** 연결 목록은 켜고 끌 때 비어 있으므로 저장된 기기로 따진다. */
  private prune(): void {
    const known = new Set(this.store.listHosts().map((h) => h.id))
    for (const s of this.saved()) if (!known.has(s.hostId)) void this.drop(s.hostId)
  }

  private find(hostId: string): Saved | undefined {
    return this.saved().find((s) => s.hostId === hostId)
  }

  private saved(): Saved[] {
    return this.store.computerLinks.list().flatMap((d) => {
      const r = Saved.safeParse(d)
      return r.success ? [r.data] : []
    })
  }
}
