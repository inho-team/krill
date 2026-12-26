import type { BrowserPrompt, BrowserScreenInput } from '@pitter/protocol'
import { useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { UI_FONT } from '../theme/fonts.js'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'

type Answer = Extract<BrowserScreenInput, { type: 'answer' }>['value']

const INPUT: Record<string, MessageKey> = {
  date: 'space.pick.date',
  time: 'space.pick.time',
  month: 'space.pick.month',
  week: 'space.pick.week',
  'datetime-local': 'space.pick.datetime',
  color: 'space.pick.color',
}

/** Alerts, lists and dates the page asks for. Asks here, on the controlling screen, instead of in a dialog on the Mac. */
export function PromptSheet({
  prompt,
  host,
  onAnswer,
}: {
  prompt: BrowserPrompt
  /** The page that asked. Shown along with it so it does not look like Pitter is asking. */
  host: string
  onAnswer(value: Answer): void
}) {
  const { t } = useI18n()
  const [value, setValue] = useState(prompt.kind === 'input' ? prompt.value : '')
  const dialog = prompt.kind === 'dialog' ? prompt.dialog : undefined
  const label = prompt.kind === 'input' ? t(INPUT[prompt.input] ?? 'space.pick.value') : ''
  const title =
    prompt.kind === 'dialog'
      ? t('space.pick.says', { host })
      : prompt.kind === 'select'
        ? t('space.pick.option')
        : label
  const ok: Answer | undefined =
    prompt.kind === 'input' ? value : prompt.kind === 'dialog' && dialog !== 'prompt' ? true : undefined
  return createPortal(
    <div
      className="kr"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(0,0,0,.55)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        fontSize: 15,
        fontFamily: UI_FONT,
        color: 'var(--text)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          width: '100%',
          maxWidth: 480,
          maxHeight: '85%',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          borderRadius: '18px 18px 0 0',
          background: 'var(--menu)',
          borderTop: '1px solid var(--line3)',
          padding: '20px 16px calc(20px + env(safe-area-inset-bottom))',
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text3)', wordBreak: 'break-word' }}>{title}</div>
        {prompt.kind === 'dialog' && (
          <div style={{ overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.5 }}>
            {dialog === 'beforeunload' ? t('space.pick.leave') : prompt.message}
            {dialog === 'prompt' && <div style={{ color: 'var(--text4)' }}>{t('space.pick.noText')}</div>}
          </div>
        )}
        {prompt.kind === 'select' && (
          <div role="listbox" aria-label={title} style={{ overflowY: 'auto' }}>
            {prompt.options.map((o, i) => (
              <button
                key={i}
                role="option"
                aria-selected={!!o.selected}
                disabled={o.disabled}
                onClick={() => onAnswer([i])}
                style={{
                  width: '100%',
                  minHeight: 48,
                  padding: '8px 12px',
                  borderRadius: 10,
                  textAlign: 'left',
                  background: o.selected ? 'var(--active)' : 'transparent',
                  color: o.selected ? 'var(--accent)' : 'var(--text)',
                  opacity: o.disabled ? 0.45 : 1,
                }}
              >
                {o.label || '\u00a0'}
              </button>
            ))}
          </div>
        )}
        {prompt.kind === 'input' && (
          <input
            aria-label={label}
            type={prompt.input}
            value={value}
            min={prompt.min}
            max={prompt.max}
            onChange={(e) => setValue(e.target.value)}
            style={{
              height: 48,
              padding: '0 12px',
              boxSizing: 'border-box',
              width: '100%',
              borderRadius: 10,
              border: '1px solid var(--line2)',
              background: 'var(--surface)',
              color: 'var(--text)',
              // Below 16px, iOS zooms the page.
              fontSize: 16,
            }}
          />
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          {dialog !== 'alert' && (
            <button onClick={() => onAnswer(false)} style={{ ...wide, border: '1px solid var(--line2)' }}>
              {t('device.cancel')}
            </button>
          )}
          {ok !== undefined && (
            <button
              onClick={() => onAnswer(ok)}
              style={{ ...wide, background: 'var(--accent-fill)', color: 'var(--accent-on)', fontWeight: 600 }}
            >
              {t('space.pick.ok')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

const wide: CSSProperties = { flex: 1, height: 48, borderRadius: 10 }
