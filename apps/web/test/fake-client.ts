import type {
  AgentSummary,
  ClientMessage,
  DeviceSummary,
  HostSummary,
  RemoteStatus,
  ServerMessage,
  TreeRepo,
} from '@krill/protocol'
import type { KrillClient } from '../src/api/client.js'

/** 시험용 가짜 서버 연결. */
export function fakeClient(init: { hosts?: HostSummary[]; trees?: Record<string, TreeRepo[]> } = {}) {
  const listeners = new Set<(m: ServerMessage) => void>()
  const reconnects = new Set<() => void>()
  const sent: ClientMessage[] = []
  const treeCalls: string[] = []
  const state = { hosts: init.hosts ?? [], trees: init.trees ?? {} }
  const remoteCalls: string[] = []
  const remote: { status: RemoteStatus; devices: DeviceSummary[] } = {
    status: { enabled: false, tailscale: 'ok', keepPhoneSize: false, restoreMinutes: 5 },
    devices: [{ id: 'd1', name: 'iPhone', createdAt: 1 }],
  }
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
    whoami: async () => ({ kind: 'local' }),
    remote: {
      status: async () => remote.status,
      patch: async (p) => {
        remoteCalls.push(`patch:${JSON.stringify(p)}`)
        remote.status = { ...remote.status, ...p }
        return remote.status
      },
      code: async () => {
        remoteCalls.push('code')
        return { code: 'ABCD2345', expiresAt: Date.now() + 300_000, url: 'https://mac.ts.net:47843/pair?code=ABCD2345' }
      },
      devices: async () => remote.devices,
      revoke: async (id) => {
        remoteCalls.push(`revoke:${id}`)
        remote.devices = remote.devices.filter((d) => d.id !== id)
      },
    },
  }
  return {
    client,
    sent,
    treeCalls,
    state,
    remote,
    remoteCalls,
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
