import { movePane, replaceNode, restoreLayout, locate, type DropEdge, type Layout } from '../terminal/pane-layout.js'

/**
 * Tab groups that split the center area. Each group has one tab row and shows one tab.
 * Tab order follows the full list; this holds only which group each tab is in.
 */
export type TabGroups = {
  /** Positions of the groups. Leaves are group ids. */
  layout: Layout
  /** Tab id → group id. */
  of: Record<string, string>
  /** Group id → the id of the tab that group shows. */
  shown: Record<string, string>
  focused: string
}
/** The place of tabs that have not returned yet after an app restart. */
export type SavedGroups = {
  layout: Layout
  groupOf(tabId: string): string | undefined
  isShown(tabId: string): boolean
}

export const MAIN_GROUP = 'main'
export const oneGroup = (): TabGroups => ({ layout: MAIN_GROUP, of: {}, shown: {}, focused: MAIN_GROUP })

export const layoutIds = (layout: Layout): string[] => [...locate(layout).panes.keys()]
export const groupIds = (g: TabGroups): string[] => layoutIds(g.layout)
export const tabsIn = <T extends { id: string }>(g: TabGroups, tabs: T[], group: string): T[] =>
  tabs.filter((t) => g.of[t.id] === group)
/** Whether this tab is visible in any group right now. */
export const isShown = (g: TabGroups, active: string | undefined, id: string): boolean =>
  id === active || (g.of[id] !== g.focused && g.shown[g.of[id] ?? ''] === id)

type Before = { ids: string[]; active: string | undefined }

/** If the active tab was closed, picks a tab of the same group. A deliberately chosen new tab or one in the same group is left as is. */
function pickActive(g: TabGroups, of: TabGroups['of'], ids: string[], before: Before, active: string | undefined) {
  const { active: old } = before
  const closed = old !== undefined && !ids.includes(old)
  if (!closed || (active !== undefined && !before.ids.includes(active))) return active
  const group = g.of[old] ?? g.focused
  if (active !== undefined && of[active] === group) return active
  return ids.findLast((id) => of[id] === group) ?? active
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const live = (of: TabGroups['of']) => [...new Set(Object.values(of))]

/** A layout with only the groups that have tabs. Tabs whose group has no known place are gathered into the focused group by fixing of. */
function placeGroups(g: TabGroups, of: TabGroups['of'], saved: SavedGroups | undefined): Layout {
  const layout = restoreLayout(g.layout, live(of)) ?? (saved && restoreLayout(saved.layout, live(of)))
  if (layout) return layout
  const known = groupIds(g)
  const home = known.includes(g.focused) ? g.focused : known[0]!
  for (const id of Object.keys(of)) if (!known.includes(of[id]!)) of[id] = home
  return restoreLayout(g.layout, live(of)) ?? home
}

/** Adjusts the groups after tabs open or close. New tabs join the focused group, and empty groups fold away. */
export function settleGroups(
  g: TabGroups,
  ids: string[],
  before: Before,
  wanted: string | undefined,
  saved?: SavedGroups,
): { groups: TabGroups; active: string | undefined } {
  if (!ids.length) return { groups: { ...oneGroup(), layout: g.focused, focused: g.focused }, active: wanted }
  const of: TabGroups['of'] = {}
  for (const id of ids) of[id] = g.of[id] ?? saved?.groupOf(id) ?? g.focused
  const layout = placeGroups(g, of, saved)
  const active = pickActive(g, of, ids, before, wanted)
  const left = live(of)
  const focused = (active && of[active]) ?? (left.includes(g.focused) ? g.focused : left[0]!)
  const shown: TabGroups['shown'] = {}
  for (const group of left) {
    const mine = ids.filter((id) => of[id] === group)
    const kept = g.shown[group]
    shown[group] =
      group === focused && active
        ? active
        : kept && of[kept] === group
          ? kept
          : (mine.find((id) => saved?.isShown(id)) ?? mine.at(-1)!)
  }
  const next = { layout, of, shown, focused }
  // Returns the same value when nothing changed, to avoid a redraw.
  if (same(next.layout, g.layout)) next.layout = g.layout
  return { groups: same(next, g) ? g : next, active }
}

/** Creates a new group where the tab was dropped or where the menu chose, and moves the tab. Returned as is if nothing would change. */
export function splitGroup(
  g: TabGroups,
  ids: string[],
  tab: string,
  target: string,
  edge: DropEdge,
  newId: string,
): TabGroups {
  const source = g.of[tab]
  if (!source || !groupIds(g).includes(target)) return g
  // Moving the only tab moves the whole group.
  if (ids.filter((id) => g.of[id] === source).length < 2) {
    const layout = movePane(g.layout, source, target, edge)
    return layout === g.layout ? g : { ...g, layout, focused: source }
  }
  const before = edge === 'left' || edge === 'top'
  const layout = replaceNode(g.layout, target, {
    direction: edge === 'left' || edge === 'right' ? 'right' : 'down',
    ratio: 0.5,
    first: before ? newId : target,
    second: before ? target : newId,
  })
  return join({ ...g, layout }, ids, tab, newId)
}

/** Puts the tab into another group. The group it left shows the neighboring tab. */
export function joinGroup(g: TabGroups, ids: string[], tab: string, group: string): TabGroups {
  return g.of[tab] === group || !groupIds(g).includes(group) ? g : join(g, ids, tab, group)
}

function join(g: TabGroups, ids: string[], tab: string, group: string): TabGroups {
  const source = g.of[tab]!
  const mine = ids.filter((id) => g.of[id] === source)
  const at = mine.indexOf(tab)
  const next = mine[at + 1] ?? mine[at - 1]
  const shown = { ...g.shown, [group]: tab }
  if (shown[source] === tab && next) shown[source] = next
  return { ...g, of: { ...g.of, [tab]: group }, shown, focused: group }
}

/** Where a tab lands when dropped on a group. The outer fifth splits; the middle joins that group (same as Orca). */
export function dropZone(x: number, y: number): DropEdge | 'center' {
  if (x < 0.2) return 'left'
  if (x > 0.8) return 'right'
  if (y < 0.2) return 'top'
  return y > 0.8 ? 'bottom' : 'center'
}
