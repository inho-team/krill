import {
  UNLOCK_HEADER,
  type Connection,
  type ConnectionAnswer,
  type ConnectionCreate,
  type ConnectionOpen,
  type ConnectionResult,
  type ConnectionsSnapshot,
  type ConnectionUpdate,
  type HostKey,
} from '@pitter/protocol'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

/** Connecting through the server takes time. If it is cut off meanwhile, there is no way to know whether it worked. */
const OPEN_MS = 90_000

/**
 * Saved servers. The change notice (connections.changed) has no content, so screens read again. token comes from
 * opening the admin lock. Create, edit and delete require it, and the list includes production servers' open terminals only with it.
 */
export function connections(doFetch: Fetch, c: Credentials) {
  const send = async <T>(
    path: string,
    key: string,
    token?: string,
    init: Parameters<typeof call>[3] = {},
  ): Promise<T> => {
    const headers: Record<string, string> = token ? { [UNLOCK_HEADER]: token } : {}
    const v = await call(doFetch, c.origin, `/api/v1/connections${path}`, { token: c.token, headers, ...init })
    if (typeof v !== 'object' || v === null || !(key in v)) throw new RequestFailed('refused')
    return v as T
  }
  const at = (id: string) => `/${encodeURIComponent(id)}`
  const post = (body: unknown, timeoutMs?: number) => ({
    method: 'POST',
    body,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  })
  return {
    snapshot: (token?: string) => send<ConnectionsSnapshot>('', 'connections', token),
    create: (token: string, body: ConnectionCreate) => send<Connection>('', 'id', token, post(body)),
    update: (token: string, id: string, body: ConnectionUpdate) =>
      send<Connection>(at(id), 'id', token, { method: 'PATCH', body }),
    remove: async (token: string, id: string) => void (await send(at(id), 'ok', token, { method: 'DELETE' })),
    open: (id: string, size: ConnectionOpen, token?: string) =>
      send<ConnectionResult>(`${at(id)}/open`, 'state', token, post(size, OPEN_MS)),
    answer: (body: ConnectionAnswer, token?: string) =>
      send<ConnectionResult>('/answer', 'state', token, post(body, OPEN_MS)),
    /** Accepts the host key the user has seen. */
    trust: async (id: string, seen: HostKey, token?: string) =>
      void (await send(`${at(id)}/host-key`, 'ok', token, post({ accept: true, seen }))),
  }
}
export type Connections = ReturnType<typeof connections>
