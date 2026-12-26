import {
  UNLOCK_HEADER,
  type ConnectionResult,
  type FolderListing,
  type RemoteText,
  type RemoteTextSave,
  type RemoteTextSaved,
  type RemoveCount,
  type Transfer,
  type TransferAction,
  type TransferCanceled,
} from '@pitter/protocol'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

/** 서버에 처음 붙을 때와 큰 폴더를 지울 때는 오래 걸린다. */
const OPEN_MS = 90_000
const WORK_MS = 60_000
const REMOVE_MS = 10 * 60_000

/** 저장한 서버의 파일. 관리 잠금을 풀어 두었으면 그 표를 싣는다. 운영 서버와 전송은 표가 있어야 한다. */
export function remoteFiles(doFetch: Fetch, c: Credentials, unlocked: () => string | undefined) {
  const headers = (): Record<string, string> => {
    const token = unlocked()
    return token ? { [UNLOCK_HEADER]: token } : {}
  }
  const send = async <T>(
    path: string,
    ok: (v: unknown) => boolean,
    init: Parameters<typeof call>[3] = {},
  ): Promise<T> => {
    const v = await call(doFetch, c.origin, `/api/v1${path}`, {
      token: c.token,
      headers: headers(),
      timeoutMs: WORK_MS,
      ...init,
    })
    if (!ok(v)) throw new RequestFailed('refused')
    return v as T
  }
  const has = (key: string) => (v: unknown) => typeof v === 'object' && v !== null && key in v
  const at = (id: string, action = '') => `/connections/${encodeURIComponent(id)}/files${action}`
  const of = (path: string) => `?path=${encodeURIComponent(path)}`
  const post = (body: unknown = {}) => ({ method: 'POST', body })
  const done = async (path: string, init: Parameters<typeof call>[3]) => void (await send(path, has('ok'), init))
  const one = (id: string) => `/transfers/${encodeURIComponent(id)}`
  /** 앱의 파일 부품에 넘길 주소. 토큰은 주소가 아니라 머리말에 싣는다. */
  const content = (id: string, path: string, overwrite = false) => ({
    uri: `${c.origin}/api/v1${at(id, `/content${of(path)}`)}${overwrite ? '&overwrite=1' : ''}`,
    headers: { authorization: `Bearer ${c.token}`, ...headers() },
  })
  return {
    open: (id: string) => send<ConnectionResult>(at(id, '/open'), has('state'), { ...post(), timeoutMs: OPEN_MS }),
    list: (id: string, path: string) => send<FolderListing>(at(id, of(path)), has('entries')),
    read: (id: string, path: string, signal?: AbortSignal) =>
      send<RemoteText>(at(id, `/text${of(path)}`), has('hash'), { signal }),
    save: (id: string, body: RemoteTextSave) =>
      send<RemoteTextSaved>(at(id, '/text'), has('state'), { method: 'PUT', body }),
    /** 지워진 글 파일을 다시 만든다. 그 사이 같은 이름이 생겼으면 거절한다. */
    create: (id: string, path: string, text: string) =>
      done(at(id, `/content${of(path)}`), {
        method: 'PUT',
        text,
        headers: { ...headers(), 'content-type': 'application/octet-stream' },
      }),
    createFolder: (id: string, path: string) => done(at(id, '/folder'), post({ path })),
    rename: (id: string, from: string, to: string) => done(at(id, '/rename'), post({ from, to })),
    chmod: (id: string, path: string, mode: number) => done(at(id, '/mode'), post({ path, mode })),
    countRemoval: (id: string, paths: string[]) =>
      send<RemoveCount>(at(id, '/remove/check'), has('files'), post({ paths })),
    remove: (id: string, paths: string[], confirm?: string) =>
      done(at(id, '/remove'), {
        ...post({ paths, ...(confirm === undefined ? {} : { confirm }) }),
        timeoutMs: REMOVE_MS,
      }),
    content,
    transfers: () => send<Transfer[]>('/transfers', Array.isArray),
    actTransfer: (id: string, action: TransferAction['action']) =>
      send<Transfer>(one(id), has('state'), post({ action })),
    /** 멈추고 목록에서 뺀다. 끝난 것은 기록만 지운다. */
    cancelTransfer: (id: string) => send<TransferCanceled>(one(id), has('ok'), { method: 'DELETE' }),
  }
}
export type RemoteFiles = ReturnType<typeof remoteFiles>
