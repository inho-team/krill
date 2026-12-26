import type { MailAccount, MailRow } from '@pitter/protocol'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useI18n } from '../i18n/index.js'
import { shortTime } from './reason.js'

/** Same as the height of .mail-row. Every row is this high, so the rows out of sight need not be drawn. */
export const ROW_HEIGHT = 66
const EXTRA = 6

type Props = {
  rows: MailRow[]
  accounts: MailAccount[]
  picked: string | undefined
  label: string
  onPick(id: string): void
  onEnd(): void
}

/** The list of messages. Arrows move, Enter opens. Only the rows in sight are in the page. */
export function MailList({ rows, accounts, picked, label, onPick, onEnd }: Props) {
  const { t, lang } = useI18n()
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(800)
  const [current, setCurrent] = useState<string>()
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const seen = new ResizeObserver(([e]) => e && e.contentRect.height > 0 && setHeight(e.contentRect.height))
    seen.observe(root.current!)
    return () => seen.disconnect()
  }, [])
  const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - EXTRA)
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW_HEIGHT) + EXTRA)
  const near = last >= rows.length - EXTRA
  useEffect(() => {
    if (near) onEnd()
  })
  const at = rows.findIndex((r) => r.id === (current ?? picked))
  const move = (to: number) => {
    const next = Math.min(rows.length - 1, Math.max(0, to))
    const row = rows[next]
    const box = root.current
    if (!row || !box) return
    setCurrent(row.id)
    const y = next * ROW_HEIGHT
    const seen = box.clientHeight || height
    if (y < box.scrollTop) box.scrollTop = y
    else if (y + ROW_HEIGHT > box.scrollTop + seen) box.scrollTop = y + ROW_HEIGHT - seen
    setTop(box.scrollTop)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? 0 : at - 1, Home: 0, End: rows.length - 1 }[e.key]
    if (to !== undefined) move(to)
    else if (e.key === 'Enter' && rows[at]) onPick(rows[at].id)
    else return
    e.preventDefault()
  }
  const drawn = rows.slice(first, last)
  return (
    <div
      ref={root}
      className="mail-rows"
      role="listbox"
      aria-label={label}
      tabIndex={0}
      {...(at >= first && at < last ? { 'aria-activedescendant': `${id}-${at}` } : {})}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onKeyDown={onKeyDown}
    >
      <div role="presentation" style={{ height: rows.length * ROW_HEIGHT, position: 'relative' }}>
        {drawn.map((r, i) => {
          const account = accounts.find((a) => a.id === r.accountId)
          const n = first + i
          return (
            <div
              key={r.id}
              id={`${id}-${n}`}
              role="option"
              aria-selected={r.id === picked}
              aria-setsize={rows.length}
              aria-posinset={n + 1}
              className="mail-row"
              data-unread={r.unread || undefined}
              data-current={n === at || undefined}
              style={{ top: n * ROW_HEIGHT }}
              onClick={() => {
                setCurrent(r.id)
                onPick(r.id)
              }}
            >
              <span className="mail-line">
                {r.unread && <span className="mail-unread" role="img" aria-label={t('mail.unread')} />}
                <span className="mail-from">{r.from.name || r.from.address || t('mail.noSender')}</span>
                <time dateTime={new Date(r.at).toISOString()}>{shortTime(lang, r.at)}</time>
              </span>
              <span className="mail-line">
                <span className="mail-subject">{r.subject || t('mail.noSubject')}</span>
                {r.attachments && <span className="mail-tag">{t('mail.attached')}</span>}
                {account && (
                  <span className="mail-tag">
                    <span className="mail-swatch" style={{ background: account.color }} />
                    <span className="mail-tag-text">{account.label}</span>
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
