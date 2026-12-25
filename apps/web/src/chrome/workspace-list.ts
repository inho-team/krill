import type { AgentSummary, TreeRepo, PitterSettings } from '@pitter/protocol'
import { arrangeWorktrees, type WorktreeNode } from './worktree-lineage.js'

export type SortOrder = 'original' | 'name' | 'recent'

type Placement = PitterSettings['pinnedWorktreePlacement']

// 고정된 조상을 따라가는 자식은 고정 목록에서 다시 루트로 만들지 않는다.
function sections(repos: TreeRepo[], placement: Placement) {
  const natural = arrangeWorktrees(repos)
  const pinned: WorktreeNode[] = []
  if (placement === 'original') return { natural, pinned }
  const moved = new Set<string>()
  function collect(node: WorktreeNode) {
    moved.add(node.wt.id)
    node.children.forEach(collect)
  }
  function visit(nodes: WorktreeNode[]): WorktreeNode[] {
    return nodes.flatMap((node) => {
      if (node.wt.pinned) {
        pinned.push(node)
        if (placement === 'both') return [node]
        collect(node)
        return []
      }
      return [{ ...node, children: visit(node.children) }]
    })
  }
  const placed = natural.map((n) => ({ ...n, roots: visit(n.roots) }))
  return { pinned, natural: placed.map((n) => ({ ...n, moved: n.moved.filter((w) => !moved.has(w.id)) })) }
}
/** 부모와 자식을 묶은 다음 필터링한다. 다른 저장소에서 온 자식도 원래 위치에 남는다. */
export function workspaceList(
  repos: TreeRepo[],
  agents: AgentSummary[],
  host: string,
  query: string,
  sort: SortOrder,
  placement: Placement = 'original',
) {
  const activity = new Map<string, number>()
  for (const a of agents) activity.set(a.worktreeId, Math.max(activity.get(a.worktreeId) ?? 0, a.updatedAt))
  const q = query.trim().toLowerCase()
  const matches = (...values: (string | undefined)[]) => values.some((v) => v?.toLowerCase().includes(q))
  const repoMatch = (r: TreeRepo) => matches(host, r.name, r.group?.name)
  const recent = new Map<string, number>()
  function visit(nodes: WorktreeNode[]): WorktreeNode[] {
    const rows = nodes.flatMap((node) => {
      const { wt, repo } = node
      const children = visit(node.children)
      if (
        q &&
        !children.length &&
        !repoMatch(repo) &&
        !matches(wt.displayName, wt.branch, ...wt.terminals.map((term) => term.title))
      )
        return []
      let stamp = activity.get(wt.id) ?? 0
      for (const c of children) stamp = Math.max(stamp, recent.get(c.wt.id) ?? 0)
      recent.set(wt.id, stamp)
      return [{ ...node, children }]
    })
    if (sort === 'name') rows.sort((a, b) => a.wt.displayName.localeCompare(b.wt.displayName))
    if (sort === 'recent') rows.sort((a, b) => (recent.get(b.wt.id) ?? 0) - (recent.get(a.wt.id) ?? 0))
    return rows
  }
  const { natural, pinned } = sections(repos, placement)
  const pinnedRows = visit(pinned)
  const list = natural
    .map((node) => ({ ...node, roots: visit(node.roots) }))
    .filter(
      ({ repo, roots }) =>
        !q ||
        roots.length ||
        repoMatch(repo) ||
        (repo.kind === 'krill' && repo.worktrees.some((w) => w.terminals.some((t) => matches(t.title)))),
    )
  if (sort === 'name') list.sort((a, b) => a.repo.name.localeCompare(b.repo.name))
  if (sort === 'recent') {
    const last = (nodes: WorktreeNode[]) => nodes.reduce((m, n) => Math.max(m, recent.get(n.wt.id) ?? 0), 0)
    list.sort((a, b) => last(b.roots) - last(a.roots))
  }
  return { list, activity, pinned: pinnedRows }
}

/** 현재 항목이 속한 기기, 그룹, 저장소와 직계 조상만 펼친다. */
export function revealKeys(host: string, repos: TreeRepo[], id: string, placement: Placement = 'original'): string[] {
  const { natural, pinned } = sections(repos, placement)
  function path(nodes: WorktreeNode[]): string[] | undefined {
    for (const n of nodes) {
      if (n.wt.id === id) return []
      const sub = path(n.children)
      if (sub) return ['w:' + host + ':' + n.wt.id, ...sub]
    }
    return undefined
  }
  for (const { repo, roots } of natural) {
    const keys = path(roots)
    if (keys)
      return [
        'h:' + host,
        ...(repo.group ? ['g:' + host + ':' + repo.group.id] : []),
        'r:' + host + ':' + repo.id,
        ...keys,
      ]
  }
  const trail = path(pinned)
  return trail ? ['h:' + host, 'p:' + host, ...trail.map((key) => 'p' + key)] : []
}
