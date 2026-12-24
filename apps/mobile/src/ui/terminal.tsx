import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useColorScheme } from 'react-native'
import { WebView as NativeWebView, type WebViewMessageEvent } from 'react-native-webview'
import { useConnection } from '../connection/provider'
import { terminalFont } from '../state/device-prefs'
import { Pane, type PaneView, type TerminalRef } from '../state/pane'
import type { FromPage, Look, TerminalFont, ToPage } from '../terminal/bridge'
import { NO_LATCH, turnLatch, type Latch, type Mod } from '../terminal/keys'
import { PAGE } from '../terminal/page.generated'
import { useColors } from './theme'

/** 라이브러리의 기본 타입 인자로는 어떤 속성도 줄 수 없다. */
type Page = NativeWebView<object>

export type TerminalControl = {
  view: PaneView
  latch: Latch
  turn(mod: Mod): void
  send(m: ToPage): void
  fontSize: TerminalFont
  setFontSize(n: TerminalFont): void
  /** 지금까지의 글. */
  text(): Promise<string>
  /** WebView에 이을 것. */
  page: { ref: React.RefObject<Page | null>; look: Look; receive(m: FromPage): void }
}

/** 터미널 하나를 붙이고 다루는 손잡이. 그리는 일은 TerminalView가 한다. 터미널이 바뀌면 화면의 key도 바꾼다. */
export function useTerminal(terminal: TerminalRef): TerminalControl {
  const { live } = useConnection()
  const light = useColorScheme() === 'light'
  const [fontSize, setFontSize] = useState(terminalFont)
  const [latch, setLatch] = useState(NO_LATCH)
  const ref = useRef<Page>(null)
  const asked = useRef<((text: string) => void)[]>([])
  const look = useMemo<Look>(() => ({ light, fontSize }), [light, fontSize])

  const send = useCallback((m: ToPage) => {
    ref.current?.injectJavaScript(`window.pitter&&pitter(${JSON.stringify(m)});true`)
  }, [])
  const [pane] = useState(() => new Pane(live, terminal))
  useEffect(
    () =>
      pane.open({
        snapshot: (s) => send({ type: 'snapshot', ...s }),
        write: (data) => send({ type: 'write', data }),
      }),
    [pane, send],
  )
  useEffect(() => send({ type: 'look', look }), [send, look])

  const receive = (m: FromPage) => {
    switch (m.type) {
      case 'ready':
        setLatch(NO_LATCH)
        return pane.ready({ cols: m.cols, rows: m.rows })
      case 'size':
        return pane.resize({ cols: m.cols, rows: m.rows })
      case 'input':
        return void pane.input(m.data)
      case 'latch':
        return setLatch(m.latch)
      case 'text':
        for (const done of asked.current.splice(0)) done(m.text)
    }
  }
  const view = useSyncExternalStore(pane.subscribe, () => pane.view)
  return {
    view,
    latch,
    turn: (mod) => {
      const next = turnLatch(latch, mod)
      setLatch(next)
      send({ type: 'latch', latch: next })
    },
    send,
    fontSize,
    setFontSize,
    text: () =>
      new Promise((done) => {
        asked.current.push(done)
        send({ type: 'text' })
      }),
    page: { ref, look, receive },
  }
}

export function TerminalView({ page }: { page: TerminalControl['page'] }) {
  const colors = useColors()
  const { ref, look, receive } = page
  // 모양이 바뀌면 메시지로 알린다. 주소를 바꾸면 페이지가 처음부터 다시 뜬다.
  const [source] = useState(() => ({ html: PAGE.replace('__LOOK__', () => JSON.stringify(look)) }))
  return (
    <NativeWebView<object>
      ref={ref}
      source={source}
      onMessage={(e: WebViewMessageEvent) => receive(JSON.parse(e.nativeEvent.data) as FromPage)}
      // 터미널 글이 이 페이지를 다른 곳으로 옮기지 못한다.
      originWhitelist={['about:*']}
      onShouldStartLoadWithRequest={(r) => r.url === 'about:blank'}
      setSupportMultipleWindows={false}
      onContentProcessDidTerminate={() => ref.current?.reload()}
      onRenderProcessGone={() => ref.current?.reload()}
      style={{ flex: 1, backgroundColor: colors.canvas }}
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      textZoom={100}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      hideKeyboardAccessoryView
      keyboardDisplayRequiresUserAction={false}
      webviewDebuggingEnabled={__DEV__}
    />
  )
}
