import './bridge.js'
import { alertText, type WhoAmI } from '@pitter/protocol'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import { UnlockSheet } from './admin/UnlockSheet.js'
import { AgentPane } from './agent/AgentPane.js'
import {
  claimDevice,
  createHttpClient,
  deviceWhoami,
  ServerUnreachable,
  sessionToken,
  type PitterClient,
} from './api/client.js'
import { LinkProvider } from './browser/LinkProvider.js'
import { BrowserPane, reloadActive } from './browser/BrowserPane.js'
import { MobileSpacePane } from './browser/MobileSpacePane.js'
import { SpacePane } from './browser/SpacePane.js'
import { mockScreenDeps } from './api/mock-screen.js'
import { createMockClient } from './api/mock.js'
import { mockChat } from './api/mock-chat.js'
import { createPitterStore, shownPane, usePitter, type PitterStore, type PaneTab } from './api/store.js'
import { I18nProvider, pickDefaultLanguage, useI18n, type Lang } from './i18n/index.js'
import { DevicePane } from './device/DevicePane.js'
import { FileView } from './git/FileView.js'
import { EndTerminalGuard } from './terminal/EndTerminalGuard.js'
import { UnsavedGuard } from './git/UnsavedGuard.js'
import { MobileApp } from './mobile/MobileApp.js'
import { ConnectionsRoot } from './connections/ConnectionAsks.js'
import { MobileView } from './mobile/MobileView.js'
import { LogPane } from './logs/LogPane.js'
import { FilesPane } from './files/FilesPane.js'
import { RemoteFileView } from './files/RemoteFileView.js'
import { ScenePane } from './scene/ScenePane.js'
import { ScreenPane } from './screen/ScreenPane.js'
import { SettingsProvider } from './settings/SettingsProvider.js'
import { OfflineScreen } from './mobile/OfflineScreen.js'
import { PairScreen } from './mobile/PairScreen.js'
import { registerServiceWorker, shouldRegister } from './pwa/register.js'
import { isIOS, isStandalone } from './pwa/standalone.js'
import { shouldPhoneFit, shouldShowKeys, useCoarsePointer, useMobileLayout } from './mobile/layout.js'
import { SplitView } from './terminal/SplitView.js'
import { TerminalPane } from './terminal/TerminalPane.js'
import './theme/tokens.css'
import './theme/controls.css'

const params = new URLSearchParams(location.search)
const mock = params.get('mock') === '1'
/** 가짜 화면은 H.264가 아니라서 디코더도 가짜로 바꾼다. */
const screenDeps = mock ? { deps: mockScreenDeps } : {}
const version = window.pitter?.appVersion ?? '0.0.0-dev'

/** 앱 상태: 서버에 붙었거나(ready), 폰 등록이 필요하거나(pair), 서버에 닿지 못했거나(offline), 아직 묻는 중. */
type Boot =
  { kind: 'loading' } | { kind: 'pair' } | { kind: 'offline' } | { kind: 'ready'; store: PitterStore; who: WhoAmI }

function layoutStorage(who: WhoAmI) {
  try {
    if (mock) return params.get('restore') === '1' ? window.sessionStorage : undefined
    return who.kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return undefined
  }
}

const ready = (client: PitterClient, who: WhoAmI): Boot => ({
  kind: 'ready',
  store: createPitterStore(client, layoutStorage(who)),
  who,
})

/**
 * 맥북 창(세션 토큰)은 바로 붙는다. 토큰이 없으면 외부(폰)에서 연 것이라 기기 쿠키를 확인하고,
 * 등록 전이면 등록 화면을 보인다.
 */
async function boot(): Promise<Boot> {
  if (mock) {
    const client = createMockClient(params.get('device') === '1', mockChat(params.get('chat')))
    return ready(client, await client.whoami())
  }
  if (sessionToken()) return ready(createHttpClient(), { kind: 'local' })
  try {
    const who = await deviceWhoami()
    return who ? ready(createHttpClient(), who) : { kind: 'pair' }
  } catch (e) {
    // 등록 문제가 아니라 서버에 닿지 못한 것이면 등록 화면 대신 연결 안 됨 화면을 보인다.
    if (e instanceof ServerUnreachable) return { kind: 'offline' }
    throw e
  }
}

