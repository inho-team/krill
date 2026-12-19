import type { WhoAmI } from '@krill/protocol'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { worktreeTitle } from '../App.js'
import { useKrill, type KrillStore, type Tab, type WorktreeRef } from '../api/store.js'
import { Notices } from '../chrome/Notices.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { NewTabSheet, Sheet, SheetItem, Group } from './NewTabSheet.js'
import { useGit } from '../git/useGit.js'
import { ChangesScreen } from './ChangesScreen.js'
import { SessionScreen } from './SessionScreen.js'
import { SpacesScreen } from './SpacesScreen.js'

export type MobileAppProps = {
  store: KrillStore
  who: WhoAmI | undefined
  lang: Lang
  onLang(lang: Lang): void
  renderTab(tab: Tab, active: boolean): ReactNode
}

/** 폰 화면(5절, 390×844 기준). Spaces 탭 화면과 세션 화면을 오간다. */
export function MobileApp({ store, who, lang, onLang, renderTab }: MobileAppProps) {
  const { t } = useI18n()
  const tabs = useKrill(store, (s) => s.tabs)
  const notices = useKrill(store, (s) => s.notices)
  const agents = useKrill(store, (s) => s.agents)
  const available = useKrill(store, (s) => s.agentsAvailable)
  const [screen, setScreen] = useState<'spaces' | 'session' | 'changes'>('spaces')
  const selected = useKrill(store, (s) => s.selectedWorktree)
  const git = useGit(store.client, screen === 'spaces' ? selected : undefined, { onError: store.notify })
  const [sheetFor, setSheetFor] = useState<WorktreeRef | undefined>()
  const [settings, setSettings] = useState(false)

  useEffect(() => store.start(), [store])

  const running = useMemo(
    () =>
      Object.values(agents)
        .flat()
        .filter((s) => s.status === 'attention' || s.status === 'working')
        .sort((a, b) => Number(b.status === 'attention') - Number(a.status === 'attention')),
    [agents],
  )
  const inSession = screen === 'session' && tabs.length > 0
  const openSheet = () => {
    const ref = store.get().selectedWorktree
    if (!ref) return store.notify(new Error(t('menu.noWorktree')))
    setSheetFor(ref)
  }
  const done = () => {
    setSheetFor(undefined)
    setScreen('session')
  }

  return (
    <div
      className="kr"
      data-layout="mobile"
      style={{
        position: 'relative',
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: "Inter, 'Noto Sans KR', system-ui, sans-serif",
        color: 'var(--text)',
        background: 'var(--bg)',
        fontSize: 14,
      }}
    >
      {inSession ? (
        <SessionScreen store={store} onBack={() => setScreen('spaces')} onNewTab={openSheet} renderTab={renderTab} />
      ) : screen === 'changes' ? (
        <ChangesScreen store={store} onBack={() => setScreen('spaces')} onOpened={() => setScreen('session')} />
      ) : (
        <SpacesScreen
          store={store}
          onOpen={() => setScreen('session')}
          onNewTab={setSheetFor}
          onSettings={() => setSettings(true)}
          gitChanges={git.status?.changes.length ?? 0}
          onGit={() => setScreen('changes')}
        />
      )}
      {sheetFor && (
        <NewTabSheet
          available={available[sheetFor.hostId] ?? []}
          running={running}
          onClose={() => setSheetFor(undefined)}
          onTerminal={() => {
            void store.openTerminal(sheetFor, worktreeTitle(store, sheetFor)).then(done, store.notify)
          }}
          onStartAgent={(agent) => {
            store.startAgent(sheetFor, agent)
            done()
          }}
          onAttach={(s) => {
            store.attachAgent(s.hostId, s.sessionId)
            done()
          }}
        />
      )}
      {settings && (
        <Sheet title={t('mobile.settings')} onClose={() => setSettings(false)}>
          <Group label={t('mobile.language')} />
          {(['en', 'ko'] as const).map((l) => (
            <SheetItem
              key={l}
              icon={<span style={{ fontSize: 12, fontWeight: 600 }}>{l.toUpperCase()}</span>}
              label={l === 'en' ? 'English' : '한국어'}
              on={l === lang}
              onClick={() => onLang(l)}
            />
          ))}
          {who?.kind === 'device' && (
            <div style={{ padding: '12px 8px 0', fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>
              {t('mobile.phoneSizeNote')}
            </div>
          )}
        </Sheet>
      )}
      <Notices notices={notices} onDismiss={store.dismissNotice} />
    </div>
  )
}
