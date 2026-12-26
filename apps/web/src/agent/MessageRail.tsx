import type { Navigation } from './VirtualRows.js'
import type { AgentItem } from '@pitter/protocol'
import { useLayoutEffect, useEffect, useRef, useMemo, useState, type RefObject } from 'react'
import { useI18n } from '../i18n/index.js'
import { Search } from 'lucide-react'
import { RailPreview, type Prompt } from './RailPreview.js'
import './message-rail.css'

function promptsOf(items: AgentItem[]) {
  const prompts: Prompt[] = []
  for (const item of items) {
    if (item.kind === 'user') {
      const text = (item.text || item.files?.join(', ') || '').replace(/\s+/g, ' ').slice(0, 200)
      prompts.push({
        id: item.id,
        text,
        folded: item.text ? text.toLocaleLowerCase() : '',
        ...(item.observedAt !== undefined ? { at: item.observedAt } : {}),
        reply: '',
        index: prompts.length,
      })
    }
    const latest = prompts.at(-1)
    if (latest && item.kind === 'assistant' && !latest.reply && item.text)
      latest.reply = item.text.slice(0, 320).replace(/\s+/g, ' ')
  }
  return prompts
}

/** Pins the first and last marks. If the question being read falls between samples, replaces the nearest inner mark. */
export function railIndices(length: number, capacity: number, current: number) {
  const count = Math.min(length, Math.max(3, capacity))
  if (length <= count) return Array.from({ length }, (_, i) => i)
  const ticks = Array.from({ length: count }, (_, i) => Math.round((i * (length - 1)) / (count - 1)))
  if (!ticks.includes(current) && current > 0 && current < length - 1) {
    let nearest = 1
    for (let i = 2; i < count - 1; i++)
      if (Math.abs(ticks[i]! - current) < Math.abs(ticks[nearest]! - current)) nearest = i
    ticks[nearest] = current
  }
  return ticks
}

// Orca's cylindrical marks and their click areas follow the same arc.
function railSlot(i: number, count: number) {
  const angle = (slot: number) => ((slot * 2) / count - 1) * 1.06
  const edge = (slot: number) => count * 5.5 * (1 + Math.sin(angle(slot)) / Math.sin(1.06))
  const top = edge(i)
  const height = edge(i + 1) - top
  return { height, center: edge(i + 0.5), y: Math.round(top + height / 2) - 1, depth: Math.cos(angle(i + 0.5)) }
}

function wheelDistance(event: WheelEvent, page: number) {
  const { deltaMode, deltaY } = event
  if (deltaMode === WheelEvent.DOM_DELTA_PAGE) return deltaY * page
  if (deltaMode === WheelEvent.DOM_DELTA_LINE) return Math.sign(deltaY) * Math.max(1, Math.round(Math.abs(deltaY) / 3))
  if ('wheelDeltaY' in event && typeof event.wheelDeltaY === 'number') {
    const clicks = Math.abs(event.wheelDeltaY) / 120
    if (clicks && Number.isInteger(clicks)) return Math.sign(deltaY) * clicks
  }
  return deltaY / 48
}

type Props = {
  navigation: RefObject<Navigation | null>
  items: AgentItem[]
  scroller: RefObject<HTMLDivElement | null>
  log: RefObject<HTMLDivElement | null>
}
function railSelection(
  prompts: Prompt[],
  query: string | null,
  preview: string | null,
  opener: string | null,
  active: number,
) {
  const searching = query !== null
  const needle = query?.trim().toLocaleLowerCase()
  const results = needle ? prompts.filter((p) => p.folded.includes(needle)) : prompts
  const previewIndex = preview === null ? -1 : results.findIndex((p) => p.id === preview)
  const original = searching ? prompts.findIndex((p) => p.id === opener) : -1
  const nearest = searching ? results.findIndex((p) => p.index >= original) : -1
  const current =
    previewIndex >= 0
      ? previewIndex
      : searching
        ? nearest < 0
          ? Math.max(0, results.length - 1)
          : nearest
        : Math.max(0, Math.min(results.length - 1, active))
  const expanded = searching || previewIndex >= 0
  return { searching, results, original, current, expanded }
}

