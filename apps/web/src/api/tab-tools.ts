import type { TerminalRunning } from '@pitter/protocol'
import { isShown } from '../chrome/tab-groups.js'
import { layoutOf, replaceNode } from '../terminal/pane-layout.js'
import type { PitterClient } from './client.js'
import { asksBefore } from '../chrome/close-prompts.js'
import type { Pane, PitterState, Tab, TerminalTab, WorktreeRef } from './store.js'
import { connectionIdOf, isSshHost } from './terminal-id.js'

/** 닫은 탭을 기억하는 수. orca와 같다. */
const MAX_CLOSED = 30
type PaneRef = Pick<Pane, 'hostId' | 'terminalId'>
type Closed = { tab: Tab; index: number; url?: string }
/** 도는 프로그램이 있어 끝낼지 묻는 터미널. */
export type EndingTerminal = TerminalRunning & { pane: Pane }

const keyOf = (p: PaneRef) => `${p.hostId}\u0000${p.terminalId}`

/** 닫아 둔 사이 새 판이 왔으면 제목이 바뀌었을 수 있다. 지운 장면은 되살리지 않는다. */
function sceneAgain(tab: Extract<Tab, { kind: 'scene' }>, scenes: PitterState['scenes']): Tab | undefined {
  if (tab.name === undefined) return tab
  const scene = scenes.find((x) => x.name === tab.name)
  return scene && { ...tab, title: scene.versions.at(-1)!.title, fresh: false }
}

/** 지운 연결의 파일 탭과 이미 다시 연 탭은 되살리지 않는다. */
function filesAgain(tab: Extract<Tab, { kind: 'files' | 'remote-file' }>, s: PitterState): Tab | undefined {
  const at = (t: Tab) =>
    t.kind === 'files' ? t.connectionId : t.kind === 'remote-file' && [t.connectionId, t.path].join()
  return s.ssh.connections.some((c) => c.id === tab.connectionId) && !s.tabs.some((t) => at(t) === at(tab))
    ? tab
    : undefined
}

function viewAgain(tab: Extract<Tab, { kind: 'scene' | 'log' }>, s: PitterState): Tab | undefined {
  if (tab.kind === 'scene') return sceneAgain(tab, s.scenes)
  return s.tabs.some((t) => t.kind === 'log') ? undefined : tab
}

/** Does not revive a chat that is open again or whose session is gone. */
function agentAgain(tab: Extract<Tab, { kind: 'agent' }>, s: PitterState): Tab | undefined {
  const { hostId, sessionId } = tab
  if (!sessionId || s.tabs.some((t) => t.kind === 'agent' && t.hostId === hostId && t.sessionId === sessionId))
    return undefined
  return tab.assistant || s.agents[hostId]?.some((a) => a.sessionId === sessionId) ? tab : undefined
}

type Deps = {
  client: PitterClient
  get(): PitterState
  set(patch: Partial<PitterState>): void
  worktreeOf(hostId: string, terminalId: string): WorktreeRef | undefined
  createTerminal(ref: WorktreeRef, cwd?: string): Promise<string>
  /** 저장한 서버에 새 셸을 연다. 그만두면 undefined. */
  openShell(connectionId: string): Promise<{ terminalId: string } | undefined>
  closeTerminal(pane: Pane): void
  refreshTree(hostId: string): Promise<void>
  openFile(tab: Extract<Tab, { kind: 'file' }>): void
  openBrowser(url: string): Promise<void>
  leaveTab(id: string): void
  hasRoom(roomId: string): boolean
}

