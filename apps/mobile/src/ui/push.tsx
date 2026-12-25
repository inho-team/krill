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

/** 지금 보는 화면. 그 화면의 알림은 앱이 앞에 있는 동안 띄우지 않는다. */
let watching = ''
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const { data } = n.request.content
    // 시험 알림은 설정 화면에서 보내므로 늘 띄운다.
    const show = data?.kind === 'test' || placeOfPush(data) !== watching
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false }
  },
})

/** Apple이나 Google이 이 폰의 앱에 준 주소. 알림을 못 받게 빌드한 앱이면 실패한다. */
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

/** 연결할 때마다 등록을 새로 보내고, 누른 알림의 화면을 연다. 연결한 폰에서만 그린다. */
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
    // 주소는 앱을 새로 깔거나 폰을 옮기면 바뀐다. 실패하면 다음에 연결할 때 다시 보낸다.
    void (async () => {
      if (!(await Notifications.getPermissionsAsync()).granted) return
      await api.enable(await pushToken())
    })().catch((e: unknown) => console.warn('알림 등록을 새로 보내지 못했다', e))
  }, [api, connected])
  useEffect(() => {
    if (tapped?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
    Notifications.clearLastNotificationResponse()
    router.navigate(placeOfPush(tapped.notification.request.content.data) as Href)
  }, [tapped])
  return null
}

/** 설정의 알림. 이 기능이 없는 서버면 아무것도 보이지 않는다. */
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
        // 옛 서버이거나 잠깐 끊겼다. 다시 들어오면 다시 묻는다.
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
      console.warn('알림 주소를 받지 못했다', e)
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
