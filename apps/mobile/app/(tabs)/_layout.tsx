import { Tabs } from 'expo-router'
import { useWindowDimensions, View } from 'react-native'
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { botsView } from '../../src/state/views'
import { Icon, type IconName } from '../../src/ui/icons'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

const TABS: { name: string; key: 'bots' | 'spaces' | 'computers' | 'tickets'; icon: IconName }[] = [
  { name: 'index', key: 'bots', icon: 'bots' },
  { name: 'spaces', key: 'spaces', icon: 'branch' },
  { name: 'computers', key: 'computers', icon: 'computer' },
  { name: 'tickets', key: 'tickets', icon: 'ticket' },
]

/** 답이 필요한 세션 수. 기본 배지는 큰 글자에서 숫자가 잘려 직접 그린다. 크기는 고정하고 뜻은 탭 이름으로 읽어 준다. */
function Badge({ count }: { count: number }) {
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
        backgroundColor: colors.need,
      }}
    >
      <Text kind="caption" allowFontScaling={false} style={{ color: colors.needBg }}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  )
}

export default function TabsLayout() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { lists } = useConnection()
  const { needs } = botsView(lists)
  // 폭 640까지는 하단 탭, 그보다 넓으면 왼쪽 레일이다(설계 4.2절).
  const rail = useWindowDimensions().width > 640
  return (
    <Tabs
      // 왼쪽 안전 여백은 레일이 이미 피했다. 내용이 한 번 더 피하지 않게 한다.
      screenLayout={({ children }) => (
        <SafeAreaInsetsContext.Provider value={rail ? { ...insets, left: 0 } : insets}>
          {children}
        </SafeAreaInsetsContext.Provider>
      )}
      screenOptions={{
        headerShown: false,
        tabBarPosition: rail ? 'left' : 'bottom',
        tabBarVariant: rail ? 'material' : 'uikit',
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: colors.accentText,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.raised,
          borderColor: colors.lineSubtle,
          ...(rail ? {} : { height: SIZES['size.tabbar'] + insets.bottom }),
        },
      }}
    >
      {TABS.map(({ name, key, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: t(`tab.${key}`),
            tabBarIcon: ({ color }) => (
              <View>
                <Icon name={icon} color={String(color)} />
                {key === 'bots' && needs > 0 && <Badge count={needs} />}
              </View>
            ),
            // 탭 이름은 줄바꿈하지 않는다. 큰 글자에서도 한 줄에 들어갈 만큼만 키운다.
            tabBarLabel: ({ focused }) => (
              <Text
                kind="caption"
                color={focused ? 'accentText' : 'muted'}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
              >
                {t(`tab.${key}`)}
              </Text>
            ),
            ...(key === 'bots' && needs > 0
              ? { tabBarAccessibilityLabel: `${t('tab.bots')}, ${t('host.need', { n: needs })}` }
              : {}),
          }}
        />
      ))}
    </Tabs>
  )
}
