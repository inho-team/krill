import { groupOf } from '@pitter/protocol'
import { ShellChoice, WindowsShell, type TerminalShellInfo } from '@pitter/protocol'
import { inRepo, terminalLaunchSupport } from '@pitter/orca-client'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { HostState, OpenAgent, OrcaConnection, OrcaRepo, OrcaWorktree } from '@pitter/orca-client'
import type { HostSummary, TreeRepo, TreeTerminal } from '@pitter/protocol'
import { TERMINAL_PREFIX, type DaemonLinks } from './daemon-links.js'
import type { Session } from '@pitter/daemon/protocol'
import type { HostConnectionLike, OrcaDeps } from '../orca/orca-deps.js'
import type { Store, StoredHost } from '../storage/store.js'
import { HostNotFound } from '../shared/errors.js'

type Live = { stored: StoredHost; conn: HostConnectionLike; treeSig?: string; hidden?: string[] }

/**
 * 등록한 기기들의 연결을 유지한다. 상태가 바뀌면 'hosts', 트리가 바뀌면 'tree'(hostId), 숨긴 저장소가 바뀌면 'hidden'(hostId)을 낸다.
 * 트리 변경은 treePollMs마다 목록을 다시 읽어 비교한다(Task 3 Ruling: layout.subscribe 대신 폴링).
 */
