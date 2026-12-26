import { CreateRows } from '../settings/MenuEditor.js'
import type { AgentSummary } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { engineOf, EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { menuAgents } from '../terminal/NewTabMenu.js'
import { GlobeIcon, MonitorIcon, PhoneIcon, TerminalIcon } from '../theme/icons.js'

type Props = {
  available: string[]
  running: AgentSummary[]
  onTerminal(): void
  onStartAgent(agent: string): void
  onAttach(s: AgentSummary): void
  /** If present, shows the new simulator item. */
  chooseSimulator?: (() => void) | undefined
  onSimulator?(): void
  /** Devices whose screens can be viewed. One row per device. */
  screens?: { hostId: string; name: string }[]
  onScreen?(hostId: string): void
  onClose(): void
}

/** The mobile + new tab sheet (section 5.8). Same items as the desktop menu (section 4.5), only without shortcut hints. */
export function NewTabSheet({
  available,
  running,
  onTerminal,
  onStartAgent,
  onAttach,
  chooseSimulator,
  onSimulator,
  screens = [],
  onScreen,
  onClose,
}: Props) {
  const { t } = useI18n()
  const agents = menuAgents(available)
  return (
    <Sheet title={t('mobile.newTab')} onClose={onClose}>
      <Group label={t('menu.openNew')} />
      <CreateRows
        rows={{
          terminal: <SheetItem icon={<TerminalIcon size={17} />} label={t('menu.terminal')} onClick={onTerminal} />,
          browser: (
            <SheetItem icon={<GlobeIcon size={17} />} label={t('menu.browser')} hint={t('browser.desktopOnly')} />
          ),
          'mobile-emulator': (
            <>
              {onSimulator && (
                <SheetItem icon={<PhoneIcon size={17} />} label={t('menu.simulator')} onClick={onSimulator} />
              )}
              {chooseSimulator && (
                <SheetItem
                  icon={<PhoneIcon size={17} />}
                  label={t('settings.emulatorOther')}
                  onClick={chooseSimulator}
                />
              )}
            </>
          ),
          screens: (
            <>
              {screens.map((s) => (
                <SheetItem
                  key={s.hostId}
                  icon={<MonitorIcon size={17} />}
                  label={t('menu.screen', { name: s.name })}
                  {...(onScreen ? { onClick: () => onScreen(s.hostId) } : {})}
                />
              ))}
            </>
          ),
          scenes: null,
          logs: null,
        }}
      />
      <Group label={t('menu.startAgent')} />
      {agents.length === 0 && <Empty>{t('menu.noAgents')}</Empty>}
      {agents.map((a) => (
        <SheetItem
          key={a}
          icon={<EngineMark agent={a} size={20} />}
          label={engineOf(a).name}
          onClick={() => onStartAgent(a)}
        />
      ))}
      <Group label={t('menu.attach')} />
      {running.length === 0 && <Empty>{t('menu.noRunning')}</Empty>}
      {running.slice(0, 5).map((s) => (
        <SheetItem
          key={`${s.hostId}/${s.sessionId}`}
          icon={
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                background: s.status === 'attention' ? '#F2685E' : 'var(--hash)',
              }}
            />
          }
          label={s.title}
          hint={t(s.status === 'attention' ? 'agent.status.attention' : 'agent.status.working')}
          onClick={() => onAttach(s)}
        />
      ))}
    </Sheet>
  )
}

/** Bottom sheet frame: scrim (.55) + r 18 18 0 0 + handle. Pressing the empty area above closes it. */
export function Sheet({
  title,
  onClose,
  children,
  zIndex = 30,
}: {
  title: string
  onClose(): void
  children: ReactNode
  /** For raising it above the full-screen board (z 35). */
  zIndex?: number
}) {
  return (
    <div
      role="presentation"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex,
        background: 'rgba(0,0,0,.55)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          maxHeight: '85%',
          overflowY: 'auto',
          borderRadius: '18px 18px 0 0',
          background: 'var(--menu)',
          borderTop: '1px solid var(--line3)',
          padding: '8px 12px 20px',
        }}
      >
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--line4)', margin: '0 auto 8px' }} />
        <div style={{ fontSize: 16, fontWeight: 600, padding: '4px 8px 6px' }}>{title}</div>
        {children}
      </div>
    </div>
  )
}

export function Group({ label }: { label: string }) {
  return (
    <div className="lbl" style={{ padding: '10px 8px 4px' }}>
      {label}
    </div>
  )
}

function Empty({ children }: { children: string }) {
  return <div style={{ padding: '4px 8px 8px', fontSize: 13, color: 'var(--muted)' }}>{children}</div>
}

export function SheetItem(p: { icon: ReactNode; label: string; hint?: string; onClick?: () => void; on?: boolean }) {
  const off = !p.onClick
  return (
    <button
      role="menuitem"
      disabled={off}
      onClick={p.onClick}
      style={{
        width: '100%',
        height: 48,
        padding: '0 8px',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        fontSize: 15,
        borderRadius: 10,
        color: 'var(--text)',
        background: p.on ? 'var(--active)' : 'transparent',
        opacity: off ? 0.45 : 1,
      }}
    >
      <span
        style={{
          width: 32,
          height: 32,
          flex: 'none',
          borderRadius: 8,
          background: 'var(--line)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text3)',
        }}
      >
        {p.icon}
      </span>
      <span style={{ flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {p.label}
      </span>
      {p.hint && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{p.hint}</span>}
    </button>
  )
}
