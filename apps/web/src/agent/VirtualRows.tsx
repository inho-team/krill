import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { AgentItem } from '@pitter/protocol'
import { Sender } from '../chrome/Channels.js'

export type Row = AgentItem | AgentItem[]
export type Navigation = {
  indexAt(top: number): number
  offsetOf(id: string): number | undefined
  jump(id: string): void
}
export type Viewport = {
  wrappedCode?: Set<string>
  reply?: ((item: AgentItem) => void) | undefined
  settle(): void
  scroller: RefObject<HTMLDivElement | null>
  navigation: RefObject<Navigation | null>
}
export const TranscriptContext = createContext<Viewport | null>(null)
const keyOf = (row: Row) => (Array.isArray(row) ? row[0]!.id : row.id)

/** The height of the sender line above an answer. Nothing is added for questions because it equals the bubble margin they lose. */
const BYLINE = 24

/** Before the actual render, only a short message's base height and explicit line breaks are counted. */
function estimate(row: Row, mobile: boolean, next: Row | undefined, byline: boolean) {
  if (Array.isArray(row)) return mobile ? 36 : 25.125
  const lines = 1 + (row.text?.match(/\n/g)?.length ?? 0)
  const text = lines * 20
  if (row.kind === 'user') return text + 22 + (row.text ? 28 : 0)
  if (row.kind === 'assistant')
    return text + (byline ? BYLINE : 0) + (Array.isArray(next) || next?.kind === 'tool' ? -8 : row.text ? 30 : 0)
  return 20
}

export function VirtualRows({
  rows,
  viewport,
  mobile,
  render,
}: {
  rows: Row[]
  viewport: Viewport
  mobile: boolean
  render(row: Row, index: number): ReactNode
}) {
  'use no memo'
  const { scroller, navigation } = viewport
  const byline = useContext(Sender) !== null
  const root = useRef<HTMLDivElement>(null)
  const [margin, setMargin] = useState(mobile ? 16 : 40)
  const [focus, setFocus] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(() => new Set<string>())
  const layout = useMemo(() => {
    const indices = new Map<string, number>()
    const prompts: number[] = []
    const pending: number[] = []
    rows.forEach((row, index) => {
      indices.set(keyOf(row), index)
      if (Array.isArray(row)) return
      if (row.kind === 'user') prompts.push(index)
      if (!row.historical && (row.ask?.state === 'pending' || row.approval?.state === 'pending')) pending.push(index)
    })
    return { indices, prompts, pending }
  }, [rows])
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indices = new Set([...defaultRangeExtractor(range), ...layout.pending])
      for (const id of [...expanded, focus]) {
        const index = id === null ? undefined : layout.indices.get(id)
        if (index !== undefined) indices.add(index)
      }
      return [...indices].sort((a, b) => a - b)
    },
    [layout, expanded, focus],
  )
  // The virtual list's mutable instance is read only inside this component, and React Compiler memoization is turned off.
  // oxlint-disable-next-line react/incompatible-library
  const virtual = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => scroller.current,
    initialOffset: () => scroller.current?.scrollTop ?? 0,
    getItemKey: useCallback((i: number) => keyOf(rows[i]!), [rows]),
    estimateSize: (i) => estimate(rows[i]!, mobile, rows[i + 1], byline),
    overscan: 6,
    gap: 16,
    scrollMargin: margin,
    rangeExtractor,
    // Changing the list height again in the frame that measured an image makes the parent scroller miss its resize notification.
    useAnimationFrameWithResizeObserver: true,
    anchorTo: 'end',
  })
  useLayoutEffect(() => {
    // The virtual list corrects for height changes in rows above the view; useStick handles changes inside a row.
    virtual.shouldAdjustScrollPositionOnItemSizeChange = (row, _, instance) => row.end <= (instance.scrollOffset ?? 0)
    // Prevents a jump back to the initial position when the virtual list remounts in development mode.
    viewport.settle()
    const el = root.current
    if (!el) return
    const measure = () => {
      if (el.offsetParent) setMargin(el.offsetTop)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el.parentElement!)
    return () => observer.disconnect()
  }, [virtual, viewport])
  useLayoutEffect(() => {
    navigation.current = {
      indexAt(top) {
        const first = virtual.getVirtualItemForOffset(top + 1)?.index ?? 0
        let lo = 0,
          hi = layout.prompts.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (layout.prompts[mid]! <= first) lo = mid + 1
          else hi = mid
        }
        return Math.max(0, lo - 1)
      },
      offsetOf(id) {
        const index = layout.indices.get(id)
        return index === undefined ? undefined : virtual.getOffsetForIndex(index, 'start')?.[0]
      },
      jump(id) {
        const index = layout.indices.get(id)
        if (index !== undefined) virtual.scrollToIndex(index, { align: 'start' })
      },
    }
    return () => {
      navigation.current = null
    }
  }, [layout, navigation, virtual])
  return (
    <div ref={root} data-virtual-rows style={{ position: 'relative', height: virtual.getTotalSize(), flexShrink: 0 }}>
      {virtual.getVirtualItems().map(({ index, start }) => {
        const row = rows[index]!
        const id = keyOf(row)
        return (
          <div
            key={id}
            data-index={index}
            ref={virtual.measureElement}
            style={{ position: 'absolute', top: start - margin, left: 0, right: 0, display: 'flow-root' }}
            onFocusCapture={() => setFocus(id)}
            onBlurCapture={() => setFocus(null)}
            onClick={(event) => {
              const el = event.currentTarget
              if (!(event.target as Element).closest('[aria-expanded]')) return
              requestAnimationFrame(() => {
                if (!el.isConnected) return
                const open = el.querySelector('[aria-expanded=true]')
                setExpanded((prev) => {
                  const next = new Set(prev)
                  if (open) next.add(id)
                  else next.delete(id)
                  return next
                })
              })
            }}
          >
            {render(row, index)}
          </div>
        )
      })}
    </div>
  )
}