export class HostsService extends EventEmitter {
  private readonly live = new Map<string, Live>()
  /** 기기마다 마지막으로 알린 데몬 터미널 목록(제목은 자주 바뀌어 빼고 본다). */
  private readonly daemonSigs = new Map<string, string>()
  private poller: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly store: Store,
    private readonly deps: OrcaDeps,
    private readonly log: (line: string) => void,
    private readonly treePollMs = 5000,
    private readonly daemons?: DaemonLinks,
  ) {
    super()
    daemons?.on('state', () => this.emit('hosts', this.summaries()))
    daemons?.on('sessions', (id) => {
      const sig = JSON.stringify(this.daemonSessions(id).map((s) => [s.id, s.alive, s.worktreeId]))
      if (sig === (this.daemonSigs.get(id) ?? '[]')) return
      this.daemonSigs.set(id, sig)
      this.emit('tree', id)
    })
  }

  start(): void {
    for (const h of this.store.listHosts()) this.track(h)
    this.poller = setInterval(() => void this.pollTrees(), this.treePollMs)
    this.poller.unref?.()
  }

  stop(): void {
    if (this.poller) clearInterval(this.poller)
    for (const l of this.live.values()) l.conn.stop()
    this.live.clear()
  }

  summaries(): HostSummary[] {
    return [...this.live.values()].map(({ stored, conn }) => {
      const daemon = this.daemons?.get(stored.id)
      const update = this.daemons?.updateState(stored.id)
      return {
        ...summarize(stored, conn.state),
        ...(daemon
          ? {
              daemon: {
                state: daemon.state,
                ...(daemon.reason ? { reason: daemon.reason } : {}),
                ...(update ? { update } : {}),
                ...(daemon.terminals ? {} : { terminals: false as const }),
                ...(daemon.screen ? { screen: daemon.screen } : {}),
              },
            }
          : {}),
      }
    })
  }

  connection(id: string): OrcaConnection {
    const l = this.live.get(id)
    if (!l) throw new HostNotFound(id)
    return l.stored.connection
  }

  /** Git·Files 패널용: 그 기기의 연결과 orca git·files 감싸기. */
  gitFor(id: string): { conn: OrcaConnection; git: OrcaDeps['git']; files: OrcaDeps['files'] } {
    return { conn: this.connection(id), git: this.deps.git, files: this.deps.files }
  }

  /** 이 워크트리의 저장소가 정한 기본 기준 브랜치. 모르면 null. */
  async repoOf(id: string, worktreeId: string): Promise<TreeRepo | undefined> {
    return (await this.tree(id)).find((r) => r.kind !== 'krill' && r.worktrees.some((w) => w.id === worktreeId))
  }

  async defaultBase(id: string, worktreeId: string, upstream?: string): Promise<string | null> {
    const { repos, worktrees } = await this.worktrees(id)
    const tree = worktrees.find((w) => w.id === worktreeId)
    const repo = repos.find((r) => r.id === tree?.repoId && !r.hidden)
    if (!tree || !repo) return null
    return tree.baseRef || repo.worktreeBaseRef || upstream || this.deps.defaultBaseRef(this.connection(id), repo.id)
  }

  previewLink(id: string, url: string, signal: AbortSignal) {
    return this.deps.readLinkPreview(this.connection(id), url, signal)
  }
  /** 채팅 그림용: 그 기기의 연결과 그림 읽기. */
  visualFor(id: string): { conn: OrcaConnection; read: OrcaDeps['readAgentVisual'] } {
    return { conn: this.connection(id), read: this.deps.readAgentVisual }
  }

  /** 터미널에 붙이는 파일용: 그 기기의 연결과 올리기. */
  terminalFilesFor(id: string): { conn: OrcaConnection; files: OrcaDeps['terminalFiles'] } {
    return { conn: this.connection(id), files: this.deps.terminalFiles }
  }

  /** 음성 입력용: 그 기기의 연결과 orca 받아쓰기. */
  speechFor(id: string): { conn: OrcaConnection; speech: OrcaDeps['speech'] } {
    return { conn: this.connection(id), speech: this.deps.speech }
  }

  /** 설정 Connected AI용: 그 기기의 연결과 orca 사용량 읽기. */
  usageFor(id: string): { conn: OrcaConnection; usage: OrcaDeps['usage'] } {
    return { conn: this.connection(id), usage: this.deps.usage }
  }

  private shellOptions(id: string) {
    const host = this.live.get(id)
    if (!host) throw new HostNotFound(id)
    const daemon = this.daemons?.get(id)
    const state = host.conn.state
    const win = state.kind === 'connected' ? state.windows : undefined
    const current = WindowsShell.safeParse(win?.defaultShell)
    const windows = daemon?.terminals ? daemon.platform === 'win32' : !!win
    const choices = daemon?.terminals
      ? daemon.state === 'connected' && windows
        ? daemon.windowsShells
        : []
      : win &&
          this.capabilities(id).includes('terminal.create-shell-selection.v1') &&
          this.capabilities(id).includes('session-tabs.terminal-shell-choices.v1')
        ? WindowsShell.options.filter((k) => k !== 'git-bash' || win.gitBashAvailable !== false)
        : []
    const posixShells = daemon?.terminals && !windows && daemon.state === 'connected' ? daemon.posixShells : []
    return { daemon, current, windows, choices, posixShells }
  }
  terminalShell(id: string): TerminalShellInfo {
    const { daemon, current, windows, choices, posixShells } = this.shellOptions(id)
    const supportsWslDistro = !!daemon?.terminals && daemon.supportsWslDistro && choices.includes('wsl.exe')
    const raw = this.store.getSetting<unknown>('terminalShell.' + id, null)
    const saved = ShellChoice.safeParse(typeof raw === 'string' ? { shell: raw } : raw).data

    return {
      provider: daemon?.terminals ? 'daemon' : 'orca',
      windows,
      choices,
      shell: saved?.shell && choices.includes(saved.shell) ? saved.shell : null,
      ...(posixShells.length ? { posixShells } : {}),
      ...(saved?.posix && posixShells.includes(saved.posix.file) ? { posix: saved.posix } : {}),
      ...(supportsWslDistro ? { supportsWslDistro, wslDistro: saved?.wslDistro } : {}),
      ...(!daemon?.terminals && current.success ? { current: current.data } : {}),
    }
  }
  setTerminalShell(id: string, choice: ShellChoice) {
    const info = this.terminalShell(id)
    if (choice.shell && !info.choices.includes(choice.shell)) return undefined
    if (choice.posix && !info.posixShells?.includes(choice.posix.file)) return undefined
    if (choice.wslDistro && !info.supportsWslDistro) return undefined
    this.store.setSetting('terminalShell.' + id, choice.shell || choice.posix ? choice : null)
    return this.terminalShell(id)
  }

  preferencesFor(id: string) {
    return {
      conn: this.connection(id),
      tools: this.deps.deviceTools,
      quick: this.deps.quickLibrary,
      cleanup: this.deps.cleanupRules,
      launch: this.deps.launchPreferences,
      projects: this.deps.projectPreferences,
      preferences: this.deps.hostPreferences,
    }
  }

  machineFor(id: string): { conn: OrcaConnection; machine: OrcaDeps['machine'] } {
    return { conn: this.connection(id), machine: this.deps.machine }
  }

  /** status.get이 밝힌 호스트 capability(연결 전이면 빈 목록). */
  capabilities(id: string): readonly string[] {
    const st = this.live.get(id)?.conn.state
    return st?.kind === 'connected' ? (st.capabilities ?? []) : []
  }

  reportFailure(id: string, reason: string): void {
    this.live.get(id)?.conn.reportFailure(reason)
  }

  async addFromCode(name: string, code: string, isLocal = false): Promise<HostSummary> {
    const { connection } = await this.deps.pairFromCode(code)
    if (isLocal) for (const l of this.live.values()) if (l.stored.isLocal) this.remove(l.stored.id)
    const stored: StoredHost = { id: randomUUID(), name, connection, pairedAt: new Date().toISOString(), isLocal }
    this.store.saveHost(stored)
    this.log(`기기 추가: ${stored.id.slice(0, 8)}${isLocal ? ' (이 컴퓨터)' : ''}`)
    const l = this.track(stored)
    return summarize(stored, l.conn.state)
  }

  async addLocal(name: string): Promise<HostSummary> {
    return await this.addFromCode(name, await this.deps.localPairingCode(), true)
  }

  remove(id: string): void {
    const l = this.live.get(id)
    if (!l) throw new HostNotFound(id)
    l.conn.stop()
    this.live.delete(id)
    this.store.setSetting('terminalShell.' + id, null)
    this.store.deleteHost(id)
    this.log(`기기 삭제: ${l.stored.id.slice(0, 8)}`)
    void this.daemons?.unlink(id)
    this.daemonSigs.delete(id)
    this.emit('hosts', this.summaries())
  }

  async tree(id: string): Promise<TreeRepo[]> {
    const conn = this.connection(id)
    const sessions = this.daemonSessions(id)
    // orca 앱이 꺼져 있어도 데몬 터미널은 쓸 수 있다.
    // 화면 전용 데몬은 터미널을 맡지 않으니 없는 것과 같다.
    if (this.daemons?.get(id)?.terminals && this.live.get(id)?.conn.state.kind !== 'connected')
      return looseTerminals(sessions)
    const [repos, { worktrees }, terminals] = await Promise.all([
      this.deps.listRepos(conn),
      this.deps.listWorktrees(conn),
      this.deps.listTerminals(conn),
    ])
    this.keepHidden(id, repos)
    const shown = repos.filter((r) => !r.hidden)
    // 그룹에 든 저장소가 있을 때만 묻는다. 그룹을 모르는 옛 orca에는 부르지 않게 된다.
    const groups = shown.some((r) => r.groupId) ? await this.deps.listProjectGroups(conn) : []
    const here = new Set(worktrees.filter((w) => shown.some((r) => r.id === w.repoId)).map((w) => w.id))
    const tree: TreeRepo[] = shown.map((r) => ({
      id: r.id,
      name: r.name,
      ...(r.folderOnly ? { folderOnly: true as const } : {}),
      ...(r.repoIcon ? { repoIcon: r.repoIcon } : {}),
      ...(r.badgeColor ? { badgeColor: r.badgeColor } : {}),
      ...groupOf(groups, r.groupId),
      worktrees: worktrees
        .filter((w) => w.repoId === r.id)
        .sort((a, b) => Number(b.isMain) - Number(a.isMain))
        .map((w) => ({
          id: w.id,
          rootPath: w.path,
          branch: w.branch,
          isMain: w.isMain,
          ...(/^(?:[a-z]:[\\/]|\\\\)/i.test(w.path) && !/^\\\\(?:wsl\$|wsl\.localhost)\\/i.test(w.path)
            ? { windowsPath: true as const }
            : {}),
          displayName: w.displayName ?? w.branch,
          ...(w.parentId ? { parentId: w.parentId } : {}),
          ...(w.pinned ? { pinned: true as const } : {}),
          ...(w.links ? { links: w.links } : {}),
          terminals: [
            ...terminals
              .filter((t) => t.live && t.worktreeId === w.id)
              .map((t) => ({ id: t.handle, title: t.title, ...(t.paneTitle ? { paneTitle: t.paneTitle } : {}) })),
            ...sessions.filter((s) => s.worktreeId === w.id).map(daemonTerminal),
          ],
        })),
    }))
    return [...tree, ...looseTerminals(sessions.filter((s) => !s.worktreeId || !here.has(s.worktreeId)))]
  }

  /** 그 워크트리의 저장소를 orca에서 숨겼는가. 트리를 읽을 때마다 새로 안다. */
  isHidden(id: string, worktreeId: string): boolean {
    return this.live.get(id)?.hidden?.some((repoId) => inRepo(worktreeId, repoId)) ?? false
  }

  private keepHidden(id: string, repos: OrcaRepo[]): void {
    const l = this.live.get(id)
    if (!l) return
    const hidden = repos.filter((r) => r.hidden).map((r) => r.id)
    if (hidden.join() === (l.hidden ?? []).join()) return
    l.hidden = hidden
    this.emit('hidden', id)
  }

  /** 명령 조회용: 경로와 숨긴 저장소까지 담은 orca 목록. */
  async worktrees(id: string): Promise<{ repos: OrcaRepo[]; worktrees: OrcaWorktree[]; truncated: boolean }> {
    const conn = this.connection(id)
    const [repos, list] = await Promise.all([this.deps.listRepos(conn), this.deps.listWorktrees(conn)])
    return { repos, ...list }
  }

  /** 명령 조회용: 열려 있는 에이전트(채팅형과 터미널형). */
  async openAgents(id: string): Promise<{ agents: OpenAgent[]; truncated: boolean }> {
    return await this.deps.listOpenAgents(this.connection(id))
  }

  /** 명령 조회용: 실행 중인 세션 ID를 목록에 나오는 대화 ID로 바꾼다. */
  async agentRoot(id: string, sessionId: string): Promise<string> {
    return await this.deps.agentRoot(this.connection(id), sessionId)
  }

  private daemonSessions(id: string): Session[] {
    const daemon = this.daemons?.get(id)
    return daemon?.terminals ? daemon.sessions : []
  }

  private track(stored: StoredHost): Live {
    const conn = this.deps.hostConnection(stored.connection)
    const l: Live = { stored, conn }
    this.live.set(stored.id, l)
    let wasUp = false
    conn.on('state', (s: HostState) => {
      if (s.kind === 'disconnected') this.log(`기기 연결 끊김: ${stored.id.slice(0, 8)}: ${s.reason}`)
      this.emit('hosts', this.summaries())
      // orca가 꺼지고 켜질 때 데몬 터미널이 놓이는 자리가 바뀐다.
      const up = s.kind === 'connected'
      if (up !== wasUp && this.daemonSessions(stored.id).length > 0) this.emit('tree', stored.id)
      wasUp = up
    })
    conn.start()
    return l
  }

  private async pollTrees(): Promise<void> {
    for (const [id, l] of this.live) {
      if (l.conn.state.kind !== 'connected' && this.daemonSessions(id).length === 0) continue
      try {
        const sig = JSON.stringify(await this.tree(id))
        if (l.treeSig !== undefined && l.treeSig !== sig) this.emit('tree', id)
        l.treeSig = sig
      } catch (e) {
        this.log(`트리 읽기 실패: ${l.stored.id.slice(0, 8)}: ${(e as Error).message}`)
      }
    }
  }
}

