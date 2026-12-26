import { createHeightGovernor, readVisualMessage } from '@pitter/orca-client/visual-frame'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Linking, Pressable, useColorScheme, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { lang, t } from '../i18n'
import type { SessionRef } from '../state/views'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import { canAskLink, mayLoad, visualTheme, type VisualPage } from '../state/visual'
import { useChat } from './attach'
import { Button, Card } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; page: VisualPage; turn: number }
  | { kind: 'reason'; reason: 'missing' | 'unreadable' | 'unsupported' | 'failed' }

const FIRST_HEIGHT = 160

/** The document posts messages to its own window (there is no outer window on the phone). This passes them to the app. */
const BRIDGE = `window.addEventListener('message',function(e){try{window.ReactNativeWebView.postMessage(JSON.stringify(e.data))}catch(_){}});true`

/**
 * An isolated frame that shows one visual. The visual is untrusted code.
 * It cannot navigate elsewhere, keep cookies or storage, or open windows. It reports only its height and links to the app.
 */
function Frame({
  page,
  title,
  height,
  onHeight,
  onLink,
}: {
  page: VisualPage
  title: string
  /** A number is a height that fits the content; 'fill' fills the area and scrolls inside. */
  height: number | 'fill'
  onHeight?(px: number): void
  onLink(url: string): void
}) {
  const colors = useColors()
  const [governor] = useState(createHeightGovernor)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const source = useMemo(() => ({ html: page.page, baseUrl: 'about:blank' }), [page.page])
  const resize = (px: number) => {
    clearTimeout(timer.current)
    const d = governor.decide(px, Date.now())
    if (d.kind === 'apply') onHeight?.(d.height)
    else if (d.kind === 'defer') timer.current = setTimeout(() => resize(px), d.retryInMs)
  }
  const receive = (e: WebViewMessageEvent) => {
    let data: unknown
    try {
      data = JSON.parse(e.nativeEvent.data)
    } catch {
      return
    }
    const m = readVisualMessage(data, page.channel)
    if (m?.kind === 'size') resize(m.height)
    // The visual's script can forge this message too. Ask the person instead of opening it right away.
    else if (m?.kind === 'open-link' && canAskLink(page, m.url)) onLink(m.url)
  }
  return (
    <WebView
      accessibilityLabel={title}
      source={source}
      injectedJavaScriptBeforeContentLoaded={BRIDGE}
      onMessage={receive}
      originWhitelist={['about:*']}
      onShouldStartLoadWithRequest={mayLoad}
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      incognito
      cacheEnabled={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      allowFileAccess={false}
      geolocationEnabled={false}
      allowsLinkPreview={false}
      mediaPlaybackRequiresUserAction
      scrollEnabled={height === 'fill'}
      bounces={false}
      overScrollMode="never"
      textZoom={100}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      webviewDebuggingEnabled={__DEV__}
      style={[{ backgroundColor: colors.canvas }, height === 'fill' ? { flex: 1 } : { height }]}
    />
  )
}

function Tool({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingHorizontal: SIZES['space.2'] }}
    >
      <Text kind="support" color="accentText">
        {label}
      </Text>
    </Pressable>
  )
}

/** One visual in an answer: a title row, an isolated frame, and the reason when it cannot be shown. */
export function Visual({
  session,
  file,
  title = file,
  over = false,
}: {
  session: SessionRef
  file: string
  title?: string | undefined
  over?: boolean | undefined
}) {
  const colors = useColors()
  const insets = useWindowInsets()
  const light = useColorScheme() === 'light'
  const source = useChat()
  const { hostId, sessionId } = session
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [height, setHeight] = useState(FIRST_HEIGHT)
  const [big, setBig] = useState(false)
  const [link, setLink] = useState<string>()
  const reading = useRef<AbortController>(undefined)
  const turn = useRef(0)

  const load = useCallback(() => {
    reading.current?.abort()
    if (!source || over) return
    const stop = new AbortController()
    reading.current = stop
    turn.current += 1
    const mine = turn.current
    const theme = visualTheme(colors, light)
    source.visual({ hostId, sessionId }, file, { lang, theme }, stop.signal).then(
      (v) => {
        if (stop.signal.aborted) return
        setLink(undefined)
        setState(v.ok ? { kind: 'ready', page: v, turn: mine } : { kind: 'reason', reason: v.reason })
      },
      () => !stop.signal.aborted && setState({ kind: 'reason', reason: 'failed' }),
    )
  }, [source, over, hostId, sessionId, file, colors, light])
  // When the brightness or skin of the screen changes, fetch it again in those colors.
  useEffect(() => {
    load()
    return () => reading.current?.abort()
  }, [load])

  const asking = link && (
    <Card style={{ padding: SIZES['space.3'], gap: SIZES['space.2'] }}>
      <Text kind="support" color="muted">
        {t('visual.link')}
      </Text>
      <Text kind="location" color="strong" selectable>
        {link}
      </Text>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
        <View style={{ flex: 1 }}>
          <Button label={t('changes.cancel')} onPress={() => setLink(undefined)} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            kind="primary"
            label={t('visual.open')}
            onPress={() => {
              setLink(undefined)
              void Linking.openURL(link).catch(() => undefined)
            }}
          />
        </View>
      </View>
    </Card>
  )
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
        <Text kind="support" color="muted" numberOfLines={1} style={{ flex: 1 }}>
          {title}
        </Text>
        {!over && state.kind !== 'loading' && <Tool label={t('visual.refresh')} onPress={load} />}
        {state.kind === 'ready' && <Tool label={t('visual.expand')} onPress={() => setBig(true)} />}
      </View>
      {over || state.kind === 'reason' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
          <Text kind="support" color="muted">
            {t(`visual.${over ? 'over' : (state as State & { kind: 'reason' }).reason}`)}
          </Text>
          {!over && state.kind === 'reason' && state.reason === 'failed' && (
            <Tool label={t('visual.retry')} onPress={load} />
          )}
        </View>
      ) : (
        <View
          style={{ minHeight: height, borderRadius: SIZES['radius.control'], overflow: 'hidden' }}
          accessibilityLabel={state.kind === 'loading' ? t('common.loading') : undefined}
        >
          {state.kind === 'ready' && !big && (
            <Frame
              key={state.turn}
              page={state.page}
              title={title}
              height={height}
              onHeight={setHeight}
              onLink={setLink}
            />
          )}
        </View>
      )}
      {!big && asking}
      {state.kind === 'ready' && (
        <CoveredModal visible={big} animationType="fade" onRequestClose={() => setBig(false)}>
          <View
            style={{
              flex: 1,
              backgroundColor: colors.canvas,
              paddingTop: insets.top,
              paddingBottom: Math.max(insets.bottom, SIZES['space.3']),
              gap: SIZES['space.3'],
            }}
          >
            <Text kind="row-title" color="strong" numberOfLines={1} style={{ paddingHorizontal: SIZES['space.4'] }}>
              {title}
            </Text>
            {big && <Frame page={state.page} title={title} height="fill" onLink={setLink} />}
            <View style={{ paddingHorizontal: SIZES['space.4'], gap: SIZES['space.3'] }}>
              {asking}
              <Button label={t('common.close')} onPress={() => setBig(false)} />
            </View>
          </View>
        </CoveredModal>
      )}
    </View>
  )
}
