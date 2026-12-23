import type { BaseRefs, CreatedWorktree, CreateWorktree } from '@krill/protocol'
import { settled } from './cli-messages.js'
import type { HostsService } from './hosts-service.js'
import type { OrcaDeps } from './orca-deps.js'

/** 화면에서 워크트리를 만든다. */
export class WorktreeService {
  constructor(
    private readonly hosts: HostsService,
    private readonly deps: OrcaDeps,
  ) {}

  async refs(hostId: string, repoId: string, query: string): Promise<BaseRefs> {
    const conn = this.hosts.connection(hostId)
    const [defaultRef, refs] = await Promise.all([
      this.deps.defaultBaseRef(conn, repoId),
      this.deps.searchBaseRefs(conn, repoId, query),
    ])
    return { defaultRef, refs }
  }

  async create(hostId: string, a: CreateWorktree): Promise<CreatedWorktree> {
    const { replay = false, ...rest } = a
    const w = await this.deps.createWorktree(this.hosts.connection(hostId), { ...rest, replay }).catch((e: unknown) => {
      throw settled('worktree.create', e)
    })
    this.hosts.emit('tree', hostId)
    return { worktreeId: w.id, branch: w.branch, setupSkipped: w.setupSkipped, baseChanged: w.baseChanged }
  }
}
