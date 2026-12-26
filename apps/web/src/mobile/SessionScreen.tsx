import { useEffect, useState, type ReactNode } from 'react'
import { shownPane, tabStatus, usePitter, worktreeOf, type PitterStore, type Tab } from '../api/store.js'
import { tabMenuItems, type MenuItem } from '../chrome/tab-menu.js'
import { TabIcon, tabTitle } from '../chrome/TabRow.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon, DotsIcon, PlusIcon } from '../theme/icons.js'
import { IconButton, StatusDot } from './parts.js'

type Props = {
  store: PitterStore
  onBack(): void
  onNewTab(): void
  renderTab(tab: Tab, active: boolean): ReactNode
}

/** 모바일 세션 화면(5.0.2절): 두 줄 머리(뒤로·제목/부제·⋮) + 탭 줄 + 본문. 하단 탭은 없다. */
export function SessionScreen({ store, onBack, onNewTab, renderTab }: Props) {
  const { t } = useI18n()
  const tabs = usePitter(store, (s) => s.tabs)
  const activeTabId = usePitter(store, (s) => s.activeTabId)
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const agents = usePitter(store, (s) => s.agents)
  const members = usePitter(store, (s) => s.members)
  const [more, setMore] = useState(false)
  const active = tabs.find((x) => x.id === activeTabId) ?? tabs.at(-1)

  // 활성 탭이 탭 줄 밖에 있으면 보이게 끌어온다.
  useEffect(() => {
    document.querySelector(`[data-mobile-tab="${active?.id}"]`)?.scrollIntoView?.({ inline: 'nearest' })
  }, [active?.id])

  const subtitle = (() => {
    // 화면 탭은 제목이 이미 기기 이름이다.
    if (
      !active ||
      active.kind === 'log' ||
      active.kind === 'scene' ||
      active.kind === 'files' ||
      active.kind === 'remote-file' ||
      active.kind === 'browser' ||
      active.kind === 'space' ||
      active.kind === 'screen'
    )
      return ''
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

  const pane = active?.kind === 'terminal' ? shownPane(active) : undefined
  /** 데스크톱의 탭 문맥 메뉴와 같은 항목에, 폰에만 필요한 나누기와 탭 닫기를 더한다. */
  const menu: MenuItem[] = active
    ? [
        ...(active.kind === 'terminal'
          ? [{ label: t('tabs.splitRight'), run: () => void store.splitRight(active.id).catch(store.notify) }]
          : []),
        ...tabMenuItems(store, active, t, pane),
        { label: t('mobile.closeTab'), danger: true, run: () => store.requestClose(active.id) },
      ]
    : []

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
              {menu.map((item) => (
                <button
                  key={item.label}
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setMore(false)
                    item.run()
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    height: 44,
                    padding: '0 14px',
                    textAlign: 'left',
                    fontSize: 15,
                    color: item.danger ? 'var(--redtext)' : 'var(--text)',
                  }}
                >
                  {item.label}
                </button>
              ))}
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
                  <TabIcon tab={tab} size={15} members={members} />
                  <span style={ellipsis}>{tabTitle(tab)}</span>
                  <StatusDot status={tabStatus(tab, agents)} />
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
      {active?.kind === 'terminal' && active.panes.length > 1 && (
        <div
          data-pane-strip
          style={{
            flex: 'none',
            display: 'flex',
            gap: 6,
            padding: '0 8px',
            overflowX: 'auto',
            borderBottom: '1px solid var(--line)',
            background: 'var(--panel)',
            scrollbarWidth: 'none',
          }}
        >
          {active.panes.map((p, i) => (
            <button
              key={`${p.hostId}/${p.terminalId}`}
              aria-pressed={p === pane}
              onClick={() => store.showPane(active.id, p)}
              style={{
                flex: 'none',
                maxWidth: 180,
                height: 44,
                padding: '0 12px',
                fontSize: 13,
                color: p === pane ? 'var(--text)' : 'var(--muted)',
                background: p === pane ? 'var(--active)' : 'transparent',
                ...ellipsis,
              }}
            >
              {t('mobile.pane', { n: i + 1, title: p.title })}
            </button>
          ))}
        </div>
      )}
      {tabs.map((tab) => (
        <div key={tab.id} style={{ flex: 1, minHeight: 0, display: tab.id === active?.id ? 'flex' : 'none' }}>
          {renderTab(tab, tab.id === active?.id)}
        </div>
      ))}
    </div>
  )
}

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
