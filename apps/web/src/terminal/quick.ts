import type { TerminalQuickCommand } from '@pitter/protocol'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
export function quickContext(store: PitterStore, pane: Pane) {
  const state = store.get()
  const worktreeId = worktreeOf(state, pane.hostId, pane.terminalId)?.worktreeId ?? pane.worktreeId
  const repo = state.trees[pane.hostId]?.find((r) => r.kind !== 'krill' && r.worktrees.some((w) => w.id === worktreeId))
  return { repo, worktreeId }
}

// 여러 줄을 개별 입력하면 첫 프로그램이 다음 줄을 표준 입력으로 받을 수 있다.
export function quickInput(c: Extract<TerminalQuickCommand, { kind: 'shell' }>) {
  const text = c.text
    .split(/\r\n?|\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join('; ')
  return c.enter ? text + '\r' : text
}
