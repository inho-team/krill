import { groupIds, layoutIds, type SavedGroups, type TabGroups } from '../chrome/tab-groups.js'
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
    /* Opens the screen even when storage is blocked. */
  }
}

/** Whether the tab belongs to a device that is off. It returns when the device is on, so its place is kept. Before the device list arrives, all are kept. */
function isAway({ hosts }: PitterState, key: string): boolean {
  const [kind, id] = key.split('|')
  if (kind === 'b' || kind === 'r') return false
  if (!hosts.length) return true
  const host = hosts.find((h) => h.id === id)
  return !!host && host.state !== 'connected' && host.daemon?.state !== 'connected'
}

/** A layout that also has room for groups that have not returned. Uses the previous layout if it has them all; otherwise adds them on the right. */
function withGroups(now: Layout, old: Layout | undefined, groups: string[]): Layout {
  const missing = groups.filter((id) => !layoutIds(now).includes(id))
  if (!missing.length) return now
  const all = [...layoutIds(now), ...missing]
  if (old && all.every((id) => layoutIds(old).includes(id))) return restoreLayout(old, all) ?? old
  return missing.reduce<Layout>((first, second) => ({ direction: 'right', ratio: 0.5, first, second }), now)
}

/** Saves the split groups and, after a restart, puts returning tabs back into their groups. */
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
    /** A returning tab's place is used only once. Closed and reopened later, it opens like any other tab. */
    arrived(state: PitterState) {
      if (stored) for (const tab of state.tabs) for (const k of keysOf(tab, state.browserPages)) delete stored.of[k]
    },
    save(state: PitterState) {
      const g: TabGroups = state.groups
      const mine = state.tabs.flatMap((t) => keysOf(t, state.browserPages).map((k) => [k, g.of[t.id]!]))
      const away = Object.entries(stored?.of ?? {}).filter(([k]) => isAway(state, k))
      const of: Stored['of'] = { ...Object.fromEntries(away), ...Object.fromEntries(mine) }
      const layout = withGroups(g.layout, stored?.layout, [...new Set(Object.values(of))])
      const next =
        groupIds(g).length > 1 || away.some(([, group]) => !groupIds(g).includes(group))
          ? {
              layout,
              of,
              shown: [
                ...Object.values(g.shown).flatMap((id) => keys(state, id)),
                ...(stored?.shown ?? []).filter((k) => away.some(([a]) => a === k)),
              ],
            }
          : undefined
      // Does not clear the previous layout while tabs are still returning.
      if (!next && !last) return
      const json = next ? JSON.stringify(next) : ''
      if (json === last) return
      last = json || ' '
      try {
        if (next) storage?.setItem(KEY, json)
        else storage?.removeItem(KEY)
      } catch {
        /* A failed save does not block the work. */
      }
    },
  }
}
