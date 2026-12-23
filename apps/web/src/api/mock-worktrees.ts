import type { ServerMessage, TreeRepo } from '@krill/protocol'
import type { KrillClient } from './client.js'

const REFS = ['main', 'origin/main', 'feat/desktop-tabs', 'origin/feat/desktop-tabs', 'docs/release-0.3.1-result']

/** 화면 확인용 가짜 워크트리(?mock=1). 만들면 목록에 더한다. */
export function createMockWorktrees(
  trees: Record<string, TreeRepo[]>,
  emit: (m: ServerMessage) => void,
): KrillClient['worktrees'] {
  return {
    refs: async (_h, _r, query) => ({ defaultRef: 'main', refs: REFS.filter((r) => r.includes(query)) }),
    create: async (hostId, { repoId, name }) => {
      const id = `${repoId}-${name}`
      trees[hostId] = (trees[hostId] ?? []).map((r) =>
        r.id === repoId
          ? { ...r, worktrees: [...r.worktrees, { id, branch: name, isMain: false, displayName: name, terminals: [] }] }
          : r,
      )
      emit({ v: 1, type: 'tree.changed', hostId })
      return { worktreeId: id, branch: name, setupSkipped: false, baseChanged: false }
    },
  }
}