const daemonTerminal = (s: Session): TreeTerminal => ({
  id: TERMINAL_PREFIX + s.id,
  title: s.title,
  ...(s.alive ? {} : { ended: true as const }),
})

/** 놓일 워크트리가 없는 데몬 터미널을 폴더별로 묶는다. */
function looseTerminals(sessions: Session[]): TreeRepo[] {
  if (sessions.length === 0) return []
  const folders = [...new Set(sessions.map((s) => s.cwd))]
  return [
    {
      id: 'krill',
      name: 'krill',
      kind: 'krill',
      worktrees: folders.map((cwd) => ({
        id: TERMINAL_PREFIX + cwd,
        branch: '',
        isMain: false,
        displayName: cwd.split(/[\\/]/).findLast((part) => part !== '') ?? cwd,
        terminals: sessions.filter((s) => s.cwd === cwd).map(daemonTerminal),
      })),
    },
  ]
}

function summarize(stored: StoredHost, state: HostState): HostSummary {
  const base = { id: stored.id, name: stored.name, isLocal: stored.isLocal }
  switch (state.kind) {
    case 'connecting':
      return { ...base, state: 'connecting' }
    case 'connected':
      return {
        ...base,
        state: 'connected',
        appVersion: state.version.appVersion,
        terminalLaunch: terminalLaunchSupport(state.capabilities),
        ...(state.terminalHost ? { terminalHost: state.terminalHost } : {}),
        verified: state.version.verified,
        latencyMs: state.latencyMs,
      }
    case 'disconnected':
      return { ...base, state: 'disconnected', reason: state.reason, retryAt: state.retryAt }
  }
}
