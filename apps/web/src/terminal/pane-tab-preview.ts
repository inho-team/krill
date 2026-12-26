import { nearestEdge } from './pane-layout.js'
import type { TabDrop } from './pane-transfer.js'

// Leaves the original tab's focus and shell alone and briefly shows only an already open target tab on top.
export function paneTabPreview(root: HTMLElement, origin: HTMLElement) {
  let timer: number | undefined
  let panel: HTMLElement | undefined
  let badge: HTMLElement | undefined
  function move(x: number, y: number) {
    if (!badge) {
      const lead = origin.querySelector<HTMLElement>('.pane-lead')
      if (!lead?.title) return
      badge = document.createElement('div')
      badge.className = 'pane-drag-label'
      badge.setAttribute('aria-hidden', 'true')
      const icon = lead.lastElementChild
      if (icon) badge.append(icon.cloneNode(true))
      const title = document.createElement('span')
      title.textContent = lead.title
      badge.append(title)
      root.append(badge)
    }
    const { width, height } = badge.getBoundingClientRect()
    const left = x + width + 16 <= innerWidth ? x + 14 : x - width - 14
    const top = y + height + 16 <= innerHeight ? y + 14 : y - height - 14
    badge.style.transform = `translate(${left}px,${top}px)`
  }
  const overlay = document.createElement('div')
  overlay.className = 'pane-drop'
  overlay.setAttribute('aria-hidden', 'true')
  const leave = () => {
    window.clearTimeout(timer)
    overlay.remove()
  }
  const restore = () => {
    leave()
    if (!panel) return
    delete panel.dataset.panePreview
    for (const key of ['left', 'top', 'width', 'height']) panel.style.removeProperty('--preview-' + key)
    panel = undefined
  }
  const hover = (drop: TabDrop, valid: () => boolean) => {
    if (drop.side !== 'inside' || panel?.dataset.tabPanel === drop.id) return
    timer = window.setTimeout(() => {
      const next = root.closest('main')?.querySelector<HTMLElement>(`[data-tab-panel="${CSS.escape(drop.id)}"]`)
      if (!next || !valid()) return
      restore()
      const rect = root.getBoundingClientRect()
      panel = next
      for (const key of ['left', 'top', 'width', 'height'] as const)
        panel.style.setProperty('--preview-' + key, rect[key] + 'px')
      panel.dataset.panePreview = ''
    }, 350)
  }
  function hit(e: PointerEvent, valid: (drop: TabDrop) => boolean) {
    overlay.remove()
    if (!panel?.isConnected || !panel.dataset.tabPanel) return
    const node = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-pane]')
    if (!node || !panel.contains(node)) return
    const id = node.querySelector<HTMLElement>('[data-terminal]')?.dataset.terminal
    if (!id) return
    const rect = node.getBoundingClientRect()
    const edge = nearestEdge((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
    const { width, height } = panel.getBoundingClientRect()
    const drop: TabDrop = { id: panel.dataset.tabPanel, side: 'inside', width, height, placement: { id, edge } }
    if (!valid(drop)) return
    overlay.dataset.edge = edge
    node.append(overlay)
    return drop
  }
  const close = () => {
    restore()
    badge?.remove()
  }
  return { move, leave, close, restore, hover, hit, visible: () => !!panel?.isConnected }
}
