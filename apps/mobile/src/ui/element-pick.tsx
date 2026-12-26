import type { PickedElement } from '@pitter/protocol'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { Image, ScrollView, View } from 'react-native'
import { pagePick, type PagePick } from '../connection/page-pick'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import type { Point } from '../state/browser'
import {
  chatChoices,
  chosenChat,
  inside,
  messageOf,
  outside,
  pickProblem,
  sending,
  type Picked,
} from '../state/page-pick'
import type { SessionRef } from '../state/views'
import { AskSheet } from './ask-sheet'
import { useBrief, type BrowserControl } from './browser-view'
import { Check, Field, Picker } from './field'
import { KeyButton } from './key-row'
import { Problem } from './knowledge-parts'
import { Button } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'
import { useKeyboardOpen } from './use-keyboard'
import { useWork } from './use-work'

/** Picks one element on the page and sends it to a chat with a message. first: the chat to choose first (the session that made the space). */
export function useElementPick(pageId: string, web: BrowserControl, live: boolean, first?: SessionRef) {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? pagePick(fetch, c) : undefined), [c])
  const [picking, setPicking] = useState(false)
  const [found, setFound] = useState<PickedElement>()
  const [misses, setMisses] = useState(0)
  const [sent, setSent] = useState(0)
  const missed = useBrief(misses)
  const told = useBrief(sent)
  const work = useWork((e) => pickProblem(t, e))
  const press = useEffectEvent((at: Point) => {
    if (!api || work.busy) return
    work.run(async () => {
      const element = await api.at(pageId, at)
      if (element) setFound(element)
      else setMisses((n) => n + 1)
    })
  })
  const { pick } = web
  const on = picking && !found
  useEffect(() => {
    if (!on) return
    pick((at) => press(at))
    return () => pick(undefined)
  }, [on, pick])
  const stop = () => {
    setPicking(false)
    setFound(undefined)
  }
  return {
    /** A brief notice after sending. */
    sent: told ? t('pick.sent') : undefined,
    off: !live,
    start: () => setPicking(true),
    /** Shown in place of the button row while picking. Adding a row would change the page size and shift the pressed spot. */
    bar: picking && (
      <PickBar
        problem={work.problem || (missed && !work.busy ? t('pick.missed') : '')}
        busy={work.busy}
        onStop={stop}
      />
    ),
    sheet: found && api && (
      <ElementSheet
        pageId={pageId}
        element={found}
        api={api}
        first={first}
        onClose={stop}
        onSent={() => {
          stop()
          setSent((n) => n + 1)
        }}
      />
    ),
  }
}

function PickBar({ problem, busy, onStop }: { problem: string; busy: boolean; onStop(): void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: SIZES['size.touch'] }}>
      <Text
        kind="support"
        color={problem ? 'need' : 'muted'}
        numberOfLines={2}
        accessibilityLiveRegion="polite"
        style={{ flex: 1, paddingLeft: SIZES['space.4'] }}
      >
        {problem || t(busy ? 'pick.reading' : 'pick.hint')}
      </Text>
      <View style={{ paddingHorizontal: SIZES['space.3'] }}>
        <KeyButton onPress={onStop}>{t('browser.ask.cancel')}</KeyButton>
      </View>
    </View>
  )
}

