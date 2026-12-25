import type { BrowserPage } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'

/** 폰에 빌려준 탭의 자리. 페이지는 폰에서만 보이고, 여기서는 돌려받을 수 있다. */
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
