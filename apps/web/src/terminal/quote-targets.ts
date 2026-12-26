import type { AgentStatus } from '@pitter/protocol'
import { worktreeOf, type Pane, type Tab, type PitterStore, type PitterState } from '../api/store.js'
import { MENU_AGENTS } from './NewTabMenu.js'

const workspace = (state: PitterState, pane: Pane) =>
  worktreeOf(state, pane.hostId, pane.terminalId)?.worktreeId ?? pane.worktreeId

export type QuoteTarget = {
  key: string
  title: string
  agent: string
  status: AgentStatus
  disabled: boolean
  add(quote: string): boolean
}

// If the target closes or is replaced by another run after the menu opened, the quote is not passed to the new conversation.
export function quoteTargets(store: PitterStore, source: Pane) {
  const state = store.get()
  const { hostId } = source
  const worktreeId = workspace(state, source)
  const targets: QuoteTarget[] = []
  const sourceOpen = (s: PitterState) =>
    s.tabs.some(
      (t) => t.kind === 'terminal' && t.panes.some((p) => p.hostId === hostId && p.terminalId === source.terminalId),
    )
  const connected = (s: PitterState) =>
    !s.disconnected &&
    sourceOpen(s) &&
    s.hosts.some((h) => h.id === hostId && h.state === 'connected') &&
    workspace(s, source) === worktreeId
  const engines =
    worktreeId && connected(state) ? MENU_AGENTS.filter((a) => state.agentsAvailable[hostId]?.includes(a)) : []
  const start = (agent: string, quote: string) => {
    const latest = store.get()
    if (
      !worktreeId ||
      !connected(latest) ||
      !engines.some((a) => a === agent) ||
      !latest.agentsAvailable[hostId]?.includes(agent)
    )
      return false
    store.startAgent({ hostId, worktreeId }, agent, quote)
    return true
  }
  const sessions = state.agents[hostId] ?? []
  const attached = new Set<string>()
  const assistant = (s: PitterState, id: string) => s.assistant?.hostId === hostId && s.assistant.sessionId === id
  function addAgent(tab: Tab) {
    if (
      tab.kind === 'agent' &&
      worktreeId &&
      tab.hostId === hostId &&
      tab.worktreeId === worktreeId &&
      !tab.assistant
    ) {
      if (tab.sessionId) {
        attached.add(tab.sessionId)
        if (assistant(state, tab.sessionId)) return
      }
      const summary = sessions.find((s) => s.sessionId === tab.sessionId)
      const disabled =
        tab.pendingText !== undefined ||
        !connected(state) ||
        (!!tab.sessionId &&
          (!summary ||
            summary.hostId !== hostId ||
            summary.agent !== tab.agent ||
            summary.worktreeId !== worktreeId ||
            !!summary.terminalId))
      targets.push({
        key: tab.id,
        agent: tab.agent,
        title: tab.title,
        status: summary?.status ?? 'idle',
        disabled,
        add(quote) {
          const latest = store.get()
          if (
            disabled ||
            !connected(latest) ||
            (tab.sessionId && assistant(latest, tab.sessionId)) ||
            (tab.sessionId &&
              !latest.agents[hostId]?.some(
                (s) =>
                  s.hostId === hostId &&
                  s.agent === tab.agent &&
                  s.sessionId === tab.sessionId &&
                  s.worktreeId === worktreeId &&
                  !s.terminalId,
              ))
          )
            return false
          return store.quoteAgentTab(tab, quote)
        },
      })
    }
  }
  function addTerminal(tab: Tab) {
    if (tab.kind !== 'terminal') return
    for (const [i, pane] of tab.panes.entries()) {
      if (
        pane.hostId !== hostId ||
        workspace(state, pane) !== worktreeId ||
        (!worktreeId && pane.terminalId !== source.terminalId)
      )
        continue
      const memory = store.terminalMemory(pane)
      const action = memory.switchView
      if (!action) continue
      const summary = sessions.find((s) => s.terminalId === pane.terminalId)
      const disabled = action.disabled || !connected(state)
      targets.push({
        key: JSON.stringify([tab.id, pane.terminalId]),
        title: pane.paneTitle ?? (tab.panes.length > 1 ? pane.title + ' · ' + (i + 1) : pane.title),
        agent: action.identity.agent,
        status: summary?.status ?? 'idle',
        disabled,
        add(quote) {
          const latest = store.get()
          const current = latest.tabs.find((t) => t.id === tab.id)
          if (
            disabled ||
            !connected(latest) ||
            current?.kind !== 'terminal' ||
            !current.panes.includes(pane) ||
            workspace(latest, pane) !== worktreeId ||
            memory.switchView !== action ||
            action.disabled ||
            memory.pending
          )
            return false
          store.activate(tab.id)
          store.showPane(tab.id, pane)
          action.addQuote(quote)
          return true
        },
      })
    }
  }

  for (const tab of state.tabs) {
    if (tab.kind === 'agent') addAgent(tab)
    else if (tab.kind === 'terminal') addTerminal(tab)
  }
  // Ordinary conversations open on the host but without a tab in this window can be chosen too.
  for (const session of sessions) {
    const { sessionId, agent, title, status } = session
    if (
      !worktreeId ||
      session.hostId !== hostId ||
      session.worktreeId !== worktreeId ||
      session.terminalId ||
      attached.has(sessionId) ||
      assistant(state, sessionId)
    )
      continue
    targets.push({
      key: JSON.stringify(['session', hostId, sessionId]),
      agent,
      title,
      status,
      disabled: !connected(state),
      add(quote) {
        const latest = store.get()
        if (
          !connected(latest) ||
          assistant(latest, sessionId) ||
          latest.tabs.some((tab) => tab.kind === 'agent' && tab.hostId === hostId && tab.sessionId === sessionId)
        )
          return false
        const current = latest.agents[hostId]?.find((s) => s.sessionId === sessionId)
        if (
          !current ||
          current.hostId !== hostId ||
          current.terminalId ||
          current.worktreeId !== worktreeId ||
          current.agent !== agent
        )
          return false
        store.attachAgent(hostId, sessionId, quote)
        return true
      },
    })
  }
  return { targets, engines, start }
}
