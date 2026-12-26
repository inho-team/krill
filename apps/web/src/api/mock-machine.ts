import type { CliUpdate, MachinePort, MachineResources } from '@pitter/protocol'
import type { PitterClient } from './client.js'

const GB = 1024 ** 3
const worktree = (worktreeId: string, name: string, memory: number, cpu: number) => ({
  worktreeId,
  name,
  repo: 'pitter',
  memory: memory * GB,
  cpu,
  terminals: 1,
  agents: 1,
})
/** 상태 줄 메뉴의 견본. 포트를 끝내거나 CLI를 올리면 목록에서 사라진다. */
export function mockMachine(): PitterClient['machine'] {
  const ports: Record<string, MachinePort[]> = {
    mac: [
      {
        id: 'p1',
        port: 5173,
        url: 'http://localhost:5173',
        pid: 4120,
        process: 'node',
        kind: 'workspace',
        owner: { worktreeId: 'k-1', name: 'docs/release-0.3.1-result' },
      },
      {
        id: 'p2',
        port: 8081,
        url: 'http://localhost:8081',
        pid: 4188,
        process: 'node',
        kind: 'workspace',
        owner: { worktreeId: 'k-2', name: 'feat/pitter-desktop-workspace' },
      },
      { id: 'p3', port: 5432, url: 'http://localhost:5432', process: 'postgres', kind: 'container' },
    ],
    mini: [
      {
        id: 'p4',
        port: 3000,
        url: 'http://localhost:3000',
        pid: 900,
        process: 'ruby',
        kind: 'workspace',
        owner: { worktreeId: 's-main', name: 'master' },
      },
    ],
  }
  const updates: Record<string, CliUpdate[]> = {
    mac: [
      { agent: 'claude', installed: '3.2.0', latest: '3.2.4', how: { kind: 'run', text: 'claude update' } },
      { agent: 'codex', installed: '1.8.0', latest: '1.9.0', how: { kind: 'run', text: 'npm i -g @openai/codex' } },
    ],
    win: [{ agent: 'codex', installed: '1.7.2', latest: '1.9.0', how: { kind: 'command', text: 'npm i -g codex' } }],
  }
  const resources = (hostId: string): MachineResources => ({
    memory: { used: (hostId === 'mac' ? 12.4 : 10.2) * GB, total: 16 * GB, percent: hostId === 'mac' ? 78 : 64 },
    cores: 8,
    orca: { memory: 3.1 * GB, cpu: 96 },
    worktrees: hostId === 'mac' ? [worktree('k-1', 'docs', 0.6, 20), worktree('k-2', 'desktop', 1.4, 48)] : [],
  })
  return {
    ports: async (h) => ({ ports: ports[h] ?? [] }),
    stopPort: async (h, a) => {
      ports[h] = (ports[h] ?? []).filter((p) => p.port !== a.port)
      return { state: 'stopped' }
    },
    resources: async (h) => resources(h),
    updates: async (h) => ({ supported: true, updates: updates[h] ?? [] }),
    runUpdate: async (h, agent) => {
      updates[h] = (updates[h] ?? []).filter((u) => u.agent !== agent)
      return { state: 'done' }
    },
  }
}
