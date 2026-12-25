import type { DeviceInput } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../../src/connection/provider'
import { t, type TextKey } from '../../../src/i18n'
import { deviceTyped, type DeviceView as State } from '../../../src/state/device'
import { DeviceView, useDevice } from '../../../src/ui/device-view'
import { KeyButton } from '../../../src/ui/key-row'
import { Button, Screen } from '../../../src/ui/parts'
import { Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { useKeyboardOpen } from '../../../src/ui/use-keyboard'

/** 글 칸에 쌓인 글이 이만큼 되면 낱말이 끝날 때 비운다. */
const KEEP = 80
const ERRORS = new Set(['android_boot_refused', 'adb_not_running', 'open_failed', 'boot_timeout', 'decode_failed'])

/** 덮개에 보일 말. 서버가 준 설명에는 기기 이름이 섞일 수 있어 아는 코드는 정해 둔 말로 바꾼다. */
function cover(v: State): string {
  if (v.state !== 'error') return t(`device.${v.state}` as TextKey)
  if (v.code && ERRORS.has(v.code)) return t(`device.error.${v.code}` as TextKey)
  return v.message ?? t('device.error')
}

export default function Device() {
  const { host, id, name } = useLocalSearchParams<{ host: string; id: string; name?: string }>()
  return <Page key={`${host}/${id}`} host={host} id={id} name={name ?? ''} />
}

/** 다른 컴퓨터의 시뮬레이터·에뮬레이터를 보고 손가락과 자판으로 조작한다. */
function Page({ host, id, name }: { host: string; id: string; name: string }) {
  const { lists } = useConnection()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const device = useDevice(host, id)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const [buffer, setBuffer] = useState('')
  /** 기기에 보낸 데까지의 글. */
  const sent = useRef('')
  const { state, notice } = device.view
  const live = state === 'live'
  const android = id.startsWith('android:')
  const press = (i: DeviceInput) => device.send([i])
  const onText = (next: string) => {
    // 글 칸은 같은 글을 두 번 알리기도 한다. 마지막으로 보낸 글과 견준다.
    device.send(deviceTyped(sent.current, next))
    sent.current = next.length > KEEP && /\s$/.test(next) ? '' : next
    setBuffer(sent.current)
  }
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
          {/* 보이지 않는 글 칸. 자판을 띄우고 친 글을 받는다. */}
          <TextInput
            ref={input}
            value={buffer}
            onChangeText={onText}
            onKeyPress={(e) => {
              // 글 칸이 비었으면 지우기가 글의 변화로 오지 않는다.
              if (e.nativeEvent.key === 'Backspace' && sent.current === '') press({ type: 'key', key: 'backspace' })
            }}
            multiline
            editable={live}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
          />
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
