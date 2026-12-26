import type { Pane, Tab, TerminalTab } from '../api/store.js'
import { paneKey, layoutOf, locate, replaceNode, restoreLayout, type Layout, type DropEdge } from './pane-layout.js'

export type TabDrop = {
  placement?: { id: string; edge: DropEdge }
  id: string
  side: 'before' | 'after' | 'inside'
  width: number
  height: number
}

function arrange(tab: TerminalTab, panes: Pane[], layout: Layout, active: Pane): TerminalTab {
  const boxes = locate(layout).panes
  return {
    ...tab,
    panes,
    layout,
    zoomed: false,
    shown: paneKey(active),
    sizes: panes.map((p) => {
      const box = boxes.get(p.terminalId)!
      return box.w * box.h
    }),
  }
}

function splitTarget(layout: Layout, drop: TabDrop, target: TerminalTab, pane: Pane) {
  let best: { id: string; area: number; direction: 'right' | 'down' } | undefined
  for (const [id, box] of locate(layout).panes) {
    if (drop.placement && id !== drop.placement.id) continue
    const w = box.w * drop.width,
      h = box.h * drop.height
    const edge = drop.placement?.edge
    const horizontal = edge ? edge === 'left' || edge === 'right' : w >= h
    if (w < (horizontal ? 100 : 50) || h < (horizontal ? 50 : 100)) continue
    const area = w * h
    if (
      !best ||
      area > best.area ||
      (area === best.area && target.shown === paneKey({ hostId: pane.hostId, terminalId: id }))
    )
      best = { id, area, direction: horizontal ? 'right' : 'down' }
  }
  return best
}

function acceptsPane(
  target: Tab,
  source: TerminalTab,
  pane: Pane,
  worktree: (p: Pane) => string | undefined,
): target is TerminalTab {
  if (target === source || target.kind !== 'terminal' || target.zoomed) return false
  const folder = worktree(pane)
  if (!folder || target.panes.some((p) => p.hostId !== pane.hostId || worktree(p) !== folder)) return false
  return true
}

// Swaps the source and target tabs at once so drafts and send records tied to a pane are not deleted midway.
export function transferPane(
  tabs: Tab[],
  source: TerminalTab,
  pane: Pane,
  drop: TabDrop,
  worktree: (p: Pane) => string | undefined,
  newId: () => string,
) {
  const target = tabs.find((t) => t.id === drop.id)
  if (!target || !tabs.includes(source) || source.zoomed || !source.panes.includes(pane)) return
  const rest = source.panes.filter((p) => p !== pane)
  const tree = restoreLayout(
    layoutOf(source),
    rest.map((p) => p.terminalId),
  )
  const active = rest.find((p) => paneKey(p) === source.shown) ?? rest.at(-1)
  const next = tabs.slice()
  if (rest.length) {
    if (!tree || !active) return
    next[next.indexOf(source)] = arrange(source, rest, tree, active)
  } else next.splice(next.indexOf(source), 1)
  if (drop.side !== 'inside') {
    if (!rest.length) return
    const id = newId()
    next.splice(next.findIndex((t) => t.id === target.id) + Number(drop.side === 'after'), 0, {
      kind: 'terminal',
      id,
      panes: [pane],
      sizes: [1],
    })
    return { tabs: next, activeTabId: id }
  }
  if (!acceptsPane(target, source, pane, worktree)) return
  const layout = layoutOf(target)
  const best = splitTarget(layout, drop, target, pane)
  if (!best) return
  const before = drop.placement?.edge === 'top' || drop.placement?.edge === 'left'
  const split = replaceNode(layout, best.id, {
    direction: best.direction,
    first: before ? pane.terminalId : best.id,
    second: before ? best.id : pane.terminalId,
    ratio: 0.5,
  })
  next[next.indexOf(target)] = arrange(target, [...target.panes, pane], split, pane)
  return { tabs: next, activeTabId: target.id }
}
