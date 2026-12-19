import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { AgentIcon, GlobeIcon, PlugIcon, TerminalIcon } from '../theme/icons.js'

/** + 새 탭 메뉴(4.5절). B1a에서는 Terminal만 동작한다. */
export function NewTabMenu({ onTerminal }: { onTerminal(): void }) {
  const { t } = useI18n()
  const later = t('next.title')
  return (
    <div
      role="menu"
      style={{
        position: 'absolute',
        top: 38,
        left: 6,
        zIndex: 20,
        width: 280,
        padding: 6,
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: '0 12px 32px rgba(0,0,0,.5)',
      }}
    >
      <div className="lbl" style={{ padding: '8px 10px 4px' }}>
        {t('menu.openNew')}
      </div>
      <Item icon={<TerminalIcon size={16} />} label={t('menu.terminal')} hint="⌃`" onClick={onTerminal} />
      <Item icon={<GlobeIcon size={16} />} label={t('menu.browser')} hint="⌘⇧B" title={later} />
      <Sep />
      <Item icon={<AgentIcon size={16} />} label={t('menu.startAgent')} title={later} />
      <Sep />
      <Item icon={<PlugIcon size={16} />} label={t('menu.attach')} title={later} />
    </div>
  )
}

function Sep() {
  return <div role="separator" style={{ height: 1, background: 'var(--line2)', margin: '6px 4px' }} />
}

function Item(p: { icon: ReactNode; label: string; hint?: string; title?: string; onClick?: () => void }) {
  const off = !p.onClick
  return (
    <button
      role="menuitem"
      className="row"
      disabled={off}
      title={p.title}
      onClick={p.onClick}
      style={{
        width: '100%',
        height: 34,
        padding: '0 10px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: 13,
        color: 'var(--text)',
        opacity: off ? 0.45 : 1,
        cursor: off ? 'default' : 'pointer',
      }}
    >
      <span style={{ width: 18, display: 'flex', justifyContent: 'center', color: 'var(--text4)' }}>{p.icon}</span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: 'left',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {p.label}
      </span>
      {p.hint && (
        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {p.hint}
        </span>
      )}
    </button>
  )
}