/** Shows the picked element, moves outward or inward, and takes a message to send. */
function ElementSheet({
  pageId,
  element: at,
  api,
  first,
  onClose,
  onSent,
}: {
  pageId: string
  element: PickedElement
  api: PagePick
  first: SessionRef | undefined
  onClose(): void
  onSent(): void
}) {
  const { lists } = useConnection()
  const [now, setNow] = useState<Picked>({ element: at, trail: [] })
  const [say, setSay] = useState('')
  const [withImage, setWithImage] = useState(true)
  const [to, setTo] = useState<string>()
  const work = useWork((e) => pickProblem(t, e))
  const [choosing, setChoosing] = useState(false)
  // While typing or choosing a chat, space is tight, so keep only what that needs.
  const typing = useKeyboardOpen()
  const small = typing || choosing
  /** There is no element further in that direction. */
  const [end, setEnd] = useState<'parent' | 'child'>()
  const { element } = now
  const chats = chatChoices(lists, t('bots.assistant'), first)
  const chat = chosenChat(chats, to, first)
  const step = (way: 'parent' | 'child') => {
    setEnd(undefined)
    const back = way === 'child' ? inside(now) : undefined
    if (back) return setNow(back)
    const from = element.ref
    if (!from) return
    work.run(async () => {
      const next = await api.step(pageId, { from, to: way })
      if (!next) return setEnd(way)
      setNow(way === 'parent' ? outside(now, next) : { element: next, trail: [] })
    })
  }
  const off = work.busy || !element.ref
  return (
    <AskSheet
      title={t('pick.title')}
      onClose={onClose}
      actions={
        <>
          <Button label={t('browser.ask.cancel')} disabled={work.busy} onPress={onClose} />
          <Button
            kind="primary"
            label={t('pick.send')}
            busy={work.busy}
            disabled={!chat || !say.trim()}
            onPress={() =>
              chat &&
              work.run(async () => {
                await api.send(sending(element, say, chat.ref, withImage))
                onSent()
              })
            }
          />
        </>
      }
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={{ flexGrow: 0, flexShrink: 1 }}
        contentContainerStyle={{ gap: SIZES['space.3'] }}
      >
        <ElementFace
          element={element}
          small={small}
          off={off}
          end={end}
          withImage={withImage}
          onStep={step}
          onImage={() => setWithImage(!withImage)}
        />
        {!choosing && (
          <Field
            label={t('pick.say')}
            placeholder={t('pick.sayHint')}
            value={say}
            onChangeText={setSay}
            multiline
            maxLength={8000}
          />
        )}
        {chats.length === 0 ? (
          <Text kind="support" color="need">
            {t('pick.none')}
          </Text>
        ) : (
          <Picker
            label={t('pick.to')}
            value={chat?.id ?? ''}
            placeholder={t('pick.choose')}
            options={chats}
            disabled={work.busy}
            onPick={setTo}
            onOpen={setChoosing}
          />
        )}
        {!small && <Preview text={messageOf(element, say, withImage)} />}
      </ScrollView>
      <Problem>{work.problem}</Problem>
    </AskSheet>
  )
}

/** The picked element's image and name, and buttons to move outward or inward. With small, only the name shows. */
function ElementFace({
  element,
  small,
  off,
  end,
  withImage,
  onStep,
  onImage,
}: {
  element: PickedElement
  small: boolean
  off: boolean
  end: 'parent' | 'child' | undefined
  withImage: boolean
  onStep(way: 'parent' | 'child'): void
  onImage(): void
}) {
  const name = (
    <Text color="strong" numberOfLines={2}>
      {element.label || element.selector}
    </Text>
  )
  if (small) return name
  return (
    <>
      {element.image && (
        <Image
          source={{ uri: `data:image/png;base64,${element.image}` }}
          accessibilityLabel={t('pick.image')}
          resizeMode="contain"
          style={{ width: '100%', height: 120, borderRadius: SIZES['radius.control'], backgroundColor: '#fff' }}
        />
      )}
      {name}
      {!element.image && (
        <Text kind="support" color="muted">
          {t(element.noImage === 'secret' ? 'pick.secret' : 'pick.noImage')}
        </Text>
      )}
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
        <Button label={t('pick.parent')} disabled={off} onPress={() => onStep('parent')} />
        <Button label={t('pick.child')} disabled={off} onPress={() => onStep('child')} />
      </View>
      {end && (
        <Text kind="support" color="muted" accessibilityLiveRegion="polite">
          {t(end === 'parent' ? 'pick.outermost' : 'pick.innermost')}
        </Text>
      )}
      {element.image && <Check first label={t('pick.withImage')} on={withImage} onPress={onImage} />}
    </>
  )
}

/** Expands the exact text that will be sent to the chat. */
function Preview({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button label={t(open ? 'pick.hidePreview' : 'pick.preview')} onPress={() => setOpen(!open)} />
      {open && (
        <Text kind="location" color="muted" selectable>
          {text.trimStart()}
        </Text>
      )}
    </>
  )
}
