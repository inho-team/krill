import { preferred } from '../device/opening.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { WhoAmI } from '@pitter/protocol'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { worktreeTitle } from '../App.js'
import { screenHosts, usePitter, type PitterStore, type PaneTab, type WorktreeRef } from '../api/store.js'
import { Notices } from '../chrome/Notices.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { AdminScreen, type AdminKind } from './AdminScreen.js'
import { DeviceSheet } from './DeviceSheet.js'
import { NewTabSheet } from './NewTabSheet.js'
import { useGit } from '../git/useGit.js'
import { ChangesScreen } from './ChangesScreen.js'
import { PanelScreen } from './PanelScreen.js'
import { SessionScreen } from './SessionScreen.js'
import { SettingsScreen } from './SettingsScreen.js'
import { SpacesScreen } from './SpacesScreen.js'
import { TeamsScreen } from './TeamsScreen.js'
import { TicketsScreen } from './TicketsScreen.js'
import { appHeight, useKeyboardInset } from '../theme/keyboard-inset.js'
import { useOpenSpace } from '../pwa/open-space.js'
import { browserPushEnv } from '../pwa/push.js'
import { NewWorktreeDialog, type RepoAt } from '../worktree/NewWorktreeDialog.js'
import { RemoveWorktreeDialog, type WorktreeAt } from '../worktree/RemoveWorktreeDialog.js'
import { UI_FONT } from '../theme/fonts.js'
import { useSessionTabs } from './session-tabs.js'

export type MobileAppProps = {
  store: PitterStore
  who: WhoAmI | undefined
  lang: Lang
  onLang(lang: Lang): void
  renderTab(tab: PaneTab, active: boolean): ReactNode
}

