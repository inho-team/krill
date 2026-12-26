import { BROWSER_SEARCH_NAMES, type BrowserSearch } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, SearchIcon } from '../theme/icons.js'
import { SiteIcon } from './SiteIcon.js'

export type Suggestion = {
  url: string
  title: string
  icon?: string
  /** The row that searches this site for the typed words. */
  search?: BrowserSearch | undefined
  /** A row from history. Can be deleted right here. */
  visited?: boolean
}

/** The list below the address bar. The top row is where Enter goes now. Focus stays in the address field. */
export function SuggestList(p: {
  id: string
  api: PitterClient['browser']
  top: Suggestion | undefined
  rows: Suggestion[]
  picked: number
  onButton: boolean
  opened(url: string): boolean
  onGo(url: string): void
  onSwitch(url: string): void
  onForget(url: string): void
}) {
  const { t } = useI18n()
  const line = (v: Suggestion, i: number) => (
    <div
      key={`${i < 0} ${v.url}`}
      id={`${p.id}-${i}`}
      role="option"
      aria-selected={i === p.picked}
      title={v.search ? undefined : v.url}
      // If the address field loses focus during the press, the list disappears first.
      onMouseDown={(e) => {
        e.preventDefault()
        if (e.button === 0) p.onGo(v.url)
      }}
    >
      {v.search ? <SearchIcon size={14} /> : <SiteIcon api={p.api} url={v.icon} size={14} />}
      <span className="browser-clip">{v.title || URL.parse(v.url)?.host}</span>
      <span className="browser-clip dim">
        {v.search ? t('browser.searchWith', { name: BROWSER_SEARCH_NAMES[v.search] }) : v.url}
      </span>
      {p.opened(v.url) && (
        <button
          type="button"
          tabIndex={-1}
          data-on={p.onButton && i === p.picked}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            p.onSwitch(v.url)
          }}
        >
          {t('browser.switchTab')}
        </button>
      )}
      {v.visited && (
        <button
          type="button"
          tabIndex={-1}
          className="forget"
          aria-label={t('browser.historyForget', { title: v.title || v.url })}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            p.onForget(v.url)
          }}
        >
          <CloseIcon size={11} />
        </button>
      )}
    </div>
  )
  return (
    <div id={p.id} role="listbox" aria-label={t('browser.history')} data-over-page className="browser-suggest">
      {p.top && line(p.top, -1)}
      {p.rows.map(line)}
    </div>
  )
}
