import type { HostSummary, ServerMessage, TreeRepo } from '@krill/protocol'
import { useSyncExternalStore } from 'react'
import { ApiFailure, type KrillClient } from './client.js'

export type Pane = { hostId: string; terminalId: string; title: string }
export type Tab = { id: string; kind: 'terminal'; panes: Pane[]; sizes: number[] }
export type Notice = { id: string; message: string; orcaMethod?: string }
export type WorktreeRef = { hostId: string; worktreeId: string }
/** 터미널 화면(xterm)이 받는 쪽. */
export type PaneSink = { reset(): void; write(data: string): void; ended(reason: string): void }
export type PaneSession = { input(data: string): void; resize(cols: number, rows: number): void; dispose(): void }
const paneKey = (p: { hostId: string; terminalId: string }) => `${p.hostId}\u0000${p.terminalId}`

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
/** 구독이 닫혔을 때 다시 붙기 전에 기다리는 시간(ms). */
const REATTACH_DELAYS = [1000, 2000, 5000, 10000, 30000]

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
  // 화면에 붙어 있는 터미널 칸. 탭을 닫으면 여기서 detach를 보낸다.
  const sessions = new Map<string, PaneSession>()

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
      set({ trees: { ...state.trees, [hostId]: tree }, tabs: syncTitles(state.tabs, hostId, tree) })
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
    /**
     * 터미널 칸을 서버 터미널에 붙인다. 스냅샷을 받으면 화면을 지우고 다시 그린다.
     * 느린 화면으로 끊겼거나(slow-client) 기기가 다시 연결되면 스스로 다시 붙는다.
     */
    connectPane: (
      pane: Pick<Pane, 'hostId' | 'terminalId'>,
      size: { cols: number; rows: number },
      sink: PaneSink,
    ): PaneSession => {
      const key = paneKey(pane)
      const ref = { hostId: pane.hostId, terminalId: pane.terminalId }
      let cols = size.cols
      let rows = size.rows
      let hostState = state.hosts.find((h) => h.id === pane.hostId)?.state
      let disposed = false
      // 기기는 붙어 있는데 구독만 닫혔을 때 다시 붙는 간격(ms). 스냅샷을 받으면 처음으로 돌아간다.
      let retry = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      const attach = () => {
        clearTimeout(retryTimer)
        retryTimer = undefined
        client.send({ v: 1, type: 'terminal.attach', reqId: newId('req'), ...ref, cols, rows })
      }
      // 서버 WebSocket이 다시 열리면 새 서버 세션에는 붙은 터미널이 없다.
      const offReconnect = client.onReconnect(() => {
        sink.reset()
        attach()
      })
      const off = api.onTerminalMessage((m) => {
        if (m.type === 'hosts.changed') {
          const now = m.hosts.find((h) => h.id === pane.hostId)?.state
          const back = now === 'connected' && hostState !== undefined && hostState !== 'connected'
          hostState = now
          if (back) {
            sink.reset()
            attach()
          }
          return
        }
        if (!('terminalId' in m) || m.hostId !== pane.hostId || m.terminalId !== pane.terminalId) return
        if (m.type === 'terminal.snapshot') {
          retry = 0
          sink.reset()
          sink.write(m.serialized)
        } else if (m.type === 'terminal.data') sink.write(m.data)
        else if (m.type === 'terminal.ended') {
          if (m.reason === 'slow-client') attach()
          else {
            sink.ended(m.reason)
            // 'end'는 터미널이 끝난 것이다. 그 밖(소켓 닫힘·오류)은 기다렸다가 다시 붙는다.
            if (m.reason !== 'end' && !disposed) {
              clearTimeout(retryTimer)
              retryTimer = setTimeout(attach, REATTACH_DELAYS[Math.min(retry++, REATTACH_DELAYS.length - 1)])
            }
          }
        }
      })
      const session: PaneSession = {
        input: (data) => client.send({ v: 1, type: 'terminal.input', ...ref, data }),
        resize: (c, r) => {
          if (c === cols && r === rows) return
          cols = c
          rows = r
          client.send({ v: 1, type: 'terminal.resize', ...ref, cols, rows })
        },
        dispose: () => {
          if (disposed) return
          disposed = true
          clearTimeout(retryTimer)
          off()
          offReconnect()
          if (sessions.get(key) === session) sessions.delete(key)
          client.send({ v: 1, type: 'terminal.detach', ...ref })
        },
      }
      sessions.get(key)?.dispose()
      sessions.set(key, session)
      attach()
      return session
    },
    /** 탭을 닫으면 krill 화면에서만 빠진다(orca 터미널은 그대로). 붙어 있던 칸은 detach만 보낸다. */
    closeTab: (tabId: string) => {
      for (const p of state.tabs.find((t) => t.id === tabId)?.panes ?? []) sessions.get(paneKey(p))?.dispose()
      const tabs = state.tabs.filter((t) => t.id !== tabId)
      const activeTabId = state.activeTabId === tabId ? tabs.at(-1)?.id : state.activeTabId
      set({ tabs, ...(activeTabId ? { activeTabId } : { activeTabId: undefined }) })
    },
    closeTerminal: (pane: Pane) => {
      sessions.get(paneKey(pane))?.dispose()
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

/** 트리에서 읽은 터미널 제목을 탭 이름에 반영한다(빈 제목이면 그대로 둔다). */
function syncTitles(tabs: Tab[], hostId: string, tree: TreeRepo[]): Tab[] {
  const titles = new Map<string, string>()
  for (const repo of tree)
    for (const w of repo.worktrees) for (const t of w.terminals) if (t.title) titles.set(t.id, t.title)
  let changed = false
  const next = tabs.map((tab) => {
    if (!tab.panes.some((p) => p.hostId === hostId && titles.has(p.terminalId))) return tab
    const panes = tab.panes.map((p) => {
      const title = p.hostId === hostId ? titles.get(p.terminalId) : undefined
      if (!title || title === p.title) return p
      changed = true
      return { ...p, title }
    })
    return { ...tab, panes }
  })
  return changed ? next : tabs
}

export function useKrill<T>(store: KrillStore, pick: (s: KrillState) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()))
}
