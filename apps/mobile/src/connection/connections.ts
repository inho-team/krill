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

/** 서버를 거쳐 붙으면 시간이 걸린다. 그 사이 끊으면 됐는지 알 수 없다. */
const OPEN_MS = 90_000

/**
 * 저장한 서버. 바뀌었다는 알림(connections.changed)에는 내용이 없어 화면이 다시 읽는다. token은 관리 잠금을 푼
 * 표다. 만들기·고치기·지우기에는 꼭 있어야 하고, 목록은 표가 있어야 운영 서버의 열린 터미널을 준다.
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
    /** 사용자가 본 호스트 키를 받아들인다. */
    trust: async (id: string, seen: HostKey, token?: string) =>
      void (await send(`${at(id)}/host-key`, 'ok', token, post({ accept: true, seen }))),
  }
}
export type Connections = ReturnType<typeof connections>
