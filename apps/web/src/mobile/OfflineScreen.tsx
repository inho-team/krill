import { useI18n } from '../i18n/index.js'
import { UI_FONT } from '../theme/fonts.js'

/** 앱 껍데기는 떴지만 Pitter 서버에 닿지 못할 때(오프라인, 맥 잠듦, Pitter 꺼짐). */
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
      <img src="/pitter-mark.svg" alt="Pitter logo" style={{ width: 36, height: 21, objectFit: 'contain' }} />
      <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{t('offline.title')}</h1>
      <p style={{ margin: 0, color: 'var(--text4)', lineHeight: 1.5 }}>{t('offline.body')}</p>
      <button
        type="button"
        onClick={retry}
        style={{
          height: 48,
          borderRadius: 10,
          background: 'var(--accent)',
          color: '#1b1c1f',
          fontSize: 15,
          fontWeight: 600,
        }}
      >
        {t('offline.retry')}
      </button>
    </div>
  )
}
