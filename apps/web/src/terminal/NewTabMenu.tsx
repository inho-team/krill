import { useBindings, displayKeys } from '../settings/bindings.js'
import type { AgentSummary } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { ENGINES, EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { GlobeIcon, MonitorIcon, PhoneIcon, TerminalIcon } from '../theme/icons.js'

/** + 메뉴의 Start agent에 내는 에이전트(4.5절 순서). */
export const MENU_AGENTS = ['claude', 'codex', 'gemini'] as const

type Props = {
  onTerminal(): void
  /** 데스크톱 앱에서만 준다. */
  onBrowser?: (() => void) | undefined
  /** New simulator: 기기 고르기를 연다. */
  onSimulator?(): void
  /** 화면을 볼 수 있는 기기. 기기마다 한 줄씩 보인다. */
  screens?: { hostId: string; name: string }[]
  onScreen?(hostId: string): void
  /** 고른 워크트리 기기가 가진 에이전트 id. */
  available?: string[]
  onStartAgent?(agent: string): void
  /** 도움 필요·진행 중 세션(앞 5개만 보인다). */
  running?: AgentSummary[]
  onAttach?(s: AgentSummary): void
}

/** + 새 탭 메뉴(4.5절). New simulator는 기기 고르기를 연다. */
export function NewTabMenu({
  onTerminal,
  onBrowser,
  onSimulator,
  screens = [],
  onScreen,
  available = [],
  onStartAgent,
  running = [],
  onAttach,
}: Props) {
  const { t } = useI18n()
  const keys = useBindings()
  const agents = MENU_AGENTS.filter((a) => available.includes(a))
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
      <div className="lbl" style={{ padding: '10px 10px 6px' }}>
        {t('menu.openNew')}
      </div>
      <Item
        icon={<TerminalIcon size={16} />}
        label={t('menu.terminal')}
        hint={displayKeys(keys.newTerm)}
        onClick={onTerminal}
      />
      <Item
        icon={<GlobeIcon size={16} />}
        label={t('menu.browser')}
        hint="⌘⇧B"
        {...(onBrowser ? { onClick: onBrowser } : { title: t('browser.desktopOnly') })}
      />
      <Item
        icon={<PhoneIcon size={16} />}
        label={t('menu.simulator')}
        {...(onSimulator ? { onClick: onSimulator } : {})}
      />
      {screens.map((s) => (
        <Item
          key={s.hostId}
          icon={<MonitorIcon size={16} />}
          label={t('menu.screen', { name: s.name })}
          {...(onScreen ? { onClick: () => onScreen(s.hostId) } : {})}
        />
      ))}
      <Sep />
      <div className="lbl" style={{ padding: '10px 10px 6px' }}>
        {t('menu.startAgent')}
      </div>
      {agents.length === 0 && <Empty>{t('menu.noAgents')}</Empty>}
      {agents.map((a) => (
        <Item
          key={a}
          icon={<EngineMark agent={a} size={18} />}
          label={ENGINES[a]!.name}
          {...(onStartAgent ? { onClick: () => onStartAgent(a) } : {})}
        />
      ))}
      <Sep />
      <div className="lbl" style={{ padding: '10px 10px 6px' }}>
        {t('menu.attach')}
      </div>
      {running.length === 0 && <Empty>{t('menu.noRunning')}</Empty>}
      {running.slice(0, 5).map((s) => (
        <Item
          key={`${s.hostId}/${s.sessionId}`}
          icon={
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: s.status === 'attention' ? '#F2685E' : 'var(--accent)',
              }}
            />
          }
          label={s.title}
          hint={t(s.status === 'attention' ? 'agent.status.attention' : 'agent.status.working')}
          {...(onAttach ? { onClick: () => onAttach(s) } : {})}
        />
      ))}
    </div>
  )
}

function Empty({ children }: { children: string }) {
  return <div style={{ padding: '4px 10px 8px', fontSize: 12, color: 'var(--muted)' }}>{children}</div>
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
