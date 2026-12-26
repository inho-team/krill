import type { BrowserPage } from '@pitter/protocol'
import * as Clipboard from 'expo-clipboard'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { t } from '../i18n'
import { hostOf, type BrowserState, type Point } from '../state/browser'
import type { SessionRef } from '../state/views'
import { PromptSheet, useBrief, useBrowser } from './browser-view'
import { DeviceView } from './device-view'
import { useElementPick } from './element-pick'
import { FileSheet } from './file-sheet'
import { KeyButton } from './key-row'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { TypeSink, type TypeSinkHandle } from './type-sink'

/** The current address. While I am in control, it can be edited to go elsewhere. */
export function Address({ page, editable, onGo }: { page: BrowserPage; editable: boolean; onGo(url: string): void }) {
  const colors = useColors()
  const [text, setText] = useState(page.url)
  return (
    <TextInput
      accessibilityLabel={t('browser.address')}
      value={text}
      onChangeText={setText}
      onSubmitEditing={() => text.trim() && onGo(text.trim())}
      editable={editable}
      autoFocus={editable && page.url === ''}
      selectTextOnFocus
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="url"
      returnKeyType="go"
      numberOfLines={1}
      style={{
        minHeight: SIZES['size.touch'],
        paddingHorizontal: SIZES['space.3'],
        borderWidth: 1,
        borderColor: editable ? colors.lineControl : colors.lineSubtle,
        borderRadius: SIZES['radius.control'],
        backgroundColor: colors.card,
        color: editable ? colors.strong : colors.muted,
        fontSize: 16,
      }}
    />
  )
}

/** Covers the page while there is no image. */
function Cover({ state, onReopen }: { state: Exclude<BrowserState, 'live'>; onReopen(): void }) {
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: 'center',
        justifyContent: 'center',
        gap: SIZES['space.3'],
        backgroundColor: 'rgba(0,0,0,0.62)',
      }}
    >
      <Text accessibilityLiveRegion="polite" style={{ color: '#F2F2F0', textAlign: 'center' }}>
        {t(`browser.${state}`)}
      </Text>
      {state === 'lost' && <Button label={t('browser.reopen')} onPress={onReopen} />}
    </View>
  )
}

/** The live view of the page, and the row of buttons while in control. */
export function LivePage({
  page,
  control,
  point,
  typing,
  onTyping,
  busy,
  onBack,
  onReload,
  between,
  after,
  chat,
}: {
  page: BrowserPage
  control: boolean
  point: Point | undefined
  typing: boolean
  onTyping(on: boolean): void
  busy: boolean
  onBack(): void
  onReload(): void
  /** A button to add at the end of the row, between back and reload. */
  between?: ReactNode
  after?: ReactNode
  /** The chat to offer first for sending the picked element. */
  chat?: SessionRef | undefined
}) {
  const colors = useColors()
  const sink = useRef<TypeSinkHandle>(null)
  // Another field may have been pressed. Clear it, so the text is not compared with what was typed in the previous field.
  const web = useBrowser(page.id, control, point, () => sink.current?.clear())
  const [empties, setEmpties] = useState(0)
  const file = useBrief(web.view.files)
  const noPaste = useBrief(empties)
  const { state, prompt } = web.view
  const live = control && state === 'live'
  const element = useElementPick(page.id, web, live, chat)
  // Report only the size after the sheet closes, so the keyboard raised for the sheet does not shrink the page behind it.
  const asking = page.prompt !== undefined || !!element.sheet
  const [box, setBox] = useState({ width: 0, height: 0 })
  const fit = useEffectEvent(web.resize)
  useEffect(() => {
    if (!asking) fit(box.width, box.height)
  }, [asking, box])
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '')
    if (!text) return setEmpties((n) => n + 1)
    sink.current?.clear()
    // The server takes up to 5000 characters at a time.
    const all = Array.from(text)
    for (let i = 0; i < all.length; i += 2000) web.send([{ type: 'text', text: all.slice(i, i + 2000).join('') }])
  }
  const notice = file ? t('browser.file') : noPaste ? t('browser.noPaste') : undefined
  return (
    <>
      <View style={{ flex: 1, backgroundColor: '#000' }} onLayout={(e) => setBox(e.nativeEvent.layout)}>
        <DeviceView page={web.page} />
        {state !== 'live' && <Cover state={state} onReopen={web.reopen} />}
      </View>
      {(notice ?? element.sent) && (
        <Text
          kind="support"
          color={notice ? 'need' : 'muted'}
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'] }}
        >
          {notice ?? element.sent}
        </Text>
      )}
      {control && (
        <View style={{ backgroundColor: colors.raised, borderTopWidth: 1, borderTopColor: colors.lineSubtle }}>
          {element.bar || (
            <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}>
              <KeyButton
                on={typing}
                disabled={!live}
                accessibilityLabel={t('browser.keyboard')}
                accessibilityState={{ expanded: typing, disabled: !live }}
                onPress={() => (typing ? sink.current?.blur() : sink.current?.focus())}
              >
                {t('browser.keyboard')}
              </KeyButton>
              <KeyButton disabled={busy || !page.canGoBack} onPress={onBack}>
                {t('browser.back')}
              </KeyButton>
              {between}
              <KeyButton disabled={busy} onPress={onReload}>
                {t('browser.reload')}
              </KeyButton>
              <KeyButton
                disabled={element.off}
                accessibilityLabel={t('pick.start')}
                onPress={() => {
                  sink.current?.blur()
                  element.start()
                }}
              >
                {t('pick.button')}
              </KeyButton>
              <KeyButton disabled={!live} onPress={() => void paste()}>
                {t('browser.paste')}
              </KeyButton>
              <KeyButton disabled={!live} onPress={() => web.send([{ type: 'key', key: 'tab' }])}>
                tab
              </KeyButton>
              <KeyButton disabled={!live} onPress={() => web.send([{ type: 'key', key: 'escape' }])}>
                esc
              </KeyButton>
              {after}
            </ScrollView>
          )}
          <TypeSink ref={sink} live={live} onInput={web.send} onTyping={onTyping} />
        </View>
      )}
      {control && element.sheet}
      {control && prompt?.kind === 'file' && (
        <FileSheet
          key={prompt.id}
          prompt={prompt}
          live={live}
          host={hostOf(page.url)}
          onAnswer={(value) => web.answer(prompt.id, value)}
        />
      )}
      {control && prompt && prompt.kind !== 'file' && (
        <PromptSheet
          key={prompt.id}
          prompt={prompt}
          host={hostOf(page.url)}
          onAnswer={(value) => web.answer(prompt.id, value)}
        />
      )}
    </>
  )
}
