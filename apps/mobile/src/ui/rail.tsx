import { Platform, Pressable, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import type { Tab } from '../state/layout'
import { needsOf } from '../state/spaces'
import { usePlace, useShowTab, useWindowInsets } from './columns'
import { Icon, type IconName } from './icons'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export const TAB_ITEMS: { name: Tab; key: 'home' | 'dms' | 'activity' | 'more'; icon: IconName }[] = [
  { name: 'index', key: 'home', icon: 'home' },
  { name: 'dms', key: 'dms', icon: 'dm' },
  { name: 'activity', key: 'activity', icon: 'bell' },
  { name: 'more', key: 'more', icon: 'more' },
]

/** 답이 필요한 세션 수. 기본 배지는 큰 글자에서 숫자가 잘려 직접 그린다. 크기는 고정하고 뜻은 탭 이름으로 읽어 준다. */
export function Badge({ count }: { count: number }) {
  const colors = useColors()
  return (
    <View
      style={{
        position: 'absolute',
        left: 16,
        top: -6,
        minWidth: 18,
        height: 18,
        paddingHorizontal: 4,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.badgeFill,
      }}
    >
      <Text kind="caption" allowFontScaling={false} color="badgeOn">
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  )
}

/** 넓은 화면의 왼쪽 레일. 대화나 채널을 열어도 그대로 남는다. */
export function Rail() {
  const colors = useColors()
  const insets = useWindowInsets()
  const needs = needsOf(useConnection().lists)
  const { tab } = usePlace()
  const show = useShowTab()
  return (
    <View
      accessibilityRole="tablist"
      style={{
        width: SIZES['size.rail'] + insets.left,
        paddingLeft: insets.left,
        paddingTop: SIZES['space.2'],
        gap: SIZES['space.2'],
        backgroundColor: colors.headBar,
      }}
    >
      {TAB_ITEMS.map(({ name, key, icon }) => {
        const on = tab === name
        const count = key === 'activity' ? needs : 0
        return (
          <Pressable
            key={name}
            // iOS는 tab 역할을 누르는 부품으로 알리지 않는다.
            accessibilityRole={Platform.OS === 'ios' ? 'button' : 'tab'}
            accessibilityState={{ selected: on }}
            accessibilityLabel={[t(`tab.${key}`), count > 0 && t('host.need', { n: count })].filter(Boolean).join(', ')}
            onPress={() => show(name)}
            style={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: SIZES['space.1'] }}
          >
            {({ pressed }) => (
              <>
                <View
                  style={{
                    paddingHorizontal: SIZES['space.3'],
                    paddingVertical: SIZES['space.1'],
                    borderRadius: SIZES['radius.control'],
                    backgroundColor: on || pressed ? colors.headField : undefined,
                  }}
                >
                  <View>
                    <Icon name={icon} color={colors.headOn} solid={on ? colors.headField : undefined} />
                    {count > 0 && <Badge count={count} />}
                  </View>
                </View>
                <Text kind="caption" color="headOn" numberOfLines={1} maxFontSizeMultiplier={1.3}>
                  {t(`tab.${key}`)}
                </Text>
              </>
            )}
          </Pressable>
        )
      })}
    </View>
  )
}
