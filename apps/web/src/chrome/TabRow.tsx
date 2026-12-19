import { useEffect, useState, type ReactNode } from 'react'
import type { Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, DotsIcon, PlusIcon, SplitIcon, TerminalIcon } from '../theme/icons.js'

export function tabTitle(tab: Tab): string {
  return tab.panes[0]?.title ?? ''
}

type Props = {
  tabs: Tab[]
  activeTabId: string | undefined
  onActivate(id: string): void
  onClose(id: string): void
  onNewTab(): void
  onSplitRight(): void
  onContextMenu?(id: string, x: number, y: number): void
  /** + 버튼 아래에 열린 메뉴(없으면 null). */
  menu: ReactNode
  /** 바깥을 누르면 + 메뉴를 닫는다. */
  onMenuDismiss?(): void
  /** 기기 이름은 탭 툴팁에만 쓴다. */
  hostNames?: Record<string, string>
}

/** 가운데 탭 행(h40, 01-design-mockup 4.0.4절). */
export function TabRow(props: Props) {
  const { tabs, activeTabId, onActivate, onClose, onNewTab, onSplitRight, onContextMenu, menu, hostNames = {} } = props
  const { t } = useI18n()
  const [moreOpen, setMoreOpen] = useState(false)
  const menuOpen = menu !== null
  const { onMenuDismiss } = props
  // + 메뉴나 More tabs 목록이 열려 있을 때 바깥을 누르면 닫는다.
  useEffect(() => {
    if (!menuOpen && !moreOpen) return
    const close = () => {
      setMoreOpen(false)
      if (menuOpen) onMenuDismiss?.()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen, moreOpen, onMenuDismiss])
  return (
    <div
      style={{
        boxSizing: 'content-box',
        position: 'relative',
        display: 'flex',
        alignItems: 'stretch',
        height: 40,
        flex: 'none',
        background: 'var(--panel)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div role="tablist" style={{ display: 'flex', alignItems: 'stretch', minWidth: 0, overflow: 'hidden' }}>
        {tabs.map((tab) => {
          const on = tab.id === activeTabId
          const name = tabTitle(tab)
          const host = hostNames[tab.panes[0]?.hostId ?? '']
          return (
            <div
              key={tab.id}
              data-tab={tab.id}
              onContextMenu={(e) => {
                e.preventDefault()
                onContextMenu?.(tab.id, e.clientX, e.clientY)
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                padding: '0 6px 0 12px',
                maxWidth: 200,
                borderRight: '1px solid var(--line)',
                borderTop: `2px solid ${on ? 'var(--accent)' : 'transparent'}`,
                background: on ? 'var(--bg)' : 'transparent',
                color: on ? 'var(--text)' : 'var(--muted)',
              }}
            >
              <button
                role="tab"
                aria-selected={on}
                title={host ? `${name} — ${host}` : name}
                onClick={() => onActivate(tab.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, height: '100%', fontSize: 12.5 }}
              >
                <TerminalIcon size={15} />
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
                {tab.panes.length > 1 && (
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>{tab.panes.length}</span>
                )}
              </button>
              <button
                aria-label={t('tabs.close', { name })}
                onClick={() => onClose(tab.id)}
                style={{
                  width: 22,
                  height: 22,
                  flex: 'none',
                  borderRadius: 5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: on ? 'var(--text3)' : 'var(--muted3)',
                }}
              >
                <CloseIcon size={12} stroke={2.4} />
              </button>
            </div>
          )
        })}
      </div>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', padding: '0 6px' }}
      >
        <button
          aria-label={t('tabs.newLabel')}
          title={t('tabs.new')}
          aria-expanded={menu !== null}
          onClick={onNewTab}
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text3)',
            background: menu ? 'var(--line)' : 'transparent',
          }}
        >
          <PlusIcon size={16} />
        </button>
        {menu}
      </div>
      <div style={{ flex: 1 }} />
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px' }}
      >
        <button
          aria-label={t('tabs.splitRight')}
          title={t('tabs.splitRight')}
          onClick={onSplitRight}
          disabled={!activeTabId}
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--muted)',
          }}
        >
          <SplitIcon size={16} />
        </button>
        <button
          aria-label={t('tabs.more')}
          title={t('tabs.more')}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((o) => !o)}
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--muted)',
          }}
        >
          <DotsIcon size={16} />
        </button>
        {moreOpen && (
          <div
            role="menu"
            style={{
              position: 'absolute',
              top: 38,
              right: 8,
              zIndex: 20,
              width: 260,
              padding: 6,
              borderRadius: 10,
              background: 'var(--menu)',
              border: '1px solid var(--line3)',
              boxShadow: '0 12px 32px rgba(0,0,0,.5)',
            }}
          >
            {tabs.length === 0 && (
              <div style={{ padding: '8px 10px', color: 'var(--muted)' }}>{t('tabs.moreEmpty')}</div>
            )}
            {tabs.map((tab) => (
              <button
                key={tab.id}
                role="menuitem"
                className="row"
                onClick={() => {
                  onActivate(tab.id)
                  setMoreOpen(false)
                }}
                style={{
                  width: '100%',
                  height: 30,
                  padding: '0 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  color: tab.id === activeTabId ? 'var(--text)' : 'var(--text3)',
                }}
              >
                <TerminalIcon size={14} />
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
                  {tabTitle(tab)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
