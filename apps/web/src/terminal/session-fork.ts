import { isWorktreeName, type CreateWorktree } from '@pitter/protocol'
import type { Pane, PitterStore } from '../api/store.js'
import { quickContext } from './quick.js'

export function forkName(name: string) {
  return (
    (name + '-fork')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’‘]/g, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^[.-]+/, '')
      .slice(0, 48)
      .replace(/[-._]+$/, '') || 'session-fork'
  )
}

export function forkSource(store: PitterStore, pane: Pane, agent?: string) {
  const { repo, worktreeId } = quickContext(store, pane)
  const tree = repo?.worktrees.find((w) => w.id === worktreeId)
  const baseBranch = tree?.branch.trim()
  const original = store.get().agents[pane.hostId]?.find((a) => a.terminalId === pane.terminalId)?.agent ?? agent
  const target =
    repo && !repo.folderOnly && tree && baseBranch && isWorktreeName(baseBranch)
      ? { repoId: repo.id, baseBranch, name: forkName(tree.displayName || baseBranch) }
      : undefined
  return { hostId: pane.hostId, terminalId: pane.terminalId, worktreeId, agent: original, target }
}
export type Fork = ReturnType<typeof forkSource> & { prompt: string }

// A second request only looks up the earlier creation result. Even if the response is lost, no further worktree is created.
export function forkRequest(source: Fork, requestId: string, replay: boolean): CreateWorktree {
  if (!source.target) throw new Error('There is no worktree to fork from.')
  return { ...source.target, requestId, ...(replay ? { replay: true } : {}) }
}