function Root() {
  const [lang, setLang] = useState<Lang>(
    () =>
      (params.get('lang') as Lang | null) ??
      (localStorage.getItem('pitter.lang') as Lang | null) ??
      pickDefaultLanguage(navigator.language),
  )
  const [state, setState] = useState<Boot>({ kind: 'loading' })
  const load = () => boot().then(setState, () => setState({ kind: 'pair' }))
  useEffect(() => void load(), [])
  // 다시 시도: 묻는 동안은 빈 화면으로 두고 다시 묻는다.
  const retry = () => {
    setState({ kind: 'loading' })
    void load()
  }
  // html lang은 글꼴 선택과 줄바꿈에 쓰이므로 화면 언어와 맞춘다.
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const pickLang = (l: Lang) => {
    localStorage.setItem('pitter.lang', l)
    setLang(l)
  }
  return (
    <I18nProvider lang={lang}>
      {state.kind === 'pair' && (
        <PairScreen
          code={params.get('code') ?? ''}
          installHint={isIOS(navigator.userAgent, navigator.maxTouchPoints) && !isStandalone()}
          computer={window.pitter?.remote === true}
          claim={(code, name) => claimDevice(code, name)}
          onDone={(who) => {
            // 등록 코드는 일회용이라 주소창에서 지운다.
            history.replaceState(null, '', '/')
            setState(ready(createHttpClient(), who))
          }}
        />
      )}
      {state.kind === 'offline' && <OfflineScreen retry={retry} />}
      {state.kind === 'ready' && <Ready store={state.store} who={state.who} lang={lang} onLang={pickLang} />}
    </I18nProvider>
  )
}

/** 설정·사용량을 화면 전체에 준다. */
function Ready(props: { store: PitterStore; who: WhoAmI; lang: Lang; onLang(l: Lang): void }) {
  const hosts = usePitter(props.store, (s) => s.hosts)
  return (
    <SettingsProvider client={props.store.client} hosts={hosts} notify={props.store.notify}>
      <LinkProvider store={props.store}>
        <Shell {...props} />
        {/* 창을 좁혀 모바일 화면으로 바뀌어도 닫히지 않게 화면 밖에 둔다. */}
        <ConnectionsRoot store={props.store} />
      </LinkProvider>
      <UnsavedGuard store={props.store} />
      <EndTerminalGuard store={props.store} />
      {props.who.kind === 'device' && (
        <UnlockSheet unlock={props.store.client.unlock} deviceName={props.who.deviceName ?? 'Pitter'} />
      )}
    </SettingsProvider>
  )
}

