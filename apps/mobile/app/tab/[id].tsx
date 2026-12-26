import type { BrowserAct, BrowserMine, BrowserPage } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { MyTabs } from '../../src/connection/my-tabs'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { unlock } from '../../src/state/admin'
import { follow, hostOf, type Track } from '../../src/state/browser'
import { askedBy, familyOf, isBlank, tabProblem } from '../../src/state/my-tabs'
import { Address, LivePage } from '../../src/ui/browser-live'
import { KeyButton } from '../../src/ui/key-row'
import { Problem, UnlockCard } from '../../src/ui/knowledge-parts'
import { leaveTab, tabName } from '../../src/ui/my-tabs'
import { PageAskSheet } from '../../src/ui/page-ask'
import { Button, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useKeyboardOpen } from '../../src/ui/use-keyboard'
import { useMyTabs, useMyTabsApi } from '../../src/ui/use-my-tabs'
import { useWork, type Act } from '../../src/ui/use-work'

/** One of my browser tabs on the computer. While this phone borrows it, it does not show in the computer's window. */
export default function MyTab() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data, problem, reload } = useMyTabs()
  const api = useMyTabsApi()
  const act = useWork((e) => tabProblem(t, e))
  if (data && api) {
    const family = familyOf(data, id)
    if (family.length > 0) return <Tab key={id} id={id} pages={family} api={api} act={act} />
    return <Take key={id} id={id} data={data} api={api} act={act} />
  }
  return (
    <Screen back linked title={t('mine.title')}>
      {problem ? (
        <Note action={<Button label={t('knowledge.reload')} onPress={reload} />}>{problem}</Note>
      ) : (
        <Waiting />
      )}
    </Screen>
  )
}

/** A tab that is still in the computer's window. Open the admin lock and bring it over. */
function Take({ id, data, api, act }: { id: string; data: BrowserMine; api: MyTabs; act: Act }) {
  const connected = useConnection().phase.kind === 'connected'
  const page = data.pages.find((p) => p.id === id)
  const gone = !data.locked && !page
  return (
    <Screen back linked title={page ? tabName(page) : t('mine.title')} subtitle={page && hostOf(page.url)}>
      <View style={{ gap: SIZES['space.3'] }}>
        {act.locked ? (
          <UnlockCard act={act} />
        ) : gone ? (
          <Note>{t('mine.closed')}</Note>
        ) : (
          <Note
            title={t(!page ? 'mine.notHere' : page.remote ? 'mine.elsewhereTitle' : 'mine.onComputer')}
            action={
              <Button
                kind="primary"
                label={t('mine.take')}
                busy={act.busy}
                disabled={!connected}
                onPress={() => act.admin((token) => api.take(token, id))}
              />
            }
          >
            {t('mine.takeHelp')}
          </Note>
        )}
        <Problem>{act.problem}</Problem>
      </View>
    </Screen>
  )
}

