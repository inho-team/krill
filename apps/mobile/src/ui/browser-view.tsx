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
import { AskSheet } from './ask-sheet'
import type { DeviceControl } from './device-view'
import { Choice } from './field'
import { Button, Card } from './parts'
import { encode, NativeSocket } from './screen-view'
import { Text, useColors } from './theme'

export type BrowserControl = {
  view: View_
  send(inputs: DeviceInput[]): void
  answer(id: string, value: PromptAnswer): void
  resize(width: number, height: number): void
  reopen(): void
  /** Receives the pressed spot while picking an element. Always the same function. */
  pick(choose: ((at: Point) => void) | undefined): void
  page: DeviceControl['page']
}

/** A handle for attaching and driving one page. With control, this phone is in control. Attached only while this screen is in front. */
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
          `${c.origin.replace(/^http/, 'ws')}/api/v1/browser-ws?page=${encodeURIComponent(pageId)}&files=1`,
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
    pick: session.pick,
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
/** Turns true briefly when the count goes up. */
export function useBrief(count: number): boolean {
  const [past, setPast] = useState(count)
  useEffect(() => {
    if (count === past) return
    const timer = setTimeout(() => setPast(count), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [count, past])
  return count > past
}

/** An alert, list or date the page asked for. The phone asks in place of the window that would open on the computer. */
export function PromptSheet({
  prompt,
  host,
  onAnswer,
}: {
  prompt: Exclude<BrowserPrompt, { kind: 'file' }>
  /** The page that asked. Shown along with it, so it does not look like Pitter is asking. */
  host: string
  onAnswer(value: PromptAnswer): void
}) {
  const colors = useColors()
  const [value, setValue] = useState(prompt.kind === 'input' ? prompt.value : '')
  // Keep the first value, so the web view does not reload the document on every change.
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
    <AskSheet
      title={title}
      onClose={() => onAnswer(false)}
      actions={
        <>
          {dialog !== 'alert' && <Button label={t('browser.ask.cancel')} onPress={() => onAnswer(false)} />}
          {ok !== undefined && <Button kind="primary" label={t('browser.ask.ok')} onPress={() => onAnswer(ok)} />}
        </>
      }
    >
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
        // For date, time and color pickers, the web view's input brings up the operating system's own.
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
    </AskSheet>
  )
}
