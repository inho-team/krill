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

/** The first connection to a server and deleting a large folder take long. */
const OPEN_MS = 90_000
const WORK_MS = 60_000
const REMOVE_MS = 10 * 60_000

/** Files on a saved server. If the admin lock is open, its token is included. Production servers and transfers need the token. */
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
  /** The address to give to the app's file component. The token goes in a header, not the address. */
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
    /** Creates a deleted text file again. Refused if the same name has appeared meanwhile. */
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
    /** Stops it and removes it from the list. For a finished one, only the record is deleted. */
    cancelTransfer: (id: string) => send<TransferCanceled>(one(id), has('ok'), { method: 'DELETE' }),
  }
}
export type RemoteFiles = ReturnType<typeof remoteFiles>
