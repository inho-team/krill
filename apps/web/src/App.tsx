import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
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
import { NewTabMenu } from './terminal/NewTabMenu.js'

export type AppProps = {
  store: KrillStore
  version: string
  /** 탭 본문(터미널 분할 보기). 시험에서는 xterm 없이 바꿔 끼운다. */
  renderTab?: (tab: Tab, active: boolean) => ReactNode
}

/** 데스크톱 골격(4.0.1절): 헤더 48 · 왼쪽 260 · 가운데 · 오른쪽 340 · 상태 표시줄 30. */
export function App({ store, version, renderTab }: AppProps) {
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
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const [ctx, setCtx] = useState<{ pane: Pane; x: number; y: number } | null>(null)

  useEffect(() => store.start(), [store])

  /** 고른 워크트리(없으면 마지막으로 고른 워크트리)에 새 터미널 탭을 연다. */
  const newTerminal = () => {
    setMenuOpen(false)
    const ref = store.get().selectedWorktree
    if (!ref) return store.notify(new Error(t('menu.noWorktree')))
    void store.openTerminal(ref, worktreeTitle(store, ref)).catch(store.notify)
  }

  // 데스크톱 앱 메뉴 명령. ⌘W는 활성 탭을 닫고, 탭이 없으면 창을 닫는다(앱은 트레이에 남음).
  useEffect(() =>
    window.krill?.onCommand?.((cmd) => {
      if (cmd === 'new-terminal') return newTerminal()
      if (cmd === 'settings') return store.notify(new Error(t('next.settings')))
      const active = store.get().activeTabId
      if (active) store.closeTab(active)
      else window.close()
    }),
  )

  // ⌃` 로 새 터미널(4.5절 힌트).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Backquote') {
        e.preventDefault()
        newTerminal()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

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
            hostNames={Object.fromEntries(hosts.map((h) => [h.id, h.name]))}
            onContextMenu={(id, x, y) => {
              const pane = tabs.find((tb) => tb.id === id)?.panes.at(-1)
              if (pane) setCtx({ pane, x, y })
            }}
            menu={menuOpen ? <NewTabMenu onTerminal={newTerminal} /> : null}
            onMenuDismiss={closeMenu}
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
      {ctx && (
        <TabContextMenu
          x={ctx.x}
          y={ctx.y}
          label={t('tabs.closeTerminal')}
          onPick={() => {
            store.closeTerminal(ctx.pane)
            setCtx(null)
          }}
          onDismiss={() => setCtx(null)}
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

/** 탭 문맥 메뉴. 터미널 끝내기는 셸 exit와 같은 무게라 확인 없이 바로 보낸다. */
function TabContextMenu(p: { x: number; y: number; label: string; onPick(): void; onDismiss(): void }) {
  useEffect(() => {
    const close = () => p.onDismiss()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  })
  return (
    <div
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: p.x,
        top: p.y,
        zIndex: 30,
        minWidth: 180,
        padding: 6,
        borderRadius: 10,
        background: 'var(--menu)',
        border: '1px solid var(--line3)',
        boxShadow: '0 12px 32px rgba(0,0,0,.5)',
      }}
    >
      <button
        role="menuitem"
        className="row"
        onClick={p.onPick}
        style={{
          width: '100%',
          height: 30,
          padding: '0 10px',
          textAlign: 'left',
          fontSize: 13,
          color: 'var(--redtext)',
        }}
      >
        {p.label}
      </button>
    </div>
  )
}
