import type { DeviceInput } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useRef } from 'react'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../../src/connection/provider'
import { t, type TextKey } from '../../../src/i18n'
import type { DeviceView as State } from '../../../src/state/device'
import { DeviceView, useDevice } from '../../../src/ui/device-view'
import { KeyButton } from '../../../src/ui/key-row'
import { Button, Screen } from '../../../src/ui/parts'
import { Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { TypeSink, type TypeSinkHandle } from '../../../src/ui/type-sink'
import { useKeyboardOpen } from '../../../src/ui/use-keyboard'

const ERRORS = new Set(['android_boot_refused', 'adb_not_running', 'open_failed', 'boot_timeout', 'decode_failed'])

/** The text on the cover. The server's description may contain a device name, so known codes become fixed wording. */
function cover(v: State): string {
  if (v.state !== 'error') return t(`device.${v.state}` as TextKey)
  if (v.code && ERRORS.has(v.code)) return t(`device.error.${v.code}` as TextKey)
  return v.message ?? t('device.error')
}

export default function Device() {
  const { host, id, name } = useLocalSearchParams<{ host: string; id: string; name?: string }>()
  return <Page key={`${host}/${id}`} host={host} id={id} name={name ?? ''} />
}

/** Watches a simulator or emulator on another computer and controls it with fingers and the keyboard. */
function Page({ host, id, name }: { host: string; id: string; name: string }) {
  const { lists } = useConnection()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const device = useDevice(host, id)
  const input = useRef<TypeSinkHandle>(null)
  const { state, notice } = device.view
  const live = state === 'live'
  const android = id.startsWith('android:')
  const press = (i: DeviceInput) => device.send([i])
  return (
    <Screen
      back
      linked
      fill
      wide
      title={name || t('device.open')}
      subtitle={lists.hosts?.find((h) => h.id === host)?.name}
      footer={
        <View
          style={{
            backgroundColor: colors.raised,
            borderTopWidth: 1,
            borderTopColor: colors.lineSubtle,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            paddingBottom: keyboard ? 0 : insets.bottom,
          }}
        >
          {!!notice && (
            <Text
              kind="support"
              color="need"
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'] }}
            >
              {t(`device.notice.${notice === 'bad_input' ? 'bad_input' : 'input_failed'}`)}
            </Text>
          )}
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}>
            <KeyButton
              on={keyboard}
              disabled={!live}
              accessibilityLabel={t('device.keyboard')}
              accessibilityState={{ expanded: keyboard, disabled: !live }}
              onPress={() => (keyboard ? input.current?.blur() : input.current?.focus())}
            >
              {t('device.keyboard')}
            </KeyButton>
            <KeyButton disabled={!live} onPress={() => press({ type: 'button', name: 'home' })}>
              {t('device.home')}
            </KeyButton>
            {android && (
              <KeyButton disabled={!live} onPress={() => press({ type: 'button', name: 'back' })}>
                {t('device.back')}
              </KeyButton>
            )}
            <KeyButton disabled={!live} onPress={() => press({ type: 'button', name: 'lock' })}>
              {t('device.lock')}
            </KeyButton>
            <KeyButton disabled={!live} onPress={() => press({ type: 'rotate' })}>
              {t('device.rotate')}
            </KeyButton>
            <KeyButton disabled={!live} onPress={() => press({ type: 'key', key: 'escape' })}>
              esc
            </KeyButton>
            <KeyButton disabled={!live} onPress={() => press({ type: 'key', key: 'tab' })}>
              tab
            </KeyButton>
          </ScrollView>
          <TypeSink ref={input} live={live} onInput={device.send} />
        </View>
      }
    >
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <DeviceView page={device.page} />
        {!live && (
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
              padding: SIZES['space.6'],
              backgroundColor: 'rgba(0,0,0,0.62)',
            }}
          >
            <Text accessibilityLiveRegion="polite" style={{ color: '#F2F2F0', textAlign: 'center' }}>
              {cover(device.view)}
            </Text>
            {(state === 'error' || state === 'disconnected') && (
              <Button label={t('device.reopen')} onPress={device.reopen} />
            )}
          </View>
        )}
      </View>
    </Screen>
  )
}
