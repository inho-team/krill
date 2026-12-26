import type { AppPushStatus } from '@pitter/protocol'
import * as Notifications from 'expo-notifications'
import { router, useFocusEffect, usePathname, type Href } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Linking, Platform, View } from 'react-native'
import { appPush, RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { lang, t, type TextKey } from '../i18n'
import { pushOn, savePushOn } from '../state/device-prefs'
import { placeOfPush } from '../state/push'
import { Check } from './field'
import { Button, Card } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

const platform = Platform.OS === 'ios' ? 'ios' : 'android'

/** The screen being viewed now. Its notifications are not shown while the app is in front. */
let watching = ''
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const { data } = n.request.content
    // The test notification is sent from the settings screen, so always show it.
    const show = data?.kind === 'test' || placeOfPush(data) !== watching
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false }
  },
})

/** The address Apple or Google gave this phone's app. Fails if the app was built without notifications. */
async function pushToken() {
  if (platform === 'android')
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Pitter',
      importance: Notifications.AndroidImportance.HIGH,
    })
  const { data } = await Notifications.getDevicePushTokenAsync()
  return { platform, token: String(data), lang } as const
}

function usePushApi() {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? appPush(fetch, c) : undefined), [c])
}

/** Renews the registration on every connection and opens the screen of a tapped notification. Rendered only on a connected phone. */
export function PushListener() {
  const { phase } = useConnection()
  const api = usePushApi()
  const path = usePathname()
  const tapped = Notifications.useLastNotificationResponse()
  const connected = phase.kind === 'connected'
  useEffect(() => {
    watching = path
  }, [path])
  useEffect(() => {
    if (!api || !connected || !pushOn()) return
    // The address changes when the app is reinstalled or moved to another phone. On failure, it is sent again on the next connection.
    void (async () => {
      if (!(await Notifications.getPermissionsAsync()).granted) return
      await api.enable(await pushToken())
    })().catch((e: unknown) => console.warn('Could not renew the notification registration', e))
  }, [api, connected])
  useEffect(() => {
    if (tapped?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
    Notifications.clearLastNotificationResponse()
    router.navigate(placeOfPush(tapped.notification.request.content.data) as Href)
  }, [tapped])
  return null
}

/** Notifications in settings. If the server does not have this feature, nothing is shown. */
export function PushCard() {
  const { phase } = useConnection()
  const api = usePushApi()
  const connected = phase.kind === 'connected'
  const [status, setStatus] = useState<AppPushStatus>()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ key: TextKey; bad: boolean; settings?: boolean }>()
  const turn = useRef(0)
  const on = !!status?.subscribed && pushOn()

  useFocusEffect(
    useCallback(() => {
      if (!api || !connected) return
      const mine = ++turn.current
      api.status().then(
        (s) => mine === turn.current && setStatus(s),
        // An old server, or briefly disconnected. It asks again on the next visit.
        () => {},
      )
    }, [api, connected]),
  )

  const run = async (work: () => Promise<void>, failed: TextKey) => {
    if (busy) return
    setBusy(true)
    setNote(undefined)
    ++turn.current
    try {
      await work()
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      setNote({ key: failed, bad: true })
    } finally {
      setBusy(false)
    }
  }
  const turnOn = async () => {
    const p = await Notifications.requestPermissionsAsync()
    if (!p.granted) return setNote({ key: 'push.denied', bad: true, settings: true })
    const input = await pushToken().catch((e: unknown) => {
      console.warn('Could not get the notification address', e)
      return undefined
    })
    if (!input) return setNote({ key: 'push.noToken', bad: true })
    setStatus(await api!.enable(input))
    savePushOn(true)
  }
  const turnOff = async () => {
    setStatus(await api!.disable())
    savePushOn(false)
  }
  const testing = async () => {
    await api!.test()
    setNote({ key: 'push.sent', bad: false })
  }

  if (!api || !status) return null
  const ready = status.ready[platform]
  return (
    <Card>
      <Check
        first
        label={t('push.title')}
        help={t('push.help')}
        on={on}
        disabled={busy || !connected}
        onPress={() => void run(on ? turnOff : turnOn, 'push.failed')}
      />
      {(on || !ready || note) && (
        <View style={{ padding: SIZES['space.4'], paddingTop: 0, gap: SIZES['space.3'] }}>
          {!ready && (
            <Text kind="support" color="need">
              {t(platform === 'ios' ? 'push.noKeyIos' : 'push.noKeyAndroid')}
            </Text>
          )}
          {note && (
            <Text kind="support" color={note.bad ? 'need' : 'muted'} accessibilityRole="alert">
              {t(note.key)}
            </Text>
          )}
          {note?.settings && <Button label={t('push.settings')} onPress={() => void Linking.openSettings()} />}
          {on && ready && (
            <Button label={t('push.test')} busy={busy} onPress={() => void run(testing, 'push.testFailed')} />
          )}
        </View>
      )}
    </Card>
  )
}
