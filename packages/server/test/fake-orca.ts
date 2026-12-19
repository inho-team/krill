import { EventEmitter } from 'node:events'
import type { HostState, TerminalStreamSink } from '@krill/orca-client'
import type { OrcaDeps } from '../src/orca-deps.js'

/** 시험용 가짜 orca. 실제 RPC 없이 서버 동작만 본다. */
export function fakeOrca(over: Partial<OrcaDeps> = {}) {
  const streams: { handle: string; sink: TerminalStreamSink; closed: boolean; cols: number; rows: number }[] = []
  const sent: { handle: string; data: string }[] = []
  const deps: OrcaDeps = {
    setOrcaClientHome: () => undefined,
    pairFromCode: async () => ({
      connection: { endpoint: 'ws://fake' },
      status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
    }),
    localPairingCode: async () => 'orca://pair?local-secret',
    hostConnection: () => {
      const e = new EventEmitter() as EventEmitter & {
        state: HostState
        start(): void
        stop(): void
        reportFailure(r: string): void
      }
      e.state = { kind: 'connecting' }
      e.start = () => {
        e.state = { kind: 'connected', version: { verified: true, appVersion: '1.4.310', protocol: 3 } }
        e.emit('state', e.state)
      }
      e.stop = () => undefined
      e.reportFailure = () => undefined
      return e
    },
    listRepos: async () => [{ id: 'repo-1', name: 'krill', path: '/p/krill', hidden: false }],
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [{ id: 'wt-1', repoId: 'repo-1', branch: 'main', path: '/p/krill', isMain: true }],
    }),
    listTerminals: async () => [{ handle: 'term-1', worktreeId: 'wt-1', title: 'zsh', live: true }],
    createTerminal: async () => ({ handle: 'term-new' }),
    closeTerminal: async () => undefined,
    sendInput: async (_c, handle, data) => {
      sent.push({ handle, data })
    },
    updateViewport: async () => ({}),
    openTerminalStream: async (_c, handle, opts, sink) => {
      const s = { handle, sink, closed: false, cols: opts.cols, rows: opts.rows }
      streams.push(s)
      return { close: () => (s.closed = true) }
    },
    ...over,
  }
  return { deps, streams, sent }
}
