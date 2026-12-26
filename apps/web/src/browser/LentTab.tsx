import type { BrowserPage } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'

/** The place of a tab lent to a phone. The page is shown only on the phone; it can be taken back here. */
export function LentTab({ page, reclaim }: { page: BrowserPage; reclaim(): Promise<void> }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  return (
    <section
      aria-label={page.title || page.url}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: 12,
        color: 'var(--muted)',
        textAlign: 'center',
      }}
    >
      <strong style={{ fontSize: 14, color: 'var(--text)' }}>{t('browser.lent')}</strong>
      <span style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{page.title || page.url}</span>
      <span style={{ fontSize: 12 }}>{t('browser.lentHint')}</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void reclaim().finally(() => setBusy(false))
        }}
        style={{
          height: 32,
          padding: '0 14px',
          marginTop: 4,
          borderRadius: 8,
          border: '1px solid var(--line2)',
          color: 'var(--text)',
          opacity: busy ? 0.45 : 1,
        }}
      >
        {t('browser.reclaim')}
      </button>
    </section>
  )
}
