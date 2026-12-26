import type { TerminalQuickCommand } from '@pitter/protocol'
import { worktreeOf, type Pane, type PitterStore } from '../api/store.js'
export function quickContext(store: PitterStore, pane: Pane) {
  const state = store.get()
  const worktreeId = worktreeOf(state, pane.hostId, pane.terminalId)?.worktreeId ?? pane.worktreeId
  const repo = state.trees[pane.hostId]?.find((r) => r.kind !== 'krill' && r.worktrees.some((w) => w.id === worktreeId))
  return { repo, worktreeId }
}

// If several lines are entered one by one, the first program may take the next line as standard input.
export function quickInput(c: Extract<TerminalQuickCommand, { kind: 'shell' }>) {
  const text = c.text
    .split(/\r\n?|\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join('; ')
  return c.enter ? text + '\r' : text
}
