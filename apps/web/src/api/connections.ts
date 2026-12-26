import type {
  Connection,
  ConnectionAnswer,
  ConnectionCreate,
  ConnectionOpen,
  ConnectionResult,
  ConnectionsSnapshot,
  ConnectionUpdate,
  HostKeyAnswer,
} from '@pitter/protocol'

/** Saved servers. The change notice (connections.changed) has no content, so the screen reads again. */
export type ConnectionsClient = {
  snapshot(): Promise<ConnectionsSnapshot>
  create(q: ConnectionCreate): Promise<Connection>
  update(id: string, q: ConnectionUpdate): Promise<Connection>
  remove(id: string): Promise<void>
  /** Opens a terminal. If there is something to ask, that prompt is returned. */
  open(id: string, size: ConnectionOpen): Promise<ConnectionResult>
  answer(q: ConnectionAnswer): Promise<ConnectionResult>
  /** Stores a host key the user has confirmed. */
  trust(id: string, q: HostKeyAnswer): Promise<void>
}

type Admin = <T>(path: string, init?: RequestInit, o?: { quiet?: boolean }) => Promise<T>

export function createConnectionsClient(admin: Admin): ConnectionsClient {
  const at = '/api/v1/connections'
  const one = (id: string, action = '') => `${at}/${encodeURIComponent(id)}${action}`
  const send = (method: string, body?: object): RequestInit => ({
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return {
    // An unlocked phone also receives production terminals. Being locked does not trigger a prompt here.
    snapshot: () => admin(at, {}, { quiet: true }),
    create: (q) => admin(at, send('POST', q)),
    update: (id, q) => admin(one(id), send('PATCH', q)),
    remove: async (id) => void (await admin(one(id), send('DELETE'))),
    open: (id, size) => admin(one(id, '/open'), send('POST', size)),
    answer: (q) => admin(`${at}/answer`, send('POST', q)),
    trust: async (id, q) => void (await admin(one(id, '/host-key'), send('POST', q))),
  }
}
