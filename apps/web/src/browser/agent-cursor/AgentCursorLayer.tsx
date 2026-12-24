import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { createAgentCursor, type AgentCursor } from './cursor.js'
import './agent-cursor.css'

/** 에이전트의 스크립트 사이에는 커서를 바로 거두지 않는다. */
const IDLE_MS = 20_000

export type AgentCursorHandle = {
  /** 자리는 페이지의 비율(0..1)이다. 닿으면 onArrived(n)을 부르고, 그릴 수 없으면 바로 부른다. */
  show(p: { n: number; x: number; y: number; press?: true | undefined }): void
}
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** 페이지 그림을 꼭 맞게 덮는 층. 에이전트가 조작하는 동안 가장자리를 밝히고 커서를 보인다. */
export function AgentCursorLayer({
  driving,
  hidden,
  onArrived,
  ref,
}: {
  driving: boolean
  /** 사용자가 조작하고 있어 바로 감춘다. */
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
