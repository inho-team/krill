import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { createAgentCursor, type AgentCursor } from './cursor.js'
import './agent-cursor.css'

/** The cursor is not removed right away between an agent's scripts. */
const IDLE_MS = 20_000

export type AgentCursorHandle = {
  /** Positions are page ratios (0..1). Calls onArrived(n) on arrival, or right away if it cannot be drawn. */
  show(p: { n: number; x: number; y: number; press?: true | undefined }): void
}
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** A layer that exactly covers the page image. Lights the edges and shows the cursor while the agent operates. */
export function AgentCursorLayer({
  driving,
  hidden,
  onArrived,
  ref,
}: {
  driving: boolean
  /** The user is operating it, so hide it right away. */
  hidden: boolean
  onArrived(n: number): void
  ref: Ref<AgentCursorHandle>
}) {
  const layer = useRef<HTMLDivElement>(null)
  const cursor = useRef<AgentCursor>(undefined)
  const pressing = useRef<{ n: number; x: number; y: number }>(undefined)
  const arrived = useRef(onArrived)
  useEffect(() => {
    arrived.current = onArrived
  })
  useEffect(
    () => () => {
      cursor.current?.destroy()
      cursor.current = undefined
    },
    [],
  )
  useEffect(() => {
    if (driving) return
    const timer = setTimeout(() => cursor.current?.setVisible(false), hidden ? 0 : IDLE_MS)
    return () => clearTimeout(timer)
  }, [driving, hidden])
  useImperativeHandle(ref, () => ({
    show: ({ n, x, y, press }) => {
      const el = layer.current
      if (!el?.clientWidth || document.visibilityState === 'hidden') return arrived.current(n)
      cursor.current ??= createAgentCursor(el, {
        reducedMotion,
        onArrived: (done) => {
          const at = pressing.current
          if (at?.n === done) cursor.current?.press(at)
          arrived.current(done)
        },
      })
      const at = { x: x * el.clientWidth, y: y * el.clientHeight }
      pressing.current = press ? { n, ...at } : undefined
      cursor.current.moveTo(at, n)
    },
  }))
  return <div ref={layer} className="agent-cursor-layer" aria-hidden="true" data-driving={driving || undefined} />
}
