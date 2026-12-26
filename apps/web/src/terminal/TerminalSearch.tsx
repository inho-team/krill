import { SearchAddon, type ISearchResultChangeEvent } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import { CaseSensitive, ChevronDown, ChevronUp, Regex, X } from 'lucide-react'
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react'
import { useI18n } from '../i18n/index.js'
import { buildTerminalSearchOptions, safeFind, terminalSearchError } from './terminal-search.js'
import './terminal-search.css'

export type SearchState = { query: string; regex: boolean; caseSensitive: boolean; wholeWord?: boolean }
export type SearchHandle = { move(previous: boolean): boolean }
type Props = {
  termRef: RefObject<Terminal | null>
  ref: Ref<SearchHandle>
  state: SearchState
  update(state: SearchState): void
  close(): void
}

export function TerminalSearch({ termRef, ref, state, update, close }: Props) {
  const { t } = useI18n()
  const { query, regex, caseSensitive, wholeWord = false } = state
  const addon = useRef<SearchAddon | null>(null)
  const box = useRef<HTMLInputElement>(null)
  const [results, setResults] = useState<ISearchResultChangeEvent>()
  const statusId = useId()
  const error = terminalSearchError(query, regex)
  const request = error ? '' : query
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
      if (term.element?.isConnected) {
        search.clearDecorations()
        // Even after clearing the highlights, the current match stays in xterm's selection.
        search.findNext('')
      }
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
      request,
      buildTerminalSearchOptions({ caseSensitive, wholeWord, regex, incremental: true }),
    )
  }, [request, caseSensitive, regex, wholeWord])
  const move = (previous: boolean) => {
    const search = addon.current
    if (!search || !request) return false
    safeFind(
      (q, o) => (previous ? search.findPrevious(q, o) : search.findNext(q, o)),
      request,
      buildTerminalSearchOptions({ caseSensitive, wholeWord, regex }),
    )
    return true
  }
  useImperativeHandle(ref, () => ({ move }))
  const none = !request || !results?.resultCount
  const status = error
    ? t(error)
    : !query
      ? ''
      : !results?.resultCount
        ? t('term.noResults')
        : results.resultIndex < 0
          ? `${results.resultCount}+`
          : `${results.resultIndex + 1}/${results.resultCount}`
  return (
    <div
      data-terminal-search
      role="search"
      aria-label={t('term.find')}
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
        <div className="terminal-find-grid">
          <div>
            <input
              ref={box}
              aria-label={t('term.find')}
              placeholder={t('term.searchHint')}
              aria-invalid={!!error}
              aria-describedby={statusId}
              value={query}
              onChange={(e) => update({ ...state, query: e.target.value })}
            />
            <button
              type="button"
              aria-label={t('term.matchCase')}
              title={t('term.matchCase')}
              aria-pressed={caseSensitive}
              onClick={() => update({ ...state, caseSensitive: !caseSensitive })}
            >
              <CaseSensitive size={14} />
            </button>
            <button
              type="button"
              aria-label={t('settings.terminalWholeWord')}
              title={t('settings.terminalWholeWord')}
              aria-pressed={wholeWord}
              onClick={() => update({ ...state, wholeWord: !wholeWord })}
            >
              ab
            </button>
            <button
              type="button"
              aria-label={t('term.regex')}
              title={t('term.regex')}
              aria-pressed={regex}
              onClick={() => update({ ...state, regex: !regex })}
            >
              <Regex size={14} />
            </button>
          </div>
          <div>
            <span role="status" id={statusId} data-error={error || undefined}>
              {status}
            </span>
            <button
              type="button"
              aria-label={t('term.prev')}
              title={t('term.prev')}
              disabled={none}
              onClick={() => move(true)}
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              aria-label={t('term.next')}
              title={t('term.next')}
              disabled={none}
              onClick={() => move(false)}
            >
              <ChevronDown size={14} />
            </button>
            <i aria-hidden="true" />
            <button type="button" aria-label={t('pick.close')} title={t('pick.close')} onClick={close}>
              <X size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
