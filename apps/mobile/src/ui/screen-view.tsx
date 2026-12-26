import type { ScreenInput } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import { WebView as NativeWebView, type WebViewMessageEvent } from 'react-native-webview'
import type { Credentials } from '../connection/api'
import { useConnection } from '../connection/provider'
import type { FromPage, ToPage } from '../screen/bridge'
import { PAGE } from '../screen/page.generated'
import {
  canWatchScreen,
  ScreenSession,
  type ScreenDeps,
  type ScreenSocket,
  type ScreenView as View,
} from '../state/screen'

/** With the library's default type argument, no props can be given. */
type Page = NativeWebView<object>

/** React Native's WebSocket takes request headers as its third argument. The token does not go in the address. */
export const NativeSocket = WebSocket as unknown as new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => ScreenSocket

const openSocket = (c: Credentials, hostId: string): ScreenSocket =>
  new NativeSocket(`${c.origin.replace(/^http/, 'ws')}/api/v1/screen-ws?host=${encodeURIComponent(hostId)}`, [], {
    headers: { authorization: `Bearer ${c.token}` },
  })

const CHUNK = 0x8000
/** Turns frame bytes into text to pass to the page. */
export function encode(b: ArrayBuffer): string {
  const bytes = new Uint8Array(b)
  let text = ''
  for (let i = 0; i < bytes.length; i += CHUNK)
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])
  return btoa(text)
}

/** The empty area before the screen is first drawn. Nothing attaches before that. */
const IDLE: ScreenDeps = {
  socket: () => {
    throw new Error('not registered')
  },
  toPage: () => undefined,
  encode: () => '',
  canWatch: () => false,
}

export type ScreenControl = {
  view: View
  send(inputs: ScreenInput[]): void
  reopen(): void
  /** Undoes the zoom and shows the whole screen. */
  fit(): void
  /** What to connect to the WebView. */
  page: { ref: React.RefObject<Page | null>; receive(m: FromPage): void }
}

/** A handle for attaching and driving one computer screen. Attached only while this screen is in front. */
export function useScreen(hostId: string): ScreenControl {
  const { session: paired, lists } = useConnection()
  const c = paired.kind === 'paired' ? paired.credentials : undefined
  const ref = useRef<Page>(null)
  const toPage = useCallback((m: ToPage) => {
    ref.current?.injectJavaScript(`window.pitterScreen&&pitterScreen(${JSON.stringify(m)});true`)
  }, [])
  const [session] = useState(() => new ScreenSession(IDLE))
  const watch = canWatchScreen(lists.hosts?.find((h) => h.id === hostId))
  // Plug in the current registration before attaching.
  useLayoutEffect(() => {
    session.use({
      socket: () => {
        if (!c) throw new Error('not registered')
        return openSocket(c, hostId)
      },
      toPage,
      encode,
      canWatch: () => watch,
    })
  }, [session, c, hostId, toPage, watch])
  const paid = c !== undefined
  // Disconnect when another screen covers it or the app goes to the background, so no pressed key is left on that computer.
  useFocusEffect(
    useCallback(() => {
      if (!paid) return
      const turn = (state: string | null | undefined) => (state === 'active' ? session.start() : session.stop())
      turn(AppState.currentState)
      const sub = AppState.addEventListener('change', turn)
      return () => {
        sub.remove()
        session.stop()
      }
    }, [session, paid]),
  )
  const view = useSyncExternalStore(session.subscribe, () => session.view)
  return {
    view,
    send: (inputs) => session.send(inputs),
    reopen: () => session.reopen(),
    fit: () => toPage({ type: 'fit' }),
    page: { ref, receive: (m) => session.fromPage(m) },
  }
}

/**
 * The value for loading the bundled page into the WebView.
 * Android treats a page loaded without an address as an insecure origin and does not provide VideoDecoder. So attach an https
 * address that goes nowhere. The page's CSP blocks all outside requests.
 */
export const pageSource = (html: string) =>
  Platform.OS === 'android' ? { html, baseUrl: 'https://pitter.invalid/' } : { html }

const SOURCE = pageSource(PAGE)

export function ScreenView({ page }: { page: ScreenControl['page'] }) {
  const { ref, receive } = page
  return (
    <NativeWebView<object>
      ref={ref}
      source={SOURCE}
      onMessage={(e: WebViewMessageEvent) => receive(JSON.parse(e.nativeEvent.data) as FromPage)}
      originWhitelist={['about:*']}
      onShouldStartLoadWithRequest={(r) => r.url === 'about:blank'}
      setSupportMultipleWindows={false}
      onContentProcessDidTerminate={() => ref.current?.reload()}
      onRenderProcessGone={() => ref.current?.reload()}
      style={{ flex: 1, backgroundColor: '#000' }}
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      textZoom={100}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      allowsLinkPreview={false}
      webviewDebuggingEnabled={__DEV__}
    />
  )
}
