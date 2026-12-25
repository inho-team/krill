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

/** 라이브러리의 기본 타입 인자로는 어떤 속성도 줄 수 없다. */
type Page = NativeWebView<object>

/** React Native의 WebSocket은 셋째 인자로 요청 헤더를 받는다. 토큰을 주소에 넣지 않는다. */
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
/** 프레임 바이트를 페이지에 넘길 글로 바꾼다. */
export function encode(b: ArrayBuffer): string {
  const bytes = new Uint8Array(b)
  let text = ''
  for (let i = 0; i < bytes.length; i += CHUNK)
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[])
  return btoa(text)
}

/** 화면이 처음 그려지기 전의 빈 자리. 그 전에는 붙지 않는다. */
const IDLE: ScreenDeps = {
  socket: () => {
    throw new Error('등록이 없다')
  },
  toPage: () => undefined,
  encode: () => '',
  canWatch: () => false,
}

export type ScreenControl = {
  view: View
  send(inputs: ScreenInput[]): void
  reopen(): void
  /** 확대를 풀고 화면 전체를 보인다. */
  fit(): void
  /** WebView에 이을 것. */
  page: { ref: React.RefObject<Page | null>; receive(m: FromPage): void }
}

/** 컴퓨터 화면 하나를 붙이고 다루는 손잡이. 이 화면이 앞에 보일 때만 붙는다. */
export function useScreen(hostId: string): ScreenControl {
  const { session: paired, lists } = useConnection()
  const c = paired.kind === 'paired' ? paired.credentials : undefined
  const ref = useRef<Page>(null)
  const toPage = useCallback((m: ToPage) => {
    ref.current?.injectJavaScript(`window.pitterScreen&&pitterScreen(${JSON.stringify(m)});true`)
  }, [])
  const [session] = useState(() => new ScreenSession(IDLE))
  const watch = canWatchScreen(lists.hosts?.find((h) => h.id === hostId))
  // 붙기 전에 지금의 등록을 끼운다.
  useLayoutEffect(() => {
    session.use({
      socket: () => {
        if (!c) throw new Error('등록이 없다')
        return openSocket(c, hostId)
      },
      toPage,
      encode,
      canWatch: () => watch,
    })
  }, [session, c, hostId, toPage, watch])
  const paid = c !== undefined
  // 다른 화면에 가려지거나 앱이 뒤로 가면 끊는다. 눌린 키가 그 컴퓨터에 남지 않게 한다.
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
 * 앱에 든 페이지를 WebView에 넣을 값.
 * Android는 주소 없이 넣은 페이지를 안전하지 않은 출처로 보고 VideoDecoder를 주지 않는다. 그래서 어디로도 가지 않는
 * https 주소를 붙인다. 페이지의 CSP가 바깥 요청을 모두 막는다.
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
