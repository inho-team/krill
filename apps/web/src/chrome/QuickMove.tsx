import { Fragment, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { input } from '../team/DialogFrame.js'
import { useEscape } from '../theme/useEscape.js'
import { findMoves, type MoveItem } from './quick-move.js'
import './quick-move.css'

export type { MoveItem } from './quick-move.js'

/** Quick move (⌘K). Searches only what the screen already has, without new requests. */
export function QuickMove({ items, onClose }: { items: MoveItem[]; onClose(): void }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  useEscape(onClose)
  // Closing returns focus to where it was (terminal, composer). If the choice moved the focus, leaves it.
  const [back] = useState(() => document.activeElement)
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus()
      })
    },
    [back],
  )

  const found = findMoves(items, query)
  const index = Math.min(picked, Math.max(found.length - 1, 0))
  const searching = query.trim() !== ''
  const move = (by: number) => {
    if (!found.length) return
    const i = (index + by + found.length) % found.length
    setPicked(i)
    list.current?.querySelector(`#move-${i}`)?.scrollIntoView({ block: 'nearest' })
  }
  const go = (x: MoveItem | undefined) => {
    if (!x) return
    onClose()
    x.run()
  }
  return (
    <div role="presentation" className="move-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('move.title')} className="move-box">
        <div className="move-field">
          <input
            autoFocus
            role="combobox"
            aria-label={t('move.title')}
            aria-expanded={found.length > 0}
            aria-controls="move-list"
            {...(found.length ? { 'aria-activedescendant': `move-${index}` } : {})}
            placeholder={t('move.placeholder')}
            value={query}
            maxLength={200}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value)
              setPicked(0)
              if (list.current) list.current.scrollTop = 0
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown') move(1)
              else if (e.key === 'ArrowUp') move(-1)
              else if (e.key === 'Enter') go(found[index])
              else return
              e.preventDefault()
            }}
            style={input}
          />
        </div>
        {found.length === 0 && (
          <div role="status" className="move-none">
            {t('move.none')}
          </div>
        )}
        <div ref={list} id="move-list" role="listbox" aria-label={t('move.title')} className="move-list">
          {found.map((x, i) => (
            <Fragment key={x.id}>
              {!searching && found[i - 1]?.group !== x.group && (
                <div role="presentation" className="move-group">
                  {t(`move.${x.group}`)}
                </div>
              )}
              <div
                id={`move-${i}`}
                role="option"
                aria-selected={i === index}
                className="move-item"
                onMouseMove={() => i !== index && setPicked(i)}
                onClick={() => go(x)}
              >
                <span className="move-title">{x.title}</span>
                <span className="move-detail">{x.detail}</span>
                {searching && <span className="move-kind">{t(`move.${x.group}`)}</span>}
              </div>
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  )
}
