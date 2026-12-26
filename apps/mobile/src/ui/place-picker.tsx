import { useState } from 'react'
import { Keyboard, Pressable, ScrollView, View } from 'react-native'
import { t } from '../i18n'
import type { places } from '../state/delegate'
import type { SpaceRef } from '../state/views'
import { Mark } from './field'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

type Place = ReturnType<typeof places>[number]

/** A row for choosing the worktree to work in. Tapping it opens the list below. With none, it is possible to go without a worktree. */
export function PlacePicker({
  label,
  all,
  place,
  none,
  disabled = false,
  onPick,
}: {
  label: string
  all: Place[]
  place: Place | undefined
  /** The name for no choice. */
  none?: string
  disabled?: boolean
  onPick(ref: SpaceRef | undefined): void
}) {
  const colors = useColors()
  const [picking, setPicking] = useState(false)
  const now = place ? [place.host, place.repo, place.name].join(' · ') : (none ?? t('room.pickWhere'))
  const pick = (ref: SpaceRef | undefined) => {
    onPick(ref)
    setPicking(false)
  }
  const option = (key: string, on: boolean, title: string, detail: string | undefined, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        paddingHorizontal: SIZES['space.3'],
        paddingVertical: SIZES['space.2'],
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: pressed ? colors.control : undefined,
      })}
    >
      <Mark on={on} />
      <View style={{ flex: 1 }}>
        <Text color="strong">{title}</Text>
        {detail && (
          <Text kind="support" color="muted">
            {detail}
          </Text>
        )}
      </View>
    </Pressable>
  )
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: colors.lineSubtle,
        borderRadius: SIZES['radius.card'],
        overflow: 'hidden',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: picking, disabled }}
        accessibilityLabel={`${label}, ${now}`}
        disabled={disabled}
        onPress={() => {
          // On a small phone, the list overflows the screen when the keyboard is up.
          Keyboard.dismiss()
          setPicking(!picking)
        }}
        style={({ pressed }) => ({
          minHeight: SIZES['size.touch'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: SIZES['space.3'],
          paddingHorizontal: SIZES['space.3'],
          backgroundColor: pressed ? colors.control : colors.card,
        })}
      >
        <Text color={place || none ? 'strong' : 'muted'} style={{ flex: 1 }} numberOfLines={1}>
          {now}
        </Text>
        {!disabled && (
          <Text color="muted" allowFontScaling={false}>
            {picking ? '▴' : '▾'}
          </Text>
        )}
      </Pressable>
      {picking && !disabled && (
        <ScrollView style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          {none !== undefined && option('none', !place, none, undefined, () => pick(undefined))}
          {all.map((p) =>
            option(`${p.hostId}/${p.worktreeId}`, p === place, p.name, `${p.host} · ${p.repo}`, () =>
              pick({ hostId: p.hostId, worktreeId: p.worktreeId }),
            ),
          )}
          {!all.length && none === undefined && (
            <Text color="muted" style={{ padding: SIZES['space.3'] }}>
              {t('new.noPlace')}
            </Text>
          )}
        </ScrollView>
      )}
    </View>
  )
}
