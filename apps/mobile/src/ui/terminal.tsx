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

/** With the library's default type argument, no props can be given. */
type Page = NativeWebView<object>

export type TerminalControl = {
  view: PaneView
  latch: Latch
  turn(mod: Mod): void
  send(m: ToPage): void
  fontSize: TerminalFont
  setFontSize(n: TerminalFont): void
  /** The text so far. */
  text(): Promise<string>
  /** What to connect to the WebView. */
  page: { ref: React.RefObject<Page | null>; look: Look; receive(m: FromPage): void }
}

/** A handle for attaching and driving one terminal. TerminalView does the drawing. When the terminal changes, change the screen's key too. */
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
  // Look changes are sent as a message. Changing the address would reload the page from scratch.
  const [source] = useState(() => ({ html: PAGE.replace('__LOOK__', () => JSON.stringify(look)) }))
  return (
    <NativeWebView<object>
      ref={ref}
      source={source}
      onMessage={(e: WebViewMessageEvent) => receive(JSON.parse(e.nativeEvent.data) as FromPage)}
      // Terminal text cannot take this page elsewhere.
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
