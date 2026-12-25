import { router, useNavigationContainerRef, useRootNavigationState, type Href } from 'expo-router'
import { createContext, useContext, type ReactNode } from 'react'
import { Platform } from 'react-native'
import { SafeAreaInsetsContext, useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context'
import { placeOf, type Columns, type Nav, type Place, type Tab } from '../state/layout'

const Layout = createContext<Columns>('one')
export const ColumnsProvider = Layout.Provider

/** 지금 배치. 연결하기 전에는 레일이 없어 폭과 관계없이 한 화면이다. */
export const useColumns = (): Columns => useContext(Layout)

export const usePlace = (): Place => placeOf(useRootNavigationState() as Nav | undefined)

/** 창 전체의 안전 여백. 칸 안의 여백은 레일과 위쪽 띠가 피한 만큼 뺀 값이다. */
const WindowInsets = createContext<EdgeInsets | undefined>(undefined)
export const WindowInsetsProvider = WindowInsets.Provider

/** 창을 가득 덮는 창(Modal)에서 쓴다. */
export function useWindowInsets(): EdgeInsets {
  const near = useSafeAreaInsets()
  return useContext(WindowInsets) ?? near
}

/** 왼쪽 목록 칸 안인가. */
const Side = createContext(false)
/** 작업 화면의 첫 화면인가. 뒤에 빈 화면뿐이라 뒤로 단추를 감춘다. */
const First = createContext(false)
export const useFirst = () => useContext(First)

/** 목록 칸. 안의 줄은 작업 화면을 갈아 끼운다. */
export function SidePane({ children }: { children: ReactNode }) {
  const insets = useWindowInsets()
  return (
    <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0, left: 0, right: 0 }}>
      <Side.Provider value={true}>{children}</Side.Provider>
    </SafeAreaInsetsContext.Provider>
  )
}

/** 작업 화면 칸의 화면 하나. */
export function WorkPane({ id, modal, children }: { id: string; modal: boolean; children: ReactNode }) {
  const insets = useWindowInsets()
  const columns = useColumns()
  const first = usePlace().open?.key === id
  // iOS의 시트는 창 위에 따로 뜬다. 나머지는 레일과 위쪽 띠의 안쪽에 있다.
  const inside = columns !== 'one' && !(modal && Platform.OS === 'ios')
  return (
    <SafeAreaInsetsContext.Provider value={inside ? { ...insets, top: 0, left: 0 } : insets}>
      <First.Provider value={columns === 'split' && first}>{children}</First.Provider>
    </SafeAreaInsetsContext.Provider>
  )
}

/** 목록에서 고른 화면을 연다. 목록 칸에서는 열려 있던 화면을 닫고 그 자리에 연다. */
export function useGo(): (href: Href) => void {
  const side = useContext(Side)
  return (href) => {
    if (side && router.canDismiss()) router.dismissAll()
    router.push(href)
  }
}

/** 목록 칸에서만 지금 열린 화면을 준다. 그 줄을 고른 색으로 보인다. */
export function useOpened(): Place['open'] {
  const side = useContext(Side)
  const { open } = usePlace()
  return side ? open : undefined
}

const PATHS = { index: '/', dms: '/dms', activity: '/activity', more: '/more' } as const

/** 탭을 바꾼다. 세 칸이면 목록만 바뀌고, 아니면 열린 화면을 닫고 그 탭을 보인다. */
export function useShowTab(): (tab: Tab) => void {
  const { tabsKey } = usePlace()
  const navigation = useNavigationContainerRef()
  const split = useColumns() === 'split'
  return (tab) => {
    if (!tabsKey) return router.navigate(PATHS[tab])
    navigation.current?.dispatch({ type: 'JUMP_TO', payload: { name: tab }, target: tabsKey })
    if (!split && router.canDismiss()) router.dismissAll()
  }
}
