import { EventEmitter } from 'node:events'
import { callOrca, type OrcaConnection } from './rpc.js'
import { checkOrcaVersion, OrcaStatusShape, type OrcaStatus, type OrcaVersionCheck } from './version.js'

export type HostState =
  | { kind: 'connecting' }
  | {
      kind: 'connected'
      version: OrcaVersionCheck
      terminalHost?: 'posix' | 'windows' | 'cmd'
      capabilities?: readonly string[]
      latencyMs: number
      windows?: { defaultShell?: string; gitBashAvailable?: boolean }
    }
  | { kind: 'disconnected'; reason: string; retryAt: number }

export type HostConnectionOptions = {
  getStatus: () => Promise<
    Pick<
      OrcaStatus,
      'appVersion' | 'runtimeProtocolVersion' | 'capabilities' | 'hostPlatform' | 'terminalWindowsShell'
    > & { gitBashAvailable?: unknown }
  >
  backoffMs?: number[]
  heartbeatMs?: number
}

// The operating system of the device showing the screen can differ from that of the host where the shell runs.
function terminalHostOf({
  hostPlatform,
  terminalWindowsShell,
}: Pick<OrcaStatus, 'hostPlatform' | 'terminalWindowsShell'>) {
  if (hostPlatform === 'darwin' || hostPlatform === 'linux') return 'posix'
  if (hostPlatform !== 'win32') return undefined
  if (terminalWindowsShell === 'wsl.exe') return 'posix'
  return terminalWindowsShell === 'cmd.exe' ? 'cmd' : 'windows'
}

const DEFAULT_BACKOFF = [1000, 2000, 5000, 10000, 30000]

/**
 * Connection state of one device. One-off orca requests open a socket each time, so the connection is judged by whether status.get works.
 * When disconnected, asks again at backoffMs intervals (repeating the last value); while connected, checks every heartbeatMs.
 */
export class HostConnection extends EventEmitter {
  state: HostState = { kind: 'connecting' }
  private timer: ReturnType<typeof setTimeout> | undefined
  private failures = 0
  private running = false
  private checking = false
  private readonly backoff: number[]
  private readonly heartbeatMs: number

  constructor(private readonly opts: HostConnectionOptions) {
    super()
    this.backoff = opts.backoffMs ?? DEFAULT_BACKOFF
    this.heartbeatMs = opts.heartbeatMs ?? 30_000
  }

  static forOrca(conn: OrcaConnection, opts: Omit<HostConnectionOptions, 'getStatus'> = {}): HostConnection {
    return new HostConnection({ ...opts, getStatus: () => callOrca(conn, 'status.get', undefined, OrcaStatusShape) })
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.schedule(0)
  }

  stop(): void {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Checks again right away when a problem was seen elsewhere, such as a dropped stream. */
  reportFailure(_reason: string): void {
    if (this.running) this.schedule(0)
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.check(), ms)
  }

  private set(state: HostState): void {
    this.state = state
    this.emit('state', state)
  }

  private async check(): Promise<void> {
    if (!this.running || this.checking) return
    this.checking = true
    try {
      const started = Date.now()
      const status = await this.opts.getStatus()
      const latencyMs = Date.now() - started
      if (!this.running) return
      this.failures = 0
      const terminalHost = terminalHostOf(status)
      this.set({
        kind: 'connected',
        ...(terminalHost ? { terminalHost } : {}),
        version: checkOrcaVersion(status),
        ...(status.capabilities ? { capabilities: status.capabilities } : {}),
        ...(status.hostPlatform === 'win32'
          ? {
              windows: {
                ...(typeof status.terminalWindowsShell === 'string'
                  ? { defaultShell: status.terminalWindowsShell }
                  : {}),
                ...(typeof status.gitBashAvailable === 'boolean' ? { gitBashAvailable: status.gitBashAvailable } : {}),
              },
            }
          : {}),
        latencyMs,
      })
      this.schedule(this.heartbeatMs)
    } catch (error) {
      if (!this.running) return
      const wait = this.backoff[Math.min(this.failures, this.backoff.length - 1)] ?? 30_000
      this.failures++
      this.set({
        kind: 'disconnected',
        reason: error instanceof Error ? error.message : String(error),
        retryAt: Date.now() + wait,
      })
      this.schedule(wait)
    } finally {
      this.checking = false
    }
  }
}
