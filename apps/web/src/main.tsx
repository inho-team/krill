import type { WhoAmI } from '@krill/protocol'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import { AgentPane } from './agent/AgentPane.js'
import { claimDevice, createHttpClient, deviceWhoami, sessionToken, type KrillClient } from './api/client.js'
import { createMockClient } from './api/mock.js'
import { createKrillStore, useKrill, type KrillStore, type Tab } from './api/store.js'
import { I18nProvider, pickDefaultLanguage, useI18n, type Lang } from './i18n/index.js'
import { FileView } from './git/FileView.js'
import { MobileApp } from './mobile/MobileApp.js'
import { SettingsProvider } from './settings/SettingsProvider.js'
import { PairScreen } from './mobile/PairScreen.js'
import { registerServiceWorker, shouldRegister } from './pwa/register.js'
import { shouldPhoneFit, useMobileLayout } from './mobile/layout.js'
import { SplitView } from './terminal/SplitView.js'
import { TerminalPane } from './terminal/TerminalPane.js'
import './theme/fonts.js'
import './theme/tokens.css'

const params = new URLSearchParams(location.search)
const mock = params.get('mock') === '1'
const version = window.krill?.appVersion ?? '0.0.0-dev'

/** 앱 상태: 서버에 붙었거나(ready), 폰 등록이 필요하거나(pair), 아직 묻는 중. */
type Boot = { kind: 'loading' } | { kind: 'pair' } | { kind: 'ready'; store: KrillStore; who: WhoAmI }

const ready = (client: KrillClient, who: WhoAmI): Boot => ({ kind: 'ready', store: createKrillStore(client), who })

/**
 * 맥북 창(세션 토큰)은 바로 붙는다. 토큰이 없으면 외부(폰)에서 연 것이라 기기 쿠키를 확인하고,
 * 등록 전이면 등록 화면을 보인다.
 */
async function boot(): Promise<Boot> {
  if (mock) {
    const client = createMockClient(params.get('device') === '1')
    return ready(client, await client.whoami())
  }
  if (sessionToken()) return ready(createHttpClient(), { kind: 'local' })
  const who = await deviceWhoami()
  return who ? ready(createHttpClient(), who) : { kind: 'pair' }
}

function Root() {
  const [lang, setLang] = useState<Lang>(
    () =>
      (params.get('lang') as Lang | null) ??
      (localStorage.getItem('krill.lang') as Lang | null) ??
      pickDefaultLanguage(navigator.language),
  )
  const [state, setState] = useState<Boot>({ kind: 'loading' })
  useEffect(() => {
    boot().then(setState, () => setState({ kind: 'pair' }))
  }, [])
  // html lang은 글꼴 선택과 줄바꿈에 쓰이므로 화면 언어와 맞춘다.
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const pickLang = (l: Lang) => {
    localStorage.setItem('krill.lang', l)
    setLang(l)
  }
  return (
    <I18nProvider lang={lang}>
      {state.kind === 'pair' && (
        <PairScreen
          code={params.get('code') ?? ''}
          claim={(code, name) => claimDevice(code, name)}
          onDone={(who) => {
            // 등록 코드는 일회용이라 주소창에서 지운다.
            history.replaceState(null, '', '/')
            setState(ready(createHttpClient(), who))
          }}
        />
      )}
      {state.kind === 'ready' && <Ready store={state.store} who={state.who} lang={lang} onLang={pickLang} />}
    </I18nProvider>
  )
}

/** 설정·사용량을 화면 전체에 준다. */
function Ready(props: { store: KrillStore; who: WhoAmI; lang: Lang; onLang(l: Lang): void }) {
  const hosts = useKrill(props.store, (s) => s.hosts)
  return (
    <SettingsProvider client={props.store.client} hosts={hosts} notify={props.store.notify}>
      <Shell {...props} />
    </SettingsProvider>
  )
}

/** 폭으로 화면을 고른다. 폰 크기 맞춤은 등록한 기기의 모바일 화면에서만 한다. */
function Shell({ store, who, lang, onLang }: { store: KrillStore; who: WhoAmI; lang: Lang; onLang(l: Lang): void }) {
  const { t } = useI18n()
  const mobile = useMobileLayout()
  const phone = shouldPhoneFit(who, mobile)
  useEffect(() => {
    if (location.pathname === '/pair') history.replaceState(null, '', '/')
  }, [])
  if (mobile) {
    const note = phone
      ? who.keepPhoneSize
        ? t('mobile.phoneSizeKept')
        : t('mobile.phoneSize', { minutes: who.restoreMinutes ?? 5 })
      : undefined
    const renderTab = (tab: Tab, active: boolean) => {
      if (tab.kind === 'agent') return <AgentPane store={store} tab={tab} active={active} mobile />
      if (tab.kind === 'file') return <FileView client={store.client} tab={tab} notify={store.notify} />
      // 폰에서는 분할 칸 중 마지막 칸만 보인다.
      const pane = tab.panes.at(-1)
      return pane ? (
        <TerminalPane
          key={`${pane.hostId}/${pane.terminalId}`}
          store={store}
          pane={pane}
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
      renderTab={(tab, active) =>
        tab.kind === 'agent' ? (
          <AgentPane store={store} tab={tab} active={active} />
        ) : tab.kind === 'file' ? (
          <FileView client={store.client} tab={tab} notify={store.notify} />
        ) : (
          <SplitView
            tab={tab}
            onResize={(sizes) => store.resizePanes(tab.id, sizes)}
            renderPane={(pane, i) => (
              <TerminalPane store={store} pane={pane} focus={active && i === tab.panes.length - 1} />
            )}
          />
        )
      }
    />
  )
}

// 폰에서 연 빌드는 홈 화면 앱(PWA)으로 설치할 수 있게 서비스 워커를 둔다.
if (
  shouldRegister({ token: !!sessionToken(), mock, dev: import.meta.env.DEV, supported: 'serviceWorker' in navigator })
)
  addEventListener('load', registerServiceWorker)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
