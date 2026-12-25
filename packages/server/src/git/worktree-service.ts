import {
  needsForce,
  type BaseRefs,
  type CreatedWorktree,
  type CreateWorktree,
  type RemovalCheck,
  type RemovedWorktree,
  type RemoveWorktree,
  type MachinePort,
  type TidyCandidate,
  type TreeWorktree,
} from '@pitter/protocol'
import { settled } from '../shared/errors.js'
import { hashContents, sha256 } from './git-contents.js'
import { isDaemonTerminal } from '../hosts/daemon-links.js'
import type { NotesService } from './notes.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { RemovedBranch } from './removed-branches.js'
import type { Terminals } from '../terminals/terminals.js'

export class WorktreeRefused extends Error {
  constructor(
    readonly code: 'not_found' | 'bad_request',
    message: string,
  ) {
    super(message)
  }
}
/** 확인한 뒤 상태가 바뀌었다. 지우지 않았다. */
export class WorktreeChanged extends Error {
  constructor(readonly check: RemovalCheck) {
    super('확인한 뒤 워크트리가 바뀌었다.')
  }
}

/** 화면에서 워크트리를 만들고 지운다. */
export class WorktreeService {
  constructor(
    private readonly hosts: HostsService,
    private readonly deps: OrcaDeps,
    private readonly terminals: Pick<Terminals, 'close'>,
    private readonly notes: Pick<NotesService, 'dropWorktree'>,
    private readonly recordBranch: (b: RemovedBranch) => Promise<void> = async () => undefined,
  ) {}

  async refs(hostId: string, repoId: string, query: string): Promise<BaseRefs> {
    const conn = this.hosts.connection(hostId)
    const [defaultRef, refs, repos] = await Promise.all([
      this.deps.defaultBaseRef(conn, repoId),
      this.deps.searchBaseRefs(conn, repoId, query),
      query === '' ? this.deps.listRepos(conn) : [],
    ])
    const repo = repos.find((r) => r.id === repoId)
    const projectRef = repo?.worktreeBaseRef
    return {
      defaultRef,
      refs,
      ...(repo?.setupPolicy ? { setupPolicy: repo.setupPolicy } : {}),
      ...(projectRef ? { projectRef } : {}),
    }
  }

  async create(hostId: string, a: CreateWorktree): Promise<CreatedWorktree> {
    const { replay = false, ...rest } = a
    if (!replay && a.setup && a.setup !== 'skip') {
      const preview = await this.deps.projectPreferences
        .setupPreview(this.hosts.connection(hostId), { id: a.repoId, baseBranch: a.baseBranch })
        .catch(() => null)
      if (
        !preview?.command ||
        preview.revision !== a.setup.revision ||
        preview.approvedSetupHash !== a.setup.approvedSetupHash
      )
        throw new WorktreeRefused('bad_request', '준비 명령이 바뀌었거나 확인할 수 없습니다. 다시 검토하세요.')
    }
    const w = await this.deps.createWorktree(this.hosts.connection(hostId), { ...rest, replay }).catch((e: unknown) => {
      throw settled('worktree.create', e)
    })
    this.hosts.emit('tree', hostId)
    return { worktreeId: w.id, branch: w.branch, setupSkipped: w.setupSkipped, baseChanged: w.baseChanged }
  }

  async pin(hostId: string, worktree: string, pinned: boolean) {
    if (!(await this.hosts.repoOf(hostId, worktree)))
      throw new WorktreeRefused('not_found', '이 워크트리는 목록에 없다.')
    await this.deps.pinWorktree(this.hosts.connection(hostId), worktree, pinned)
    this.hosts.emit('tree', hostId)
    return { pinned }
  }

  /** 병합이 끝나 정리할 수 있는 워크트리. 화면 목록에 있는 것만 준다. */
  async merged(hostId: string): Promise<TidyCandidate[]> {
    const [found, tree] = await Promise.all([
      this.deps.mergedWorktrees(this.hosts.connection(hostId)),
      this.hosts.tree(hostId),
    ])
    const known = new Set(tree.flatMap((r) => r.worktrees.filter((w) => !w.isMain).map((w) => w.id)))
    return found.filter((w) => known.has(w.worktreeId))
  }

  async checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck> {
    return (await this.check(hostId, await this.removable(hostId, worktreeId))).check
  }

