/** 넓은 화면의 배치(DESIGN.md 5절). 폭을 어떻게 나누고 지금 무엇이 열려 있는지 정한다. */

/** one은 하단 탭과 한 화면, rail은 왼쪽 레일과 한 화면, split은 레일·목록·작업 화면이다. */
export type Columns = 'one' | 'rail' | 'split'

export const columnsOf = (width: number): Columns => (width <= 640 ? 'one' : width < 900 ? 'rail' : 'split')

export const TABS = ['index', 'dms', 'activity', 'more'] as const
export type Tab = (typeof TABS)[number]

interface Route {
  key?: string | undefined
  name: string
  params?: object | undefined
  state?: Nav | undefined
}
/** 라우터의 상태에서 쓰는 부분. 화면이 뜨기 전에는 비어 있는 값이 있다. */
export interface Nav {
  key?: string | undefined
  index?: number | undefined
  routes: readonly Route[]
}

export interface Place {
  tab: Tab
  /** 탭 이동을 보낼 곳. 탭 화면이 아직 없으면 undefined다. */
  tabsKey?: string | undefined
  /** 탭 위에 처음 연 화면. 그 안에서 더 들어가도 바뀌지 않는다. */
  open?: { key?: string | undefined; name: string; params: Record<string, unknown> } | undefined
}

export function placeOf(root: Nav | undefined): Place {
  const stack = root?.routes[root.index ?? 0]?.state ?? root
  const routes = stack?.routes ?? []
  const at = routes.findIndex((r) => r.name === '(tabs)')
  const tabs = routes[at]?.state
  const name = tabs?.routes[tabs.index ?? 0]?.name
  const above = routes[at + 1]
  return {
    tab: TABS.find((x) => x === name) ?? 'index',
    tabsKey: tabs?.key,
    open: above && { key: above.key, name: above.name, params: { ...above.params } },
  }
}

/** 목록의 이 줄이 오른쪽에 열려 있는가. */
export const isOpen = (open: Place['open'], name: string, params: Record<string, string> = {}): boolean =>
  open?.name === name && Object.entries(params).every(([k, v]) => open.params[k] === v)
