import type { AgentStatus, AgentSummary, TreeRepo, TreeWorktree } from '@pitter/protocol'

export type WorktreeNode = { repo: TreeRepo; wt: TreeWorktree; children: WorktreeNode[] }
export type RepoNode = {
  repo: TreeRepo
  roots: WorktreeNode[]
  /** This repository's worktrees that appear under a parent in another repository. */
  moved: TreeWorktree[]
}
export type RepoGroup = { group?: TreeRepo['group']; repos: RepoNode[] }

/**
 * Gathers one device's worktrees under their parents. Each worktree appears exactly once.
 * If the parent is not in the list (removed, or its repository hidden) or the relation is circular, it stays in its original repository.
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

/** Gathers repositories of the same group at the place of the group's first one. Repositories without a group stay put. */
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

/** The most urgent session state in the worktree. When collapsed, also counts needs-attention and in-progress of the hidden children. */
export function worktreeStatus(node: WorktreeNode, agents: AgentSummary[], folded: boolean): AgentStatus | undefined {
  const found = new Set(agents.filter((s) => s.worktreeId === node.wt.id).map((s) => s.status))
  if (folded)
    for (const c of node.children) {
      const s = worktreeStatus(c, agents, true)
      if (s === 'attention' || s === 'working') found.add(s)
    }
  return URGENCY.find((s) => found.has(s))
}
