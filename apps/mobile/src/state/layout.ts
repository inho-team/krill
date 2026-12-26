/** The layout for wide screens (section 5 of DESIGN.md). Decides how to split the width and what is open now. */

/** one is bottom tabs with one screen, rail is a left rail with one screen, and split is rail, list and work area. */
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
/** The part of the router state we use. Some values are empty before the screen is up. */
export interface Nav {
  key?: string | undefined
  index?: number | undefined
  routes: readonly Route[]
}

export interface Place {
  tab: Tab
  /** Where to send tab navigation. undefined if there is no tab screen yet. */
  tabsKey?: string | undefined
  /** The first screen opened above the tabs. It does not change when going deeper inside it. */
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

/** Whether this list row is open on the right. */
export const isOpen = (open: Place['open'], name: string, params: Record<string, string> = {}): boolean =>
  open?.name === name && Object.entries(params).every(([k, v]) => open.params[k] === v)
