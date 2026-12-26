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
/** The state changed after it was reviewed. Nothing was deleted. */
export class WorktreeChanged extends Error {
  constructor(readonly check: RemovalCheck) {
    super('The worktree changed after it was reviewed.')
  }
}

/** Creates and deletes worktrees from the screen. */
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
        throw new WorktreeRefused(
          'bad_request',
          'The setup commands changed or could not be checked. Review them again.',
        )
    }
    const w = await this.deps.createWorktree(this.hosts.connection(hostId), { ...rest, replay }).catch((e: unknown) => {
      throw settled('worktree.create', e)
    })
    this.hosts.emit('tree', hostId)
    return { worktreeId: w.id, branch: w.branch, setupSkipped: w.setupSkipped, baseChanged: w.baseChanged }
  }

  async pin(hostId: string, worktree: string, pinned: boolean) {
    if (!(await this.hosts.repoOf(hostId, worktree)))
      throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    await this.deps.pinWorktree(this.hosts.connection(hostId), worktree, pinned)
    this.hosts.emit('tree', hostId)
    return { pinned }
  }

  /** Worktrees that are merged and can be cleaned up. Gives only those in the screen's list. */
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

  /** Deletes only when the reviewed state (token) equals the current one. */
  async remove(hostId: string, a: RemoveWorktree): Promise<RemovedWorktree> {
    const wt = await this.removable(hostId, a.worktree)
    const { check, head } = await this.check(hostId, wt)
    if (check.token !== a.token) throw new WorktreeChanged(check)
    if (a.merged && (check.changes > 0 || !check.complete || check.branch === null))
      throw new WorktreeRefused(
        'bad_request',
        'Not cleaned up, because there are uncommitted changes or the state could not be checked.',
      )
    if (needsForce(check, a.deleteBranch, a.merged) && !a.force)
      throw new WorktreeRefused('bad_request', 'Something would be lost, so confirmation is required.')
    // The commit cannot be known after deletion, so write it down first. If it cannot be written, do not delete.
    if (a.deleteBranch && check.branch !== null && head)
      await this.recordBranch({ hostId, repoId: await this.repoOf(hostId, wt.id), branch: check.branch, head })
    const portsLeft = await this.stopServers(hostId, wt.id)
    // orca does not know daemon terminals. Left open, they lock the folder on Windows.
    await Promise.all(wt.terminals.filter((x) => isDaemonTerminal(x.id)).map((x) => this.terminals.close(hostId, x.id)))
    // orca does not block on files that exist only in the folder. If only those were confirmed, leave out force so orca checks for changes once more.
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
      // A worktree created again in the same folder has the same id.
      this.notes.dropWorktree(hostId, wt.id)
      return portsLeft.length ? { ...removed, portsLeft } : removed
    } catch (e) {
      throw settled('worktree.rm', e)
    } finally {
      this.hosts.emit('tree', hostId)
    }
  }

  /** Servers running from that folder. null if the ports could not be read. */
  private async servers(hostId: string, worktreeId: string): Promise<MachinePort[] | null> {
    const r = await this.deps.machine.ports(this.hosts.connection(hostId)).catch(() => null)
    if (!r || r.unavailable) return null
    return r.ports.filter((p) => p.kind === 'workspace' && p.owner?.worktreeId === worktreeId)
  }

  /** First ends servers that would be left running after the folder is deleted. orca checks the owner again right before ending them. Returns the ports it could not end. */
  private async stopServers(hostId: string, worktreeId: string): Promise<number[]> {
    const conn = this.hosts.connection(hostId)
    const stopped = new Set<number>()
    const left: number[] = []
    for (const p of (await this.servers(hostId, worktreeId)) ?? []) {
      // One process may open several ports.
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

  /** Only worktrees that are in the list and are not the main worktree can be deleted. */
  private async removable(hostId: string, worktreeId: string): Promise<TreeWorktree> {
    const repos = (await this.hosts.tree(hostId)).filter((r) => r.kind !== 'krill')
    const wt = repos.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId)
    if (!wt) throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    if (wt.isMain) throw new WorktreeRefused('bad_request', "The repository's main worktree cannot be deleted.")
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
