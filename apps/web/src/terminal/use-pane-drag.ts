import { paneTabPreview } from './pane-tab-preview.js'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { TabDrop } from './pane-transfer.js'
import type { PitterStore, TerminalTab } from '../api/store.js'
import { movePane, nearestEdge, type DropEdge, type Layout } from './pane-layout.js'

type Target = { id: string; edge: DropEdge; tree: Layout }
type Preview = { source: string; target?: Target | undefined }

function stripTarget(e: PointerEvent, root: HTMLElement) {
  const hit = document.elementFromPoint(e.clientX, e.clientY)
  const row = hit?.closest('.workspace-tabs')
  if (!row || !hit?.closest('.tab-strip, .tab-add, .tab-drag-space')) return
  const tabs = Array.from(row.querySelectorAll<HTMLElement>('.tab-strip [data-tab]'))
  // When tabs overflow, a clipped tab may lie under the add button too.
  const end = hit.closest<HTMLElement>('.tab-add, .tab-drag-space')
  const node = end ? tabs.at(-1) : (tabs.find((t) => t.getBoundingClientRect().right >= e.clientX) ?? tabs.at(-1))
  if (!node?.dataset.tab) return
  const rect = node.getBoundingClientRect()
  const edge = Math.min(14, rect.width * 0.2)
  const side = end
    ? 'after'
    : e.clientX < rect.left + edge
      ? 'before'
      : e.clientX > rect.right - edge
        ? 'after'
        : 'inside'
  const { width, height } = root.getBoundingClientRect()
  const drop: TabDrop = { id: node.dataset.tab, side, width, height }
  return { node: end ?? node, drop }
}

export function usePaneDrag(
  tab: TerminalTab,
  layout: Layout,
  apply: (tree: Layout) => void,
  onTabDrop?: PitterStore['dropPane'],
) {
  const [preview, setPreview] = useState<Preview>()
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [tab.id, tab.panes, tab.zoomed, tab.layout])

  function begin(event: ReactPointerEvent<HTMLDivElement>, source: string) {
    if (
      stop.current ||
      tab.zoomed ||
      (!onTabDrop && tab.panes.length < 2) ||
      event.button !== 0 ||
      event.ctrlKey ||
      !event.isPrimary
    )
      return
    if (!(event.target instanceof Element) || !event.target.closest('.pane-lead, .pane-grip')) return
    event.preventDefault()
    event.stopPropagation()
    const origin = event.currentTarget
    const root = origin.parentElement!
    const { pointerId, clientX: x, clientY: y } = event
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    let dragging = false
    let target: Target | undefined
    const tabs = paneTabPreview(root, origin)
    const validTarget = (drop: TabDrop) => !!onTabDrop?.(tab, source, drop, false)
    let strip: ReturnType<typeof stripTarget>
    function clearStrip() {
      tabs.leave()
      if (strip) delete strip.node.dataset.paneDrop
      strip = undefined
    }
    function cancel() {
      clearStrip()
      tabs.close()
      listeners.abort()
      if (origin.hasPointerCapture(pointerId)) origin.releasePointerCapture(pointerId)
      stop.current = undefined
      setPreview(undefined)
    }
    function hit(e: PointerEvent): Target | undefined {
      for (const [i, node] of root.querySelectorAll<HTMLElement>(':scope > [data-pane]').entries()) {
        if (node === origin) continue
        const rect = node.getBoundingClientRect()
        if (!rect.width || !rect.height) continue
        const u = (e.clientX - rect.left) / rect.width
        const v = (e.clientY - rect.top) / rect.height
        if (u < 0 || u > 1 || v < 0 || v > 1) continue
        const id = tab.panes[i]!.terminalId
        const edge = nearestEdge(u, v)
        if (target?.id === id && target.edge === edge) return target
        const tree = movePane(layout, source, id, edge)
        if (tree !== layout) return { id, edge, tree }
      }
    }
    const updateStrip = (e: PointerEvent) => {
      const external = onTabDrop && stripTarget(e, root)
      if (external?.node !== strip?.node || external?.drop.side !== strip?.drop.side) {
        clearStrip()
        if (external?.drop.id === tab.id && external.drop.side === 'inside') tabs.restore()
        if (external && onTabDrop?.(tab, source, external.drop, false)) {
          strip = external
          strip.node.dataset.paneDrop = strip.drop.side
          tabs.hover(strip.drop, () => validTarget(external.drop))
        }
      }
    }
    origin.setPointerCapture(pointerId)
    stop.current = cancel
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== pointerId) return
        if (!dragging && Math.hypot(e.clientX - x, e.clientY - y) < 5) return
        tabs.move(e.clientX, e.clientY)
        updateStrip(e)
        if (tabs.visible()) tabs.hit(e, validTarget)
        const next = strip || tabs.visible() ? undefined : hit(e)
        if (!dragging || next !== target) setPreview({ source, target: next })
        dragging = true
        target = next
      },
      options,
    )
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== pointerId) return
        const external = dragging && strip && stripTarget(e, root)
        const placement = dragging && !strip && tabs.hit(e, validTarget)
        const drop = dragging && !strip && !tabs.visible() && hit(e)
        const valid = external && external.node === strip?.node && external.drop.side === strip.drop.side
        cancel()
        if (valid) onTabDrop?.(tab, source, external.drop, true)
        else if (placement) onTabDrop?.(tab, source, placement, true)
        else if (drop) apply(drop.tree)
      },
      options,
    )
    const abort = (e: PointerEvent) => {
      if (e.pointerId === pointerId) cancel()
    }
    origin.addEventListener('lostpointercapture', abort, options)
    window.addEventListener('pointercancel', abort, options)
    window.addEventListener('resize', cancel, { signal: listeners.signal })
    window.addEventListener('blur', cancel, { signal: listeners.signal })
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopImmediatePropagation()
        cancel()
      },
      options,
    )
  }
  return { preview, begin }
}
