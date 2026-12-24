import type { AgentStatus, AgentSummary, TreeRepo, TreeWorktree } from '@pitter/protocol'

export type WorktreeNode = { repo: TreeRepo; wt: TreeWorktree; children: WorktreeNode[] }
export type RepoNode = {
  repo: TreeRepo
  roots: WorktreeNode[]
  /** 다른 저장소의 부모 아래에 보이는 이 저장소의 워크트리. */
  moved: TreeWorktree[]
}
export type RepoGroup = { group?: TreeRepo['group']; repos: RepoNode[] }

/**
 * 한 기기의 워크트리를 부모 아래로 모은다. 워크트리는 반드시 한 번만 나온다.
 * 부모가 목록에 없거나(지웠거나 숨긴 저장소) 관계가 돌고 돌면 원래 저장소에 그대로 둔다.
 */
export function arrangeWorktrees(repos: TreeRepo[]): RepoNode[] {
  const nodes = new Map<string, WorktreeNode>()
  for (const repo of repos) {
    if (repo.kind === 'krill') continue
    for (const wt of repo.worktrees) nodes.set(wt.id, { repo, wt, children: [] })
  }
  const parentOf = (id: string) => nodes.get(nodes.get(id)?.wt.parentId ?? '')
  const inCycle = (id: string) => {
    const seen = new Set<string>()
    for (let at = parentOf(id); at && !seen.has(at.wt.id); at = parentOf(at.wt.id)) {
      if (at.wt.id === id) return true
      seen.add(at.wt.id)
    }
    return false
  }
  const roots = new Set<WorktreeNode>()
  for (const node of nodes.values()) {
    const parent = inCycle(node.wt.id) ? undefined : parentOf(node.wt.id)
    if (parent) parent.children.push(node)
    else roots.add(node)
  }
  const home = new Map<string, string>()
  const settle = (node: WorktreeNode, repoId: string) => {
    home.set(node.wt.id, repoId)
    for (const c of node.children) settle(c, repoId)
  }
  for (const root of roots) settle(root, root.repo.id)
  return repos.map((repo) => {
    if (repo.kind === 'krill') return { repo, roots: [], moved: [] }
    return {
      repo,
      roots: repo.worktrees.map((w) => nodes.get(w.id)!).filter((n) => roots.has(n)),
      moved: repo.worktrees.filter((w) => home.get(w.id) !== repo.id),
    }
  })
}

/** 같은 그룹의 저장소를 그룹의 첫 저장소 자리에 모은다. 그룹이 없는 저장소는 제자리에 둔다. */
export function groupRepos(repos: RepoNode[]): RepoGroup[] {
  const out: RepoGroup[] = []
  for (const node of repos) {
    const { group } = node.repo
    const same = group && out.find((g) => g.group?.id === group.id)
    if (same) same.repos.push(node)
    else out.push({ ...(group ? { group } : {}), repos: [node] })
  }
  return out
}

const URGENCY: AgentStatus[] = ['attention', 'working', 'idle', 'unknown']

/** 워크트리에서 가장 급한 세션 상태. 접었으면 가려진 자식의 확인 필요와 진행 중도 더한다. */
export function worktreeStatus(node: WorktreeNode, agents: AgentSummary[], folded: boolean): AgentStatus | undefined {
  const found = new Set(agents.filter((s) => s.worktreeId === node.wt.id).map((s) => s.status))
  if (folded)
    for (const c of node.children) {
      const s = worktreeStatus(c, agents, true)
      if (s === 'attention' || s === 'working') found.add(s)
    }
  return URGENCY.find((s) => found.has(s))
}
