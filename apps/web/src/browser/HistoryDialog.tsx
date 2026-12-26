import type { BrowserVisit } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton } from './AddressBar.js'
import './browser.css'

const LIMIT = 300

/** Browsing history of my tabs. Grouped by date; searching shows matches in ranked order. */
export function HistoryDialog({
  api,
  onOpen,
  onClose,
}: {
  api: PitterClient['browser']
  onOpen(url: string): void
  onClose(): void
}) {
  const { t, lang } = useI18n()
  const [text, setText] = useState('')
  const [visits, setVisits] = useState<BrowserVisit[]>()
  const [failed, setFailed] = useState(false)
  const [asking, setAsking] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEscape(onClose)
  useEffect(() => input.current?.focus(), [])
  useEffect(() => {
    let off = false
    const timer = setTimeout(
      () =>
        void api.history(text, LIMIT).then(
          (v) => {
            if (off) return
            setVisits(v)
            setFailed(false)
          },
          () => !off && setFailed(true),
        ),
      text ? 120 : 0,
    )
    return () => {
      off = true
      clearTimeout(timer)
    }
  }, [api, text])

  const forget = (url?: string) =>
    void api.forget(url).then(
      () => setVisits((all) => (url ? all?.filter((v) => v.url !== url) : [])),
      () => setFailed(true),
    )
  const day = (at: number) => new Date(at).toLocaleDateString(lang, { dateStyle: 'full' })
  return (
    <div className="browser-history" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('browser.history')}>
        <div className="browser-strip" style={{ marginTop: 0 }}>
          <input
            ref={input}
            aria-label={t('browser.historySearch')}
            placeholder={t('browser.historySearch')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {!!visits?.length && !text && (
            <button
              type="button"
              className="text"
              onBlur={() => setAsking(false)}
              onClick={() => {
                if (asking) forget()
                setAsking(!asking)
              }}
            >
              {t(asking ? 'browser.historyClearSure' : 'browser.historyClear')}
            </button>
          )}
          <BarButton label={t('browser.historyClose')} disabled={false} onClick={onClose}>
            <CloseIcon size={14} />
          </BarButton>
        </div>
        {failed && (
          <p role="alert" style={{ margin: '10px 8px 0', fontSize: 12.5, color: 'var(--redtext)' }}>
            {t('browser.historyFailed')}
          </p>
        )}
        <ul>
          {visits?.length === 0 && (
            <li style={{ padding: '24px 8px', fontSize: 12.5, color: 'var(--muted)', textAlign: 'center' }}>
              {t(text ? 'browser.noMatch' : 'browser.historyEmpty')}
            </li>
          )}
          {visits?.map((v, i) => (
            <li key={v.url}>
              {!text && day(v.at) !== day(visits[i - 1]?.at ?? 0) && <h3>{day(v.at)}</h3>}
              <div className="browser-visit">
                <button type="button" title={v.url} onClick={() => onOpen(v.url)}>
                  <span className="browser-clip">{v.title || URL.parse(v.url)?.host}</span>
                  <span className="browser-clip dim">{v.url}</span>
                  <time style={{ flex: 'none', fontSize: 11.5, color: 'var(--muted)' }}>
                    {new Date(v.at).toLocaleTimeString(lang, { timeStyle: 'short' })}
                  </time>
                </button>
                <BarButton
                  label={t('browser.historyForget', { title: v.title || v.url })}
                  disabled={false}
                  onClick={() => forget(v.url)}
                >
                  <CloseIcon size={12} />
                </BarButton>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
