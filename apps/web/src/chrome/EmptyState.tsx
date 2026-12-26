import { useI18n } from '../i18n/index.js'

/** Empty state with 0 devices (not in the mockup; uses the mockup's tokens). */
export function NoHosts({ onConnectLocal, onAdd }: { onConnectLocal(): void; onAdd(): void }) {
  const { t } = useI18n()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '16px 8px', color: 'var(--muted)' }}>
      <span style={{ fontWeight: 600, color: 'var(--text3)' }}>{t('empty.noHosts')}</span>
      <span style={{ fontSize: 12, lineHeight: 1.5 }}>{t('empty.noHostsBody')}</span>
      <button
        onClick={onConnectLocal}
        style={{
          height: 30,
          borderRadius: 8,
          background: 'var(--accent-fill)',
          color: 'var(--accent-on)',
          fontWeight: 600,
        }}
      >
        {t('empty.connectThisMac')}
      </button>
      <button
        onClick={onAdd}
        style={{ height: 30, borderRadius: 8, border: '1px dashed var(--line2)', color: 'var(--text)' }}
      >
        + {t('empty.addDevice')}
      </button>
    </div>
  )
}
