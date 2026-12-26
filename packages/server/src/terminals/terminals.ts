import { OrcaRpcError, type TerminalStreamHandle, type TerminalStreamSink } from '@pitter/orca-client'
import type { DaemonLinks } from '../hosts/daemon-links.js'
import type { DaemonConnection, DaemonStreamSink } from '../hosts/daemon-connection.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { DaemonRequestFailed } from '../shared/errors.js'
import { bareTerminalId, isPitterTerminal, isSshHost, TERMINAL_PREFIX } from '../shared/terminal-id.js'
import { PHONE_CLIENT_ID } from './phone-fit.js'

type Size = { cols: number; rows: number }
type FitResult = { mode: 'mobile-fit' | 'desktop-fit' } & Size

/** The size wanted for a daemon terminal. While a phone is watching, the phone size comes first. */
type Wanted = { desktop?: Size; phone?: Size; before?: Size; applied?: Size }

/** Owner of terminals Pitter runs directly. Daemon connections and SSH connections have this shape. */
type Owner = Pick<DaemonConnection, 'state' | 'open' | 'resize' | 'closeSession'> & {
  readonly sessions: readonly (Size & { id: string; alive: boolean })[]
  input(id: string, data: string): void
}
/** SSH terminals. hostId is `ssh:<connection id>`. */
export type SshOwners = {
  host(hostId: string): Owner
  on(event: 'sessions', fn: (hostId: string) => void): unknown
}

export type TerminalsOptions = {
  deps: OrcaDeps
  hosts: HostsService
  daemons: DaemonLinks
  ssh?: SshOwners
  clientId: string
}

const key = (hostId: string, terminalId: string) => `${hostId}\u0000${terminalId}`
const same = (a: Size | undefined, b: Size) => a?.cols === b.cols && a.rows === b.rows
/** The daemon does not accept sizes below 2 columns by 2 rows. */
const atLeast2 = ({ cols, rows }: Size): Size => ({ cols: Math.max(2, cols), rows: Math.max(2, rows) })
const sizeOf = ({ cols, rows }: Size): Size => ({ cols, rows })

/**
 * Sends terminal requests to whoever handles them. An id starting with `krill:` is the Pitter daemon, `ssh:` is the server's SSH connection, and the rest are the orca app.
 * The daemon and SSH know only one size, so the desktop and phone sizes are remembered here.
 */
export class Terminals {
  private readonly wanted = new Map<string, Wanted>()

  constructor(private readonly opts: TerminalsOptions) {
    opts.daemons.on('state', (hostId) => this.refresh(hostId, true))
    opts.daemons.on('sessions', (hostId) => this.refresh(hostId, false))
    opts.ssh?.on('sessions', (hostId) => this.refresh(hostId, false))
  }

  /** On a device with a daemon that handles terminals, the daemon creates them. If the daemon is off, it does not fall back to orca. */
  async open(hostId: string, worktreeId: string, title?: string, wanted?: string): Promise<string> {
    const { deps, hosts, daemons } = this.opts
    const conn = hosts.connection(hostId)
    const daemon = daemons.get(hostId)
    // A screen-only daemon does not handle terminals. Even when it is disconnected, orca creates them.
    if (daemon?.terminals) {
      const { worktrees } = await hosts.worktrees(hostId)
      const cwd = worktrees.find((w) => w.id === worktreeId)?.path
      if (cwd === undefined) throw new Error('The worktree could not be found')
      // The Windows daemon cannot open a shell in a folder inside WSL.
      if (daemon.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(cwd)) {
        const { shell, posix, wslDistro } = hosts.terminalShell(hostId)
        const create = (at: string) =>
          daemon.create({
            cwd: at,
            worktreeId,
            cols: 80,
            rows: 24,
            ...(posix ? { posix } : {}),
            ...(wslDistro ? { wslDistro } : {}),
            ...(shell ? { windowsShell: shell } : {}),
          })
        // The wanted folder may have been deleted meanwhile, or belong to another computer the shell was connected to.
        const session = await (wanted ? create(wanted).catch(() => create(cwd)) : create(cwd))
        return TERMINAL_PREFIX + session.id
      }
    }
    if (!daemon?.terminals) {
      const { shell } = hosts.terminalShell(hostId)
      if (shell) return (await deps.createTerminal(conn, worktreeId, title, undefined, shell)).handle
    }
    if (wanted) {
      try {
        return (await deps.createTerminalAt(conn, worktreeId, wanted)).handle
      } catch (e) {
        // Open again only when orca clearly refused. If it is unknown whether it got through, there could be two terminals.
        if (!(e instanceof OrcaRpcError)) throw e
      }
    }
    return (await deps.createTerminal(conn, worktreeId, title)).handle
  }

  async openStream(
    hostId: string,
    terminalId: string,
    size: Size,
    sink: TerminalStreamSink & DaemonStreamSink,
  ): Promise<TerminalStreamHandle> {
    const { deps, hosts, clientId } = this.opts
    if (isPitterTerminal(terminalId)) return this.owner(hostId).open(bareTerminalId(terminalId), sink)
    return await deps.openTerminalStream(hosts.connection(hostId), terminalId, { clientId, ...size }, sink)
  }

