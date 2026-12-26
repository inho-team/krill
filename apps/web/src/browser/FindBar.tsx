import type { BrowserFound } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from '../theme/icons.js'
import { BarButton } from './AddressBar.js'

const TYPING_MS = 200

/** Find in page. The page is drawn over the window and cannot be overlapped, so this is a row below the address bar. Takes focus again when focus changes. */
export function FindBar({
  api,
  pageId,
  url,
  focus,
  onClose,
}: {
  api: PitterClient['browser']
  pageId: string
  /** Searches again when the page changes. */
  url: string
  focus: number
  onClose(): void
}) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const [found, setFound] = useState<BrowserFound>()
  const input = useRef<HTMLInputElement>(null)
  /** Uses only the answer to the last request. */
  const turn = useRef(0)

  const find = (value: string, next?: { back: boolean }) => {
    const mine = ++turn.current
    void api.act(pageId, { do: 'find', text: value, ...(next ? { next: true, ...next } : {}) }).then(
      (r) => mine === turn.current && setFound({ active: r.active ?? 0, total: r.total ?? 0 }),
      () => mine === turn.current && setFound(undefined),
    )
  }
  const latest = useRef(find)
  useEffect(() => {
    latest.current = find
  })

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focus])
  useEffect(
    () => () => {
      turn.current = -1
      void api.act(pageId, { do: 'findEnd' }).catch(() => {})
    },
    [api, pageId],
  )
  useEffect(() => {
    if (!text) return
    const timer = setTimeout(() => latest.current(text), TYPING_MS)
    return () => clearTimeout(timer)
  }, [text, url])

  const step = (back: boolean) => text && find(text, found ? { back } : undefined)
  return (
    <div
      role="search"
      className="browser-strip"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.stopPropagation()
        onClose()
      }}
    >
      <input
        ref={input}
        aria-label={t('browser.find')}
        placeholder={t('browser.find')}
        spellCheck={false}
        value={text}
        maxLength={1000}
        onChange={(e) => {
          setText(e.target.value)
          setFound(undefined)
          if (e.target.value) return
          turn.current++
          void api.act(pageId, { do: 'findEnd' }).catch(() => {})
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) step(e.shiftKey)
        }}
      />
      <span role="status" style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}>
        {text && found ? (found.total ? `${found.active} / ${found.total}` : t('browser.noMatch')) : ''}
      </span>
      <BarButton label={t('browser.findPrevious')} disabled={!found?.total} onClick={() => step(true)}>
        <ArrowUpIcon size={14} />
      </BarButton>
      <BarButton label={t('browser.findNext')} disabled={!found?.total} onClick={() => step(false)}>
        <ArrowDownIcon size={14} />
      </BarButton>
      <BarButton label={t('browser.findClose')} disabled={false} onClick={onClose}>
        <CloseIcon size={14} />
      </BarButton>
    </div>
  )
}
