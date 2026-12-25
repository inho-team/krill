import { groupIds, type SavedGroups, type TabGroups } from '../chrome/tab-groups.js'
import { restoreLayout, type Layout } from '../terminal/pane-layout.js'
import type { PitterState } from './store.js'
import { keysOf } from './tab-marks.js'

const KEY = 'pitter.tabs.groups.v1'
type Stored = { layout: Layout; of: Record<string, string>; shown: string[] }

const leaves = (tree: unknown): string[] =>
  typeof tree === 'string'
    ? [tree]
    : tree && typeof tree === 'object' && 'first' in tree && 'second' in tree
      ? [...leaves(tree.first), ...leaves(tree.second)]
      : []

function read(storage: Storage | undefined): Stored | undefined {
  try {
    const data = JSON.parse(storage?.getItem(KEY) ?? 'null') as Partial<Stored> | null
    if (!data || typeof data.of !== 'object' || data.of === null || !Array.isArray(data.shown)) return
    const layout = restoreLayout(data.layout, leaves(data.layout))
    if (!layout || typeof layout === 'string') return
    const of = Object.entries(data.of).filter(([, group]) => typeof group === 'string')
    return { layout, of: Object.fromEntries(of), shown: data.shown.filter((k) => typeof k === 'string') }
  } catch {
    /* 저장소가 막혀 있어도 화면을 연다. */
  }
}

/** 나눈 그룹을 저장하고, 다시 켰을 때 돌아온 탭을 있던 그룹에 넣는다. */
export function savedGroups(storage: Storage | undefined) {
  const stored = read(storage)
  let last = ''
  const keys = (state: PitterState, id: string) => {
    const tab = state.tabs.find((t) => t.id === id)
    return tab ? keysOf(tab, state.browserPages) : []
  }
  return {
    waiting: (state: PitterState): SavedGroups | undefined =>
      stored && {
        layout: stored.layout,
        groupOf: (id) =>
          keys(state, id)
            .map((k) => stored.of[k])
            .find(Boolean),
        isShown: (id) => keys(state, id).some((k) => stored.shown.includes(k)),
      },
    /** 돌아온 탭의 자리는 한 번만 쓴다. 나중에 닫았다 다시 열면 보통 탭처럼 열린다. */
    arrived(state: PitterState) {
      if (stored) for (const tab of state.tabs) for (const k of keysOf(tab, state.browserPages)) delete stored.of[k]
    },
    save(state: PitterState) {
      const g: TabGroups = state.groups
      const of = state.tabs.flatMap((t) => keysOf(t, state.browserPages).map((k) => [k, g.of[t.id]!]))
      const next =
        groupIds(g).length > 1
          ? {
              layout: g.layout,
              of: Object.fromEntries(of),
              shown: Object.values(g.shown).flatMap((id) => keys(state, id)),
            }
          : undefined
      // 아직 탭이 돌아오는 중이면 지난 배치를 지우지 않는다.
      if (!next && !last) return
      const json = next ? JSON.stringify(next) : ''
      if (json === last) return
      last = json || ' '
      try {
        if (next) storage?.setItem(KEY, json)
        else storage?.removeItem(KEY)
      } catch {
        /* 저장 실패가 작업을 막지 않는다. */
      }
    },
  }
}
