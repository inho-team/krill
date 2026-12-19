import type { HostSummary, ServerMessage, TreeRepo } from '@krill/protocol'
import { useSyncExternalStore } from 'react'
import { ApiFailure, type KrillClient } from './client.js'

export type Pane = { hostId: string; terminalId: string; title: string }
export type Tab = { id: string; kind: 'terminal'; panes: Pane[]; sizes: number[] }
export type Notice = { id: string; message: string; orcaMethod?: string }
export type WorktreeRef = { hostId: string; worktreeId: string }

export type KrillState = {
  hosts: HostSummary[]
  trees: Record<string, TreeRepo[]>
  tabs: Tab[]
  activeTabId?: string
  selectedWorktree?: WorktreeRef
  notices: Notice[]
}

let seq = 0
const newId = (p: string) => `${p}-${++seq}`

/** 화면 상태. 서버 메시지로 기기·트리를 갱신하고, 탭은 화면이 갖는다(설계 6.1: 표현 상태만). */
export function createKrillStore(client: KrillClient) {
  let state: KrillState = { hosts: [], trees: {}, tabs: [], notices: [] }
  const listeners = new Set<() => void>()
  const set = (patch: Partial<KrillState>) => {
    state = { ...state, ...patch }
    for (const l of listeners) l()
  }
  const terminalListeners = new Set<(m: ServerMessage) => void>()
  const pendingOpens = new Map<string, (terminalId: string) => void>()
  // 서버가 밀어 준 기기 목록이 처음 읽은 목록보다 새것이다.
  let hostsPushed = false

  const notify = (e: unknown) => {
    const n: Notice =
      e instanceof ApiFailure
        ? {
            id: newId('n'),
            message: e.error.message,
            ...(e.error.orcaMethod ? { orcaMethod: e.error.orcaMethod } : {}),
          }
        : { id: newId('n'), message: e instanceof Error ? e.message : String(e) }
    set({ notices: [...state.notices, n] })
  }

  const refreshTree = async (hostId: string) => {
    try {
      const tree = await client.tree(hostId)
      set({ trees: { ...state.trees, [hostId]: tree } })
    } catch (e) {
      notify(e)
    }
  }

  const onMessage = (m: ServerMessage) => {
    switch (m.type) {
      case 'hosts.changed': {
        hostsPushed = true
        const before = new Map(state.hosts.map((h) => [h.id, h.state]))
        set({ hosts: m.hosts })
        for (const h of m.hosts) if (h.state === 'connected' && before.get(h.id) !== 'connected') void refreshTree(h.id)
        break
      }
      case 'tree.changed':
        void refreshTree(m.hostId)
        break
      case 'terminal.opened':
        pendingOpens.get(m.reqId)?.(m.terminalId)
        pendingOpens.delete(m.reqId)
        break
      case 'error':
        if (m.reqId) pendingOpens.delete(m.reqId)
        set({
          notices: [
            ...state.notices,
            { id: newId('n'), message: m.message, ...(m.orcaMethod ? { orcaMethod: m.orcaMethod } : {}) },
          ],
        })
        break
      default:
        break
    }
    if (m.type.startsWith('terminal.') || m.type === 'hosts.changed') for (const l of terminalListeners) l(m)
  }

  const findTab = (hostId: string, terminalId: string) =>
    state.tabs.find((t) => t.panes.some((p) => p.hostId === hostId && p.terminalId === terminalId))

  const api = {
    get: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    client,
    /** 터미널 화면이 서버 메시지를 받는다. */
    onTerminalMessage: (l: (m: ServerMessage) => void) => {
      terminalListeners.add(l)
      return () => terminalListeners.delete(l)
    },
    start: () => {
      const off = client.onMessage(onMessage)
      void client
        .listHosts()
        .then((hosts) => {
          if (hostsPushed) return
          set({ hosts })
          for (const h of hosts) if (h.state === 'connected') void refreshTree(h.id)
        })
        .catch(notify)
      return off
    },
    refreshTree,
    selectWorktree: (ref: WorktreeRef) => set({ selectedWorktree: ref }),
    activate: (tabId: string) => set({ activeTabId: tabId }),
    attachTerminal: (hostId: string, terminalId: string, title: string) => {
      const existing = findTab(hostId, terminalId)
      if (existing) return set({ activeTabId: existing.id })
      const tab: Tab = { id: newId('tab'), kind: 'terminal', panes: [{ hostId, terminalId, title }], sizes: [1] }
      set({ tabs: [...state.tabs, tab], activeTabId: tab.id })
    },
    /** 워크트리에 새 터미널을 만들어 받은 id를 돌려준다. */
    createTerminal: (ref: WorktreeRef) =>
      new Promise<string>((resolve) => {
        const reqId = newId('req')
        pendingOpens.set(reqId, resolve)
        client.send({ v: 1, type: 'terminal.open', reqId, hostId: ref.hostId, worktreeId: ref.worktreeId })
      }),
    openTerminal: async (ref: WorktreeRef, title: string) => {
      const terminalId = await api.createTerminal(ref)
      api.attachTerminal(ref.hostId, terminalId, title)
      void refreshTree(ref.hostId)
    },
    splitRight: async (tabId: string) => {
      const tab = state.tabs.find((t) => t.id === tabId)
      const last = tab?.panes.at(-1)
      if (!tab || !last) return
      const ref = worktreeOf(state, last.hostId, last.terminalId)
      if (!ref) return
      const terminalId = await api.createTerminal(ref)
      const t = state.tabs.find((x) => x.id === tabId)
      if (!t) return
      const pane: Pane = { hostId: last.hostId, terminalId, title: last.title }
      const share = 1 / (t.panes.length + 1)
      const updated: Tab = { ...t, panes: [...t.panes, pane], sizes: [...t.sizes.map((s) => s * (1 - share)), share] }
      set({ tabs: state.tabs.map((x) => (x.id === tabId ? updated : x)) })
      void refreshTree(last.hostId)
    },
    resizePanes: (tabId: string, sizes: number[]) =>
      set({ tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, sizes } : t)) }),
    /** 탭을 닫으면 krill 화면에서만 빠진다(orca 터미널은 그대로). 터미널 화면이 detach를 보낸다. */
    closeTab: (tabId: string) => {
      const tabs = state.tabs.filter((t) => t.id !== tabId)
      const activeTabId = state.activeTabId === tabId ? tabs.at(-1)?.id : state.activeTabId
      set({ tabs, ...(activeTabId ? { activeTabId } : { activeTabId: undefined }) })
    },
    closeTerminal: (pane: Pane) => {
      client.send({ v: 1, type: 'terminal.close', hostId: pane.hostId, terminalId: pane.terminalId })
      const tabs = state.tabs
        .map((t) => {
          const idx = t.panes.findIndex((p) => p.hostId === pane.hostId && p.terminalId === pane.terminalId)
          if (idx < 0) return t
          const sizes = t.sizes.filter((_, i) => i !== idx)
          const total = sizes.reduce((a, b) => a + b, 0) || 1
          return { ...t, panes: t.panes.filter((_, i) => i !== idx), sizes: sizes.map((s) => s / total) }
        })
        .filter((t) => t.panes.length > 0)
      const activeTabId = tabs.some((t) => t.id === state.activeTabId) ? state.activeTabId : tabs.at(-1)?.id
      set({ tabs, activeTabId })
      void refreshTree(pane.hostId)
    },
    dismissNotice: (id: string) => set({ notices: state.notices.filter((n) => n.id !== id) }),
    notify,
    addHost: async (name: string, code: string) => {
      await client.addHost(name, code)
      set({ hosts: await client.listHosts() })
    },
    addLocalHost: async (name: string) => {
      await client.addLocalHost(name)
      set({ hosts: await client.listHosts() })
    },
  }
  return api
}

export type KrillStore = ReturnType<typeof createKrillStore>

export function worktreeOf(state: KrillState, hostId: string, terminalId: string): WorktreeRef | undefined {
  for (const repo of state.trees[hostId] ?? [])
    for (const w of repo.worktrees)
      if (w.terminals.some((t) => t.id === terminalId)) return { hostId, worktreeId: w.id }
  return undefined
}

export function useKrill<T>(store: KrillStore, pick: (s: KrillState) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()))
}
