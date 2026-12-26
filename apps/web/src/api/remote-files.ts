import type {
  ConnectionResult,
  FileFailure,
  FolderListing,
  RemoteText,
  RemoteTextSave,
  RemoteTextSaved,
  RemoveCount,
  Transfer,
  TransferAction,
  TransferCanceled,
  TransferCheck,
  TransferCreate,
  TransferPlan,
} from '@pitter/protocol'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure } from './client.js'

/** Files and transfers on saved servers. The change notice (transfers.changed) has no content, so the screen reads again. */
export type RemoteFilesClient = {
  /** Opens a file connection. Returns the same prompts as a terminal. */
  open(id: string): Promise<ConnectionResult>
  list(id: string, path: string): Promise<FolderListing>
  /** A folder on the computer running Pitter. Without a path, the home folder. */
  local(path?: string): Promise<FolderListing>
  read(id: string, path: string): Promise<RemoteText>
  save(id: string, q: RemoteTextSave): Promise<RemoteTextSaved>
  createFolder(id: string, path: string): Promise<void>
  rename(id: string, from: string, to: string): Promise<void>
  chmod(id: string, path: string, mode: number): Promise<void>
  countRemoval(id: string, paths: string[]): Promise<RemoveCount>
  remove(id: string, paths: string[], confirm?: string): Promise<void>
  transfers(): Promise<Transfer[]>
  checkTransfer(q: TransferCheck): Promise<TransferPlan>
  createTransfer(q: TransferCreate): Promise<Transfer>
  actTransfer(id: string, action: TransferAction['action']): Promise<Transfer>
  /** Stops it and removes it from the list. For finished ones, only the record is deleted. */
  cancelTransfer(id: string): Promise<TransferCanceled>
}

type Admin = <T>(path: string, init?: RequestInit, o?: { quiet?: boolean }) => Promise<T>

export function createRemoteFilesClient(admin: Admin): RemoteFilesClient {
  const at = (id: string, action = '') => `/api/v1/connections/${encodeURIComponent(id)}/files${action}`
  const transfers = '/api/v1/transfers'
  const one = (id: string) => `${transfers}/${encodeURIComponent(id)}`
  const of = (path: string) => `?${new URLSearchParams({ path })}`
  const send = (body: object, method = 'POST'): RequestInit => ({ method, body: JSON.stringify(body) })
  return {
    open: (id) => admin(at(id, '/open'), { method: 'POST' }),
    list: (id, path) => admin(at(id, of(path))),
    local: (path) => admin(`/api/v1/local-files${path === undefined ? '' : of(path)}`),
    read: (id, path) => admin(at(id, `/text${of(path)}`)),
    save: (id, q) => admin(at(id, '/text'), send(q, 'PUT')),
    createFolder: async (id, path) => void (await admin(at(id, '/folder'), send({ path }))),
    rename: async (id, from, to) => void (await admin(at(id, '/rename'), send({ from, to }))),
    chmod: async (id, path, mode) => void (await admin(at(id, '/mode'), send({ path, mode }))),
    countRemoval: (id, paths) => admin(at(id, '/remove/check'), send({ paths })),
    remove: async (id, paths, confirm) =>
      void (await admin(at(id, '/remove'), send({ paths, ...(confirm === undefined ? {} : { confirm }) }))),
    // This rereads after a notice, so it does not prompt even when locked.
    transfers: () => admin(transfers, {}, { quiet: true }),
    checkTransfer: (q) => admin(`${transfers}/check`, send(q)),
    createTransfer: (q) => admin(transfers, send(q)),
    actTransfer: (id, action) => admin(one(id), send({ action })),
    cancelTransfer: (id) => admin(one(id), { method: 'DELETE' }),
  }
}

/** The reason for a file error reported by the server. undefined for other errors. */
export const fileFailureOf = (e: unknown): FileFailure | undefined =>
  e instanceof ApiFailure && e.error.code === 'file_failed' && 'failure' in e.error
    ? (e.error.failure as FileFailure)
    : undefined

type Deps = {
  client: RemoteFilesClient
  /** Opens a file connection while exchanging prompts. undefined if stopped. */
  openFiles(id: string): Promise<{ home: string } | undefined>
  setTransfers(transfers: Transfer[]): void
  notify(e: unknown): void
}

/** The server closes idle file connections. If closed, reopens it and retries the task once. */
export function createRemoteFileTools(d: Deps) {
  const withFiles = async <T>(id: string, run: (files: RemoteFilesClient) => Promise<T>): Promise<T> => {
    try {
      return await run(d.client)
    } catch (e) {
      if (fileFailureOf(e) !== 'closed' || !(await d.openFiles(id))) throw e
      return run(d.client)
    }
  }
  let reading = 0
  /** The transfer list is not read before a file screen is opened. */
  let watching = false
  const read = async (): Promise<void> => {
    const turn = ++reading
    try {
      const transfers = await d.client.transfers()
      if (turn === reading) d.setTransfers(transfers)
    } catch (e) {
      if (turn === reading && !isDeclined(e)) d.notify(e)
    }
  }
  return {
    withFiles,
    transfersChanged: () => {
      if (watching) void read()
    },
    watchTransfers: () => {
      watching = true
      return read()
    },
  }
}
