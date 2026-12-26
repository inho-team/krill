import type { FileFailure, FileKind } from '@pitter/protocol'

/** Why a file operation failed. The message never contains a path, because it may end up in a log. */
export class RemoteFileError extends Error {
  constructor(
    readonly code: FileFailure,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'RemoteFileError'
  }
}

export type RemoteStat = {
  kind: FileKind
  size: number
  modifiedAt: number
  mode: number
  uid: number
  gid: number
}
export type RemoteItem = RemoteStat & { name: string }

/** Files on a server. There is one implementation per protocol, and callers do not know which. All paths start with `/`. */
export type RemoteFiles = {
  /** Whether an existing file can be swapped in one step. If not, replace deletes it first and then renames. */
  readonly atomic: boolean
  readonly closed: boolean
  home(): Promise<string>
  realpath(path: string): Promise<string>
  list(path: string): Promise<RemoteItem[]>
  /** Sees a link as a link. undefined if missing. */
  lstat(path: string): Promise<RemoteStat | undefined>
  /** Follows links. undefined if missing. */
  stat(path: string): Promise<RemoteStat | undefined>
  /** Yields the bytes in order from `from` up to size. If the file is shorter, it is source_changed. */
  read(path: string, range: { from: number; size: number }, sink: Sink, signal?: AbortSignal): Promise<void>
  /** Writes a new file when from is 0, otherwise continues from there. acked is the length the server has received from the start without gaps. */
  write(path: string, source: Source, opts?: WriteOptions): Promise<void>
  truncate(path: string, size: number): Promise<void>
  /** Refuses with exists if the name is taken. */
  rename(from: string, to: string): Promise<void>
  replace(from: string, to: string): Promise<void>
  mkdir(path: string): Promise<void>
  unlink(path: string): Promise<void>
  rmdir(path: string): Promise<void>
  chmod(path: string, mode: number): Promise<void>
  chown(path: string, uid: number, gid: number): Promise<void>
  setModified(path: string, at: number): Promise<void>
  close(): void
}

export type Sink = (chunk: Buffer) => void | Promise<void>
export type Source = AsyncIterable<Uint8Array> | Iterable<Uint8Array>
export type WriteOptions = {
  from?: number
  /** Permissions for a newly created file. The server's umask removes more. */
  mode?: number
  signal?: AbortSignal
  acked?(bytes: number): void
}

/** After a disconnect, resume this far back from the size left on the server. Chunks sent at the same time may leave gaps. */
export const WRITE_WINDOW = 1024 * 1024

export const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)
/** Removes trailing slashes. A regex (`/\/+$/`) takes time quadratic in the length on paths with long runs of slashes. */
export const trimEnd = (path: string): string => {
  let end = path.length
  while (end > 0 && path[end - 1] === '/') end--
  return path.slice(0, end)
}
export const parentOf = (path: string): string => {
  const clean = trimEnd(path)
  const at = clean.lastIndexOf('/')
  return (at < 0 ? clean : clean.slice(0, at)) || '/'
}
export const nameOf = (path: string): string => {
  const clean = trimEnd(path)
  return clean.slice(clean.lastIndexOf('/') + 1)
}
/** Does not trust names from the server as they are. Filters out names that point outside the folder. */
export const safeName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)
