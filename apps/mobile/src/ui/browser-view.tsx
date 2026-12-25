import type { BrowserPrompt, DeviceInput } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, ScrollView, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { useConnection } from '../connection/provider'
import type { FromPage, ToPage } from '../device/bridge'
import { t } from '../i18n'
import { BrowserSession, type BrowserView as View_, type Point, type PromptAnswer } from '../state/browser'
import { pickerAnswer, pickerPage } from '../state/picker'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import type { DeviceControl } from './device-view'
import { Choice } from './field'
import { Button, Card } from './parts'
import { encode, NativeSocket } from './screen-view'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export type BrowserControl = {
  view: View_
  send(inputs: DeviceInput[]): void
  answer(id: string, value: PromptAnswer): void
  resize(width: number, height: number): void
  reopen(): void
  page: DeviceControl['page']
}

/** 페이지 하나를 붙이고 다루는 손잡이. control이면 이 폰이 조작한다. 이 화면이 앞에 보일 때만 붙는다. */
export function useBrowser(
  pageId: string,
  control: boolean,
  point: Point | undefined,
  onTouch: () => void,
): BrowserControl {
  const { session: paired } = useConnection()
  const c = paired.kind === 'paired' ? paired.credentials : undefined
  const ref: DeviceControl['page']['ref'] = useRef(null)
  const [session] = useState(() => new BrowserSession())
  useLayoutEffect(() => {
    if (!c) return
    session.use({
      socket: () =>
        new NativeSocket(
          `${c.origin.replace(/^http/, 'ws')}/api/v1/browser-ws?page=${encodeURIComponent(pageId)}`,
          [],
          {
            headers: { authorization: `Bearer ${c.token}` },
          },
        ),
      toPage: (m: ToPage) =>
        ref.current?.injectJavaScript(`window.pitterDevice&&pitterDevice(${JSON.stringify(m)});true`),
      encode,
    })
  }, [session, c, pageId])
  const x = point?.x
  const y = point?.y
  useLayoutEffect(
    () => session.mark(control, x === undefined || y === undefined ? undefined : { x, y }),
    [session, control, x, y],
  )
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
    answer: (id, value) => session.answer(id, value),
    resize: (w, h) => session.resize(w, h),
    reopen: () => session.reopen(),
    page: {
      ref,
      receive: (m: FromPage) => {
        if (m.type === 'send' && m.input.type === 'touch' && m.input.phase === 'begin') onTouch()
        session.fromPage(m)
      },
    },
  }
}

const NOTICE_MS = 4000
/** 횟수가 늘면 잠깐 참이 된다. */
export function useBrief(count: number): boolean {
  const [past, setPast] = useState(count)
  useEffect(() => {
    if (count === past) return
    const timer = setTimeout(() => setPast(count), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [count, past])
  return count > past
}

/** 페이지가 물은 경고 창, 목록, 날짜. 컴퓨터에 뜰 창을 폰에서 대신 묻는다. */
export function PromptSheet({
  prompt,
  host,
  onAnswer,
}: {
  prompt: BrowserPrompt
  /** 물은 페이지. Pitter가 묻는 것으로 보이지 않게 함께 보인다. */
  host: string
  onAnswer(value: PromptAnswer): void
}) {
  const colors = useColors()
  const insets = useWindowInsets()
  const [value, setValue] = useState(prompt.kind === 'input' ? prompt.value : '')
  // 값이 바뀔 때마다 웹뷰가 문서를 다시 읽지 않게 처음 것을 둔다.
  const [picker] = useState(() => ({
    html:
      prompt.kind === 'input'
        ? pickerPage(prompt, { background: colors.card, text: colors.strong, line: colors.lineControl })
        : '',
  }))
  const dialog = prompt.kind === 'dialog' ? prompt.dialog : undefined
  const title =
    prompt.kind === 'dialog'
      ? t('browser.ask.says', { host })
      : t(prompt.kind === 'select' ? 'browser.ask.option' : 'browser.ask.value')
  const ok = prompt.kind === 'input' ? value : prompt.kind === 'dialog' && dialog !== 'prompt' ? true : undefined
  return (
    <CoveredModal transparent animationType="fade" onRequestClose={() => onAnswer(false)}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' }}>
        <View
          accessibilityViewIsModal
          style={{
            alignSelf: 'center',
            width: '100%',
            maxWidth: 560,
            maxHeight: '80%',
            gap: SIZES['space.3'],
            padding: SIZES['space.4'],
            paddingBottom: SIZES['space.4'] + insets.bottom,
            borderTopLeftRadius: SIZES['radius.card'],
            borderTopRightRadius: SIZES['radius.card'],
            backgroundColor: colors.raised,
          }}
        >
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {title}
          </Text>
          {prompt.kind === 'dialog' && (
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
              <Text>{dialog === 'beforeunload' ? t('browser.ask.leave') : prompt.message}</Text>
              {dialog === 'prompt' && <Text color="muted">{t('browser.ask.noText')}</Text>}
            </ScrollView>
          )}
          {prompt.kind === 'select' && (
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
              <Card>
                {prompt.options.map((o, i) => (
                  <Choice
                    key={i}
                    first={i === 0}
                    label={o.label || ' '}
                    on={!!o.selected}
                    disabled={!!o.disabled}
                    onPress={() => onAnswer([i])}
                  />
                ))}
              </Card>
            </ScrollView>
          )}
          {prompt.kind === 'input' && (
            // 날짜, 시각, 색 고르개는 웹뷰의 글 칸이 운영체제의 것을 띄운다.
            <View style={{ height: 52 }}>
              <WebView<object>
                source={picker}
                originWhitelist={['about:*']}
                onShouldStartLoadWithRequest={(r) => r.url === 'about:blank'}
                onMessage={(e) => {
                  const next = pickerAnswer(e.nativeEvent.data)
                  if (next !== undefined) setValue(next)
                }}
                scrollEnabled={false}
                style={{ flex: 1, backgroundColor: 'transparent' }}
              />
            </View>
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SIZES['space.2'] }}>
            {dialog !== 'alert' && <Button label={t('browser.ask.cancel')} onPress={() => onAnswer(false)} />}
            {ok !== undefined && <Button kind="primary" label={t('browser.ask.ok')} onPress={() => onAnswer(ok)} />}
          </View>
        </View>
      </View>
    </CoveredModal>
  )
}
