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

/** 페이지에서 요소 하나를 골라 할 말과 함께 채팅에 보낸다. first: 먼저 고를 채팅(공간을 만든 세션). */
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
    /** 보낸 뒤 잠깐 알린다. */
    sent: told ? t('pick.sent') : undefined,
    off: !live,
    start: () => setPicking(true),
    /** 고르는 동안 단추 줄 대신 보인다. 줄을 더하면 페이지의 크기가 바뀌어 누른 자리가 어긋난다. */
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

/** 고른 요소를 보고, 바깥이나 안쪽으로 옮기고, 할 말을 적어 보낸다. */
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
  // 적거나 채팅을 고르는 동안에는 좁으므로 그 일에 필요한 것만 남긴다.
  const typing = useKeyboardOpen()
  const small = typing || choosing
  /** 그쪽으로 더 갈 요소가 없다. */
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

/** 고른 요소의 그림과 이름, 바깥이나 안쪽으로 옮기는 단추. small이면 이름만 보인다. */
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

/** 채팅에 보낼 글을 그대로 펼쳐 본다. */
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
