import type { ComponentProps } from 'react'
import { TextInput, View } from 'react-native'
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
