import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import { useMemo } from 'react'
import { useColorScheme, View } from 'react-native'
import { ConnectionProvider, useConnection } from '../src/connection/provider'
import { AppLockGate } from '../src/ui/app-lock'
import { useColors } from '../src/ui/theme'
import { useForegroundUpdate } from '../src/updates'

export default function Layout() {
  const colors = useColors()
  const light = useColorScheme() === 'light'
  useForegroundUpdate()
  const theme = useMemo(() => {
    const base = light ? DefaultTheme : DarkTheme
    return { ...base, colors: { ...base.colors, background: colors.canvas, card: colors.raised, text: colors.strong } }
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
  if (session.kind === 'loading') return <View style={{ flex: 1, backgroundColor: colors.canvas }} />
  const paired = session.kind === 'paired'
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
      <Stack.Protected guard={paired}>
        {/* 탭 화면의 머리는 모두 보라색이라 시계와 배터리를 흰색으로 둔다. iOS는 화면별 설정만 따른다. */}
        <Stack.Screen name="(tabs)" options={{ statusBarStyle: 'light' }} />
        <Stack.Screen name="settings" />
        <Stack.Screen name="admin" />
        <Stack.Screen name="logs" />
        <Stack.Screen name="bots" />
        <Stack.Screen name="bot/[id]" />
        <Stack.Screen name="team/[id]" />
        <Stack.Screen name="spaces" />
        <Stack.Screen name="computers" />
        <Stack.Screen name="tickets" />
        <Stack.Screen name="room/[id]" />
        <Stack.Screen name="session/[host]/[id]" />
        <Stack.Screen name="worktree/[host]/[id]" />
        <Stack.Screen name="terminal/[host]/[id]" />
        <Stack.Screen name="screen/[host]" />
        <Stack.Screen name="devices/[host]" />
        <Stack.Screen name="device/[host]/[id]" />
        <Stack.Screen name="files/[host]/[id]" />
        <Stack.Screen name="file/[host]/[id]" />
        <Stack.Screen name="changes/[host]/[id]" />
        <Stack.Screen name="diff/[host]/[id]" />
        <Stack.Screen name="edit/[host]/[id]" />
        <Stack.Screen name="history/[host]/[id]" />
        <Stack.Screen name="branches/[host]/[id]" />
        <Stack.Screen name="ticket/[id]" />
        <Stack.Screen name="answer" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="jump" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new-worktree" options={{ presentation: 'modal' }} />
        <Stack.Screen name="remove-worktree" options={{ presentation: 'modal' }} />
        <Stack.Screen name="options/[host]/[id]" options={{ presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={!paired}>
        <Stack.Screen name="connect" />
      </Stack.Protected>
    </Stack>
  )
}
