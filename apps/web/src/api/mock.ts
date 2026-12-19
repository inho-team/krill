import type { ClientMessage, HostSummary, ServerMessage, TreeRepo } from '@krill/protocol'
import type { KrillClient } from './client.js'

// 화면 확인용 가짜 서버(?mock=1). 시안 비교 캡처에 쓰는 예시 데이터.
const hosts: HostSummary[] = [
  { id: 'mac', name: 'MacBook', isLocal: true, state: 'connected', appVersion: '1.4.310', verified: true },
  { id: 'mini', name: 'Mac mini', isLocal: false, state: 'connected', appVersion: '1.4.295', verified: true },
]
const trees: Record<string, TreeRepo[]> = {
  mac: [
    {
      id: 'krill',
      name: 'krill',
      worktrees: [
        {
          id: 'k-main',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [{ id: 't1', title: 'zsh · st' }],
        },
        {
          id: 'k-1',
          branch: 'docs/release-0.3.1-result',
          isMain: false,
          displayName: 'docs/release-0.3.1-result',
          terminals: [],
        },
        {
          id: 'k-2',
          branch: 'feat/krill-desktop-workspace',
          isMain: false,
          displayName: 'feat/krill-desktop-workspace',
          terminals: [{ id: 't2', title: 'cargo build' }],
        },
        { id: 'k-3', branch: 'feat/desktop-tabs', isMain: false, displayName: 'feat/desktop-tabs', terminals: [] },
      ],
    },
  ],
  mini: [
    {
      id: 'st',
      name: 'st',
      worktrees: [{ id: 's-main', branch: 'master', isMain: true, displayName: 'master', terminals: [] }],
    },
  ],
}

export function createMockClient(): KrillClient {
  const listeners = new Set<(m: ServerMessage) => void>()
  let n = 10
  const emit = (m: ServerMessage) => setTimeout(() => listeners.forEach((l) => l(m)), 0)
  return {
    listHosts: async () => hosts,
    tree: async (id) => trees[id] ?? [],
    addHost: async (name) => ({ id: `x${++n}`, name, isLocal: false, state: 'connecting' }),
    addLocalHost: async (name) => ({ id: 'mac', name, isLocal: true, state: 'connected' }),
    removeHost: async () => undefined,
    send: (m: ClientMessage) => {
      if (m.type === 'terminal.open')
        emit({ v: 1, type: 'terminal.opened', reqId: m.reqId, hostId: m.hostId, terminalId: `t${++n}` })
      if (m.type === 'terminal.attach')
        emit({
          v: 1,
          type: 'terminal.snapshot',
          hostId: m.hostId,
          terminalId: m.terminalId,
          serialized: 'user@host st % ',
          cols: m.cols,
          rows: m.rows,
        })
    },
    onMessage: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    // 가짜 서버는 끊기지 않는다.
    onReconnect: () => () => {},
  }
}
