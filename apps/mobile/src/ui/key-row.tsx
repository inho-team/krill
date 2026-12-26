import { useEffect, useRef, type ReactNode } from 'react'
import { Pressable, ScrollView, View, type PressableProps } from 'react-native'
import { t } from '../i18n'
import type { Latch, Mod, SpecialKey } from '../terminal/keys'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

type Send = (m: { type: 'key'; key: SpecialKey } | { type: 'raw'; data: string }) => void
type Key = { label: string; name?: string; send: Parameters<Send>[0] }

const key = (label: string, k: SpecialKey, name?: string): Key => ({
  label,
  send: { type: 'key', key: k },
  ...(name ? { name } : {}),
})
const raw = (label: string, data = label): Key => ({ label, send: { type: 'raw', data } })

const FIRST = [key('esc', 'esc'), key('tab', 'tab')]
const REST = [
  key('↑', 'up', t('key.up')),
  key('↓', 'down', t('key.down')),
  raw('^C', '\x03'),
  key('←', 'left', t('key.left')),
  key('→', 'right', t('key.right')),
]
const MORE = [
  [raw('^D', '\x04'), raw('^Z', '\x1a'), raw('^L', '\x0c'), raw('^R', '\x12')],
  [key('home', 'home'), key('end', 'end'), key('pgup', 'pageUp'), key('pgdn', 'pageDown')],
  [raw('/'), raw('-'), raw('|'), raw('~')],
]

const REPEAT_MS = 70
const TOUCH = SIZES['size.touch']

/** The key row below the terminal (key-row in DESIGN.md). */
export function KeyRow({
  latch,
  open,
  onTurn,
  onSend,
  onTools,
}: {
  latch: Latch
  open: boolean
  onTurn(mod: Mod): void
  onSend: Send
  onTools(): void
}) {
  const colors = useColors()
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.raised }}>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        {FIRST.map((k) => (
          <SendKey key={k.label} k={k} onSend={onSend} />
        ))}
        {(['ctrl', 'alt'] as const).map((mod) => (
          <KeyButton
            key={mod}
            on={latch[mod] !== 'off'}
            locked={latch[mod] === 'lock'}
            accessibilityLabel={[mod, latch[mod] !== 'off' && t(`key.${latch[mod]}`)].filter(Boolean).join(', ')}
            onPress={() => onTurn(mod)}
          >
            {mod}
          </KeyButton>
        ))}
        {REST.map((k) => (
          <SendKey key={k.label} k={k} onSend={onSend} />
        ))}
      </ScrollView>
      <KeyButton
        on={open}
        accessibilityLabel={t(open ? 'term.toolsClose' : 'term.tools')}
        accessibilityState={{ expanded: open }}
        onPress={onTools}
      >
        ⋯
      </KeyButton>
    </View>
  )
}

/** The remaining keys in the tool area. */
export function MoreKeys({ onSend }: { onSend: Send }) {
  return MORE.map((row, i) => (
    <View key={i} style={{ flexDirection: 'row' }}>
      {row.map((k) => (
        <SendKey key={k.label} k={k} onSend={onSend} />
      ))}
    </View>
  ))
}

/** Repeats while held. */
function SendKey({ k, onSend }: { k: Key; onSend: Send }) {
  const timer = useRef<ReturnType<typeof setInterval>>(undefined)
  const stop = () => clearInterval(timer.current)
  useEffect(() => stop, [])
  return (
    <KeyButton
      accessibilityLabel={k.name ?? k.label}
      onPress={() => onSend(k.send)}
      onLongPress={() => {
        stop()
        onSend(k.send)
        timer.current = setInterval(() => onSend(k.send), REPEAT_MS)
      }}
      onPressOut={stop}
    >
      {k.label}
    </KeyButton>
  )
}

export function KeyButton({
  on = false,
  locked = false,
  children,
  ...rest
}: PressableProps & { on?: boolean; locked?: boolean; children: ReactNode }) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      delayLongPress={350}
      {...rest}
      style={({ pressed }) => ({
        flexGrow: 1,
        minWidth: TOUCH,
        minHeight: TOUCH,
        paddingHorizontal: SIZES['space.1'],
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: SIZES['radius.control'],
        backgroundColor: on || pressed ? colors.control : 'transparent',
      })}
    >
      <Text kind="location" color={on ? 'accentText' : 'strong'} style={{ fontSize: 14, lineHeight: 20 }}>
        {children}
      </Text>
      {/* A locked key is also marked with an underline. */}
      <View style={{ height: 2, width: 20, backgroundColor: locked ? colors.accentText : 'transparent' }} />
    </Pressable>
  )
}
