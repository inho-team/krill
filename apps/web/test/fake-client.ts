import type { AgentSummary, ClientMessage, HostSummary, ServerMessage, TreeRepo } from '@krill/protocol'
import type { KrillClient } from '../src/api/client.js'

/** 시험용 가짜 서버 연결. */
export function fakeClient(init: { hosts?: HostSummary[]; trees?: Record<string, TreeRepo[]> } = {}) {
  const listeners = new Set<(m: ServerMessage) => void>()
  const reconnects = new Set<() => void>()
  const sent: ClientMessage[] = []
  const treeCalls: string[] = []
  const state = { hosts: init.hosts ?? [], trees: init.trees ?? {} }
  const client: KrillClient = {
    listHosts: async () => state.hosts,
    tree: async (hostId) => {
      treeCalls.push(hostId)
      return state.trees[hostId] ?? []
    },
    addHost: async (name) => ({ id: 'new', name, isLocal: false, state: 'connecting' }),
    addLocalHost: async (name) => ({ id: 'local', name, isLocal: true, state: 'connecting' }),
    removeHost: async () => undefined,
    send: (m) => {
      sent.push(m)
    },
    onMessage: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onReconnect: (fn) => {
      reconnects.add(fn)
      return () => reconnects.delete(fn)
    },
  }
  return {
    client,
    sent,
    treeCalls,
    state,
    emit: (m: ServerMessage) => listeners.forEach((l) => l(m)),
    reconnect: () => reconnects.forEach((l) => l()),
  }
}

export const connectedHost = (over: Partial<HostSummary> = {}): HostSummary => ({
  id: 'h1',
  name: 'MacBook',
  isLocal: true,
  state: 'connected',
  appVersion: '1.4.310',
  verified: true,
  ...over,
})

export const sampleTree: TreeRepo[] = [
  {
    id: 'repo-1',
    name: 'krill',
    worktrees: [
      { id: 'wt-main', branch: 'main', isMain: true, displayName: 'main', terminals: [{ id: 'term-1', title: 'zsh' }] },
      { id: 'wt-tabs', branch: 'feat/desktop-tabs', isMain: false, displayName: 'feat/desktop-tabs', terminals: [] },
    ],
  },
]

export const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  hostId: 'h1',
  sessionId: 's1',
  worktreeId: 'wt-main',
  agent: 'claude',
  status: 'idle',
  title: 'Fix the build',
  lastMessage: 'Done.',
  updatedAt: 1,
  ...over,
})
