import type { ReactNode } from 'react'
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
}

/** 가운데 탭 행(h40, 01-design-mockup 4.0.4절). */
export function TabRow({ tabs, activeTabId, onActivate, onClose, onNewTab, onSplitRight, onContextMenu, menu }: Props) {
  const { t } = useI18n()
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
                title={name}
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
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', padding: '0 6px' }}>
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
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px' }}>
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
      </div>
    </div>
  )
}
