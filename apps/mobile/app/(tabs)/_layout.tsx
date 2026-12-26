import { Tabs } from 'expo-router'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { needsOf } from '../../src/state/spaces'
import { useColumns } from '../../src/ui/columns'
import { Icon } from '../../src/ui/icons'
import { TAB_ITEMS } from '../../src/ui/rail'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

/** 세 칸 배치에서 아직 아무것도 고르지 않은 작업 화면. */
function Blank() {
  const colors = useColors()
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: SIZES['space.6'] }}>
      <View style={{ alignItems: 'center', gap: SIZES['space.3'] }}>
        <Icon name="dm" size={32} color={colors.muted} />
        <Text color="muted" center>
          {t('split.empty')}
        </Text>
      </View>
    </View>
  )
}

export default function TabsLayout() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { lists } = useConnection()
  const needs = needsOf(lists)
  // 폭 640까지는 하단 탭이다. 그보다 넓으면 바깥의 레일이 탭을 바꾼다(설계 4.2절).
  const columns = useColumns()
  return (
    <Tabs
      {...(columns === 'one' ? {} : { tabBar: () => null })}
      // 세 칸이면 목록은 왼쪽 칸에 있다. 고른 탭은 여기에 그대로 두어 폭이 바뀌어도 이어진다.
      screenLayout={({ children }) => (columns === 'split' ? <Blank /> : children)}
      screenOptions={{
        headerShown: false,
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: colors.strong,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.canvas,
          borderColor: colors.lineSubtle,
          height: SIZES['size.tabbar'] + insets.bottom,
        },
      }}
    >
      {TAB_ITEMS.map(({ name, key, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: t(`tab.${key}`),
            tabBarIcon: ({ focused, color }) => (
              <View>
                <Icon name={icon} size={25} color={String(color)} solid={focused ? colors.canvas : undefined} />
                {/* The tab label reads out the count. Details are on the Activity screen. */}
                {key === 'activity' && needs > 0 && (
                  <View
                    style={{
                      position: 'absolute',
                      top: -3,
                      right: -4,
                      width: 13,
                      height: 13,
                      borderRadius: 7,
                      borderWidth: 2,
                      borderColor: colors.canvas,
                      backgroundColor: colors.badgeFill,
                    }}
                  />
                )}
              </View>
            ),
            // 탭 이름은 줄바꿈하지 않는다. 큰 글자에서도 한 줄에 들어갈 만큼만 키운다.
            tabBarLabel: ({ focused }) => (
              <Text
                kind="caption"
                color={focused ? 'strong' : 'muted'}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
                {...(focused ? { style: { fontWeight: '700' } } : {})}
              >
                {t(`tab.${key}`)}
              </Text>
            ),
            ...(key === 'activity' && needs > 0
              ? { tabBarAccessibilityLabel: `${t('tab.activity')}, ${t('host.need', { n: needs })}` }
              : {}),
          }}
        />
      ))}
    </Tabs>
  )
}
