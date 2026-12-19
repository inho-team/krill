import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import { AgentPane } from './agent/AgentPane.js'
import { createHttpClient } from './api/client.js'
import { createMockClient } from './api/mock.js'
import { createKrillStore } from './api/store.js'
import { I18nProvider, pickDefaultLanguage, type Lang } from './i18n/index.js'
import { SplitView } from './terminal/SplitView.js'
import { TerminalPane } from './terminal/TerminalPane.js'
import './theme/fonts.js'
import './theme/tokens.css'

const params = new URLSearchParams(location.search)
const client = params.get('mock') === '1' ? createMockClient() : createHttpClient()
const store = createKrillStore(client)
const version = window.krill?.appVersion ?? '0.0.0-dev'

function Root() {
  const [lang] = useState<Lang>(
    () =>
      (params.get('lang') as Lang | null) ??
      (localStorage.getItem('krill.lang') as Lang | null) ??
      pickDefaultLanguage(navigator.language),
  )
  // html lang은 글꼴 선택과 줄바꿈에 쓰이므로 화면 언어와 맞춘다.
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  return (
    <I18nProvider lang={lang}>
      <App
        store={store}
        version={version}
        renderTab={(tab, active) =>
          tab.kind === 'agent' ? (
            <AgentPane store={store} tab={tab} active={active} />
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
    </I18nProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
