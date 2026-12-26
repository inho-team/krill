import { TAB_COLORS } from '@pitter/protocol'
import type { PitterState, Tab } from './store.js'

/** Marks the user put on tabs. Pinned tabs always gather at the front. */
export type TabMark = { pinned?: true; color?: string }

const KEY = 'pitter.tabs.marks.v1'
/** How many marks to keep for tabs that have not returned. */
const MAX_WAITING = 100

/** A name that identifies the same tab after an app restart. Absent for kinds of tabs that disappear on restart. */
export function keysOf(tab: Tab, pages: PitterState['browserPages']): string[] {
  if (tab.kind === 'terminal') return tab.panes.map((p) => `t|${p.hostId}|${p.terminalId}`)
  if (tab.kind === 'agent') return tab.sessionId ? [`a|${tab.hostId}|${tab.sessionId}`] : []
  if (tab.kind === 'room') return [`r|${tab.roomId}`]
  // Page numbers start over after a restart and could point to a different page.
  const url = tab.kind === 'browser' ? pages[tab.pageId]?.url : undefined
  return url && url !== 'about:blank' ? [`b|${url}`] : []
}

const isMark = (v: unknown): v is TabMark => {
  if (typeof v !== 'object' || v === null) return false
  const { pinned, color } = v as Record<string, unknown>
  return (
    (pinned === undefined || pinned === true) &&
    (color === undefined || TAB_COLORS.some(([, c]) => c === color)) &&
    (pinned !== undefined || color !== undefined)
  )
}

function read(storage: Storage | undefined): Map<string, TabMark> {
  try {
    const data: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]')
    if (Array.isArray(data))
      return new Map(data.filter((e): e is [string, TabMark] => typeof e?.[0] === 'string' && isMark(e[1])))
  } catch {
    /* Opens the screen even when storage is blocked. */
  }
  return new Map()
}

/** Gathers pinned tabs at the front. Returns the same array if they already are. */
export function pinnedFirst(tabs: Tab[]): Tab[] {
  const loose = tabs.findIndex((t) => !t.pinned)
  if (loose < 0 || !tabs.slice(loose).some((t) => t.pinned)) return tabs
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)]
}

/** Saves pins and colors and, after a restart, applies them to returning tabs. */
export function tabMarks(storage: Storage | undefined) {
  const waiting = read(storage)
  let last = ''
  return {
    /** Applies earlier marks to newly appeared tabs and fixes the order. */
    settle(before: Tab[], state: PitterState): Tab[] {
      let { tabs } = state
      if (waiting.size) {
        const old = new Set(before.map((t) => t.id))
        tabs = tabs.map((tab) => {
          if (old.has(tab.id)) return tab
          const keys = keysOf(tab, state.browserPages)
          const mark = keys.map((k) => waiting.get(k)).find(Boolean)
          if (!mark) return tab
          for (const k of keys) waiting.delete(k)
          return { ...mark, ...tab }
        })
        if (tabs.every((t, i) => t === state.tabs[i])) tabs = state.tabs
      }
      return pinnedFirst(tabs)
    },
    save(state: PitterState) {
      const marks = state.tabs.flatMap((tab) => {
        if (!tab.pinned && !tab.color) return []
        const mark: TabMark = { ...(tab.pinned ? { pinned: true } : {}), ...(tab.color ? { color: tab.color } : {}) }
        return keysOf(tab, state.browserPages).map((k): [string, TabMark] => [k, mark])
      })
      const json = JSON.stringify([...marks, ...[...waiting].slice(0, MAX_WAITING)])
      if (json === last || (json === '[]' && !last && !storage?.getItem(KEY))) return
      last = json
      try {
        storage?.setItem(KEY, json)
      } catch {
        /* A failed save does not block the work. */
      }
    },
  }
}
