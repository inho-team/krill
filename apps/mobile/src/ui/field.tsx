import { useState, type ComponentProps } from 'react'
import { Keyboard, Pressable, TextInput, View } from 'react-native'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export type FieldProps = ComponentProps<typeof TextInput> & { label: string; hint?: string }

/** A labeled text field. */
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

/** The selection mark. A circle for a single choice, a square for several. */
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

/** A row for picking one of several. Stacked inside a card. */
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
  /** On the first row of a card, no line is drawn above. */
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

/** A picker that shows only the choice and expands when tapped. For fields with many options. */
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
  /** The text to show when nothing is chosen yet. */
  placeholder?: string
  options: { id: string; label: string; help?: string; disabled?: boolean }[]
  disabled?: boolean
  onPick(id: string): void
  /** Expanded or collapsed. Used to collapse other things where space is tight. */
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
            // Keep the expanded rows from being covered by the keyboard.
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

/** A row for picking several together. */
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
  /** On the first row of a card, no line is drawn above. */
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

/** Picks one color swatch. names are the color names a screen reader reads. */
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
              // A swatch without a color needs a border to be visible even when not chosen.
              borderWidth: c.id === value ? 3 : c.css === 'transparent' ? 1 : 0,
              borderColor: c.id === value ? colors.strong : colors.lineControl,
            }}
          />
        </Pressable>
      ))}
    </View>
  )
}
