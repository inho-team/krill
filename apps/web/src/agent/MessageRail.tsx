import type { Navigation } from './VirtualRows.js'
import type { AgentItem } from '@pitter/protocol'
import { useLayoutEffect, useEffect, useRef, useMemo, useState, type RefObject } from 'react'
import { useI18n } from '../i18n/index.js'
import { SearchIcon, CloseIcon } from '../theme/icons.js'
import './message-rail.css'

type Prompt = { id: string; text: string; reply: string; index: number }
function promptsOf(items: AgentItem[]) {
  const prompts: Prompt[] = []
  for (const item of items) {
    if (item.kind === 'user')
      prompts.push({
        id: item.id,
        text: (item.text || item.files?.join(', ') || '').replace(/\s+/g, ' ').slice(0, 200),
        reply: '',
        index: prompts.length,
      })
    const latest = prompts.at(-1)
    if (latest && item.kind === 'assistant' && !latest.reply && item.text)
      latest.reply = item.text.slice(0, 320).replace(/\s+/g, ' ')
  }
  return prompts
}

/** 처음과 끝을 고정하고 현재 읽는 질문이 표본 사이에 있으면 가장 가까운 안쪽 눈금을 교체한다. */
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

// Orca의 원통형 눈금과 클릭 영역은 같은 호를 따른다.
function railSlot(i: number, count: number) {
  const angle = (slot: number) => ((slot * 2) / count - 1) * 1.06
  const edge = (slot: number) => count * 5.5 * (1 + Math.sin(angle(slot)) / Math.sin(1.06))
  const top = edge(i)
  const height = edge(i + 1) - top
  return { height, y: Math.round(top + height / 2) - 1, depth: Math.cos(angle(i + 0.5)) }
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
export function MessageRail({ navigation, items, scroller, log }: Props) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const prompts = useMemo(() => promptsOf(items), [items])
  const [capacity, setCapacity] = useState(0)
  const [active, setActive] = useState(0)
  const [preview, setPreview] = useState<string | null>(null)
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
  const searching = query !== null
  const needle = query?.trim().toLocaleLowerCase()
  const results = needle ? prompts.filter((p) => p.text.toLocaleLowerCase().includes(needle)) : prompts
  const previewIndex = preview === null ? -1 : results.findIndex((p) => p.id === preview)
  const current = previewIndex >= 0 ? previewIndex : searching ? 0 : Math.max(0, Math.min(results.length - 1, active))
  const expanded = searching || previewIndex >= 0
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
  }, [expanded, searching])
  useEffect(() => {
    if (searching) search.current?.focus()
  }, [searching])
  useLayoutEffect(() => {
    if (!focusTick.current) return
    root.current?.querySelector<HTMLButtonElement>('[data-lit=true]')?.focus({ preventScroll: true })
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
  const start = searching ? Math.max(0, Math.min(current - 6, results.length - 13)) : Math.max(0, current - 3)
  const end = searching ? start + 13 : Math.min(results.length, current + 4)
  // 선택한 질문의 중심을 눈금에 맞추고, 위아래 행 수가 다르면 그만큼 보정한다.
  const offset =
    !searching && slot >= 0
      ? railSlot(slot, ticks.length).y + 1 - ticks.length * 5.5 + (end - 1 - current - (current - start)) * 12
      : 0
  const step = (index: number) => {
    const p = results[Math.max(0, Math.min(results.length - 1, index))]
    if (!p) return
    if (!searching) setAnchor(Math.max(0, slot))
    setPreview(p.id)
  }
  const startSearch = () => {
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
          focusTick.current = !searching && next !== current && next >= 0 && next < results.length
          step(next)
        }
      }}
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
          <button
            type="button"
            className="rail-search"
            aria-label={searching ? t('pick.close') : t('agent.searchPrompts')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (searching ? close() : startSearch())}
          >
            {searching ? <CloseIcon size={14} /> : <SearchIcon size={14} />}
          </button>
          <div
            className="rail-preview"
            data-searching={searching}
            style={{
              translate: searching
                ? `0 min(0px, max(-50cqh, -${79 + Math.min(12, prompts.length - 1) * 14}px))`
                : `0 clamp(-50cqh, calc(-50% + ${offset}px), 50cqh - 100%)`,
            }}
            onMouseDown={(e) => {
              if (e.target !== search.current) e.preventDefault()
            }}
          >
            {searching && (
              <input
                ref={search}
                placeholder={t('agent.searchPrompts')}
                aria-label={t('agent.searchPrompts')}
                value={query}
                onChange={(e) => {
                  resetWheel()
                  setQuery(e.target.value)
                  setPreview(null)
                }}
              />
            )}
            {!results.length && <div role="status">{t('find.none')}</div>}
            {results.slice(start, end).map((p) => (
              <button type="button" key={p.id} data-current={p === results[current]} onClick={() => pick(p)}>
                <span>{p.text}</span>
                {p === results[current] && p.reply && <small>{p.reply}</small>}
              </button>
            ))}
          </div>
          <span aria-hidden className="rail-before">
            {current}
          </span>
          <span aria-hidden className="rail-after">
            {Math.max(0, results.length - current - 1)}
          </span>
        </>
      )}
    </div>
  )
}
