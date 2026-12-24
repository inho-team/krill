import { SearchAddon } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState, useCallback } from 'react'
import { useI18n } from '../i18n/index.js'

export function TerminalSearch({ terminal, close }: { terminal: Terminal; close(): void }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [caseSensitive, setCase] = useState(false)
  const [wholeWord, setWord] = useState(false)
  const [result, setResult] = useState({ resultIndex: -1, resultCount: 0 })
  const addon = useRef<SearchAddon>(undefined)
  useEffect(() => {
    const search = new SearchAddon()
    terminal.loadAddon(search)
    addon.current = search
    const listener = search.onDidChangeResults(setResult)
    return () => {
      listener.dispose()
      search.clearDecorations()
      search.dispose()
      addon.current = undefined
    }
  }, [terminal])
  const find = useCallback(
    (back: boolean, incremental = false) => {
      const search = addon.current
      if (!search || !query) return
      const options = {
        caseSensitive,
        wholeWord,
        incremental,
        decorations: {
          matchBackground: '#7a5627',
          matchOverviewRuler: '#f3b755',
          activeMatchBackground: '#2363aa',
          activeMatchColorOverviewRuler: '#509bff',
        },
      }
      if (back) search.findPrevious(query, options)
      else search.findNext(query, options)
    },
    [query, wholeWord, caseSensitive],
  )
  useEffect(() => {
    if (query) find(false, true)
    else {
      addon.current?.clearDecorations()
      terminal.clearSelection()
    }
  }, [query, find, terminal])
  return (
    <div
      role="search"
      className="terminal-search"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      <input
        autoFocus
        data-terminal-search=""
        type="text"
        maxLength={512}
        aria-label={t('settings.terminalFind')}
        placeholder={t('settings.terminalFind')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            find(e.shiftKey)
          }
        }}
      />
      <output>{query ? result.resultIndex + 1 + ' / ' + result.resultCount : ''}</output>
      <button
        aria-pressed={caseSensitive}
        title={t('settings.terminalMatchCase')}
        aria-label={t('settings.terminalMatchCase')}
        onClick={() => setCase(!caseSensitive)}
      >
        Aa
      </button>
      <button
        aria-pressed={wholeWord}
        title={t('settings.terminalWholeWord')}
        aria-label={t('settings.terminalWholeWord')}
        onClick={() => setWord(!wholeWord)}
      >
        <u>ab</u>
      </button>
      <button aria-label={t('settings.terminalPreviousMatch')} disabled={!query} onClick={() => find(true)}>
        ↑
      </button>
      <button aria-label={t('settings.terminalNextMatch')} disabled={!query} onClick={() => find(false)}>
        ↓
      </button>
      <button aria-label={t('settings.terminalCloseSearch')} onClick={close}>
        ×
      </button>
    </div>
  )
}