  async input(hostId: string, terminalId: string, data: string): Promise<void> {
    if (isPitterTerminal(terminalId)) return this.owner(hostId).input(bareTerminalId(terminalId), data)
    await this.orcaInput(hostId, terminalId, data)
  }

  /** The size of the desktop screen. */
  async viewport(hostId: string, terminalId: string, cols: number, rows: number): Promise<void> {
    const { deps, hosts, clientId } = this.opts
    if (!isPitterTerminal(terminalId)) {
      await deps.updateViewport(hosts.connection(hostId), terminalId, cols, rows, clientId)
      return
    }
    this.want(hostId, terminalId).desktop = atLeast2({ cols, rows })
    await this.apply(hostId, terminalId)
  }

  async fit(hostId: string, terminalId: string, size: Size | 'restore'): Promise<FitResult> {
    const { deps, hosts } = this.opts
    if (!isPitterTerminal(terminalId))
      return await deps.resizeForClient(hosts.connection(hostId), terminalId, PHONE_CLIENT_ID, size)
    const w = this.want(hostId, terminalId)
    if (size !== 'restore') {
      const { phone, before } = w
      w.before ??= w.applied ?? this.sessionSize(hostId, terminalId)
      const wanted = (w.phone = atLeast2(size))
      try {
        await this.apply(hostId, terminalId)
      } catch (e) {
        // If kept, this size would be sent again every time a desktop attaches.
        if (w.phone === wanted) Object.assign(w, { phone, before })
        throw e
      }
      return { mode: 'mobile-fit', ...wanted }
    }
    const back = w.desktop ?? w.before
    if (!back) throw new Error('The size to restore is unknown')
    w.phone = undefined
    await this.apply(hostId, terminalId)
    w.before = undefined
    return { mode: 'desktop-fit', ...back }
  }

  async close(hostId: string, terminalId: string): Promise<void> {
    const { deps, hosts } = this.opts
    if (isPitterTerminal(terminalId)) await this.owner(hostId).closeSession(bareTerminalId(terminalId))
    else await deps.closeTerminal(hosts.connection(hostId), terminalId)
  }

  private find(hostId: string): Owner | undefined {
    return isSshHost(hostId) ? this.opts.ssh?.host(hostId) : this.opts.daemons.get(hostId)
  }

  private owner(hostId: string): Owner {
    const daemon = this.find(hostId)
    if (!daemon) throw new DaemonRequestFailed('not_linked', 'No Pitter daemon is connected on this device')
    return daemon
  }

  private want(hostId: string, terminalId: string): Wanted {
    const k = key(hostId, terminalId)
    const w = this.wanted.get(k) ?? {}
    this.wanted.set(k, w)
    return w
  }

  private sessionSize(hostId: string, terminalId: string): Size | undefined {
    const s = this.find(hostId)?.sessions.find((x) => x.id === bareTerminalId(terminalId))
    return s && sizeOf(s)
  }

  /** Sends the wanted size to the daemon. If it is disconnected or not in the list yet, refresh fits it later. */
  private async apply(hostId: string, terminalId: string): Promise<void> {
    const w = this.want(hostId, terminalId)
    const size = w.phone ?? w.desktop ?? w.before
    const daemon = this.owner(hostId)
    const alive = daemon.sessions.some((s) => s.id === bareTerminalId(terminalId) && s.alive)
    if (!size || !alive || daemon.state !== 'connected' || same(w.applied, size)) return
    w.applied = size
    try {
      await daemon.resize(bareTerminalId(terminalId), size.cols, size.rows)
    } catch (e) {
      if (w.applied === size) w.applied = undefined
      if (daemon.state === 'connected') throw e
    }
  }

  private refresh(hostId: string, reconnected: boolean): void {
    const daemon = this.find(hostId)
    if (daemon && daemon.state !== 'connected') return
    for (const [k, w] of this.wanted) {
      const [host, terminalId] = k.split('\u0000') as [string, string]
      if (host !== hostId) continue
      if (!daemon?.sessions.some((s) => s.id === bareTerminalId(terminalId))) {
        this.wanted.delete(k)
        continue
      }
      // Another Pitter may have changed the size while disconnected. The list received on reattaching has the current size.
      if (reconnected) w.applied = this.sessionSize(hostId, terminalId)
      // If it fails, it is fitted again on the next size change or reconnect.
      void this.apply(hostId, terminalId).catch(() => undefined)
    }
  }

  /**
   * Input is sent as the desktop client (both devices accept desktop and refuse mobile even at phone size, B1c conformance).
   * If refused, it is sent once more as mobile, since orca versions may differ. If both are refused, the first error is raised.
   */
  private async orcaInput(hostId: string, terminalId: string, data: string): Promise<void> {
    const { deps, hosts, clientId } = this.opts
    const conn = hosts.connection(hostId)
    try {
      await deps.sendInput(conn, terminalId, data, { id: clientId, type: 'desktop' })
    } catch (first) {
      if (!(first instanceof OrcaRpcError)) throw first
      try {
        await deps.sendInput(conn, terminalId, data, { id: PHONE_CLIENT_ID, type: 'mobile' })
      } catch {
        throw first
      }
    }
  }
}
