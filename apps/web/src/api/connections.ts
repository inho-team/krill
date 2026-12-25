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

/** 저장한 서버. 바뀌었다는 알림(connections.changed)에는 내용이 없어 화면이 다시 읽는다. */
export type ConnectionsClient = {
  snapshot(): Promise<ConnectionsSnapshot>
  create(q: ConnectionCreate): Promise<Connection>
  update(id: string, q: ConnectionUpdate): Promise<Connection>
  remove(id: string): Promise<void>
  /** 터미널을 연다. 물을 것이 있으면 그 물음이 돌아온다. */
  open(id: string, size: ConnectionOpen): Promise<ConnectionResult>
  answer(q: ConnectionAnswer): Promise<ConnectionResult>
  /** 사용자가 확인한 호스트 키를 받아 둔다. */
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
    // 잠금을 푼 폰에는 운영 터미널도 준다. 잠겨 있다고 여기서 묻지는 않는다.
    snapshot: () => admin(at, {}, { quiet: true }),
    create: (q) => admin(at, send('POST', q)),
    update: (id, q) => admin(one(id), send('PATCH', q)),
    remove: async (id) => void (await admin(one(id), send('DELETE'))),
    open: (id, size) => admin(one(id, '/open'), send('POST', size)),
    answer: (q) => admin(`${at}/answer`, send('POST', q)),
    trust: async (id, q) => void (await admin(one(id, '/host-key'), send('POST', q))),
  }
}
