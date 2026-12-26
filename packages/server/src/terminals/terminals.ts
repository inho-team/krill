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

/** 데몬 터미널에 바라는 크기. 폰이 보는 동안은 폰 크기가 앞선다. */
type Wanted = { desktop?: Size; phone?: Size; before?: Size; applied?: Size }

/** Pitter가 직접 맡는 터미널의 주인. 데몬 연결과 SSH 연결이 이 모양이다. */
type Owner = Pick<DaemonConnection, 'state' | 'open' | 'resize' | 'closeSession'> & {
  readonly sessions: readonly (Size & { id: string; alive: boolean })[]
  input(id: string, data: string): void
}
/** SSH 터미널. hostId는 `ssh:<연결 id>`다. */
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
/** 데몬은 2칸 2줄보다 작은 크기를 받지 않는다. */
const atLeast2 = ({ cols, rows }: Size): Size => ({ cols: Math.max(2, cols), rows: Math.max(2, rows) })
const sizeOf = ({ cols, rows }: Size): Size => ({ cols, rows })

/**
 * 터미널 요청을 맡은 곳으로 보낸다. id가 `krill:`로 시작하면 Pitter 데몬, `ssh:`면 서버의 SSH 연결, 나머지는 orca 앱이다.
 * 데몬과 SSH는 크기를 하나만 알기 때문에 데스크톱 크기와 폰 크기를 여기서 기억한다.
 */
export class Terminals {
  private readonly wanted = new Map<string, Wanted>()

  constructor(private readonly opts: TerminalsOptions) {
    opts.daemons.on('state', (hostId) => this.refresh(hostId, true))
    opts.daemons.on('sessions', (hostId) => this.refresh(hostId, false))
    opts.ssh?.on('sessions', (hostId) => this.refresh(hostId, false))
  }

  /** 터미널을 맡는 데몬이 붙은 기기에서는 데몬이 만든다. 데몬이 꺼져 있다고 orca로 바꿔 열지 않는다. */
  async open(hostId: string, worktreeId: string, title?: string, wanted?: string): Promise<string> {
    const { deps, hosts, daemons } = this.opts
    const conn = hosts.connection(hostId)
    const daemon = daemons.get(hostId)
    // 화면 전용 데몬은 터미널을 맡지 않는다. 끊겨 있어도 orca가 만든다.
    if (daemon?.terminals) {
      const { worktrees } = await hosts.worktrees(hostId)
      const cwd = worktrees.find((w) => w.id === worktreeId)?.path
      if (cwd === undefined) throw new Error('워크트리를 찾을 수 없다')
      // Windows 데몬은 WSL 안의 폴더에서 셸을 열지 못한다.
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
        // 바라는 폴더가 그 사이 지워졌거나 셸이 접속해 있던 다른 컴퓨터의 폴더일 수 있다.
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
        // orca가 거절한 것이 분명할 때만 다시 연다. 닿았는지 모르면 터미널이 둘 생길 수 있다.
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

  /** 데스크톱 화면의 크기. */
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
        // 남겨 두면 데스크톱이 붙을 때마다 이 크기를 다시 보낸다.
        if (w.phone === wanted) Object.assign(w, { phone, before })
        throw e
      }
      return { mode: 'mobile-fit', ...wanted }
    }
    const back = w.desktop ?? w.before
    if (!back) throw new Error('되돌릴 크기를 모른다')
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
    if (!daemon) throw new DaemonRequestFailed('not_linked', '이 기기에 연결한 Pitter 데몬이 없다')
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

  /** 바라는 크기를 데몬에 보낸다. 끊겨 있거나 아직 목록에 없으면 refresh가 나중에 맞춘다. */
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
      // 끊긴 사이 다른 Pitter가 크기를 바꿨을 수 있다. 다시 붙을 때 받은 목록이 지금 크기다.
      if (reconnected) w.applied = this.sessionSize(hostId, terminalId)
      // 실패하면 다음 크기 변경이나 재연결 때 다시 맞춘다.
      void this.apply(hostId, terminalId).catch(() => undefined)
    }
  }

  /**
   * 입력은 desktop client로 보낸다(세 기기 모두 폰 크기 중에도 desktop을 받고 mobile은 거절, B1c 적합성).
   * 거절되면 orca 버전마다 다를 수 있어 mobile로 한 번 더 보낸다. 둘 다 거절되면 처음 오류를 올린다.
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