export function MessageRail({ navigation, items, scroller, log }: Props) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const prompts = useMemo(() => promptsOf(items), [items])
  const [capacity, setCapacity] = useState(0)
  const [active, setActive] = useState(0)
  const [preview, setPreview] = useState<string | null>(null)
  const [opener, setOpener] = useState<string | null>(null)
  const restore = useRef<string | null>(null)
  const [query, setQuery] = useState<string | null>(null)
  const focusTick = useRef(false)
  const search = useRef<HTMLInputElement>(null)
  const [anchor, setAnchor] = useState<number | null>(null)
  const wheel = useRef({ position: 0, direction: 0, timer: 0 })
  const resetWheel = () => {
    window.clearTimeout(wheel.current.timer)
    wheel.current.direction = 0
    root.current?.style.removeProperty('--rail-fraction')
  }
  useEffect(() => {
    const state = wheel.current
    return () => window.clearTimeout(state.timer)
  }, [])
  const rows = useRef(new Map<string, HTMLElement>())
  const { searching, results, original, current, expanded } = railSelection(prompts, query, preview, opener, active)
  if (expanded && (!capacity || (searching && original < 0))) {
    setQuery(null)
    setPreview(null)
    setAnchor(null)
  }
  const close = () => {
    setQuery(null)
    setPreview(null)
    setAnchor(null)
    resetWheel()
  }

  useEffect(() => {
    const el = scroller.current
    const list = log.current
    if (!el || !list || typeof ResizeObserver !== 'function') return
    const nodes = new Map<string, HTMLElement>()
    for (const row of list.querySelectorAll<HTMLElement>('[data-prompt-id]')) nodes.set(row.dataset.promptId!, row)
    rows.current = nodes
    let frame = 0
    const measure = () => {
      if (!el.clientHeight) return
      setCapacity(el.clientWidth < 512 ? 0 : Math.min(20, Math.max(3, Math.floor((el.clientHeight * 0.7) / 11))))
      let lo = 0,
        hi = prompts.length
      if (el.scrollHeight - el.clientHeight - el.scrollTop <= 4) lo = hi
      else if (navigation.current) lo = navigation.current.indexAt(el.scrollTop) + 1
      else
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          const row = nodes.get(prompts[mid]!.id)
          if (row && row.offsetTop <= el.scrollTop + 1) lo = mid + 1
          else hi = mid
        }
      setActive(Math.max(0, lo - 1))
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(el)
    resize.observe(list)
    el.addEventListener('scroll', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      el.removeEventListener('scroll', schedule)
    }
  }, [navigation, prompts, scroller, log])

  useEffect(() => {
    if (!expanded) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopPropagation()
        e.preventDefault()
        if (query) {
          setQuery('')
          setPreview(null)
          resetWheel()
          return
        }
        if (searching) restore.current = opener
        focusTick.current = searching || !!root.current?.contains(document.activeElement)
        close()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [expanded, searching, query, opener, original, capacity])
  useEffect(() => {
    if (searching) search.current?.focus()
  }, [searching])
  useLayoutEffect(() => {
    if (!focusTick.current) return
    const index = restore.current ? prompts.findIndex((p) => p.id === restore.current) : -1
    restore.current = null
    const button =
      root.current?.querySelector<HTMLButtonElement>(`[data-tick="${index}"]`) ??
      root.current?.querySelector<HTMLButtonElement>('[data-lit=true]')
    button?.focus({ preventScroll: true })
    focusTick.current = false
  })
  if (!capacity || !prompts.length) return null
  const pick = (p: Prompt) => {
    const el = scroller.current
    const row = rows.current.get(p.id)
    if (navigation.current) navigation.current.jump(p.id)
    else if (el && row) el.scrollTo({ top: row.offsetTop })
    close()
  }
  const overview = railIndices(results.length, capacity, searching ? current : active)
  const slot = anchor === null ? overview.indexOf(current) : Math.min(overview.length - 1, anchor)
  const ticks = anchor === null || searching || !expanded ? overview : overview.map((_, i) => current + i - slot)
  const offset = !searching && slot >= 0 ? railSlot(slot, ticks.length).center - ticks.length * 5.5 : 0
  // Fixes the search box to the total number of questions and moves only the marks to the center of the filtered list.
  const searchTop = Math.min(12, prompts.length - 1) * 14 + 78
  const searchCenter = 98 + Math.min(12, Math.max(0, results.length - 1)) * 14
  const step = (index: number) => {
    const p = results[Math.max(0, Math.min(results.length - 1, index))]
    if (!p) return
    if (!searching) setAnchor(Math.max(0, slot))
    setPreview(p.id)
  }
  const startSearch = () => {
    if (searching) return
    setOpener(results[current]?.id ?? null)
    setPreview(null)
    resetWheel()
    setAnchor(null)
    setQuery('')
  }
  return (
    <div
      ref={root}
      className="message-rail"
      data-expanded={expanded}
      onMouseLeave={() => {
        if (!searching && !root.current?.contains(document.activeElement)) close()
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close()
      }}
      onWheel={(e) => {
        if (e.ctrlKey || !e.deltaY || !results.length) return
        const input = wheel.current
        window.clearTimeout(input.timer)
        const distance = wheelDistance(e.nativeEvent, ticks.length)
        const direction = Math.sign(distance)
        const reversed = input.direction !== direction
        const delta = reversed && Math.abs(distance) < 1 ? direction : distance
        input.position = Math.max(0, Math.min(results.length - 1, (reversed ? current : input.position) + delta))
        input.direction = direction
        const next = Math.round(input.position)
        root.current?.style.setProperty('--rail-fraction', String(input.position - next))
        input.timer = window.setTimeout(resetWheel, 140)
        if (next !== current) step(next)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.altKey && e.key === 'ArrowDown') {
          e.preventDefault()
          startSearch()
          return
        }
        if (
          e.key === 'Enter' &&
          results[current] &&
          (e.target === search.current || (e.target as HTMLElement).hasAttribute('data-tick'))
        ) {
          e.preventDefault()
          pick(results[current]!)
          return
        }
        const next =
          e.key === 'ArrowDown'
            ? current + 1
            : e.key === 'ArrowUp'
              ? current - 1
              : e.target === search.current
                ? null
                : e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? results.length - 1
                    : null
        if (next !== null) {
          e.preventDefault()
          e.stopPropagation()
          resetWheel()
          // Even when the pointer already highlights a target, keyboard focus may remain on another mark.
          if (!searching && next === current) {
            root.current?.querySelector<HTMLButtonElement>('[data-lit=true]')?.focus({ preventScroll: true })
            return
          }
          focusTick.current = !searching && next >= 0 && next < results.length
          step(next)
        }
      }}
    >
      <div
        className="rail-track"
        style={searching ? { top: `min(50%,max(0px,50% - ${searchTop}px) + ${searchCenter}px)` } : undefined}
      >
        <div role="group" aria-label={t('agent.rail')}>
          {ticks.map((i, k) => {
            const p = results[i]
            const { height, y, depth } = railSlot(k, ticks.length)
            if (!p) return <div key={'gap-' + k} style={{ height }} />
            return (
              <button
                type="button"
                key={p.id}
                style={{ height }}
                data-tick={p.index}
                data-lit={i === current}
                tabIndex={i === current ? 0 : -1}
                aria-current={p.index === active ? 'true' : undefined}
                aria-keyshortcuts="Alt+ArrowDown"
                aria-label={t('agent.tick', { index: p.index + 1, count: prompts.length, text: p.text })}
                onPointerMove={(e) => {
                  if (!searching && e.pointerType !== 'touch' && preview !== p.id) {
                    resetWheel()
                    if (anchor !== null) setAnchor(k)
                    setPreview(p.id)
                  }
                }}
                onFocus={(e) => {
                  if (!focusTick.current && e.currentTarget.matches(':focus-visible')) setPreview(p.id)
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
              >
                <span />
                <i
                  aria-hidden
                  style={{
                    transform: `translateY(calc(${y}px - var(--rail-fraction, 0) * ${height}px)) scaleX(${expanded ? depth : 1})`,
                    opacity: expanded ? depth ** 2 * 0.65 : i === current ? 0 : 0.18,
                  }}
                >
                  <span />
                </i>
              </button>
            )
          })}
        </div>
        {expanded && (
          <>
            {!searching && (
              <button
                type="button"
                className="rail-search"
                aria-label={t('agent.searchPrompts')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={startSearch}
              >
                <Search size={14} />
              </button>
            )}
            <span aria-hidden className="rail-before">
              {current}
            </span>
            <span aria-hidden className="rail-after">
              {Math.max(0, results.length - current - 1)}
            </span>
          </>
        )}
      </div>
      {expanded && (
        <RailPreview
          results={results}
          total={prompts.length}
          current={current}
          offset={offset}
          searchTop={searchTop}
          query={query}
          search={search}
          change={(q) => {
            resetWheel()
            setQuery(q)
            setPreview(null)
          }}
          step={(i) => {
            resetWheel()
            step(i)
          }}
          dismiss={() => {
            restore.current = opener
            focusTick.current = true
            close()
          }}
          pick={pick}
        />
      )}
    </div>
  )
}
