import type { BrowserPage, BrowserSpaceView } from '@pitter/protocol'
import { BROWSER_AGENT_SIZE } from '@pitter/protocol'
import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { Alert, ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { browser, RequestFailed } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { follow, hostOf, pageLabel, type Point, type Track } from '../../src/state/browser'
import { doing, SHAPE, type SpaceDoing } from '../../src/state/spaces'
import { PromptSheet, useBrief, useBrowser } from '../../src/ui/browser-view'
import { DeviceView } from '../../src/ui/device-view'
import { Check } from '../../src/ui/field'
import { KeyButton } from '../../src/ui/key-row'
import { Button, Note, openSession, Screen, StatusLabel, Waiting } from '../../src/ui/parts'
import { SpaceAsk } from '../../src/ui/space'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { TypeSink, type TypeSinkHandle } from '../../src/ui/type-sink'
import { useKeyboardOpen } from '../../src/ui/use-keyboard'

export default function Browser() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { browser: all } = useConnection().lists
  const space = all?.spaces.find((s) => s.id === id)
  if (space) return <Space key={id} space={space} />
  return (
    <Screen back linked title={t('browser.title')}>
      {all ? <Note>{t('browser.closed')}</Note> : <Waiting />}
    </Screen>
  )
}

/** 서버의 설명은 개발자용이라 아는 코드를 우리말로 바꾼다. */
function failure(e: unknown): string {
  const code = e instanceof RequestFailed ? e.code : undefined
  if (code === 'request_gone' || code === 'space_closed' || code === 'elsewhere') return t('browser.fail.gone')
  if (code === 'page_closed') return t('browser.fail.page')
  if (code === 'bad_url' || code === 'blocked_url') return t('browser.fail.url')
  return t('browser.fail.other')
}

/** 페이지 대신 보일 까닭. 볼 수 있으면 없다. */
function whyHidden(state: SpaceDoing, page: BrowserPage | undefined): string | undefined {
  if (state === 'interrupted') return t('browser.page.interrupted')
  if (!page) return t('browser.page.none')
  if (page.sleeping) return t('browser.page.sleeping')
  if (state === 'mine' && page.error) return `${t('browser.page.failed')} ${page.error.text}`
  return undefined
}

/** 에이전트가 마지막으로 누른 곳. 사람이 조작하는 동안에는 보이지 않는다. */
function agentPoint(space: BrowserSpaceView, state: SpaceDoing, pageId: string | undefined): Point | undefined {
  const last = space.last
  if (state === 'mine' || state === 'elsewhere' || !last?.point || last.pageId !== pageId) return undefined
  return { x: last.point.x / BROWSER_AGENT_SIZE.width, y: last.point.y / BROWSER_AGENT_SIZE.height }
}

type Api = ReturnType<typeof browser>
type Run = (act: Promise<void> | undefined) => void

/** 에이전트가 쓰는 브라우저를 보고, 이어받아 손가락과 자판으로 조작한 뒤 돌려준다. */
function Space({ space }: { space: BrowserSpaceView }) {
  const { session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? browser(fetch, c) : undefined), [c])
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  /** 페이지에 글을 치는 중. 화면이 좁으므로 주소와 아래 단추를 접는다. */
  const [typing, setTyping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const state = doing(space)
  const mine = state === 'mine'

  // 목록이 바뀐 그 자리에서 볼 페이지를 정한다.
  const [track, setTrack] = useState<Track>({ seen: [] })
  const now = follow(track, space.pages, mine, space.last?.pageId)
  if (now !== track) setTrack(now)
  const page = space.pages.find((p) => p.id === now.shown)

  const offline = phase.kind !== 'connected'
  const run: Run = (act) => {
    if (!act || busy) return
    setBusy(true)
    setProblem('')
    act.catch((e: unknown) => setProblem(failure(e))).finally(() => setBusy(false))
  }
  const why = whyHidden(state, page)
  return (
    <Screen
      back
      linked
      fill
      wide
      title={space.name}
      subtitle={[space.who, space.ticket].filter(Boolean).join(' · ') || undefined}
      action={<StatusLabel status={SHAPE[state]} text={t(`browser.${state}`)} />}
    >
      <View style={{ flex: 1, paddingBottom: keyboard ? 0 : insets.bottom }}>
        {!typing && (
          <Head
            space={space}
            page={page}
            mine={mine}
            off={busy || offline}
            api={api}
            run={run}
            onPick={(id) => setTrack({ ...now, picked: id, shown: id })}
          />
        )}
        {why !== undefined || !page ? (
          <View style={{ flex: 1, justifyContent: 'center', padding: SIZES['space.6'] }}>
            <Text color="muted" center>
              {why}
            </Text>
          </View>
        ) : (
          <Live
            key={page.id}
            page={page}
            control={mine}
            point={agentPoint(space, state, page.id)}
            typing={typing}
            onTyping={setTyping}
            busy={busy || offline}
            onBack={() => run(api?.back(page.id))}
            onReload={() => run(api?.reload(page.id))}
          />
        )}
        {/* 글을 치는 동안에도 고른 것이 남게 접기만 한다. */}
        <View style={typing && { display: 'none' }}>
          <Foot
            space={space}
            state={state}
            site={mine && !space.kept ? page?.site : undefined}
            busy={busy}
            offline={offline}
            problem={problem}
            api={api}
            run={run}
          />
        </View>
      </View>
    </Screen>
  )
}

