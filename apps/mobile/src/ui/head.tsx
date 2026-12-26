import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, useColorScheme, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../i18n'
import { useColumns, useGo } from './columns'
import { Icon, Logo, type IconName } from './icons'
import { EDGE, Face } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** Search field in the head of a tab screen. Opens quick jump. The filter button sits next to it. */
export function HeadSearch({ children }: { children?: ReactNode }) {
  const colors = useColors()
  return (
    <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
      <Pressable
        accessibilityRole="search"
        accessibilityLabel={t('home.search')}
        onPress={() => router.push('/jump')}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: SIZES['size.touch'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: SIZES['space.3'],
          paddingHorizontal: SIZES['radius.tile'],
          borderRadius: SIZES['radius.tile'],
          backgroundColor: colors.headField,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Icon name="search" size={21} color={colors.headMuted} />
        <Text color="headMuted" numberOfLines={1} style={{ flex: 1 }}>
          {t('home.search')}
        </Text>
      </Pressable>
      {children}
    </View>
  )
}

/** My face at the right of the head. Opens Settings. */
export function MeButton() {
  const go = useGo()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('me.open')}
      onPress={() => go('/settings')}
      style={({ pressed }) => ({
        minWidth: SIZES['size.touch'],
        minHeight: SIZES['size.touch'],
        alignItems: 'flex-end',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Face name={t('room.me')} color="#475569" size={36} />
    </Pressable>
  )
}

/** Logo before the Home title. */
export const HomeMark = () => (
  <View
    style={{
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#111827',
    }}
  >
    <Logo height={23} />
  </View>
)

/** Button floating over the content at the bottom right, within thumb reach. Becomes a pill when it has text. */
export function FloatButton({
  icon,
  label,
  text,
  count,
  onPress,
}: {
  icon?: IconName
  label: string
  text?: string
  count?: number
  onPress(): void
}) {
  const colors = useColors()
  const light = useColorScheme() === 'light'
  const insets = useSafeAreaInsets()
  // Without the tab bar, avoid the home indicator here.
  const bottom = useColumns() === 'one' ? 0 : insets.bottom
  const fill = light ? colors.strong : colors.accentFill
  const on = light ? colors.canvas : colors.accentOn
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        position: 'absolute',
        right: EDGE + insets.right,
        bottom: EDGE + bottom,
        minWidth: text ? undefined : SIZES['size.fab'],
        minHeight: text ? SIZES['size.touch'] : SIZES['size.fab'],
        paddingHorizontal: text ? EDGE : 0,
        borderRadius: SIZES['size.fab'] / 2,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: SIZES['space.2'],
        backgroundColor: fill,
        opacity: pressed ? 0.85 : 1,
        boxShadow: '0 6px 18px rgba(0,0,0,0.28)',
      })}
    >
      {icon && <Icon name={icon} size={25} color={on} />}
      {text && (
        <Text kind="group" style={{ color: on }}>
          {text}
        </Text>
      )}
      {count !== undefined && (
        <View style={{ minWidth: 24, paddingHorizontal: 7, borderRadius: 12, backgroundColor: on }}>
          <Text kind="badge" center style={{ color: fill }}>
            {count}
          </Text>
        </View>
      )}
    </Pressable>
  )
}
/** Empty space at the end of a list so the floating button does not cover the last row. */
export const FloatSpace = () => <View style={{ height: SIZES['size.fab'] + EDGE }} />
