import { groupIds, joinGroup, splitGroup, type TabGroups } from '../chrome/tab-groups.js'
import type { DropEdge, Layout } from '../terminal/pane-layout.js'
import type { PitterState } from './store.js'

type Deps = {
  get(): PitterState
  set(patch: Partial<PitterState>): void
  closeTabs(ids: string[]): void
  newId(): string
}

/** A name that does not collide with stored groups after a restart. */
export const newGroupId = () => `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** Splits the center area and moves tabs between groups. */
export function createGroups(d: Deps) {
  const ids = () => d.get().tabs.map((t) => t.id)
  /** Applies the changed groups and shows the moved tab. */
  const apply = (groups: TabGroups, tab: string) => {
    if (groups !== d.get().groups) d.set({ groups, activeTabId: tab })
  }
  return {
    /** Creates a new group on the edge side of the target group and moves the tab there. Without target, it is the tab's own group. */
    splitTab: (tab: string, edge: DropEdge, target?: string) => {
      const { groups } = d.get()
      apply(splitGroup(groups, ids(), tab, target ?? groups.of[tab] ?? '', edge, d.newId()), tab)
    },
    /** Puts the tab in the group next to source. If not split, splits to the right. With background, focus stays on source. */
    openBeside: (tab: string, source: string, background: boolean) => {
      const { groups } = d.get()
      const home = groups.of[source] ?? groups.focused
      const other = groups.of[tab] === home ? groupIds(groups).find((id) => id !== home) : groups.of[tab]
      const next = other
        ? joinGroup(groups, ids(), tab, other)
        : splitGroup(groups, ids(), tab, home, 'right', d.newId())
      d.set({
        groups: { ...next, shown: { ...next.shown, [next.of[tab]!]: tab } },
        activeTabId: background ? source : tab,
      })
    },
    /** Merges two groups into one and shows this tab. */
    fillWith: (tab: string) => {
      const { groups } = d.get()
      const other = groupIds(groups).find((id) => id !== groups.of[tab])
      if (other) apply(joinGroup(groups, ids(), tab, other), tab)
    },
    joinTab: (tab: string, group: string) => apply(joinGroup(d.get().groups, ids(), tab, group), tab),
    /** Pressing a group or focusing inside it makes that group's tab the one being viewed. */
    focusGroup: (group: string) => {
      const { groups } = d.get()
      const tab = groups.shown[group]
      if (tab && groups.focused !== group) d.set({ activeTabId: tab })
    },
    resizeGroups: (layout: Layout) => d.set({ groups: { ...d.get().groups, layout } }),
    /** Closes every tab in a group. If pinned tabs remain, so does the group. */
    closeGroup: (group: string) => {
      const { groups, tabs } = d.get()
      d.closeTabs(tabs.filter((t) => groups.of[t.id] === group).map((t) => t.id))
    },
  }
}
