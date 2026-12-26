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

/** 저장한 서버의 파일과 전송. 바뀌었다는 알림(transfers.changed)에는 내용이 없어 화면이 다시 읽는다. */
export type RemoteFilesClient = {
  /** 파일용 연결을 연다. 터미널과 같은 물음이 돌아온다. */
  open(id: string): Promise<ConnectionResult>
  list(id: string, path: string): Promise<FolderListing>
  /** Pitter가 켜진 컴퓨터의 폴더. 경로가 없으면 홈 폴더다. */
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
  /** 멈추고 목록에서 뺀다. 끝난 것은 기록만 지운다. */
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
    // 알림을 받고 다시 읽는 것이라 잠겨 있어도 묻지 않는다.
    transfers: () => admin(transfers, {}, { quiet: true }),
    checkTransfer: (q) => admin(`${transfers}/check`, send(q)),
    createTransfer: (q) => admin(transfers, send(q)),
    actTransfer: (id, action) => admin(one(id), send({ action })),
    cancelTransfer: (id) => admin(one(id), { method: 'DELETE' }),
  }
}

/** 서버가 알린 파일 오류의 까닭. 다른 오류면 undefined. */
export const fileFailureOf = (e: unknown): FileFailure | undefined =>
  e instanceof ApiFailure && e.error.code === 'file_failed' && 'failure' in e.error
    ? (e.error.failure as FileFailure)
    : undefined

type Deps = {
  client: RemoteFilesClient
  /** 물음을 주고받으며 파일용 연결을 연다. 그만두면 undefined. */
  openFiles(id: string): Promise<{ home: string } | undefined>
  setTransfers(transfers: Transfer[]): void
  notify(e: unknown): void
}

/** 파일용 연결은 쉬면 서버가 끊는다. 닫혀 있으면 다시 열고 하던 일을 한 번 더 한다. */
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
  /** 파일 화면을 열기 전에는 전송 목록을 읽지 않는다. */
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
