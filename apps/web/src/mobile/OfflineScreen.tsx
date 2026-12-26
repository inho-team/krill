import { useI18n } from '../i18n/index.js'
import { BrandMark } from '../theme/BrandMark.js'
import { UI_FONT } from '../theme/fonts.js'

/** When the app shell is up but the Pitter server cannot be reached (offline, Mac asleep, Pitter off). */
export function OfflineScreen({ retry }: { retry(): void }) {
  const { t } = useI18n()
  return (
    <div
      className="kr"
      data-offline
      style={{
        minHeight: '100dvh',
        boxSizing: 'border-box',
        padding: 'calc(48px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom))',
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        background: 'var(--bg)',
        color: 'var(--text)',
        fontFamily: UI_FONT,
        fontSize: 14,
      }}
    >
      <BrandMark height={40} />
      <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{t('offline.title')}</h1>
      <p style={{ margin: 0, color: 'var(--text4)', lineHeight: 1.5 }}>{t('offline.body')}</p>
      <button
        type="button"
        onClick={retry}
        style={{
          height: 48,
          borderRadius: 10,
          background: 'var(--accent-fill)',
          color: 'var(--accent-on)',
          fontSize: 15,
          fontWeight: 600,
        }}
      >
        {t('offline.retry')}
      </button>
    </div>
  )
}
