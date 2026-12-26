import { shownPane, worktreeOf, type PitterState, type WorktreeRef } from '../api/store.js'

export type Tool = 'files' | 'git' | 'checks' | 'tickets'
export const workspaceKey = (ref?: WorktreeRef) => JSON.stringify([ref?.hostId, ref?.worktreeId])

export function tabTarget(state: PitterState, id: string): WorktreeRef | undefined {
  const tab = state.tabs.find((t) => t.id === id)
  if (tab?.kind === 'terminal') {
    const pane = shownPane(tab)
    return pane && worktreeOf(state, pane.hostId, pane.terminalId)
  }
  if ((tab?.kind === 'file' || tab?.kind === 'agent') && tab.worktreeId)
    return { hostId: tab.hostId, worktreeId: tab.worktreeId }
  return undefined
}

export function visibleTools(width: number, tools: Tool[], active: Tool) {
  // Leaves out the collapse button and margins. The current tool stays even when More is opened.
  const room = width - 56
  if (room >= tools.length * 36) return tools
  const n = Math.max(1, Math.floor((room - 32) / 36))
  const first = tools.slice(0, n)
  return first.includes(active) ? first : [...first.slice(0, -1), active]
}
