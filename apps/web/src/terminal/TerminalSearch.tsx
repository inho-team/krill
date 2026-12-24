import { SearchAddon, type ISearchResultChangeEvent } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, CloseIcon } from '../theme/icons.js'
import { buildTerminalSearchOptions, safeFind } from './terminal-search.js'
import './terminal-search.css'

type Props = { termRef: RefObject<Terminal | null>; initial: string; close(): void }

export function TerminalSearch({ termRef, initial, close }: Props) {
  const { t } = useI18n()
  const addon = useRef<SearchAddon | null>(null)
  const box = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(initial)
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCase] = useState(false)
  const [results, setResults] = useState<ISearchResultChangeEvent>()
  let invalid = false
  if (regex) {
    try {
      new RegExp(query, 'g')
    } catch {
      invalid = true
    }
  }
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    const search = new SearchAddon()
    term.loadAddon(search)
    addon.current = search
    const sub = search.onDidChangeResults(setResults)
    box.current?.focus()
    box.current?.select()
    return () => {
      sub.dispose()
      search.clearDecorations()
      search.dispose()
      addon.current = null
    }
  }, [termRef])
  useEffect(() => {
    const search = addon.current
    if (!search) return
    search.clearDecorations()
    safeFind(
      (q, o) => search.findNext(q, o),
      invalid ? '' : query,
      buildTerminalSearchOptions({ caseSensitive, regex, incremental: true }),
    )
  }, [query, caseSensitive, regex, invalid])
  const move = (previous: boolean) => {
    const search = addon.current
    if (!search || !query || invalid) return
    safeFind(
      (q, o) => (previous ? search.findPrevious(q, o) : search.findNext(q, o)),
      query,
      buildTerminalSearchOptions({ caseSensitive, regex }),
    )
  }
  const none = !query || invalid || !results?.resultCount
  const status = invalid
    ? t('find.badPattern')
    : !query
      ? ''
      : !results?.resultCount
        ? t('find.none')
        : results.resultIndex < 0
          ? String(results.resultCount)
          : `${results.resultIndex + 1} / ${results.resultCount}`
  return (
    <div
      data-terminal-search
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
        if (e.key === 'Enter' && e.target === box.current) {
          e.preventDefault()
          move(e.shiftKey)
        }
      }}
    >
      <div>
        <div>
          <input
            ref={box}
            aria-label={t('term.find')}
            placeholder={t('find.title')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            aria-label={t('find.caseSensitive')}
            title={t('find.caseSensitive')}
            aria-pressed={caseSensitive}
            onClick={() => setCase(!caseSensitive)}
          >
            Aa
          </button>
          <button
            aria-label={t('find.regex')}
            title={t('find.regex')}
            aria-pressed={regex}
            onClick={() => setRegex(!regex)}
          >
            .*
          </button>
        </div>
        <div>
          <span role="status" title={status} style={{ color: invalid ? 'var(--redtext)' : 'var(--muted)' }}>
            {status}
          </span>
          <button aria-label={t('term.prev')} title={t('term.prev')} disabled={none} onClick={() => move(true)}>
            <ChevronDown size={14} style={{ transform: 'rotate(180deg)' }} />
          </button>
          <button aria-label={t('term.next')} title={t('term.next')} disabled={none} onClick={() => move(false)}>
            <ChevronDown size={14} />
          </button>
          <button aria-label={t('pick.close')} title={t('pick.close')} onClick={close}>
            <CloseIcon size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}