/** 닫은 탭 되살리기, 최근에 본 순서, 셸의 현재 폴더, 터미널 이름과 끝내기 확인. */
export function createTabTools(d: Deps) {
  const closed: Closed[] = []
  const cwds = new Map<string, string>()
  /** 끝내라고 보낸 터미널. 목록에서 빠지기 전에 되살리면 곧 죽을 터미널에 붙는다. */
  const killed = new Set<string>()
  const rang = new Map<string, number>()
  let recent: string[] = []

  const live = (p: PaneRef) =>
    !killed.has(keyOf(p)) &&
    (isSshHost(p.hostId)
      ? d.get().ssh.terminals.some((t) => t.terminalId === p.terminalId)
      : (d.get().trees[p.hostId] ?? []).some((r) =>
          r.worktrees.some((w) => w.terminals.some((t) => t.id === p.terminalId && !t.ended)),
        ))
  const shown = (p: PaneRef) =>
    d.get().tabs.some((t) => t.kind === 'terminal' && t.panes.some((x) => keyOf(x) === keyOf(p)))
  const hasWorktree = (ref: WorktreeRef) =>
    (d.get().trees[ref.hostId] ?? []).some((r) => r.worktrees.some((w) => w.id === ref.worktreeId))

  const renew = async (pane: Pane): Promise<string | undefined> => {
    if (isSshHost(pane.hostId)) return (await d.openShell(connectionIdOf(pane.hostId)))?.terminalId
    const ref = pane.worktreeId ? { hostId: pane.hostId, worktreeId: pane.worktreeId } : undefined
    return ref && hasWorktree(ref) ? d.createTerminal(ref, cwds.get(keyOf(pane))) : undefined
  }

  /** 살아 있는 터미널에는 다시 붙고, 끝난 터미널은 같은 폴더에서 새로 연다. */
  const revive = async (tab: TerminalTab): Promise<TerminalTab | undefined> => {
    let layout = layoutOf(tab)
    const panes: Pane[] = []
    const kept: number[] = []
    for (const [i, pane] of tab.panes.entries()) {
      if (shown(pane)) continue
      let next = pane
      if (!live(pane)) {
        const terminalId = await renew(pane)
        if (!terminalId) continue
        layout = replaceNode(layout, pane.terminalId, terminalId)
        next = { ...pane, terminalId }
      }
      panes.push(next)
      kept.push(tab.sizes[i] ?? 1)
    }
    if (!panes.length) return undefined
    const whole = panes.length === tab.panes.length
    const { layout: _l, shown: _s, zoomed: _z, ...rest } = tab
    return { ...rest, panes, sizes: whole ? kept : panes.map(() => 1 / panes.length), ...(whole ? { layout } : {}) }
  }

  /** Does not revive deleted channels or ones already open again. */
  const roomAgain = (tab: Extract<Tab, { kind: 'room' }>) =>
    d.hasRoom(tab.roomId) && !d.get().tabs.some((t) => t.kind === 'room' && t.roomId === tab.roomId) ? tab : undefined

  const reopen = async ({ tab, url }: Closed): Promise<Tab | 'opened' | undefined> => {
    const s = d.get()
    if (s.tabs.some((t) => t.id === tab.id)) return undefined
    if (tab.kind === 'terminal') return await revive(tab)
    if (tab.kind === 'browser') {
      if (!url) return undefined
      await d.openBrowser(url)
      return 'opened'
    }
    if (tab.kind === 'file') {
      if (!hasWorktree(tab)) return undefined
      d.openFile(tab)
      return 'opened'
    }
    if (tab.kind === 'agent') return agentAgain(tab, s)
    if (tab.kind === 'space') return s.browserSpaces.some((x) => x.id === tab.spaceId) ? tab : undefined
    // 화면마다 하나라 id가 같으면 위에서 걸러졌다.
    if (tab.kind === 'view') return tab
    if (tab.kind === 'room') return roomAgain(tab)
    if ('connectionId' in tab) return filesAgain(tab, s)
    if (tab.kind === 'log' || tab.kind === 'scene') return viewAgain(tab, s)
    return s.hosts.some((h) => h.id === tab.hostId) ? tab : undefined
  }

  let reopening = false
  return {
    /** 탭이나 칸을 닫기 직전에 부른다. */
    rememberClosed: (tab: Tab, index: number) => {
      const url = tab.kind === 'browser' ? d.get().browserPages[tab.pageId]?.url : undefined
      const saved =
        tab.kind === 'terminal'
          ? {
              ...tab,
              // 끝난 터미널은 목록에서 빠지므로 워크트리를 지금 적어 둔다.
              panes: tab.panes.map((p) => {
                const worktreeId = p.worktreeId ?? d.worktreeOf(p.hostId, p.terminalId)?.worktreeId
                return worktreeId ? { ...p, worktreeId } : p
              }),
            }
          : tab
      closed.push({ tab: saved, index, ...(url ? { url } : {}) })
      if (closed.length > MAX_CLOSED) closed.shift()
    },
    rememberKilled: (pane: PaneRef) => killed.add(keyOf(pane)),
    /** 마지막에 닫은 탭부터 되살린다. 되살릴 수 없는 것은 건너뛴다. 남은 것이 없으면 false. */
    reopenTab: async (): Promise<boolean> => {
      if (reopening) return true
      reopening = true
      try {
        for (;;) {
          const last = closed.pop()
          if (!last) return false
          const tab = await reopen(last)
          if (!tab) continue
          if (tab === 'opened') {
            // 새로 만든 탭이라 고정과 색을 옮겨 단다.
            const { pinned, color } = last.tab
            const { tabs, activeTabId } = d.get()
            if (pinned || color)
              d.set({
                tabs: tabs.map((t) =>
                  t.id === activeTabId ? { ...t, ...(pinned ? { pinned } : {}), ...(color ? { color } : {}) } : t,
                ),
              })
          } else {
            const tabs = [...d.get().tabs]
            tabs.splice(Math.min(last.index, tabs.length), 0, tab)
            d.set({ tabs, activeTabId: tab.id })
            if (tab.kind === 'terminal') void d.refreshTree(tab.panes[0]!.hostId)
          }
          return true
        }
      } finally {
        reopening = false
      }
    },

    /** 상태가 바뀔 때마다 불러 본 순서를 적는다. */
    visited: (tabId: string | undefined) => {
      if (tabId && recent[0] !== tabId) recent = [tabId, ...recent.filter((id) => id !== tabId)].slice(0, 200)
    },
    /** 지금 탭부터 최근에 본 순서. 아직 보지 않은 탭은 뒤에 탭 순서대로 둔다. */
    recentTabs: (): Tab[] => {
      const { tabs } = d.get()
      const at = (t: Tab) => {
        const i = recent.indexOf(t.id)
        return i < 0 ? Infinity : i
      }
      return tabs
        .map((t, i) => ({ t, i, r: at(t) }))
        .toSorted((a, b) => (a.r === b.r ? a.i - b.i : a.r - b.r))
        .map((x) => x.t)
    },

    /** 셸이 알린 현재 폴더. 칸을 나누거나 되살릴 때 그 폴더에서 연다. */
    setCwd: (pane: PaneRef, cwd: string) => void cwds.set(keyOf(pane), cwd),
    cwdOf: (pane: PaneRef) => cwds.get(keyOf(pane)),

    /** 다른 탭에서 벨이 울렸다. 그 탭을 볼 때까지 점을 보인다. */
    ring: (pane: PaneRef) => {
      const s = d.get()
      const tab = s.tabs.find((t) => t.kind === 'terminal' && t.panes.some((p) => keyOf(p) === keyOf(pane)))
      if (!tab || (isShown(s.groups, s.activeTabId, tab.id) && document.hasFocus())) return
      // 알릴지는 설정을 아는 서버가 정한다. 연달아 울려도 5초에 한 번만 보낸다.
      const now = Date.now()
      if (now - (rang.get(keyOf(pane)) ?? 0) >= 5000) {
        rang.set(keyOf(pane), now)
        d.client.send({ v: 1, type: 'terminal.bell', hostId: pane.hostId, terminalId: pane.terminalId })
      }
      if (s.bells[tab.id]) return
      d.set({ bells: { ...s.bells, [tab.id]: true } })
    },
    hush: (tabId: string | undefined) => {
      const { bells } = d.get()
      if (!tabId || !bells[tabId]) return
      const { [tabId]: _, ...rest } = bells
      d.set({ bells: rest })
    },

    /** orca의 터미널 이름을 바꾼다. 제목은 목록을 다시 읽어 맞춘다. */
    renameTerminal: async (pane: PaneRef, title: string) => {
      await d.client.renameTerminal(pane.hostId, pane.terminalId, title)
      await d.refreshTree(pane.hostId)
    },

    /** 사용자가 끝내기를 골랐다. 도는 프로그램이 있거나 알 수 없으면 먼저 묻는다. */
    endTerminal: async (pane: Pane): Promise<void> => {
      const tab = d.get().tabs.find((t) => t.kind === 'terminal' && t.panes.some((p) => keyOf(p) === keyOf(pane)))
      // 하나뿐인 칸을 끝내면 고정한 탭도 사라진다. 두 번 묻지 않고 고정만 묻는다.
      if (tab?.pinned && tab.kind === 'terminal' && tab.panes.length === 1 && asksBefore('pinned'))
        return d.set({ closingPinned: { tabId: tab.id, end: pane } })
      if (!live(pane) || !asksBefore('running')) return d.closeTerminal(pane)
      // 서버에서 무엇이 도는지는 알 수 없다.
      if (isSshHost(pane.hostId)) return d.set({ ending: { state: 'unknown', pane } })
      const r = await d.client
        .terminalRunning(pane.hostId, pane.terminalId)
        .catch((): TerminalRunning => ({ state: 'unknown' }))
      if (r.state === 'idle') d.closeTerminal(pane)
      else d.set({ ending: { ...r, pane } })
    },
    /** 사용자가 탭 하나를 닫는다. 고정했으면 먼저 묻는다. */
    requestClose: (tabId: string): void => {
      const tab = d.get().tabs.find((t) => t.id === tabId)
      if (tab?.pinned && asksBefore('pinned')) d.set({ closingPinned: { tabId } })
      else d.leaveTab(tabId)
    },
    answerPinned: (yes: boolean) => {
      const { closingPinned } = d.get()
      d.set({ closingPinned: undefined })
      if (!closingPinned || !yes) return
      if (closingPinned.end) d.closeTerminal(closingPinned.end)
      else d.leaveTab(closingPinned.tabId)
    },
    pinTab: (tabId: string, pinned: boolean) =>
      d.set({
        tabs: d.get().tabs.map((t) => {
          if (t.id !== tabId) return t
          const { pinned: _, ...rest } = t
          return pinned ? { ...rest, pinned: true } : rest
        }),
      }),
    colorTab: (tabId: string, color: string | undefined) =>
      d.set({
        tabs: d.get().tabs.map((t) => {
          if (t.id !== tabId) return t
          const { color: _, ...rest } = t
          return color ? { ...rest, color } : rest
        }),
      }),
    answerEnding: (end: boolean) => {
      const { ending } = d.get()
      d.set({ ending: undefined })
      if (ending && end) d.closeTerminal(ending.pane)
    },
  }
}
