import { useLocalSearchParams } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { chord, codeOf, typed, withMods, type Mod } from '../../src/screen/typing'
import type { ScreenState } from '../../src/state/screen'
import { KeyButton } from '../../src/ui/key-row'
import { Button, Screen } from '../../src/ui/parts'
import { ScreenView, useScreen } from '../../src/ui/screen-view'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useBlurOnHide, useKeyboardOpen } from '../../src/ui/use-keyboard'

const REOPENABLE = new Set<ScreenState>([
  'no_screen_permission',
  'helper_failed',
  'decode_failed',
  'disconnected',
  'disabled',
  'unavailable',
])
const MOD_KEYS: { mod: Mod; label: string }[] = [
  { mod: 'cmd', label: '⌘' },
  { mod: 'ctrl', label: '⌃' },
  { mod: 'alt', label: '⌥' },
  { mod: 'shift', label: '⇧' },
]
const KEYS: { label: string; code: string; name?: 'up' | 'down' | 'left' | 'right' }[] = [
  { label: 'esc', code: 'Escape' },
  { label: 'tab', code: 'Tab' },
  { label: '←', code: 'ArrowLeft', name: 'left' },
  { label: '↓', code: 'ArrowDown', name: 'down' },
  { label: '↑', code: 'ArrowUp', name: 'up' },
  { label: '→', code: 'ArrowRight', name: 'right' },
]
const SHORTCUTS: { id: 'hangul' | 'switchApp' | 'spotlight' | 'missionControl'; codes: string[] }[] = [
  { id: 'hangul', codes: ['ControlLeft', 'Space'] },
  { id: 'switchApp', codes: ['MetaLeft', 'Tab'] },
  { id: 'spotlight', codes: ['MetaLeft', 'Space'] },
  { id: 'missionControl', codes: ['ControlLeft', 'ArrowUp'] },
]
/** Once the text field holds this much text, empty it at the end of a word. */
const KEEP = 80

export default function ComputerScreen() {
  const { host } = useLocalSearchParams<{ host: string }>()
  return <Page key={host} host={host} />
}

/** Watches another computer's screen and controls it with fingers and the keyboard. */
function Page({ host }: { host: string }) {
  const { lists } = useConnection()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const screen = useScreen(host)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  useBlurOnHide(input)
  const [buffer, setBuffer] = useState('')
  /** The text sent to that computer so far. */
  const sent = useRef('')
  const [mods, setMods] = useState<Mod[]>([])
  const { state, viewOnly, control, zoomed } = screen.view
  const name = lists.hosts?.find((h) => h.id === host)?.name ?? ''

  const press = (code: string) => {
    screen.send(withMods(mods, code))
    setMods([])
  }
  const onText = (next: string) => {
    // The text field may report the same text twice. Compare with the last text sent, not the rendered value.
    const before = sent.current
    const added = next.startsWith(before) ? next.slice(before.length) : undefined
    const code = added?.length === 1 ? codeOf(added) : undefined
    // If a modifier key is on, press that key instead of typing a character (as in ⌘C). Leave nothing in the text field.
    if (mods.length > 0 && code) {
      setBuffer(before)
      return press(code)
    }
    screen.send(typed(before, next))
    sent.current = next.length > KEEP && /\s$/.test(next) ? '' : next
    setBuffer(sent.current)
  }
  return (
    <Screen
      back
      linked
      fill
      wide
      title={name || t('screen.name')}
      subtitle={t('screen.name')}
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
          {viewOnly && (
            <Text
              kind="support"
              color="muted"
              style={{ paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'] }}
            >
              {t('screen.viewOnly')}
            </Text>
          )}
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}>
            <KeyButton
              on={keyboard}
              disabled={!control}
              accessibilityLabel={t('screen.keyboard')}
              accessibilityState={{ expanded: keyboard, disabled: !control }}
              onPress={() => (keyboard ? input.current?.blur() : input.current?.focus())}
            >
              {t('screen.keyboard')}
            </KeyButton>
            {zoomed && <KeyButton onPress={screen.fit}>{t('screen.fit')}</KeyButton>}
            {MOD_KEYS.map(({ mod, label }) => (
              <KeyButton
                key={mod}
                on={mods.includes(mod)}
                disabled={!control}
                accessibilityLabel={mod}
                accessibilityState={{ selected: mods.includes(mod), disabled: !control }}
                onPress={() => setMods(mods.includes(mod) ? mods.filter((m) => m !== mod) : [...mods, mod])}
              >
                {label}
              </KeyButton>
            ))}
            {KEYS.map((k) => (
              <KeyButton
                key={k.code}
                disabled={!control}
                accessibilityLabel={k.name ? t(`key.${k.name}`) : k.label}
                onPress={() => press(k.code)}
              >
                {k.label}
              </KeyButton>
            ))}
            {SHORTCUTS.map(({ id, codes }) => (
              <KeyButton key={id} disabled={!control} onPress={() => screen.send(chord(codes))}>
                {t(`screen.key.${id}`)}
              </KeyButton>
            ))}
          </ScrollView>
          {/* An invisible text field. It brings up the keyboard and receives the typed text. */}
          <TextInput
            ref={input}
            value={buffer}
            onChangeText={onText}
            onKeyPress={(e) => {
              // When the text field is empty, backspace does not arrive as a text change.
              if (e.nativeEvent.key === 'Backspace' && sent.current === '') press('Backspace')
            }}
            multiline
            editable={control}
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
        <ScreenView page={screen.page} />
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
              padding: SIZES['space.6'],
              backgroundColor: 'rgba(0,0,0,0.62)',
            }}
          >
            <Text accessibilityLiveRegion="polite" style={{ color: '#F2F2F0', textAlign: 'center' }}>
              {t(`screen.${state}`)}
            </Text>
            {state === 'starting' && (
              <Text kind="support" style={{ color: '#C9C9C5', textAlign: 'center' }}>
                {t('screen.help')}
              </Text>
            )}
            {REOPENABLE.has(state) && <Button label={t('screen.reopen')} onPress={screen.reopen} />}
          </View>
        )}
      </View>
    </Screen>
  )
}
