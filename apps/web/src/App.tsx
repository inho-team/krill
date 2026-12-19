import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useKrill, type KrillStore, type Pane, type Tab } from './api/store.js'
import { AddHostDialog } from './chrome/AddHostDialog.js'
import { NoHosts } from './chrome/EmptyState.js'
import { Header } from './chrome/Header.js'
import { Notices } from './chrome/Notices.js'
import { NextBundle, PanelTabs } from './chrome/PanelTabs.js'
import { SpacesTree } from './chrome/SpacesTree.js'
import { StatusBar } from './chrome/StatusBar.js'
import { TabRow } from './chrome/TabRow.js'
import { useI18n } from './i18n/index.js'

export type AppProps = {
  store: KrillStore
  version: string
  /** 탭 본문(Task 6에서 터미널 분할 보기). */
  renderTab?: (tab: Tab, active: boolean) => ReactNode
  /** + 메뉴(Task 6). */
  renderMenu?: (close: () => void) => ReactNode
  onTabContextMenu?: (tab: Tab, pane: Pane | undefined, x: number, y: number) => void
}

/** 데스크톱 골격(4.0.1절): 헤더 48 · 왼쪽 260 · 가운데 · 오른쪽 340 · 상태 표시줄 30. */
export function App({ store, version, renderTab, renderMenu, onTabContextMenu }: AppProps) {
  const { t } = useI18n()
  const hosts = useKrill(store, (s) => s.hosts)
  const trees = useKrill(store, (s) => s.trees)
  const tabs = useKrill(store, (s) => s.tabs)
  const activeTabId = useKrill(store, (s) => s.activeTabId)
  const selected = useKrill(store, (s) => s.selectedWorktree)
  const notices = useKrill(store, (s) => s.notices)
  const [leftTab, setLeftTab] = useState<'agents' | 'spaces'>('spaces')
  const [rightTab, setRightTab] = useState<'tickets' | 'files' | 'git'>('tickets')
  const [adding, setAdding] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => store.start(), [store])

  const openTerminals = useMemo(() => tabs.reduce((n, tab) => n + tab.panes.length, 0), [tabs])
  const remoteConnected = hosts.filter((h) => !h.isLocal && h.state === 'connected').length
  const hasLocal = hosts.some((h) => h.isLocal)
  const localName = t('host.thisMac')
  const connectLocal = () => store.addLocalHost(localName).catch(store.notify)

  return (
    <div
      className="kr"
      style={{
        position: 'relative',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "Inter, 'Noto Sans KR', system-ui, sans-serif",
        color: 'var(--text)',
        background: 'var(--bg)',
        fontSize: 13,
      }}
    >
      <Header needsYou={0} onSettings={() => store.notify(new Error(t('next.settings')))} />
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <aside
          data-region="left"
          style={{
            boxSizing: 'content-box',
            flex: '0 0 260px',
            minHeight: 0,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            borderRight: '1px solid var(--line)',
            background: 'var(--panel)',
          }}
        >
          <PanelTabs<'agents' | 'spaces'>
            tabs={[
              { id: 'agents', label: t('left.agents'), count: 0 },
              { id: 'spaces', label: t('left.spaces'), count: hosts.length },
            ]}
            active={leftTab}
            onPick={setLeftTab}
            right={
              leftTab === 'spaces' ? (
                <span style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    aria-label={t('left.addSpace')}
                    title={t('left.addSpace')}
                    onClick={() => setAdding(true)}
                    style={{ width: 24, height: 24, borderRadius: 6, color: 'var(--muted)', fontSize: 16 }}
                  >
                    +
                  </button>
                </span>
              ) : null
            }
          />
          {leftTab === 'agents' ? (
            <NextBundle body={t('next.agents')} />
          ) : hosts.length === 0 ? (
            <NoHosts onConnectLocal={() => void connectLocal()} onAdd={() => setAdding(true)} />
          ) : (
            <SpacesTree
              hosts={hosts}
              trees={trees}
              selected={selected}
              onSelectWorktree={store.selectWorktree}
              onOpenTerminal={store.attachTerminal}
              onNewTerminal={(ref) => {
                store.selectWorktree(ref)
                void store.openTerminal(ref, worktreeTitle(store, ref))
              }}
            />
          )}
        </aside>
        <main
          data-region="center"
          style={{ flex: '1 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}
        >
          <TabRow
            tabs={tabs}
            activeTabId={activeTabId}
            onActivate={store.activate}
            onClose={store.closeTab}
            onNewTab={() => setMenuOpen((o) => !o)}
            onSplitRight={() => activeTabId && void store.splitRight(activeTabId)}
            onContextMenu={(id, x, y) => {
              const tab = tabs.find((tb) => tb.id === id)
              if (tab) onTabContextMenu?.(tab, tab.panes.at(-1), x, y)
            }}
            menu={menuOpen && renderMenu ? renderMenu(() => setMenuOpen(false)) : null}
          />
          {tabs.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                color: 'var(--muted)',
              }}
            >
              <span>{t('tabs.none')}</span>
              <button
                onClick={() => setMenuOpen(true)}
                style={{
                  height: 34,
                  padding: '0 14px',
                  borderRadius: 8,
                  border: '1px solid var(--line2)',
                  color: 'var(--text)',
                }}
              >
                {t('tabs.open')}
              </button>
            </div>
          ) : (
            tabs.map((tab) => (
              <div key={tab.id} style={{ flex: 1, minHeight: 0, display: tab.id === activeTabId ? 'flex' : 'none' }}>
                {renderTab?.(tab, tab.id === activeTabId)}
              </div>
            ))
          )}
        </main>
        <aside
          data-region="right"
          style={{
            boxSizing: 'content-box',
            flex: '0 0 340px',
            minHeight: 0,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            borderLeft: '1px solid var(--line)',
            background: 'var(--panel)',
          }}
        >
          <PanelTabs<'tickets' | 'files' | 'git'>
            tabs={[
              { id: 'tickets', label: t('right.tickets') },
              { id: 'files', label: t('right.files') },
              { id: 'git', label: t('right.git') },
            ]}
            active={rightTab}
            onPick={setRightTab}
          />
          <NextBundle body={t('next.panel')} />
        </aside>
      </div>
      <StatusBar version={version} openTerminals={openTerminals} remoteConnected={remoteConnected} />
      {adding && (
        <AddHostDialog
          hasLocal={hasLocal}
          onClose={() => setAdding(false)}
          onAdd={(name, code) => store.addHost(name, code)}
          onConnectLocal={() => store.addLocalHost(localName)}
        />
      )}
      <Notices notices={notices} onDismiss={store.dismissNotice} />
    </div>
  )
}

/** 새 터미널 탭 이름: 저장소 이름(시안 `zsh · st`의 st 자리). */
export function worktreeTitle(store: KrillStore, ref: { hostId: string; worktreeId: string }): string {
  for (const repo of store.get().trees[ref.hostId] ?? [])
    if (repo.worktrees.some((w) => w.id === ref.worktreeId)) return `zsh · ${repo.name}`
  return 'zsh'
}
