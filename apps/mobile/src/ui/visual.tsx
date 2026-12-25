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
import { PALETTES, SIZES } from './tokens'

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; page: VisualPage; turn: number }
  | { kind: 'reason'; reason: 'missing' | 'unreadable' | 'unsupported' | 'failed' }

const FIRST_HEIGHT = 160

/** 문서는 자기 창에 메시지를 보낸다(폰에는 바깥 창이 없다). 그것을 앱으로 넘긴다. */
const BRIDGE = `window.addEventListener('message',function(e){try{window.ReactNativeWebView.postMessage(JSON.stringify(e.data))}catch(_){}});true`

/**
 * 그림 하나를 띄우는 격리된 틀. 그림은 믿지 않는 코드다.
 * 다른 곳으로 옮겨 가지 못하고, 쿠키와 저장소를 남기지 못하고, 창을 열지 못한다. 앱에는 높이와 링크만 알린다.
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
  /** 숫자면 내용에 맞춘 높이, 'fill'이면 자리를 채우고 안에서 스크롤한다. */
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
    // 그림의 스크립트도 이 메시지를 꾸며 보낼 수 있다. 바로 열지 않고 사람에게 묻는다.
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

/** 답 안의 그림 하나: 제목 줄, 격리된 틀, 보여 줄 수 없을 때의 까닭. */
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
    const theme = visualTheme(light ? PALETTES.light : PALETTES.dark, light)
    source.visual({ hostId, sessionId }, file, { lang, theme }, stop.signal).then(
      (v) => {
        if (stop.signal.aborted) return
        setLink(undefined)
        setState(v.ok ? { kind: 'ready', page: v, turn: mine } : { kind: 'reason', reason: v.reason })
      },
      () => !stop.signal.aborted && setState({ kind: 'reason', reason: 'failed' }),
    )
  }, [source, over, hostId, sessionId, file, light])
  // 화면의 밝기가 바뀌면 그 색으로 다시 받는다.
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
