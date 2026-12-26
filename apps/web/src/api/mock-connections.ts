import type {
  Connection,
  ConnectionResult,
  ConnectionTerminal,
  ConnectionUpdate,
  HostKey,
  ServerMessage,
} from '@pitter/protocol'
import { ApiFailure } from './client.js'
import type { ConnectionsClient } from './connections.js'
import { createMockRemoteFiles } from './mock-remote-files.js'
import type { RemoteFilesClient } from './remote-files.js'
import { sshHostOf } from './terminal-id.js'

const NONE = { password: false, privateKey: false, passphrase: false }
const key = (letter: string): HostKey => ({ algorithm: 'ssh-ed25519', fingerprint: `SHA256:${letter.repeat(43)}` })
const base = { kind: 'ssh' as const, port: 22, production: false, saved: NONE, createdAt: 0 }

/** Fake servers that each connect differently. Uses only addresses reserved for examples. */
export const MOCK_CONNECTIONS: Connection[] = [
  {
    ...base,
    id: 'c-dev',
    name: '개발 서버',
    host: 'dev.example.com',
    user: 'dev',
    auth: 'password',
    saved: { ...NONE, password: true },
    group: 'Internal',
    color: '#22c55e',
  },
  {
    ...base,
    id: 'c-prod',
    name: '운영 웹',
    host: '203.0.113.10',
    port: 2222,
    user: 'deploy',
    auth: 'key',
    keyPath: '~/.ssh/example_ed25519',
    group: '운영',
    production: true,
    via: 'c-dev',
  },
  { ...base, id: 'c-moved', name: 'Moved server', host: 'moved.example.com', user: 'ops', auth: 'agent' },
  { ...base, id: 'c-down', name: '꺼진 서버', host: 'down.example.com', user: 'ops', auth: 'keyboard' },
]

/** Fake connections. 운영 웹 (production web) asks about an unknown key and a password, "Moved server" asks about a changed key, and 꺼진 서버 (offline server) does not open. */
export function createMockConnections(
  emit: (m: ServerMessage) => void,
  admin: <T>(run: () => T) => Promise<T> = async (run) => run(),
  first: Connection[] = MOCK_CONNECTIONS,
): { client: ConnectionsClient; files: RemoteFilesClient; closed(terminalId: string): void } {
  let connections = first
  let terminals: ConnectionTerminal[] = []
  let seq = 0
  const trusted = new Set<string>()
  const changed = () => emit({ v: 1, type: 'connections.changed' })
  const find = (id: string) => {
    const c = connections.find((x) => x.id === id)
    if (!c) throw new ApiFailure({ code: 'not_found', message: 'Connection not found.' })
    return c
  }
  const opened = (connectionId: string): ConnectionResult => {
    const terminal = {
      connectionId,
      hostId: sshHostOf(connectionId),
      terminalId: `ssh:mock-${++seq}`,
      openedAt: Date.now(),
    }
    terminals = [...terminals, terminal]
    changed()
    return { state: 'opened', terminal }
  }
  let asked: (() => ConnectionResult) | undefined
  /** Calls done after every prompt has been asked. */
  const start = (id: string, done: () => ConnectionResult): ConnectionResult => {
    const c = find(id)
    if (c.id === 'c-down') return { state: 'failed', connectionId: id, failure: 'timeout', message: 'No response' }
    if (c.id === 'c-moved' && !trusted.has(id))
      return {
        state: 'host_key',
        question: { kind: 'changed', connectionId: id, seen: key('B'), previous: key('A') },
      }
    if (c.id !== 'c-prod') return done()
    if (!trusted.has(id)) return { state: 'host_key', question: { kind: 'first', connectionId: id, seen: key('C') } }
    asked = done
    const prompts = [{ prompt: '', echo: false }]
    return { state: 'prompt', prompt: { attempt: 'mock', connectionId: id, kind: 'passphrase', prompts } }
  }
  const client: ConnectionsClient = {
    snapshot: async () => ({ connections, terminals }),
    create: ({ secrets, ...q }) =>
      admin(() => {
        const c: Connection = { ...q, id: `c-new${++seq}`, saved: savedOf(NONE, secrets), createdAt: Date.now() }
        connections = [...connections, c]
        changed()
        return c
      }),
    update: (id, { secrets, ...q }) =>
      admin(() => {
        const next = { ...find(id), ...q } as Record<string, unknown>
        for (const [name, value] of Object.entries(next)) if (value === null) delete next[name]
        const c = { ...(next as Connection), saved: savedOf(find(id).saved, secrets) }
        connections = connections.map((x) => (x.id === id ? c : x))
        changed()
        return c
      }),
    remove: (id) =>
      admin(() => {
        find(id)
        const user = connections.find((x) => x.via === id)
        if (user)
          throw new ApiFailure({
            code: 'bad_request',
            message: `The connection "${user.name}" goes through this one. Change that connection first.`,
          })
        connections = connections.filter((x) => x.id !== id)
        for (const x of terminals.filter((x) => x.connectionId === id))
          emit({ v: 1, type: 'terminal.ended', hostId: x.hostId, terminalId: x.terminalId, reason: 'end' })
        terminals = terminals.filter((x) => x.connectionId !== id)
        changed()
      }),
    open: async (id) => start(id, () => opened(id)),
    answer: async ({ answers }) => (answers && asked ? asked() : { state: 'canceled' }),
    trust: async (id, { accept }) => {
      if (accept) trusted.add(id)
    },
  }
  return {
    client,
    files: createMockRemoteFiles(emit, start, (id) => find(id).production),
    closed: (terminalId) => {
      if (!terminals.some((x) => x.terminalId === terminalId)) return
      terminals = terminals.filter((x) => x.terminalId !== terminalId)
      changed()
    },
  }
}

function savedOf(before: Connection['saved'], secrets: ConnectionUpdate['secrets']): Connection['saved'] {
  const of = (name: keyof typeof before) => (secrets?.[name] === undefined ? before[name] : secrets[name] !== null)
  return { password: of('password'), privateKey: of('privateKey'), passphrase: of('passphrase') }
}
