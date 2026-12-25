import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { TerminalTab } from '../api/store.js'
import { movePane, nearestEdge, type DropEdge, type Layout } from './pane-layout.js'

type Target = { id: string; edge: DropEdge; tree: Layout }
type Preview = { source: string; target?: Target | undefined }

export function usePaneDrag(tab: TerminalTab, layout: Layout, apply: (tree: Layout) => void) {
  const [preview, setPreview] = useState<Preview>()
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [tab.id, tab.panes, tab.zoomed, tab.layout])

  function begin(event: ReactPointerEvent<HTMLDivElement>, source: string) {
    if (stop.current || tab.zoomed || tab.panes.length < 2 || event.button !== 0 || event.ctrlKey || !event.isPrimary)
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
    function cancel() {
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
    origin.setPointerCapture(pointerId)
    stop.current = cancel
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== pointerId) return
        if (!dragging && Math.hypot(e.clientX - x, e.clientY - y) < 5) return
        const next = hit(e)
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
        const drop = dragging && hit(e)
        cancel()
        if (drop) apply(drop.tree)
      },
      options,
    )
    const abort = (e: PointerEvent) => {
      if (e.pointerId === pointerId) cancel()
    }
    origin.addEventListener('lostpointercapture', abort, options)
    window.addEventListener('pointercancel', abort, options)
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