  /** 확인한 상태(token)와 지금이 같을 때만 지운다. */
  async remove(hostId: string, a: RemoveWorktree): Promise<RemovedWorktree> {
    const wt = await this.removable(hostId, a.worktree)
    const { check, head } = await this.check(hostId, wt)
    if (check.token !== a.token) throw new WorktreeChanged(check)
    if (a.merged && (check.changes > 0 || !check.complete || check.branch === null))
      throw new WorktreeRefused('bad_request', '커밋하지 않은 변경이 있거나 상태를 확인하지 못해 정리하지 않는다.')
    if (needsForce(check, a.deleteBranch, a.merged) && !a.force)
      throw new WorktreeRefused('bad_request', '사라지는 것이 있어 확인이 필요하다.')
    // 지운 뒤에는 커밋을 알 수 없어 먼저 적는다. 적지 못하면 지우지 않는다.
    if (a.deleteBranch && check.branch !== null && head)
      await this.recordBranch({ hostId, repoId: await this.repoOf(hostId, wt.id), branch: check.branch, head })
    const portsLeft = await this.stopServers(hostId, wt.id)
    // orca는 데몬 터미널을 모른다. 열어 두면 Windows에서 폴더가 잠긴다.
    await Promise.all(wt.terminals.filter((x) => isDaemonTerminal(x.id)).map((x) => this.terminals.close(hostId, x.id)))
    // 폴더에만 있는 파일은 orca가 막지 않는다. 그것만 확인받았으면 force를 빼 orca가 변경을 한 번 더 보게 한다.
    const risky = needsForce(
      { ...check, localOnly: { count: 0, samples: [], complete: true } },
      a.deleteBranch,
      a.merged,
    )
    try {
      const removed = await this.deps.removeWorktree(this.hosts.connection(hostId), {
        worktreeId: wt.id,
        deleteBranch: a.deleteBranch,
        force: a.force && risky,
      })
      // 같은 폴더에 다시 만든 워크트리는 id도 같다.
      this.notes.dropWorktree(hostId, wt.id)
      return portsLeft.length ? { ...removed, portsLeft } : removed
    } catch (e) {
      throw settled('worktree.rm', e)
    } finally {
      this.hosts.emit('tree', hostId)
    }
  }

  /** 그 폴더에서 떠 있는 서버. 포트를 읽지 못하면 null이다. */
  private async servers(hostId: string, worktreeId: string): Promise<MachinePort[] | null> {
    const r = await this.deps.machine.ports(this.hosts.connection(hostId)).catch(() => null)
    if (!r || r.unavailable) return null
    return r.ports.filter((p) => p.kind === 'workspace' && p.owner?.worktreeId === worktreeId)
  }

  /** 폴더를 지워도 남아 떠도는 서버를 먼저 끝낸다. 주인은 orca가 끝내기 직전에 다시 본다. 못 끝낸 포트를 준다. */
  private async stopServers(hostId: string, worktreeId: string): Promise<number[]> {
    const conn = this.hosts.connection(hostId)
    const stopped = new Set<number>()
    const left: number[] = []
    for (const p of (await this.servers(hostId, worktreeId)) ?? []) {
      // 한 프로세스가 포트를 여러 개 열기도 한다.
      if (p.pid !== undefined && stopped.has(p.pid)) continue
      const r =
        p.pid === undefined
          ? null
          : await this.deps.machine.stopPort(conn, { pid: p.pid, port: p.port }).catch(() => null)
      if (r?.state === 'stopped') stopped.add(p.pid!)
      else left.push(p.port)
    }
    return left
  }

  private async repoOf(hostId: string, worktreeId: string): Promise<string> {
    const repo = (await this.hosts.tree(hostId)).find((r) => r.worktrees.some((w) => w.id === worktreeId))
    return repo?.id ?? ''
  }

  /** 목록에 있고 본 워크트리가 아닌 것만 지울 수 있다. */
  private async removable(hostId: string, worktreeId: string): Promise<TreeWorktree> {
    const repos = (await this.hosts.tree(hostId)).filter((r) => r.kind !== 'krill')
    const wt = repos.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId)
    if (!wt) throw new WorktreeRefused('not_found', '이 워크트리는 목록에 없다.')
    if (wt.isMain) throw new WorktreeRefused('bad_request', '저장소의 본 워크트리는 지울 수 없다.')
    return wt
  }

  private async check(hostId: string, wt: TreeWorktree): Promise<{ check: RemovalCheck; head: string | null }> {
    const conn = this.hosts.connection(hostId)
    const [status, local, open, servers] = await Promise.all([
      this.deps.git.status(conn, wt.id),
      this.deps.atRiskFiles(conn, wt.id).catch(() => null),
      this.hosts.openAgents(hostId),
      this.servers(hostId, wt.id),
    ])
    const contents = await hashContents(this.deps.git, conn, wt.id, status.changes)
    const sessions = open.agents.filter((s) => s.worktreeId === wt.id && s.kind === 'chat')
    const terminals = wt.terminals.filter((x) => !x.ended)
    const seen = [
      status.head,
      status.branch,
      status.operation,
      status.changes.map((c, i) => JSON.stringify([c.path, c.status, c.area, contents[i]])).sort(),
      local && [...local.paths].sort(),
      sessions.map((s) => s.sessionId).sort(),
      terminals.map((x) => x.id).sort(),
    ]
    const check: RemovalCheck = {
      name: wt.displayName,
      branch: status.branch,
      changes: status.changes.length,
      unpushed: status.hasUpstream ? status.ahead : null,
      localOnly: local && { count: local.count, samples: local.samples, complete: local.complete },
      complete: !status.incomplete,
      sessions: sessions.length,
      terminals: terminals.length,
      ...(servers ? { servers: servers.length } : {}),
      token: sha256(JSON.stringify(seen)),
    }
    return { check, head: status.head ?? null }
  }
}
