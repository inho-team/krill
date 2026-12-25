import type { RemovalCheck, ServerMessage, TreeRepo } from '@pitter/protocol'
import type { PitterClient } from './client.js'

const REFS = ['main', 'origin/main', 'feat/desktop-tabs', 'origin/feat/desktop-tabs', 'docs/release-0.3.1-result']

/** 잃을 것이 있는 가짜 워크트리. 나머지는 깨끗하다. */
const RISKY = 'k-2'
const checkOf = (name: string, id: string, token: string): RemovalCheck => ({
  name,
  branch: name,
  changes: id === RISKY ? 3 : 0,
  unpushed: id === RISKY ? null : 0,
  localOnly: id === RISKY ? { count: 2, samples: ['.env', 'config/local.json'], complete: true } : NOTHING,
  complete: true,
  sessions: id === RISKY ? 1 : 0,
  terminals: id === RISKY ? 1 : 0,
  token,
})
const NOTHING = { count: 0, samples: [], complete: true }

/**
 * 화면 확인용 가짜 워크트리(?mock=1). 만들고 지우면 목록이 바뀐다.
 * admin: 폰에서 잃을 것이 있는 워크트리를 지울 때 잠금을 묻는다.
 */
export function createMockWorktrees(
  trees: Record<string, TreeRepo[]>,
  emit: (m: ServerMessage) => void,
  admin: <T>(run: () => T) => Promise<T>,
  base: (host: string, repo: string) => string | undefined,
  policy: (host: string, repo: string) => import('@pitter/protocol').BaseRefs['setupPolicy'],
): PitterClient['worktrees'] {
  const find = (hostId: string, id: string) => trees[hostId]!.flatMap((r) => r.worktrees).find((w) => w.id === id)!
  return {
    pin: async (hostId, id, pinned) =>
      admin(() => {
        trees[hostId] = trees[hostId]!.map((repo) => ({
          ...repo,
          worktrees: repo.worktrees.map((w) => {
            if (w.id !== id) return w
            const next = { ...w }
            if (pinned) next.pinned = true
            else delete next.pinned
            return next
          }),
        }))
        emit({ v: 1, type: 'tree.changed', hostId })
        return { pinned }
      }),
    // 다른 화면 시험을 가리지 않게 ?tidy=1일 때만 후보를 준다.
    merged: async (hostId) =>
      !new URLSearchParams(location.search).has('tidy')
        ? []
        : (trees[hostId] ?? []).flatMap((r) =>
            r.worktrees
              .filter((w) => !w.isMain)
              .map((w) => ({
                worktreeId: w.id,
                repo: r.name,
                name: w.displayName,
                branch: w.branch,
                pr: 124,
                bytes: 2 ** 30,
              })),
          ),
    checkRemoval: async (hostId, id) => checkOf(find(hostId, id).displayName, id, 'seen'),
    remove: async (hostId, { worktree, deleteBranch, force }) => {
      const drop = () => {
        trees[hostId] = trees[hostId]!.map((r) => ({ ...r, worktrees: r.worktrees.filter((w) => w.id !== worktree) }))
      }
      await (force ? admin(drop) : drop())
      emit({ v: 1, type: 'tree.changed', hostId })
      return { state: 'removed', branch: deleteBranch ? 'deleted' : 'kept', scriptSkipped: false }
    },
    refs: async (_h, _r, query) => ({
      ...(policy(_h, _r) ? { setupPolicy: policy(_h, _r)! } : {}),
      projectRef: base(_h, _r),
      defaultRef: 'main',
      refs: REFS.filter((r) => r.includes(query)),
    }),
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
