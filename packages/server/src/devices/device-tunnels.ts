import type { OrcaConnection, OrcaTunnel } from '@pitter/orca-client'
import type { DeviceAdb, OrcaDeps } from '../orca/orca-deps.js'

export const ADB_PORT = 5037

type TunnelEntry = { promise: Promise<OrcaTunnel>; tunnel?: OrcaTunnel; users: Set<object>; closing: boolean }

export type DeviceTunnelsOptions = {
  deps: Pick<OrcaDeps, 'openTunnel' | 'adb'>
  connection: (hostId: string) => OrcaConnection
  /** A tunnel in use dropped without us closing it. */
  onLost: (tunnel: OrcaTunnel) => void
}

/** Device screens, the list and turning off share one orca tunnel per host. It closes when the last user lets go. */
export class DeviceTunnels {
  private readonly tunnels = new Map<string, TunnelEntry>()

  constructor(private readonly opts: DeviceTunnelsOptions) {}

  /** Borrows that host's tunnel. Release it with the same user when done. */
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

  /** For brief use of adb, as in listing and turning off. If no session is using the tunnel, it is closed afterwards. */
  async withAdb<T>(hostId: string, run: (adb: DeviceAdb) => Promise<T>): Promise<T> {
    const user = {}
    try {
      const tunnel = await this.acquire(hostId, user)
      return await run(this.opts.deps.adb(() => tunnel.open(ADB_PORT)))
    } finally {
      this.release(hostId, user)
    }
  }

  /** Server shutdown: closes everything even if some are still in use. */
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
