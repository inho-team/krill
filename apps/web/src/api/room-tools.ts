import type { ChannelSnapshot } from '@pitter/protocol'
import type { DropEdge } from '../terminal/pane-layout.js'
import type { PitterState, RoomTab, Tab } from './store.js'

type Deps = {
  get(): PitterState
  set(patch: Partial<PitterState>): void
  newId(): string
  activate(id: string): void
  /** Opens a new tab in the focused group and activates it. */
  openTab(tab: Tab): void
  recentTabs(): Tab[]
  splitTab(tab: string, edge: DropEdge, target: string): void
  joinTab(tab: string, group: string): void
}

const isRoom = (t: Tab): t is RoomTab => t.kind === 'room'

/** Opens channels and direct messages as tabs, one tab per room. */
export function createRooms(d: Deps) {
  let rooms: ChannelSnapshot['rooms'] | undefined
  /** Undefined when the room is gone. Falls back to the old name until the list arrives. */
  const titleOf = (roomId: string, old = ''): string | undefined => {
    if (!roomId.startsWith('dm:')) return rooms ? rooms.find((r) => r.id === roomId)?.name : old
    const { members } = d.get()
    return members.length ? members.find((m) => m.id === roomId.slice(3))?.name : old
  }
  const tabOf = (roomId: string) => d.get().tabs.find((t): t is RoomTab => isRoom(t) && t.roomId === roomId)
  const newTab = (roomId: string): RoomTab => ({ id: d.newId(), kind: 'room', roomId, title: titleOf(roomId) ?? '' })
  const setThread = (id: string, thread: string | undefined) =>
    d.set({
      tabs: d.get().tabs.map((t) => {
        if (t.id !== id || !isRoom(t)) return t
        const { thread: _, ...rest } = t
        return thread ? { ...rest, thread } : rest
      }),
    })
  /** The channel tab to reuse: the active one, then one in the focused group, then the most recent. Never a pinned tab. */
  const reusable = (): RoomTab | undefined => {
    const { activeTabId, groups } = d.get()
    const open = d.recentTabs().filter((t): t is RoomTab => isRoom(t) && !t.pinned)
    return open.find((t) => t.id === activeTabId) ?? open.find((t) => groups.of[t.id] === groups.focused) ?? open[0]
  }
  return {
    /** Opens a room: goes to its tab if open, otherwise replaces a channel tab's content. fresh opens a new tab. */
    openRoom: (roomId: string, fresh = false): void => {
      const same = tabOf(roomId)
      if (same) {
        if (same.thread) setThread(same.id, undefined)
        return d.activate(same.id)
      }
      const old = fresh ? undefined : reusable()
      if (!old) return d.openTab(newTab(roomId))
      const { thread: _, ...rest } = old
      const next: RoomTab = { ...rest, roomId, title: titleOf(roomId) ?? '' }
      d.set({ tabs: d.get().tabs.map((t) => (t.id === old.id ? next : t)) })
      d.activate(old.id)
    },
    /** Opens a room in the group it was dropped on or picked for. An edge splits that side. */
    placeRoom: (roomId: string, group: string, zone: DropEdge | 'center'): void => {
      let tab = tabOf(roomId)
      if (!tab) {
        tab = newTab(roomId)
        // Do not activate it before it moves, so the group it leaves keeps showing the same tab.
        d.set({ tabs: [...d.get().tabs, tab] })
      }
      if (zone === 'center') d.joinTab(tab.id, group)
      else d.splitTab(tab.id, zone, group)
      d.activate(tab.id)
    },
    /** Changes the thread a tab shows. Undefined returns to the room. */
    showThread: setThread,
    hasRoom: (roomId: string) => titleOf(roomId) !== undefined,
    /** Renames tabs to match the received list and closes tabs of deleted rooms. */
    syncRooms: (next = rooms): void => {
      rooms = next
      const { tabs: old, activeTabId } = d.get()
      const tabs = old.flatMap((t): Tab[] => {
        if (!isRoom(t)) return [t]
        const title = titleOf(t.roomId, t.title)
        if (title === undefined) return []
        return [title === t.title ? t : { ...t, title }]
      })
      if (tabs.length === old.length && tabs.every((t, i) => t === old[i])) return
      const lost = old.some((t) => t.id === activeTabId) && !tabs.some((t) => t.id === activeTabId)
      d.set({ tabs, ...(lost ? ({ activeTabId: tabs.at(-1)?.id } as Pick<PitterState, 'activeTabId'>) : {}) })
    },
  }
}
