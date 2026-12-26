import { movePane, replaceNode, restoreLayout, locate, type DropEdge, type Layout } from '../terminal/pane-layout.js'

/**
 * 가운데 화면을 나눈 탭 그룹. 그룹마다 탭 줄이 하나씩 있고 탭 하나를 보인다.
 * 탭의 차례는 전체 목록을 따르고, 여기에는 어느 그룹에 있는지만 둔다.
 */
export type TabGroups = {
  /** 그룹의 자리. 잎이 그룹 id다. */
  layout: Layout
  /** 탭 id → 그룹 id. */
  of: Record<string, string>
  /** 그룹 id → 그 그룹이 보이는 탭 id. */
  shown: Record<string, string>
  focused: string
}
/** 앱을 다시 켰을 때 아직 돌아오지 않은 탭의 자리. */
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
/** 이 탭이 지금 어느 그룹에서든 보이는지. */
export const isShown = (g: TabGroups, active: string | undefined, id: string): boolean =>
  id === active || (g.of[id] !== g.focused && g.shown[g.of[id] ?? ''] === id)

type Before = { ids: string[]; active: string | undefined }

/** 활성 탭이 닫혔으면 같은 그룹의 탭을 고른다. 일부러 고른 새 탭이나 같은 그룹의 탭은 그대로 둔다. */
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

/** 탭이 있는 그룹만 남긴 배치. 자리를 모르는 그룹의 탭은 of를 고쳐 초점이 있는 그룹으로 모은다. */
function placeGroups(g: TabGroups, of: TabGroups['of'], saved: SavedGroups | undefined): Layout {
  const layout = restoreLayout(g.layout, live(of)) ?? (saved && restoreLayout(saved.layout, live(of)))
  if (layout) return layout
  const known = groupIds(g)
  const home = known.includes(g.focused) ? g.focused : known[0]!
  for (const id of Object.keys(of)) if (!known.includes(of[id]!)) of[id] = home
  return restoreLayout(g.layout, live(of)) ?? home
}

/** 탭이 열리고 닫힌 뒤 그룹을 맞춘다. 새 탭은 초점이 있는 그룹에 들어가고, 빈 그룹은 접힌다. */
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
  // 달라진 것이 없으면 같은 값을 돌려줘 화면을 다시 그리지 않는다.
  if (same(next.layout, g.layout)) next.layout = g.layout
  return { groups: same(next, g) ? g : next, active }
}

/** 끌어 놓거나 메뉴로 고른 자리에 새 그룹을 만들어 탭을 옮긴다. 달라질 것이 없으면 그대로 돌려준다. */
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
  // 하나뿐인 탭을 옮기면 그룹이 통째로 움직인다.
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

/** 탭을 다른 그룹에 넣는다. 떠난 그룹은 옆 탭을 보인다. */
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

/** 그룹에 탭을 놓을 때의 자리. 가장자리 1/5이면 나누고 가운데면 그 그룹에 넣는다(Orca와 같다). */
export function dropZone(x: number, y: number): DropEdge | 'center' {
  if (x < 0.2) return 'left'
  if (x > 0.8) return 'right'
  if (y < 0.2) return 'top'
  return y > 0.8 ? 'bottom' : 'center'
}
