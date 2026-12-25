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

// 두 번째 요청은 이전 생성 결과만 조회한다. 응답을 잃어도 새 워크트리를 더 만들지 않는다.
export function forkRequest(source: Fork, requestId: string, replay: boolean): CreateWorktree {
  if (!source.target) throw new Error('분기할 워크트리가 없습니다.')
  return { ...source.target, requestId, ...(replay ? { replay: true } : {}) }
}
