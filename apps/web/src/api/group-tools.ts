import { groupIds, joinGroup, splitGroup, type TabGroups } from '../chrome/tab-groups.js'
import type { DropEdge, Layout } from '../terminal/pane-layout.js'
import type { PitterState } from './store.js'

type Deps = {
  get(): PitterState
  set(patch: Partial<PitterState>): void
  closeTabs(ids: string[]): void
  newId(): string
}

/** 다시 켜도 저장해 둔 그룹과 겹치지 않는 이름. */
export const newGroupId = () => `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** 가운데 화면을 나누고 탭을 그룹 사이로 옮긴다. */
export function createGroups(d: Deps) {
  const ids = () => d.get().tabs.map((t) => t.id)
  /** 바뀐 그룹을 걸고 옮긴 탭을 본다. */
  const apply = (groups: TabGroups, tab: string) => {
    if (groups !== d.get().groups) d.set({ groups, activeTabId: tab })
  }
  return {
    /** target 그룹의 edge 쪽에 새 그룹을 만들어 탭을 옮긴다. target이 없으면 탭이 있는 그룹이다. */
    splitTab: (tab: string, edge: DropEdge, target?: string) => {
      const { groups } = d.get()
      apply(splitGroup(groups, ids(), tab, target ?? groups.of[tab] ?? '', edge, d.newId()), tab)
    },
    /** 탭을 source의 옆 그룹에 둔다. 나누지 않았으면 오른쪽에 나눈다. background면 초점은 source에 남는다. */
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
    /** 두 그룹을 하나로 합치고 이 탭을 보인다. */
    fillWith: (tab: string) => {
      const { groups } = d.get()
      const other = groupIds(groups).find((id) => id !== groups.of[tab])
      if (other) apply(joinGroup(groups, ids(), tab, other), tab)
    },
    joinTab: (tab: string, group: string) => apply(joinGroup(d.get().groups, ids(), tab, group), tab),
    /** 그룹을 누르거나 그 안에 초점이 들어가면 그 그룹의 탭이 보고 있는 탭이 된다. */
    focusGroup: (group: string) => {
      const { groups } = d.get()
      const tab = groups.shown[group]
      if (tab && groups.focused !== group) d.set({ activeTabId: tab })
    },
    resizeGroups: (layout: Layout) => d.set({ groups: { ...d.get().groups, layout } }),
    /** 그룹의 탭을 모두 닫는다. 고정한 탭이 남으면 그룹도 남는다. */
    closeGroup: (group: string) => {
      const { groups, tabs } = d.get()
      d.closeTabs(tabs.filter((t) => groups.of[t.id] === group).map((t) => t.id))
    },
  }
}
