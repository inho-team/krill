import type { Navigation } from './VirtualRows.js'
import type { AgentItem } from '@pitter/protocol'
import { useEffect, useRef, useMemo, useState, type RefObject } from 'react'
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
  const search = useRef<HTMLInputElement>(null)
  const wheel = useRef(0)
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
    wheel.current = 0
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
        close()
        if (searching) root.current?.querySelector<HTMLButtonElement>('[aria-current]')?.focus({ preventScroll: true })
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
  if (!capacity || !prompts.length) return null
  const pick = (p: Prompt) => {
    const el = scroller.current
    const row = rows.current.get(p.id)
    if (navigation.current) navigation.current.jump(p.id)
    else if (el && row) el.scrollTo({ top: row.offsetTop })
    close()
  }
  const step = (index: number) => {
    const p = results[Math.max(0, Math.min(results.length - 1, index))]
    if (p) setPreview(p.id)
  }
  const ticks = railIndices(results.length, capacity, current)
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
        if (e.ctrlKey) return
        wheel.current += e.deltaY
        if (Math.abs(wheel.current) >= 22) {
          step(current + Math.sign(wheel.current))
          wheel.current = 0
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.altKey && e.key === 'ArrowDown') {
          e.preventDefault()
          setQuery('')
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
          step(next)
        }
      }}
    >
      <div role="group" aria-label={t('agent.rail')}>
        {ticks.map((i) => {
          const p = results[i]!
          return (
            <button
              type="button"
              key={p.id}
              data-tick={p.index}
              data-lit={i === current}
              tabIndex={i === current ? 0 : -1}
              aria-current={p.index === active ? 'true' : undefined}
              aria-keyshortcuts="Alt+ArrowDown"
              aria-label={t('agent.tick', { index: p.index + 1, count: prompts.length, text: p.text })}
              onPointerMove={(e) => {
                if (!searching && e.pointerType !== 'touch') setPreview(p.id)
              }}
              onFocus={(e) => {
                if (e.currentTarget.matches(':focus-visible')) setPreview(p.id)
              }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(p)}
            >
              <span />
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
            onClick={() => (searching ? close() : setQuery(''))}
          >
            {searching ? <CloseIcon size={14} /> : <SearchIcon size={14} />}
          </button>
          <div
            className="rail-preview"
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
                  setQuery(e.target.value)
                  setPreview(null)
                }}
              />
            )}
            {!results.length && <div role="status">{t('find.none')}</div>}
            {results.slice(Math.max(0, current - 2), current + 3).map((p) => (
              <button type="button" key={p.id} data-current={p === results[current]} onClick={() => pick(p)}>
                <span>{p.text}</span>
                {p === results[current] && p.reply && <small>{p.reply}</small>}
              </button>
            ))}
          </div>
          <span className="rail-count">
            {results.length ? current + 1 : 0}/{results.length}
          </span>
        </>
      )}
    </div>
  )
}
