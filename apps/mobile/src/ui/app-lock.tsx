import * as LocalAuthentication from 'expo-local-authentication'
import { requireOptionalNativeModule } from 'expo'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { AppState, Modal, StyleSheet, View, type ModalProps } from 'react-native'
import { t, type TextKey } from '../i18n'
import { AppLock } from '../state/app-lock'
import { appLockOn, saveAppLock } from '../state/device-prefs'
import { Check } from './field'
import { Button, Card, Note, Screen } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export const appLock = new AppLock(appLockOn())

/** Android의 앱 전환 화면을 가린다(modules/recents-cover). iOS는 아래 덮개로 충분해 없다. */
const recents = requireOptionalNativeModule<{ setCovered(on: boolean): Promise<void> }>('RecentsCover')
void recents?.setCovered(appLock.enabled())

const Covered = createContext(false)

/**
 * 앱 잠금의 덮개에 함께 가려지는 창. `Modal`은 앱 화면보다 위에 따로 떠서 덮개로 가려지지 않으므로,
 * 앱에서는 `Modal`을 바로 쓰지 않고 이것을 쓴다. 풀었을 때 다시 보일지는 연 화면이 정한다.
 */
export function CoveredModal({ visible = true, animationType, ...rest }: ModalProps) {
  const covered = useContext(Covered)
  return <Modal {...rest} visible={visible && !covered} animationType={covered ? 'none' : animationType} />
}

/** 폰의 얼굴·지문·암호로 본인을 확인한다. 그만두거나 틀리면 false다. */
async function confirm(prompt: TextKey): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: t(prompt), cancelLabel: t('lock.cancel') })
  return r.success
}
/** 화면 잠금이 없는 폰은 누구나 통과하므로 앱 잠금을 켤 수 없다. */
const hasScreenLock = async () =>
  (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE

const useLocked = () => useSyncExternalStore(appLock.subscribe, appLock.locked)

/** 앱이 앞에 있는지. 뒤로 가고 돌아오는 것을 앱 잠금에 알린다. */
function useFront(): boolean {
  const [front, setFront] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') appLock.left()
      if (s === 'active') appLock.back()
      setFront(s === 'active')
    })
    return () => sub.remove()
  }, [])
  return front
}

/** 잠긴 동안 앱 전체를 덮는다. 아래 화면은 그대로 두어 풀면 보던 곳으로 돌아간다. */
export function AppLockGate({ children }: { children: ReactNode }) {
  const colors = useColors()
  const locked = useLocked()
  const front = useFront()
  const [busy, setBusy] = useState(false)
  const open = useCallback(async () => {
    setBusy(true)
    try {
      if (await confirm('lock.prompt')) appLock.open()
    } finally {
      setBusy(false)
    }
  }, [])
  // 잠기면 한 번 묻는다. 그만두면 단추로 다시 묻는다.
  useEffect(() => {
    if (locked && AppState.currentState === 'active') void confirm('lock.prompt').then((ok) => ok && appLock.open())
  }, [locked])
  // 앱 전환 화면에 내용이 찍히지 않게, 켜 둔 동안에는 앞에 없을 때도 덮는다.
  const cover = locked || (appLock.enabled() && !front)
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{ flex: 1 }}
        accessibilityElementsHidden={cover}
        importantForAccessibility={cover ? 'no-hide-descendants' : 'auto'}
      >
        <Covered.Provider value={cover}>{children}</Covered.Provider>
      </View>
      {cover && (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: colors.canvas,
              alignItems: 'center',
              justifyContent: 'center',
              padding: SIZES['space.6'],
              gap: SIZES['space.4'],
            },
          ]}
        >
          <Text kind="row-title" color="strong" center>
            {t('lock.locked')}
          </Text>
          {locked && (
            <>
              <Text color="muted" center>
                {t('lock.lockedBody')}
              </Text>
              <Button kind="primary" label={t('lock.open')} busy={busy} onPress={() => void open()} />
            </>
          )}
        </View>
      )}
    </View>
  )
}

/** 설정의 앱 잠금. 켜고 끌 때 모두 본인을 확인한다. */
export function AppLockCard() {
  const [on, setOn] = useState(appLock.enabled)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const turn = async () => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      if (!on && !(await hasScreenLock())) return setProblem(t('lock.none'))
      if (!(await confirm(on ? 'lock.promptOff' : 'lock.promptOn'))) return
      saveAppLock(!on)
      appLock.enable(!on)
      void recents?.setCovered(!on)
      setOn(!on)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <Check first label={t('lock.title')} help={t('lock.help')} on={on} disabled={busy} onPress={() => void turn()} />
      {problem !== '' && (
        <Text
          kind="support"
          color="need"
          accessibilityRole="alert"
          style={{ padding: SIZES['space.4'], paddingTop: 0 }}
        >
          {problem}
        </Text>
      )}
    </Card>
  )
}

/** 앱 잠금을 켠 폰에서는 들어올 때마다 본인을 확인한 뒤에 안을 보인다. */
export function LockedDoor({ title, children }: { title: string; children: ReactNode }) {
  const [passed, setPassed] = useState(() => !appLock.enabled())
  const [busy, setBusy] = useState(false)
  const open = useCallback(async () => {
    setBusy(true)
    try {
      if (await confirm('lock.promptAdmin')) setPassed(true)
    } finally {
      setBusy(false)
    }
  }, [])
  // 들어올 때 한 번 묻는다. 그만두면 단추로 다시 묻는다.
  useEffect(() => {
    if (appLock.enabled()) void confirm('lock.promptAdmin').then((ok) => ok && setPassed(true))
  }, [])
  if (passed) return <>{children}</>
  return (
    <Screen back title={title}>
      <Note
        title={t('lock.locked')}
        action={<Button kind="primary" label={t('lock.open')} busy={busy} onPress={() => void open()} />}
      >
        {t('lock.adminBody')}
      </Note>
    </Screen>
  )
}