function Tab({ id, pages, api, act }: { id: string; pages: BrowserPage[]; api: MyTabs; act: Act }) {
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const offline = useConnection().phase.kind !== 'connected'
  /** Typing into the page. The screen is small, so the address collapses. */
  const [typing, setTyping] = useState(false)
  const [track, setTrack] = useState<Track>({ seen: [] })
  // A newly opened window, such as a sign-in popup, comes to the front; closing it returns to the tab that opened it.
  const now = follow(track, pages, true, id)
  if (now !== track) setTrack(now)
  const page = pages.find((p) => p.id === now.shown) ?? pages[0]!
  const off = act.busy || offline
  const send = (a: BrowserAct) => act.run(() => api.act(page.id, a))
  const close = () =>
    act.run(async () => {
      await api.close(page.id, unlock.token())
      if (pages.length < 2) leaveTab()
    })
  return (
    <Screen
      back
      linked
      fill
      wide
      title={tabName(page)}
      action={
        <Button
          label={t('mine.return')}
          disabled={off}
          onPress={() =>
            act.run(async () => {
              await Promise.all(pages.map((p) => api.giveBack(p.id)))
              leaveTab()
            })
          }
        />
      }
    >
      <View style={{ flex: 1, paddingBottom: keyboard ? 0 : insets.bottom }}>
        {!typing && (
          <View style={{ paddingHorizontal: SIZES['space.4'], gap: SIZES['space.2'], paddingBottom: SIZES['space.2'] }}>
            <Address
              key={`${page.id} ${page.url}`}
              page={isBlank(page) ? { ...page, url: '' } : page}
              editable={!off}
              onGo={(url) => act.run(() => api.navigate(page.id, url))}
            />
            {pages.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: SIZES['space.2'] }}
              >
                {pages.map((p) => (
                  <Button
                    key={p.id}
                    selected={p.id === page.id}
                    kind={p.id === page.id ? 'primary' : 'secondary'}
                    label={tabName(p).slice(0, 24)}
                    accessibilityLabel={tabName(p)}
                    onPress={() => setTrack({ ...now, picked: p.id, shown: p.id })}
                  />
                ))}
              </ScrollView>
            )}
            <Notices page={page} off={off} send={send} />
            <Problem>{act.problem}</Problem>
          </View>
        )}
        {isBlank(page) || page.error ? (
          <Empty
            page={page}
            off={off}
            onRetry={() => act.run(() => api.navigate(page.id, page.url))}
            onBack={() => act.run(() => api.back(page.id))}
            onClose={close}
          />
        ) : (
          <LivePage
            key={page.id}
            page={page}
            control
            point={undefined}
            typing={typing}
            onTyping={setTyping}
            busy={off}
            onBack={() => act.run(() => api.back(page.id))}
            onReload={() => act.run(() => api.reload(page.id))}
            between={
              <>
                <KeyButton disabled={off || !page.canGoForward} onPress={() => send({ do: 'forward' })}>
                  {t('mine.forward')}
                </KeyButton>
                {page.loading && (
                  <KeyButton disabled={off} onPress={() => send({ do: 'stop' })}>
                    {t('mine.stop')}
                  </KeyButton>
                )}
              </>
            }
            after={
              <KeyButton disabled={off} onPress={close}>
                {t('mine.close')}
              </KeyButton>
            }
          />
        )}
      </View>
      {page.prompt && <PageAskSheet key={page.prompt.id} ask={page.prompt} onAnswer={send} />}
    </Screen>
  )
}

/** A tab with nothing to show: an empty new tab, or one that failed to open. */
function Empty({
  page,
  off,
  onRetry,
  onBack,
  onClose,
}: {
  page: BrowserPage
  off: boolean
  onRetry(): void
  onBack(): void
  onClose(): void
}) {
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: SIZES['space.3'], padding: SIZES['space.6'] }}>
      <Text color="muted" center>
        {page.error ? `${t('browser.page.failed')} ${page.error.text}` : t('mine.blankHelp')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: SIZES['space.2'] }}>
        {page.error && <Button kind="primary" label={t('mine.retry')} disabled={off} onPress={onRetry} />}
        {page.canGoBack && <Button label={t('browser.back')} disabled={off} onPress={onBack} />}
        <Button label={t('mine.close')} disabled={off} onPress={onClose} />
      </View>
    </View>
  )
}

/** Blocked popups, and passkey checks that only the computer can do. */
function Notices({ page, off, send }: { page: BrowserPage; off: boolean; send(a: BrowserAct): void }) {
  const { blocked, passkey } = page
  return (
    <>
      {blocked && (
        <Notice text={t('mine.popup', { host: hostOf(blocked) })}>
          <Button label={t('mine.popupOpen')} disabled={off} onPress={() => send({ do: 'popup', open: true })} />
          <Button label={t('mine.dismiss')} disabled={off} onPress={() => send({ do: 'popup', open: false })} />
        </Notice>
      )}
      {passkey && (
        <Notice text={t('mine.passkey', { host: askedBy(passkey.from) ?? t('mine.ask.page') })}>
          <Button
            label={t('browser.ask.cancel')}
            disabled={off}
            onPress={() => send({ do: 'passkey', id: passkey.id, to: 'cancel' })}
          />
        </Notice>
      )}
    </>
  )
}

function Notice({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: SIZES['space.2'] }}>
      <Text kind="support" color="need">
        {text}
      </Text>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>{children}</View>
    </View>
  )
}