/** 폭으로 화면을 고른다. 폰 크기 맞춤은 등록한 기기의 모바일 화면에서만 한다. */
function Shell({ store, who, lang, onLang }: { store: PitterStore; who: WhoAmI; lang: Lang; onLang(l: Lang): void }) {
  const { t } = useI18n()
  const mobile = useMobileLayout()
  const phone = shouldPhoneFit(who, mobile)
  const keys = shouldShowKeys(who, mobile, useCoarsePointer())
  useEffect(() => {
    if (location.pathname === '/pair') history.replaceState(null, '', '/')
  }, [])
  // 원격 데스크톱(Windows)은 서버 알림을 이 화면 언어로 OS 알림에 띄운다.
  useEffect(() => {
    const notify = window.pitter?.notify
    if (!notify) return
    return store.onAlert((a) => {
      const text = alertText(lang, a)
      notify(text.title, text.body, a.tag)
    })
  }, [store, lang])
  useEffect(
    () => window.pitter?.onCommand?.((cmd) => cmd === 'reload' && reloadActive(store, () => location.reload())),
    [store],
  )
  if (mobile) {
    const note = phone
      ? who.keepPhoneSize
        ? t('mobile.phoneSizeKept')
        : who.restoreMinutes === 0
          ? t('mobile.phoneSizeNow')
          : t('mobile.phoneSize', { minutes: who.restoreMinutes ?? 5 })
      : undefined
    const renderTab = (tab: PaneTab, active: boolean) => {
      if (tab.kind === 'agent') return <AgentPane store={store} tab={tab} active={active} mobile />
      if (tab.kind === 'file') return <FileView store={store} tab={tab} readOnly={who.kind === 'device'} />
      if (tab.kind === 'device') return <DevicePane store={store} tab={tab} active={active} mobile />
      if (tab.kind === 'log') return <LogPane store={store} tab={tab} active={active} />
      if (tab.kind === 'files') return <FilesPane store={store} tab={tab} />
      if (tab.kind === 'remote-file') return <RemoteFileView store={store} tab={tab} />
      if (tab.kind === 'view') return <MobileView store={store} tab={tab} active={active} />
      if (tab.kind === 'scene') return <ScenePane store={store} tab={tab} active={active} />
      if (tab.kind === 'screen') return <ScreenPane store={store} tab={tab} active={active} mobile {...screenDeps} />
      if (tab.kind === 'browser') return <BrowserPane store={store} tab={tab} active={active} />
      // 맥의 좁은 창에서는 페이지를 바로 놓을 수 있다.
      if (tab.kind === 'space')
        return window.pitter?.browser ? (
          <SpacePane store={store} tab={tab} active={active} />
        ) : (
          <MobileSpacePane store={store} tab={tab} active={active} />
        )
      // 폰에서는 분할 칸을 하나씩 보인다. 보이는 칸만 붙여 폰 크기가 그 칸에만 걸리게 한다.
      const pane = shownPane(tab)
      return pane ? (
        <TerminalPane
          key={`${pane.hostId}/${pane.terminalId}`}
          store={store}
          pane={pane}
          active={active}
          focus={false}
          mobile
          phone={phone}
          {...(note ? { note } : {})}
        />
      ) : null
    }
    return <MobileApp store={store} who={who} lang={lang} onLang={onLang} renderTab={renderTab} />
  }
  return (
    <App
      store={store}
      version={version}
      who={who}
      lang={lang}
      onLang={onLang}
      renderTab={(tab, active, focused) =>
        tab.kind === 'agent' ? (
          <AgentPane store={store} tab={tab} active={active} />
        ) : tab.kind === 'file' ? (
          <FileView store={store} tab={tab} />
        ) : tab.kind === 'device' ? (
          <DevicePane store={store} tab={tab} active={active} />
        ) : tab.kind === 'log' ? (
          <LogPane store={store} tab={tab} active={active} />
        ) : tab.kind === 'files' ? (
          <FilesPane store={store} tab={tab} />
        ) : tab.kind === 'remote-file' ? (
          <RemoteFileView store={store} tab={tab} />
        ) : tab.kind === 'scene' ? (
          <ScenePane store={store} tab={tab} active={active} />
        ) : tab.kind === 'screen' ? (
          <ScreenPane store={store} tab={tab} active={active} {...screenDeps} />
        ) : tab.kind === 'browser' ? (
          <BrowserPane store={store} tab={tab} active={active} focused={focused} />
        ) : tab.kind === 'space' ? (
          <SpacePane store={store} tab={tab} active={active} />
        ) : tab.kind === 'view' ? null : ( // 작업 화면은 App이 그린다.
          <SplitView
            tab={tab}
            onSelect={(pane) => store.showPane(tab.id, pane)}
            onSplit={(pane, direction) => void store.splitPane(tab.id, direction, pane).catch(store.notify)}
            onZoom={() => store.togglePaneZoom(tab.id)}
            onSwitch={(pane) => {
              const action = store.terminalMemory(pane).switchView
              if (!action) return false
              if (!action.disabled) action.run()
              return true
            }}
            onTabDrop={store.dropPane}
            onResize={(sizes, layout) => store.resizePanes(tab.id, sizes, layout)}
            renderPane={(pane, selected) => (
              // 서버는 등록한 기기를 폭과 상관없이 폰으로 붙인다. 화면도 같게 보아야 회전 뒤 크기가 맞는다.
              <TerminalPane
                store={store}
                pane={pane}
                active={active}
                tab={tab}
                focus={focused && selected}
                phone={who.kind === 'device'}
                keys={keys}
              />
            )}
          />
        )
      }
    />
  )
}

// 폰에서 연 빌드는 홈 화면 앱(PWA)으로 설치할 수 있게 서비스 워커를 둔다.
if (
  shouldRegister({
    token: !!sessionToken(),
    mock,
    dev: import.meta.env.DEV,
    remote: window.pitter?.remote === true,
    supported: 'serviceWorker' in navigator,
  })
)
  addEventListener('load', registerServiceWorker)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
