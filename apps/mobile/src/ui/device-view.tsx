import type { DeviceInput } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { WebView as NativeWebView, type WebViewMessageEvent } from 'react-native-webview'
import { devices } from '../connection/api'
import { useConnection } from '../connection/provider'
import type { FromPage, ToPage } from '../device/bridge'
import { PAGE } from '../device/page.generated'
import { DeviceSession, type DeviceDeps, type DeviceView as View } from '../state/device'
import { encode, NativeSocket, pageSource } from './screen-view'

type Page = NativeWebView<object>

/** The empty area before the screen is first drawn. Nothing attaches before that. */
const IDLE: DeviceDeps = {
  open: async () => {
    throw new Error('not registered')
  },
  socket: () => {
    throw new Error('not registered')
  },
  toPage: () => undefined,
  encode: () => '',
  needsH264: false,
}

export type DeviceControl = {
  view: View
  send(inputs: DeviceInput[]): void
  reopen(): void
  page: { ref: React.RefObject<Page | null>; receive(m: FromPage): void }
}

/** A handle for attaching and driving one device screen. Attached only while this screen is in front. */
export function useDevice(hostId: string, deviceId: string): DeviceControl {
  const { session: paired } = useConnection()
  const c = paired.kind === 'paired' ? paired.credentials : undefined
  const api = useMemo(() => (c ? devices(fetch, c, hostId) : undefined), [c, hostId])
  const ref = useRef<Page>(null)
  const toPage = useCallback((m: ToPage) => {
    ref.current?.injectJavaScript(`window.pitterDevice&&pitterDevice(${JSON.stringify(m)});true`)
  }, [])
  const [session] = useState(() => new DeviceSession(IDLE))
  useLayoutEffect(() => {
    if (!c || !api) return
    session.use({
      open: () => api.open(deviceId),
      // React Native's WebSocket accepts request headers. The token does not go in the address.
      socket: (id) =>
        new NativeSocket(
          `${c.origin.replace(/^http/, 'ws')}/api/v1/device-ws?session=${encodeURIComponent(id)}&h264=1`,
          [],
          { headers: { authorization: `Bearer ${c.token}` } },
        ),
      toPage,
      encode,
      needsH264: deviceId.startsWith('android:'),
    })
  }, [session, c, api, deviceId, toPage])
  const paid = c !== undefined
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
    page: { ref, receive: (m) => session.fromPage(m) },
  }
}

const SOURCE = pageSource(PAGE)

export function DeviceView({ page }: { page: DeviceControl['page'] }) {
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
