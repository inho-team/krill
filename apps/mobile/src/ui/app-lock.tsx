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

/** Hides the Android app switcher preview (modules/recents-cover). Absent on iOS, where the cover below is enough. */
const recents = requireOptionalNativeModule<{ setCovered(on: boolean): Promise<void> }>('RecentsCover')
void recents?.setCovered(appLock.enabled())

const Covered = createContext(false)

/**
 * A dialog that is hidden along with everything else by the app lock cover. A `Modal` floats separately above the app's screens and the cover does not hide it,
 * so the app uses this instead of `Modal` directly. Whether it shows again after unlocking is up to the screen that opened it.
 */
export function CoveredModal({ visible = true, animationType, ...rest }: ModalProps) {
  const covered = useContext(Covered)
  return <Modal {...rest} visible={visible && !covered} animationType={covered ? 'none' : animationType} />
}

/** Verifies the person with the phone's face, fingerprint or passcode. false if cancelled or wrong. */
async function confirm(prompt: TextKey): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: t(prompt), cancelLabel: t('lock.cancel') })
  return r.success
}
/** A phone without a screen lock lets anyone through, so the app lock cannot be turned on. */
const hasScreenLock = async () =>
  (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE

const useLocked = () => useSyncExternalStore(appLock.subscribe, appLock.locked)

/** Whether the app is in front. Tells the app lock about going to the background and coming back. */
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

/** Covers the whole app while locked. The screens below stay as they are, so unlocking returns to where the user was. */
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
  // Ask once when it locks. If cancelled, the button asks again.
  useEffect(() => {
    if (locked && AppState.currentState === 'active') void confirm('lock.prompt').then((ok) => ok && appLock.open())
  }, [locked])
  // While the lock is on, also cover whenever the app is not in front, so the app switcher does not capture the content.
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

/** App lock in settings. Both turning it on and off verify the person. */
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

/** On a phone with app lock on, verifies the person on every entry before showing what is inside. */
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
  // Ask once on entry. If cancelled, the button asks again.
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
