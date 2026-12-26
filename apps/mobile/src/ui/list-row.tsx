import type { ReactNode } from 'react'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Icon, type IconName } from './icons'
import { EDGE } from './parts'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

/** Divider across the full screen width. */
export const Divider = () => (
  <View
    style={{
      height: 1,
      marginHorizontal: -EDGE,
      marginVertical: SIZES['space.2'],
      backgroundColor: useColors().lineSubtle,
    }}
  />
)

/** Count of items that need an answer. The row label reads out its meaning. */
export function CountBadge({ count }: { count: number }) {
  const colors = useColors()
  return (
    <View
      style={{
        minWidth: 26,
        paddingHorizontal: SIZES['space.2'],
        paddingVertical: 1,
        borderRadius: 999,
        backgroundColor: colors.badgeFill,
      }}
    >
      <Text kind="badge" color="badgeOn" center maxFontSizeMultiplier={1.5}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  )
}

/** Collapsible group. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  const colors = useColors()
  const [open, setOpen] = useState(true)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => ({
          minHeight: SIZES['size.touch'],
          marginHorizontal: -EDGE,
          paddingHorizontal: EDGE,
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: pressed ? colors.control : undefined,
        })}
      >
        <Text kind="group" color="strong" style={{ flex: 1 }}>
          {title}
        </Text>
        <Icon name={open ? 'down' : 'next'} size={20} color={colors.muted} />
      </Pressable>
      {open && children}
    </View>
  )
}

/** One row of the Home list (DESIGN.md channel-row). The background changes while pressed or open in the next column. */
export function ListRow({
  icon,
  lead,
  label,
  sub,
  tail,
  say,
  strong = false,
  on = false,
  onPress,
}: {
  icon?: IconName
  lead?: ReactNode
  label: string
  /** Muted text next to the name. */
  sub?: string | undefined
  tail?: ReactNode
  /** Screen reader label. */
  say?: string
  /** The row needs an answer. */
  strong?: boolean
  /** The row is open in the next column. */
  on?: boolean
  onPress?: (() => void) | undefined
}) {
  const colors = useColors()
  const large = useLargeText()
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={say ?? label}
      accessibilityState={{ selected: on }}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.1'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
        backgroundColor: pressed || on ? colors.control : undefined,
      })}
    >
      <View style={{ width: 34, alignItems: 'center' }}>
        {icon ? <Icon name={icon} size={21} color={strong ? colors.strong : colors.muted} /> : lead}
      </View>
      <View
        style={{
          flex: 1,
          flexDirection: large ? 'column' : 'row',
          alignItems: large ? 'stretch' : 'baseline',
          gap: large ? 0 : SIZES['space.2'],
        }}
      >
        <Text
          kind={strong ? 'list-strong' : 'list'}
          color={strong ? 'strong' : 'body'}
          numberOfLines={large ? 2 : 1}
          style={sub && !large ? { flexShrink: 0, maxWidth: '62%' } : { flexShrink: 1 }}
        >
          {label}
        </Text>
        {!!sub && (
          <Text kind="support" color="muted" numberOfLines={1} style={large ? undefined : { flex: 1 }}>
            {sub.replace(/\s+/g, ' ')}
          </Text>
        )}
      </View>
      {tail}
    </Pressable>
  )
}
