import type { PitterState, Tab } from './store.js'

/** 사용자가 탭에 단 표시. 고정한 탭은 언제나 앞에 모인다. */
export type TabMark = { pinned?: true; color?: string }

/** orca의 탭 색. */
export const TAB_COLORS = [
  ['blue', '#3b82f6'],
  ['purple', '#a855f7'],
  ['pink', '#ec4899'],
  ['red', '#ef4444'],
  ['orange', '#f97316'],
  ['yellow', '#eab308'],
  ['green', '#22c55e'],
  ['teal', '#14b8a6'],
  ['gray', '#9ca3af'],
] as const

const KEY = 'pitter.tabs.marks.v1'
/** 돌아오지 않은 탭의 표시를 남겨 두는 수. */
const MAX_WAITING = 100

/** 앱을 다시 켠 뒤 같은 탭을 알아보는 이름. 다시 켜면 사라지는 종류의 탭에는 없다. */
export function keysOf(tab: Tab, pages: PitterState['browserPages']): string[] {
  if (tab.kind === 'terminal') return tab.panes.map((p) => `t|${p.hostId}|${p.terminalId}`)
  if (tab.kind === 'agent') return tab.sessionId ? [`a|${tab.hostId}|${tab.sessionId}`] : []
  // 페이지 번호는 다시 켜면 처음부터 매겨져 다른 페이지를 가리킬 수 있다.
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
    /* 저장소가 막혀 있어도 화면을 연다. */
  }
  return new Map()
}

/** 고정한 탭을 앞으로 모은다. 이미 그렇다면 같은 배열을 돌려준다. */
export function pinnedFirst(tabs: Tab[]): Tab[] {
  const loose = tabs.findIndex((t) => !t.pinned)
  if (loose < 0 || !tabs.slice(loose).some((t) => t.pinned)) return tabs
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)]
}

/** 고정과 색을 저장하고, 다시 켰을 때 돌아온 탭에 붙인다. */
export function tabMarks(storage: Storage | undefined) {
  const waiting = read(storage)
  let last = ''
  return {
    /** 새로 나타난 탭에 지난 표시를 붙이고 순서를 맞춘다. */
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
        /* 저장 실패가 작업을 막지 않는다. */
      }
    },
  }
}
