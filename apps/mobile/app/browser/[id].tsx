import type { BrowserPage, BrowserSpaceView } from '@pitter/protocol'
import { BROWSER_AGENT_SIZE } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { browser, RequestFailed } from '../../src/connection/api'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { follow, pageLabel, type Point, type Track } from '../../src/state/browser'
import { doing, SHAPE, type SpaceDoing } from '../../src/state/spaces'
import { Address, LivePage } from '../../src/ui/browser-live'
import { Check } from '../../src/ui/field'
import { Button, Note, openSession, Screen, StatusLabel, Waiting } from '../../src/ui/parts'
import { SpaceAsk } from '../../src/ui/space'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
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

/** The server's descriptions are for developers, so known codes become plain wording. */
function failure(e: unknown): string {
  const code = e instanceof RequestFailed ? e.code : undefined
  if (code === 'request_gone' || code === 'space_closed' || code === 'elsewhere') return t('browser.fail.gone')
  if (code === 'page_closed') return t('browser.fail.page')
  if (code === 'bad_url' || code === 'blocked_url') return t('browser.fail.url')
  return t('browser.fail.other')
}

/** The reason to show instead of the page. Absent when the page can be seen. */
function whyHidden(state: SpaceDoing, page: BrowserPage | undefined): string | undefined {
  if (state === 'interrupted') return t('browser.page.interrupted')
  if (!page) return t('browser.page.none')
  if (page.sleeping) return t('browser.page.sleeping')
  if (state === 'mine' && page.error) return `${t('browser.page.failed')} ${page.error.text}`
  return undefined
}

/** Where the agent last pressed. Hidden while a person is in control. */
function agentPoint(space: BrowserSpaceView, state: SpaceDoing, pageId: string | undefined): Point | undefined {
  const last = space.last
  if (state === 'mine' || state === 'elsewhere' || !last?.point || last.pageId !== pageId) return undefined
  return { x: last.point.x / BROWSER_AGENT_SIZE.width, y: last.point.y / BROWSER_AGENT_SIZE.height }
}

type Api = ReturnType<typeof browser>
type Run = (act: Promise<void> | undefined) => void

/** Watches the browser an agent is using, takes over to control it with fingers and the keyboard, then hands it back. */
function Space({ space }: { space: BrowserSpaceView }) {
  const { session, phase } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? browser(fetch, c) : undefined), [c])
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  /** Typing into the page. The screen is small, so the address and the buttons below collapse. */
  const [typing, setTyping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const state = doing(space)
  const mine = state === 'mine'

  // Decide which page to show right where the list changes.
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
          <LivePage
            key={page.id}
            page={page}
            control={mine}
            point={agentPoint(space, state, page.id)}
            typing={typing}
            onTyping={setTyping}
            busy={busy || offline}
            chat={space.session}
            onBack={() => run(api?.back(page.id))}
            onReload={() => run(api?.reload(page.id))}
          />
        )}
        {/* Only collapse it, so the choice survives while typing. */}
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

/** Above the page: address, the agent's request, and the page picker. */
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
          // After handing back, drop the half-typed address and show the current one.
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

/** Below the page: take over, hand back, end. */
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
  /** The sites whose sign-in can be saved when handing back. */
  site: string | undefined
  busy: boolean
  offline: boolean
  problem: string
  api: Api | undefined
  run: Run
}) {
  /** The sites chosen to have their sign-in saved when handing back. */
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
    // Shown only on leftover spaces, so a space an agent is using is not deleted by a wrong tap on the phone.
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
