import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type RefObject } from 'react'
import { useNow } from '../settings/useNow.js'
import { useI18n } from '../i18n/index.js'

export type Prompt = { id: string; text: string; reply: string; index: number; folded: string; at?: number }

// Marks emoji, combining characters and letters whose length changes when lowercased, one original character at a time.
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null
export function railLabel(text: string, needle: string, selected: boolean) {
  const folded = text.toLocaleLowerCase()
  const at = folded.indexOf(needle)
  if (!needle || at < 0) return { before: text, hit: '', after: '' }
  let start = at,
    end = at + needle.length
  if (folded.length !== text.length) {
    let offset = 0,
      index = 0
    for (const c of text) {
      offset += c.toLocaleLowerCase().length
      if (offset <= at) start = index + c.length
      index += c.length
      if (offset >= at + needle.length) {
        end = index
        break
      }
    }
  }
  const segments = segmenter?.segment(text)
  start = segments?.containing(start)?.index ?? start
  const last = segments?.containing(end - 1)
  if (last) end = last.index + last.segment.length
  const limit = selected ? 42 : 24
  let before = text.slice(0, start)
  if (start > limit) {
    const space = before.indexOf(' ', start - limit)
    before = '…' + (space < 0 ? '' : before.slice(space + 1))
  }
  return { before, hit: text.slice(start, end), after: text.slice(end) }
}

export function promptAge(at: number, now: number, lang: string) {
  const minutes = Math.max(0, Math.floor((now - at) / 60000))
  const parts = (
    [
      [Math.floor(minutes / 1440), 'day'],
      [Math.floor(minutes / 60) % 24, 'hour'],
      [minutes % 60, 'minute'],
    ] as const
  ).filter(([n]) => n)
  const [a, b] = parts
  if (!a) return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(0, 'second')
  const relative = new Intl.RelativeTimeFormat(lang, { style: 'narrow' })
  if (lang === 'en' && b) {
    const first = new Intl.NumberFormat(lang, { style: 'unit', unit: a[1], unitDisplay: 'narrow' }).format(a[0])
    return first + ' ' + relative.format(-b[0], b[1])
  }
  return relative.format(-a[0], a[1])
}

type Props = {
  results: Prompt[]
  total: number
  current: number
  query: string | null
  searchTop: number
  offset: number
  search: RefObject<HTMLInputElement | null>
  change: (q: string) => void
  step: (i: number) => void
  dismiss: () => void
  pick: (p: Prompt) => void
}

export function RailPreview({
  searchTop,
  results,
  total,
  current,
  query,
  offset,
  search,
  change,
  step,
  dismiss,
  pick,
}: Props) {
  const { t, lang } = useI18n()
  const id = useId()
  const now = useNow(30000)
  const filtering = query !== null
  const needle = query?.trim().toLocaleLowerCase() ?? ''
  const start = filtering ? Math.max(0, Math.min(current - 6, results.length - 13)) : Math.max(0, current - 3)
  const end = Math.min(results.length, filtering ? start + 13 : current + 4)
  const active = results[current]
  const panel = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLSpanElement>(null)
  // Drops the fraction from the expanded row's real height so the search results around it do not shift by half pixels.
  useLayoutEffect(() => {
    const el = line.current
    if (!el) {
      panel.current?.style.removeProperty('--rail-focus')
      return
    }
    if (typeof ResizeObserver === 'undefined') return
    const measure = () => {
      panel.current?.style.setProperty('--rail-focus', Math.floor(el.getBoundingClientRect().height) + 'px')
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(el)
    return () => resize.disconnect()
  }, [active?.id])
  const row = (p: Prompt, i: number) => {
    const selected = i === current
    const label = railLabel(p.text, needle, selected)
    return (
      <button
        type="button"
        key={p.id}
        tabIndex={-1}
        data-current={selected}
        {...(filtering
          ? {
              role: 'option',
              id: id + '-' + i,
              'aria-selected': selected,
              'aria-posinset': i + 1,
              'aria-setsize': results.length,
            }
          : {})}
        title={selected && p.at !== undefined ? promptAge(p.at, now, lang) : undefined}
        onClick={() => pick(p)}
      >
        <span className="rail-line" ref={selected ? line : undefined}>
          <span className="rail-label">
            {label.before}
            {label.hit && <mark>{label.hit}</mark>}
            {label.after}
          </span>
          {selected && (p.reply || filtering) && (
            <span className="rail-detail">
              <span>{p.reply}</span>
              {filtering && (
                <small dir="ltr">
                  {p.index + 1}/{total}
                </small>
              )}
            </span>
          )}
        </span>
      </button>
    )
  }
  const above = results.slice(start, current)
  const below = results.slice(current + 1, end)
  const top = offset - above.length * 24 - 8
  const other = (above.length + below.length) * 24 + 16
  return (
    <div
      ref={panel}
      className="rail-preview"
      data-searching={filtering}
      role={filtering ? 'dialog' : undefined}
      aria-label={filtering ? t('agent.rail') : undefined}
      style={{
        top: filtering
          ? `max(0px,50% - ${searchTop}px)`
          : `clamp(0px,50% + ${top}px - var(--rail-focus)/2,max(0px,100% - ${other}px - var(--rail-focus)))`,
      }}
      onMouseDown={(e) => {
        if (e.target !== search.current) e.preventDefault()
      }}
    >
      {filtering && (
        <div className="rail-filter">
          <Search size={14} />
          <input
            ref={search}
            autoComplete="off"
            placeholder={t('agent.filterPrompts')}
            aria-label={t('agent.filterPrompts')}
            role="combobox"
            aria-controls={id}
            aria-expanded
            aria-autocomplete="list"
            aria-activedescendant={active ? id + '-' + current : undefined}
            value={query}
            onChange={(e) => change(e.target.value)}
          />
          {needle && (
            <span role="status">
              <span aria-hidden>{results.length}</span>
              <span className="sr-only">{t('agent.promptCount', { n: results.length, total })}</span>
            </span>
          )}
          <button
            type="button"
            tabIndex={-1}
            title={t('term.prev')}
            aria-label={t('term.prev')}
            disabled={current <= 0}
            onClick={() => step(current - 1)}
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            title={t('term.next')}
            aria-label={t('term.next')}
            disabled={current >= results.length - 1}
            onClick={() => step(current + 1)}
          >
            <ChevronDown size={14} />
          </button>
          <button type="button" tabIndex={-1} title={t('pick.close')} aria-label={t('pick.close')} onClick={dismiss}>
            <X size={14} />
          </button>
        </div>
      )}
      <div
        className="rail-list"
        id={id}
        role={filtering ? 'listbox' : undefined}
        aria-label={filtering ? t('agent.rail') : undefined}
      >
        {!active ? (
          <div className="rail-empty">{t('agent.noPrompts')}</div>
        ) : (
          <>
            <div className="rail-above" data-fade={start > 0}>
              {above.map((p, i) => row(p, start + i))}
            </div>
            {row(active, current)}
            <div className="rail-below" data-fade={end < results.length}>
              {below.map((p, i) => row(p, current + 1 + i))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