/** 폰 화면(5절, 390×844 기준). Spaces 탭 화면과 세션 화면을 오간다. */
export function MobileApp({ store, who, lang, onLang, renderTab }: MobileAppProps) {
  const { t } = useI18n()
  const tabs = useSessionTabs(store)
  const notices = usePitter(store, (s) => s.notices)
  const hosts = usePitter(store, (s) => s.hosts)
  const agents = usePitter(store, (s) => s.agents)
  const available = usePitter(store, (s) => s.agentsAvailable)
  const [screen, setScreen] = useState<'teams' | 'tickets' | 'spaces' | 'session' | 'changes' | 'files' | 'git'>(
    'teams',
  )
  /** 세션·변경 화면에서 뒤로 가면 돌아갈 탭 화면. */
  const [home, setHome] = useState<'teams' | 'tickets' | 'spaces'>('teams')
  const goHome = () => setScreen(home)
  const goTab = (tab: 'teams' | 'tickets' | 'spaces') => {
    setHome(tab)
    setScreen(tab)
  }
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const git = useGit(store.client, screen === 'spaces' ? selected : undefined, { onError: store.notify })
  const [sheetFor, setSheetFor] = useState<WorktreeRef | undefined>()
  const preferences = usePitterSettings().settings
  const emulators = preferences.emulatorByHost
  const emulator = sheetFor ? (emulators[sheetFor.hostId] ?? {}) : {}
  const [deviceFor, setDeviceFor] = useState<{ hostId: string; manual: boolean }>()
  function simulator(manual: boolean) {
    if (!sheetFor) return
    setDeviceFor({ hostId: sheetFor.hostId, manual })
    setSheetFor(undefined)
  }

  const [newIn, setNewIn] = useState<RepoAt>()
  const [removing, setRemoving] = useState<WorktreeAt>()
  const [settings, setSettings] = useState<'main' | AdminKind | undefined>()
  // 폰 알림은 기기(폰 쿠키)로 열었을 때만. 맥 창에는 푸시 경로가 없다.
  const push = useMemo(
    () => (who?.kind === 'device' ? { env: browserPushEnv(), api: store.client.push } : undefined),
    [who?.kind, store],
  )

  const inset = useKeyboardInset()

  useEffect(() => store.start(), [store])
  useOpenSpace(store, () => {
    setSettings(undefined)
    setSheetFor(undefined)
    setDeviceFor(undefined)
    setNewIn(undefined)
    setRemoving(undefined)
    setScreen('session')
  })

  const running = useMemo(
    () =>
      Object.values(agents)
        .flat()
        .filter((s) => !s.hidden && (s.status === 'attention' || s.status === 'working'))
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
        height: appHeight(inset),
        boxSizing: 'border-box',
        // 홈 화면 앱(단독 창)에서 상태 표시줄·홈 표시줄에 가리지 않게 한다. 브라우저·e2e에서는 0이다.
        paddingTop: 'env(safe-area-inset-top)',
        // 자판이 열리면 홈 표시줄은 자판 뒤에 있다.
        paddingBottom: inset ? 0 : 'env(safe-area-inset-bottom)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: UI_FONT,
        color: 'var(--text)',
        background: 'var(--bg)',
        fontSize: 'calc(var(--app-size, 13px) + 1px)',
      }}
    >
      {/* 하단 탭·시트·설정(absolute)은 이 안쪽 칸을 기준으로 놓여 안전 영역 밖으로 나가지 않는다. */}
      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {inSession ? (
          <SessionScreen store={store} onBack={goHome} onNewTab={openSheet} renderTab={renderTab} />
        ) : screen === 'changes' ? (
          <ChangesScreen
            store={store}
            readOnly={who?.kind === 'device'}
            onBack={goHome}
            onOpened={() => setScreen('session')}
            onAll={() => setScreen('git')}
          />
        ) : screen === 'files' || screen === 'git' ? (
          <PanelScreen
            store={store}
            kind={screen}
            readOnly={who?.kind === 'device'}
            onBack={screen === 'git' ? () => setScreen('changes') : goHome}
            onOpened={() => setScreen('session')}
          />
        ) : screen === 'tickets' || (screen === 'session' && home === 'tickets') ? (
          <TicketsScreen
            store={store}
            onOpen={() => setScreen('session')}
            onSettings={() => setSettings('main')}
            onTab={goTab}
          />
        ) : screen === 'teams' || (screen === 'session' && home === 'teams') ? (
          <TeamsScreen
            store={store}
            onOpen={() => setScreen('session')}
            onSettings={() => setSettings('main')}
            onTab={goTab}
          />
        ) : (
          <SpacesScreen
            store={store}
            onOpen={() => setScreen('session')}
            onNewTab={setSheetFor}
            onNewWorktree={setNewIn}
            onRemoveWorktree={setRemoving}
            onSettings={() => setSettings('main')}
            gitChanges={git.status?.changes.length ?? 0}
            onGit={() => setScreen('changes')}
            onFiles={() => setScreen('files')}
            onTab={goTab}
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
              setSheetFor(undefined)
              void store.launchAgent(sheetFor, agent, preferences).then(done, store.notify)
            }}
            onAttach={(s) => {
              store.attachAgent(s.hostId, s.sessionId)
              done()
            }}
            screens={screenHosts(hosts)}
            onScreen={(hostId) => {
              store.openScreen(hostId)
              done()
            }}
            {...(emulator.enabled !== false ? { onSimulator: () => simulator(false) } : {})}
            chooseSimulator={preferred(emulator) ? () => simulator(true) : undefined}
          />
        )}
        {newIn && (
          <NewWorktreeDialog
            store={store}
            at={newIn}
            phone
            onClose={() => setNewIn(undefined)}
            onCreated={(ref) => {
              setNewIn(undefined)
              store.selectWorktree(ref)
              setSheetFor(ref)
            }}
          />
        )}
        {removing && <RemoveWorktreeDialog store={store} at={removing} phone onClose={() => setRemoving(undefined)} />}
        {deviceFor && emulators[deviceFor.hostId]?.enabled !== false && (
          <DeviceSheet
            store={store}
            manual={deviceFor.manual}
            hostId={deviceFor.hostId}
            onClose={() => setDeviceFor(undefined)}
            onOpened={() => setScreen('session')}
          />
        )}
        {settings === 'main' && (
          <SettingsScreen
            hosts={hosts}
            lang={lang}
            onLang={onLang}
            onBack={() => setSettings(undefined)}
            {...(who?.kind === 'device' ? { note: t('mobile.phoneSizeNote') } : {})}
            {...(push ? { push } : {})}
            onError={store.notify}
            onAdmin={setSettings}
          />
        )}
        {(settings === 'hosts' || settings === 'remote') && (
          <AdminScreen
            store={store}
            hosts={hosts}
            kind={settings}
            local={who?.kind !== 'device'}
            onBack={() => setSettings('main')}
          />
        )}
        {/* 하단 탭(16+66)·단축키 줄을 가리지 않게 그 위에 띄운다. */}
        <Notices notices={notices} onDismiss={store.dismissNotice} bottom={96} />
      </div>
    </div>
  )
}
