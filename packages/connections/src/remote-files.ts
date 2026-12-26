import type { FileFailure, FileKind } from '@pitter/protocol'

/** 파일 일이 안 된 까닭. 글에 경로를 넣지 않는다(로그에 남을 수 있다). */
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

/** 서버의 파일. 프로토콜마다 하나씩 만들고 쓰는 쪽은 종류를 모른다. 경로는 모두 `/`로 시작한다. */
export type RemoteFiles = {
  /** 있는 파일을 한 번에 바꿔치기할 수 있는가. 못 하면 replace는 지운 다음 이름을 바꾼다. */
  readonly atomic: boolean
  readonly closed: boolean
  home(): Promise<string>
  realpath(path: string): Promise<string>
  list(path: string): Promise<RemoteItem[]>
  /** 링크는 링크로 본다. 없으면 undefined. */
  lstat(path: string): Promise<RemoteStat | undefined>
  /** 링크를 따라간다. 없으면 undefined. */
  stat(path: string): Promise<RemoteStat | undefined>
  /** from부터 size까지 순서대로 준다. 그보다 짧으면 source_changed다. */
  read(path: string, range: { from: number; size: number }, sink: Sink, signal?: AbortSignal): Promise<void>
  /** from이 0이면 새로 쓰고, 아니면 그 자리부터 잇는다. acked는 서버가 앞에서부터 빈틈없이 받은 길이다. */
  write(path: string, source: Source, opts?: WriteOptions): Promise<void>
  truncate(path: string, size: number): Promise<void>
  /** 있는 이름이면 exists로 거절한다. */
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
  /** 새로 만들 때의 권한. 서버의 umask가 더 깎는다. */
  mode?: number
  signal?: AbortSignal
  acked?(bytes: number): void
}

/** 끊긴 뒤 서버에 남은 크기에서 이만큼 되돌아가 잇는다. 동시에 보낸 조각 사이에 빈 곳이 있을 수 있다. */
export const WRITE_WINDOW = 1024 * 1024

export const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)
/** 끝의 /를 뗀다. 정규식(`/\/+$/`)은 /가 길게 이어진 경로에서 길이의 제곱만큼 느려진다. */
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
/** 서버가 준 이름을 그대로 믿지 않는다. 폴더 밖을 가리키는 이름을 거른다. */
export const safeName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)