/** 페이지 위: 주소, 에이전트의 부탁, 페이지 고르기. */
function Head({
  space,
  page,
  mine,
  off,
  api,
  run,
  onPick,
}: {
  space: BrowserSpaceView
  page: BrowserPage | undefined
  mine: boolean
  off: boolean
  api: Api | undefined
  run: Run
  onPick(id: string): void
}) {
  const ask = space.ask
  return (
    <View style={{ paddingHorizontal: SIZES['space.4'], gap: SIZES['space.2'], paddingBottom: SIZES['space.2'] }}>
      {page && (
        <Address
          // 돌려주면 쓰다 만 주소를 버리고 지금 주소를 보인다.
          key={`${page.id} ${page.url} ${mine}`}
          page={page}
          editable={mine && !off}
          onGo={(url) => run(api?.navigate(page.id, url))}
        />
      )}
      {ask && (
        <SpaceAsk
          key={ask.id}
          space={space}
          ask={ask}
          busy={off}
          onTake={() => run(api?.take(space.id))}
          onAnswer={(allow) => run(api?.answer(space.id, ask.id, allow))}
        />
      )}
      {space.pages.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SIZES['space.2'] }}>
          {space.pages.map((p) => (
            <Button
              key={p.id}
              selected={p.id === page?.id}
              kind={p.id === page?.id ? 'primary' : 'secondary'}
              label={pageLabel(p).slice(0, 24)}
              accessibilityLabel={pageLabel(p)}
              onPress={() => onPick(p.id)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  )
}

/** 페이지 아래: 이어받기, 돌려주기, 끝내기. */
function Foot({
  space,
  state,
  site,
  busy,
  offline,
  problem,
  api,
  run,
}: {
  space: BrowserSpaceView
  state: SpaceDoing
  /** 돌려줄 때 로그인을 저장할 수 있는 사이트. */
  site: string | undefined
  busy: boolean
  offline: boolean
  problem: string
  api: Api | undefined
  run: Run
}) {
  /** 돌려줄 때 로그인을 저장하기로 고른 사이트. */
  const [save, setSave] = useState<string>()
  const saving = site !== undefined && save === site
  const giveBack = () => {
    run(api?.giveBack(space.id, saving ? site : undefined))
    setSave(undefined)
  }
  const finish = () =>
    Alert.alert(t('browser.finish'), t('browser.finishHelp'), [
      { text: t('browser.ask.cancel'), style: 'cancel' },
      {
        text: t('browser.finish'),
        style: 'destructive',
        onPress: () => run(api?.finish(space.id).then(() => router.back())),
      },
    ])
  const talk = space.session
  const off = busy || offline
  const can = {
    // 에이전트가 쓰는 공간을 폰에서 잘못 눌러 지우지 않게, 남은 공간에만 둔다.
    finish: space.kept || state === 'interrupted',
    give: state === 'mine' && !space.kept,
    take: state !== 'mine' && state !== 'interrupted' && space.ask?.kind !== 'handoff',
  }
  return (
    <View style={{ paddingHorizontal: SIZES['space.4'], gap: SIZES['space.2'], paddingTop: SIZES['space.2'] }}>
      {problem !== '' && (
        <Text kind="support" color="need" accessibilityLiveRegion="polite">
          {problem}
        </Text>
      )}
      {space.kept && (
        <Text kind="support" color="muted">
          {t('browser.kept')}
        </Text>
      )}
      {site !== undefined && (
        <Check
          first
          label={t('browser.saveLogin', { site })}
          on={saving}
          onPress={() => setSave(saving ? undefined : site)}
        />
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'], justifyContent: 'flex-end' }}>
        {talk && <Button label={t('browser.talk')} onPress={() => openSession(talk)} />}
        {can.finish && <Button kind="danger" label={t('browser.finish')} disabled={off} onPress={finish} />}
        {can.give && (
          <Button
            kind="primary"
            label={t('browser.returnTo', { name: space.who ?? t('browser.agent') })}
            busy={busy}
            disabled={offline}
            onPress={giveBack}
          />
        )}
        {can.take && (
          <Button
            label={t(state === 'elsewhere' ? 'browser.takeHere' : 'browser.take')}
            disabled={off}
            onPress={() => run(api?.take(space.id))}
          />
        )}
      </View>
    </View>
  )
}

/** 지금 주소. 내가 조작하는 동안에는 고쳐서 다른 곳으로 간다. */
function Address({ page, editable, onGo }: { page: BrowserPage; editable: boolean; onGo(url: string): void }) {
  const colors = useColors()
  const [text, setText] = useState(page.url)
  return (
    <TextInput
      accessibilityLabel={t('browser.address')}
      value={text}
      onChangeText={setText}
      onSubmitEditing={() => text.trim() && onGo(text.trim())}
      editable={editable}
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

/** 페이지의 실시간 화면과, 조작하는 동안의 단추 줄. */
function Live({
  page,
  control,
  point,
  typing,
  onTyping,
  busy,
  onBack,
  onReload,
}: {
  page: BrowserPage
  control: boolean
  point: Point | undefined
  typing: boolean
  onTyping(on: boolean): void
  busy: boolean
  onBack(): void
  onReload(): void
}) {
  const colors = useColors()
  const sink = useRef<TypeSinkHandle>(null)
  // 다른 칸을 눌렀을 수 있다. 앞 칸에 친 글과 견주지 않게 비운다.
  const web = useBrowser(page.id, control, point, () => sink.current?.clear())
  const [empties, setEmpties] = useState(0)
  const file = useBrief(web.view.files)
  const noPaste = useBrief(empties)
  const { state, prompt } = web.view
  const live = control && state === 'live'
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '')
    if (!text) return setEmpties((n) => n + 1)
    sink.current?.clear()
    // 서버는 한 번에 5000자까지 받는다.
    const all = Array.from(text)
    for (let i = 0; i < all.length; i += 2000) web.send([{ type: 'text', text: all.slice(i, i + 2000).join('') }])
  }
  const notice = file ? t('browser.file') : noPaste ? t('browser.noPaste') : undefined
  return (
    <>
      <View
        style={{ flex: 1, backgroundColor: '#000' }}
        onLayout={(e) => web.resize(e.nativeEvent.layout.width, e.nativeEvent.layout.height)}
      >
        <DeviceView page={web.page} />
        {state !== 'live' && (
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
            {state === 'lost' && <Button label={t('browser.reopen')} onPress={web.reopen} />}
          </View>
        )}
      </View>
      {notice && (
        <Text
          kind="support"
          color="need"
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'] }}
        >
          {notice}
        </Text>
      )}
      {control && (
        <View style={{ backgroundColor: colors.raised, borderTopWidth: 1, borderTopColor: colors.lineSubtle }}>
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
            <KeyButton disabled={busy} onPress={onReload}>
              {t('browser.reload')}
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
          </ScrollView>
          <TypeSink ref={sink} live={live} onInput={web.send} onTyping={onTyping} />
        </View>
      )}
      {control && prompt && (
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
