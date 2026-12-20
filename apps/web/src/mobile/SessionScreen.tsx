import { useEffect, useState, type ReactNode } from 'react'
import { useKrill, worktreeOf, type KrillStore, type Tab } from '../api/store.js'
import { TabIcon, tabTitle } from '../chrome/TabRow.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon, DotsIcon, PlusIcon } from '../theme/icons.js'
import { IconButton, StatusDot } from './parts.js'

type Props = {
  store: KrillStore
  onBack(): void
  onNewTab(): void
  renderTab(tab: Tab, active: boolean): ReactNode
}

/** 모바일 세션 화면(5.0.2절): 두 줄 머리(뒤로·제목/부제·⋮) + 탭 줄 + 본문. 하단 탭은 없다. */
export function SessionScreen({ store, onBack, onNewTab, renderTab }: Props) {
  const { t } = useI18n()
  const tabs = useKrill(store, (s) => s.tabs)
  const activeTabId = useKrill(store, (s) => s.activeTabId)
  const hosts = useKrill(store, (s) => s.hosts)
  const trees = useKrill(store, (s) => s.trees)
  const agents = useKrill(store, (s) => s.agents)
  const [more, setMore] = useState(false)
  const active = tabs.find((x) => x.id === activeTabId) ?? tabs.at(-1)

  // 활성 탭이 탭 줄 밖에 있으면 보이게 끌어온다.
  useEffect(() => {
    document.querySelector(`[data-mobile-tab="${active?.id}"]`)?.scrollIntoView?.({ inline: 'nearest' })
  }, [active?.id])

  const subtitle = (() => {
    // 화면 탭은 제목이 이미 기기 이름이다.
    if (!active || active.kind === 'browser' || active.kind === 'space' || active.kind === 'screen') return ''
    const hostId = active.kind === 'terminal' ? active.panes[0]?.hostId : active.hostId
    const host = hosts.find((h) => h.id === hostId)?.name ?? ''
    const wtId =
      active.kind === 'device'
        ? undefined
        : active.kind !== 'terminal'
          ? active.worktreeId
          : active.panes[0] && worktreeOf(store.get(), active.panes[0].hostId, active.panes[0].terminalId)?.worktreeId
    const wt = (trees[hostId ?? ''] ?? []).flatMap((r) => r.worktrees).find((w) => w.id === wtId)
    return wt ? `${host} / ${wt.displayName}` : host
  })()
  const statusOf = (tab: Tab) =>
    tab.kind === 'agent' && tab.sessionId
      ? agents[tab.hostId]?.find((x) => x.sessionId === tab.sessionId)?.status
      : undefined

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 'none', background: 'var(--panel)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 4px', position: 'relative' }}>
          <IconButton label={t('mobile.back')} onClick={onBack} style={{ color: 'var(--text)' }}>
            <BackIcon size={20} />
          </IconButton>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 16, fontWeight: 600, ...ellipsis }}>{active ? tabTitle(active) : ''}</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', ...ellipsis }}>
              {subtitle}
            </span>
          </div>
          <IconButton label={t('mobile.more')} onClick={() => setMore((m) => !m)} style={{ color: 'var(--text4)' }}>
            <DotsIcon size={18} />
          </IconButton>
          {more && active && (
            <div
              role="menu"
              style={{
                position: 'absolute',
                right: 8,
                top: 56,
                zIndex: 20,
                padding: 6,
                borderRadius: 10,
                background: 'var(--menu)',
                border: '1px solid var(--line3)',
                boxShadow: '0 12px 32px rgba(0,0,0,.5)',
              }}
            >
              <button
                role="menuitem"
                onClick={() => {
                  setMore(false)
                  store.closeTab(active.id)
                }}
                style={{ height: 44, padding: '0 14px', fontSize: 15, color: 'var(--redtext)' }}
              >
                {t('mobile.closeTab')}
              </button>
            </div>
          )}
        </div>
        <div style={{ height: 44, display: 'flex' }}>
          <div
            role="tablist"
            style={{ flex: 1, minWidth: 0, display: 'flex', overflowX: 'auto', paddingLeft: 8, scrollbarWidth: 'none' }}
          >
            {tabs.map((tab) => {
              const on = tab.id === active?.id
              return (
                <button
                  key={tab.id}
                  role="tab"
                  data-mobile-tab={tab.id}
                  aria-selected={on}
                  onClick={() => store.activate(tab.id)}
                  style={{
                    flex: 'none',
                    maxWidth: 150,
                    padding: '0 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    fontSize: 13,
                    color: on ? 'var(--text)' : 'var(--muted)',
                    borderBottom: `2px solid ${on ? 'var(--accent)' : 'transparent'}`,
                  }}
                >
                  <TabIcon tab={tab} size={15} />
                  <span style={ellipsis}>{tabTitle(tab)}</span>
                  <StatusDot status={statusOf(tab)} />
                </button>
              )
            })}
          </div>
          <button
            aria-label={t('mobile.newTab')}
            onClick={onNewTab}
            style={{
              width: 48,
              flex: 'none',
              borderLeft: '1px solid var(--line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text)',
            }}
          >
            <PlusIcon size={18} />
          </button>
        </div>
      </div>
      {tabs.map((tab) => (
        <div key={tab.id} style={{ flex: 1, minHeight: 0, display: tab.id === active?.id ? 'flex' : 'none' }}>
          {renderTab(tab, tab.id === active?.id)}
        </div>
      ))}
    </div>
  )
}

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
