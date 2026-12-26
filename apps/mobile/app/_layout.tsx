import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import { useMemo, useState } from 'react'
import { Image, useColorScheme, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ConnectionProvider, useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { columnsOf, TABS, type Tab } from '../src/state/layout'
import { AppLockGate } from '../src/ui/app-lock'
import { ColumnsProvider, SidePane, usePlace, WindowInsetsProvider, WorkPane } from '../src/ui/columns'
import { PushListener } from '../src/ui/push'
import { headStatusBar } from '../src/ui/parts'
import { Rail } from '../src/ui/rail'
import { useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useForegroundUpdate } from '../src/updates'
import Activity from './(tabs)/activity'
import Dms from './(tabs)/dms'
import Home from './(tabs)/index'
import More from './(tabs)/more'

export default function Layout() {
  const colors = useColors()
  const light = useColorScheme() === 'light'
  useForegroundUpdate()
  const theme = useMemo(() => {
    const base = light ? DefaultTheme : DarkTheme
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accentText,
        background: colors.canvas,
        card: colors.raised,
        text: colors.strong,
        border: colors.lineSubtle,
      },
    }
  }, [light, colors])
  return (
    <ThemeProvider value={theme}>
      <ConnectionProvider>
        <AppLockGate>
          <Pages />
        </AppLockGate>
      </ConnectionProvider>
    </ThemeProvider>
  )
}

function Pages() {
  const { session } = useConnection()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  if (session.kind === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' }}>
        <Image
          source={require('../assets/icon-foreground.png')}
          style={{ width: 168, height: 168 }}
          fadeDuration={0}
          accessibilityLabel={`Pitter. ${t('common.loading')}`}
        />
      </View>
    )
  }
  const paired = session.kind === 'paired'
  const columns = paired ? columnsOf(width) : 'one'
  const wide = columns !== 'one'
  return (
    <WindowInsetsProvider value={insets}>
      {paired && <PushListener />}
      <ColumnsProvider value={columns}>
        {/* 넓으면 위쪽 안전 영역이 레일과 이어진 띠다. */}
        <View style={wide ? { flex: 1, paddingTop: insets.top, backgroundColor: colors.headBar } : { flex: 1 }}>
          <View style={{ flex: 1, flexDirection: 'row' }}>
            {wide && <Rail />}
            {columns === 'split' && <ListPane />}
            {/* 접고 펼 때 열어 둔 화면이 사라지지 않게 늘 같은 자리에 둔다. */}
            <View style={{ flex: 1 }}>
              <Screens paired={paired} wide={wide} />
            </View>
          </View>
        </View>
      </ColumnsProvider>
    </WindowInsetsProvider>
  )
}

const LISTS: Record<Tab, () => React.JSX.Element> = { index: Home, dms: Dms, activity: Activity, more: More }

/** 세 칸 배치의 목록. 한 번 연 탭은 남겨 두어 보던 자리와 찾던 말을 지킨다. */
function ListPane() {
  const colors = useColors()
  const { tab } = usePlace()
  const [seen, setSeen] = useState<Tab[]>([tab])
  if (!seen.includes(tab)) setSeen([...seen, tab])
  return (
    <View style={{ width: SIZES['size.list'], borderRightWidth: 1, borderRightColor: colors.lineSubtle }}>
      <SidePane>
        {TABS.filter((x) => seen.includes(x)).map((x) => {
          const List = LISTS[x]
          return (
            <View key={x} style={{ flex: 1, display: x === tab ? 'flex' : 'none' }}>
              <List />
            </View>
          )
        })}
      </SidePane>
    </View>
  )
}

function Screens({ paired, wide }: { paired: boolean; wide: boolean }) {
  const colors = useColors()
  const statusBarStyle = headStatusBar(colors)
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.canvas },
        ...(wide ? { statusBarStyle } : {}),
      }}
      screenLayout={({ route, options, children }) => (
        <WorkPane id={route.key} modal={options.presentation === 'modal'}>
          {children}
        </WorkPane>
      )}
    >
      <Stack.Protected guard={paired}>
        <Stack.Screen name="(tabs)" options={{ statusBarStyle }} />
        <Stack.Screen name="settings" />
        <Stack.Screen name="admin" />
        <Stack.Screen name="logs" />
        <Stack.Screen name="bots" />
        <Stack.Screen name="bot/[id]" />
        <Stack.Screen name="team/[id]" />
        <Stack.Screen name="spaces" />
        <Stack.Screen name="computers" />
        <Stack.Screen name="tickets" />
        <Stack.Screen name="workflows" />
        <Stack.Screen name="schedule" />
        <Stack.Screen name="event/[id]" />
        <Stack.Screen name="knowledge" />
        <Stack.Screen name="knowledge/[topic]" />
        <Stack.Screen name="source/[id]" />
        <Stack.Screen name="connections" />
        <Stack.Screen name="server-files/[id]" />
        <Stack.Screen name="server-edit/[id]" />
        <Stack.Screen name="transfers/[id]" />
        <Stack.Screen name="workflow/[id]" />
        <Stack.Screen name="workflow-edit/[id]" />
        <Stack.Screen name="new-workflow" />
        <Stack.Screen name="run/[id]" />
        <Stack.Screen name="room/[id]" />
        <Stack.Screen name="room-info/[id]" />
        <Stack.Screen name="session/[host]/[id]" />
        <Stack.Screen name="worktree/[host]/[id]" />
        <Stack.Screen name="terminal/[host]/[id]" />
        <Stack.Screen name="screen/[host]" />
        <Stack.Screen name="devices/[host]" />
        <Stack.Screen name="device/[host]/[id]" />
        <Stack.Screen name="browsers" />
        <Stack.Screen name="browser/[id]" />
        <Stack.Screen name="tab/[id]" />
        <Stack.Screen name="files/[host]/[id]" />
        <Stack.Screen name="file/[host]/[id]" />
        <Stack.Screen name="changes/[host]/[id]" />
        <Stack.Screen name="diff/[host]/[id]" />
        <Stack.Screen name="edit/[host]/[id]" />
        <Stack.Screen name="history/[host]/[id]" />
        <Stack.Screen name="branches/[host]/[id]" />
        <Stack.Screen name="ticket/[id]" />
        <Stack.Screen name="answer" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new-room" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="jump" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new-worktree" options={{ presentation: 'modal' }} />
        <Stack.Screen name="remove-worktree" options={{ presentation: 'modal' }} />
        <Stack.Screen name="knowledge-add" options={{ presentation: 'modal' }} />
        <Stack.Screen name="knowledge-topic" options={{ presentation: 'modal' }} />
        <Stack.Screen name="knowledge-source" options={{ presentation: 'modal' }} />
        <Stack.Screen name="connection" options={{ presentation: 'modal' }} />
        <Stack.Screen name="connect-server" options={{ presentation: 'modal' }} />
        <Stack.Screen name="options/[host]/[id]" options={{ presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={!paired}>
        <Stack.Screen name="connect" />
      </Stack.Protected>
    </Stack>
  )
}
