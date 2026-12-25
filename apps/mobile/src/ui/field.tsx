import { useState, type ComponentProps } from 'react'
import { Keyboard, Pressable, TextInput, View } from 'react-native'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export type FieldProps = ComponentProps<typeof TextInput> & { label: string; hint?: string }

/** 이름이 붙은 글 칸. */
export function Field({ label, hint, ...input }: FieldProps) {
  const colors = useColors()
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        {...input}
        style={{
          minHeight: SIZES['size.touch'],
          paddingHorizontal: SIZES['space.3'],
          paddingVertical: SIZES['space.3'],
          ...(input.multiline ? { minHeight: 96, textAlignVertical: 'top' as const } : {}),
          borderWidth: 1,
          borderColor: colors.lineControl,
          borderRadius: SIZES['radius.control'],
          backgroundColor: colors.card,
          color: colors.strong,
          fontSize: 16,
        }}
      />
      {hint && (
        <Text kind="support" color="muted">
          {hint}
        </Text>
      )}
    </View>
  )
}

/** 고른 표시. 하나만 고르면 동그라미, 여러 개면 네모다. */
export function Mark({ on, square = false }: { on: boolean; square?: boolean }) {
  const colors = useColors()
  return (
    <View
      style={{
        width: 20,
        height: 20,
        marginTop: 2,
        borderRadius: square ? 4 : 10,
        borderWidth: 2,
        borderColor: on ? colors.accentText : colors.lineControl,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {on && (
        <View style={{ width: 10, height: 10, borderRadius: square ? 2 : 5, backgroundColor: colors.accentText }} />
      )}
    </View>
  )
}

/** 여럿 가운데 하나를 고르는 줄. 카드 안에 쌓는다. */
export function Choice({
  label,
  help,
  on,
  first = false,
  disabled = false,
  onPress,
}: {
  label: string
  help?: string
  on: boolean
  /** 카드의 첫 줄이면 위 선을 긋지 않는다. */
  first?: boolean
  disabled?: boolean
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        paddingHorizontal: SIZES['space.4'],
        paddingVertical: SIZES['space.2'],
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: pressed ? colors.control : undefined,
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Mark on={on} />
      <View style={{ flex: 1 }}>
        <Text color="strong">{label}</Text>
        {!!help && (
          <Text kind="support" color="muted">
            {help}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

/** 고른 것만 보이다가 누르면 펼쳐지는 고르기. 고를 것이 많은 칸에 쓴다. */
export function Picker({
  label,
  value,
  placeholder = '',
  options,
  disabled = false,
  onPick,
  onOpen,
}: {
  label: string
  value: string
  /** 아직 고르지 않았을 때 보일 글. */
  placeholder?: string
  options: { id: string; label: string; help?: string; disabled?: boolean }[]
  disabled?: boolean
  onPick(id: string): void
  /** 펼치거나 접었다. 좁은 곳에서 다른 것을 접을 때 쓴다. */
  onOpen?(open: boolean): void
}) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const turn = (to: boolean) => {
    setOpen(to)
    onOpen?.(to)
  }
  const now = options.find((o) => o.id === value)?.label ?? placeholder
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{label}</Text>
      <View
        style={{
          borderWidth: 1,
          borderColor: colors.lineControl,
          borderRadius: SIZES['radius.control'],
          backgroundColor: colors.card,
          overflow: 'hidden',
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${now}`}
          accessibilityState={{ expanded: open, disabled }}
          disabled={disabled}
          onPress={() => {
            // 펼친 줄이 자판에 가리지 않게 한다.
            if (!open) Keyboard.dismiss()
            turn(!open)
          }}
          style={({ pressed }) => ({
            minHeight: SIZES['size.touch'],
            flexDirection: 'row',
            alignItems: 'center',
            gap: SIZES['space.3'],
            paddingHorizontal: SIZES['space.3'],
            paddingVertical: SIZES['space.2'],
            backgroundColor: pressed ? colors.control : undefined,
            opacity: disabled ? 0.45 : 1,
          })}
        >
          <Text color="strong" style={{ flex: 1 }}>
            {now}
          </Text>
          <Text color="muted" allowFontScaling={false}>
            {open ? '▴' : '▾'}
          </Text>
        </Pressable>
        {open && (
          <View accessibilityRole="radiogroup">
            {options.map((o) => (
              <Choice
                key={o.id}
                label={o.label}
                {...(o.help ? { help: o.help } : {})}
                on={o.id === value}
                disabled={o.disabled ?? false}
                onPress={() => {
                  onPick(o.id)
                  turn(false)
                }}
              />
            ))}
          </View>
        )}
      </View>
    </View>
  )
}

/** 여럿을 함께 고르는 줄. */
export function Check({
  label,
  help,
  on,
  first = false,
  disabled = false,
  onPress,
}: {
  label: string
  help?: string
  on: boolean
  /** 카드의 첫 줄이면 위 선을 긋지 않는다. */
  first?: boolean
  disabled?: boolean
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        paddingHorizontal: SIZES['space.4'],
        paddingVertical: SIZES['space.2'],
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: pressed ? colors.control : undefined,
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Mark on={on} square />
      <View style={{ flex: 1 }}>
        <Text color="strong">{label}</Text>
        {!!help && (
          <Text kind="support" color="muted">
            {help}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

/** 색 견본에서 하나를 고른다. names는 화면 낭독기가 읽을 색 이름이다. */
export function Swatches<T extends string>({
  colors: list,
  names,
  value,
  disabled = false,
  onPick,
}: {
  colors: readonly { id: T; css: string }[]
  names: (id: T, index: number) => string
  value: T
  disabled?: boolean
  onPick(id: T): void
}) {
  const colors = useColors()
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.1'] }}>
      {list.map((c, i) => (
        <Pressable
          key={c.id}
          accessibilityRole="radio"
          accessibilityLabel={names(c.id, i)}
          accessibilityState={{ checked: c.id === value, disabled }}
          disabled={disabled}
          onPress={() => onPick(c.id)}
          style={{
            width: SIZES['size.touch'],
            height: SIZES['size.touch'],
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled ? 0.45 : 1,
          }}
        >
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: c.css,
              // 색이 없는 견본은 고르지 않았을 때도 테두리가 있어야 보인다.
              borderWidth: c.id === value ? 3 : c.css === 'transparent' ? 1 : 0,
              borderColor: c.id === value ? colors.strong : colors.lineControl,
            }}
          />
        </Pressable>
      ))}
    </View>
  )
}
