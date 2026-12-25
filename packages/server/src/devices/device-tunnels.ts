import type { OrcaConnection, OrcaTunnel } from '@pitter/orca-client'
import type { DeviceAdb, OrcaDeps } from '../orca/orca-deps.js'

export const ADB_PORT = 5037

type TunnelEntry = { promise: Promise<OrcaTunnel>; tunnel?: OrcaTunnel; users: Set<object>; closing: boolean }

export type DeviceTunnelsOptions = {
  deps: Pick<OrcaDeps, 'openTunnel' | 'adb'>
  connection: (hostId: string) => OrcaConnection
  /** 쓰던 터널이 우리가 닫지 않았는데 끊겼다. */
  onLost: (tunnel: OrcaTunnel) => void
}

/** 호스트마다 orca 터널 하나를 기기 화면·목록·끄기가 나눠 쓴다. 마지막 쓰는 곳이 놓으면 닫는다. */
export class DeviceTunnels {
  private readonly tunnels = new Map<string, TunnelEntry>()

  constructor(private readonly opts: DeviceTunnelsOptions) {}

  /** 그 호스트의 터널을 빌린다. 다 쓰면 같은 user로 release한다. */
  acquire(hostId: string, user: object): Promise<OrcaTunnel> {
    let e = this.tunnels.get(hostId)
    if (e?.tunnel?.closed) {
      this.tunnels.delete(hostId)
      e = undefined
    }
    if (!e) {
      const entry: TunnelEntry = { promise: undefined as never, users: new Set(), closing: false }
      entry.promise = this.opts.deps.openTunnel(this.opts.connection(hostId), {
        onClosed: () => this.closed(hostId, entry),
      })
      entry.promise.then(
        (t) => (entry.tunnel = t),
        () => {
          if (this.tunnels.get(hostId) === entry) this.tunnels.delete(hostId)
        },
      )
      this.tunnels.set(hostId, entry)
      e = entry
    }
    e.users.add(user)
    return e.promise
  }

  release(hostId: string, user: object): void {
    const e = this.tunnels.get(hostId)
    if (!e || !e.users.delete(user) || e.users.size > 0) return
    this.tunnels.delete(hostId)
    e.closing = true
    void e.promise.then(
      (t) => t.close(),
      () => undefined,
    )
  }

  private closed(hostId: string, entry: TunnelEntry): void {
    if (this.tunnels.get(hostId) === entry) this.tunnels.delete(hostId)
    if (entry.closing) return
    if (entry.tunnel) this.opts.onLost(entry.tunnel)
  }

  /** 목록·끄기처럼 잠깐 adb를 쓸 때. 쓰는 세션이 없으면 끝나고 터널을 닫는다. */
  async withAdb<T>(hostId: string, run: (adb: DeviceAdb) => Promise<T>): Promise<T> {
    const user = {}
    try {
      const tunnel = await this.acquire(hostId, user)
      return await run(this.opts.deps.adb(() => tunnel.open(ADB_PORT)))
    } finally {
      this.release(hostId, user)
    }
  }

  /** 서버 종료: 쓰는 곳이 남아 있어도 모두 닫는다. */
  closeAll(): void {
    for (const e of this.tunnels.values()) {
      e.closing = true
      void e.promise.then(
        (t) => t.close(),
        () => undefined,
      )
    }
    this.tunnels.clear()
  }
}
