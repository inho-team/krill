import type { FileFailure, FileKind } from '@pitter/protocol'
import type { SFTPWrapper, Stats } from 'ssh2'
import {
  RemoteFileError,
  safeName,
  WRITE_WINDOW,
  type RemoteFiles,
  type RemoteItem,
  type RemoteStat,
  type Sink,
  type Source,
  type WriteOptions,
} from './remote-files.js'

/** 어느 서버나 한 번에 받는 크기. */
const CHUNK = 32 * 1024
/** 답을 기다리지 않고 함께 보내는 요청 수. 하나씩 기다리면 왕복이 긴 망에서 느리다. */
const IN_FLIGHT = WRITE_WINDOW / CHUNK

type Done<T> = (e: Error | null | undefined, value: T) => void

/** SFTP 상태 코드. 11부터는 새 판의 것이고 일부 서버만 쓴다. */
const CODES: Record<number, FileFailure> = {
  2: 'not_found',
  3: 'denied',
  6: 'lost',
  7: 'lost',
  10: 'not_found',
  11: 'exists',
  12: 'denied',
  14: 'full',
  15: 'full',
  20: 'name',
}
const MESSAGES: Partial<Record<FileFailure, string>> = {
  not_found: '서버에 그 파일이나 폴더가 없다',
  denied: '서버가 권한이 없다고 거절했다',
  exists: '같은 이름이 이미 있다',
  full: '서버의 디스크가 가득 찼다',
  lost: '연결이 끊겼다',
  name: '서버가 그 이름을 받지 않는다',
}

function kindOf(mode: number): FileKind {
  switch (mode & 0o170000) {
    case 0o100000:
      return 'file'
    case 0o040000:
      return 'dir'
    case 0o120000:
      return 'link'
    default:
      return 'other'
  }
}
const statOf = (a: Pick<Stats, 'mode' | 'size' | 'mtime' | 'uid' | 'gid'>): RemoteStat => ({
  kind: kindOf(a.mode),
  size: a.size ?? 0,
  modifiedAt: (a.mtime ?? 0) * 1000,
  mode: a.mode & 0o7777,
  uid: a.uid ?? 0,
  gid: a.gid ?? 0,
})

/** SSH 연결 위의 SFTP 채널 하나. */
export class SftpFiles implements RemoteFiles {
  readonly atomic: boolean
  private gone = false

  constructor(private readonly sftp: SFTPWrapper) {
    // 지원하지 않는 서버에서는 요청을 보내기 전에 던지므로 미리 알아 둔다.
    const { _extensions: extensions } = sftp as unknown as { _extensions?: Record<string, string> }
    this.atomic = extensions?.['posix-rename@openssh.com'] === '1'
    sftp.on('close', () => (this.gone = true))
    sftp.on('error', () => (this.gone = true))
  }

  get closed(): boolean {
    return this.gone
  }

  home(): Promise<string> {
    return this.realpath('.')
  }

  realpath(path: string): Promise<string> {
    return this.call((done) => this.sftp.realpath(path, done))
  }

  async list(path: string): Promise<RemoteItem[]> {
    const found = await this.call<{ filename: string; attrs: Stats }[]>((done) => this.sftp.readdir(path, done))
    return found.filter((x) => safeName(x.filename)).map((x) => ({ name: x.filename, ...statOf(x.attrs) }))
  }

  lstat(path: string): Promise<RemoteStat | undefined> {
    return this.maybe((done) => this.sftp.lstat(path, done))
  }

  stat(path: string): Promise<RemoteStat | undefined> {
    return this.maybe((done) => this.sftp.stat(path, done))
  }

  async read(path: string, range: { from: number; size: number }, sink: Sink, signal?: AbortSignal): Promise<void> {
    const handle = await this.call<Buffer>((done) => this.sftp.open(path, 'r', done))
    const waiting: Promise<Buffer>[] = []
    let next = range.from
    try {
      while (next < range.size || waiting.length > 0) {
        signal?.throwIfAborted()
        while (next < range.size && waiting.length < IN_FLIGHT) {
          const piece = this.piece(handle, next, Math.min(CHUNK, range.size - next))
          // 앞 조각이 실패하면 뒤 조각은 아무도 기다리지 않는다.
          piece.catch(() => {})
          waiting.push(piece)
          next += CHUNK
        }
        await sink(await waiting.shift()!)
      }
    } finally {
      await this.shut(handle)
    }
  }

  async write(path: string, source: Source, opts: WriteOptions = {}): Promise<void> {
    const { from = 0, mode, signal, acked } = opts
    const flags = from === 0 ? 'w' : 'r+'
    const handle = await this.call<Buffer>((done) =>
      mode === undefined ? this.sftp.open(path, flags, done) : this.sftp.open(path, flags, { mode }, done),
    )
    const waiting: { sent: Promise<void>; end: number }[] = []
    const settle = async () => {
      const first = waiting.shift()!
      await first.sent
      acked?.(first.end)
    }
    let at = from
    try {
      for await (const block of source) {
        const data = Buffer.from(block.buffer, block.byteOffset, block.byteLength)
        for (let i = 0; i < data.length; i += CHUNK) {
          signal?.throwIfAborted()
          const len = Math.min(CHUNK, data.length - i)
          const pos = at
          const sent = this.call<void>((done) => this.sftp.write(handle, data, i, len, pos, (e) => done(e, undefined)))
          sent.catch(() => {})
          at += len
          waiting.push({ sent, end: at })
          if (waiting.length >= IN_FLIGHT) await settle()
        }
      }
      while (waiting.length > 0) await settle()
    } catch (e) {
      await this.shut(handle)
      throw e
    }
    // 다 쓴 다음의 닫기 실패는 덜 쓴 것일 수 있어 알린다.
    await this.call<void>((done) => this.sftp.close(handle, (e) => done(e, undefined)))
  }

  truncate(path: string, size: number): Promise<void> {
    return this.act((done) => this.sftp.setstat(path, { size }, done))
  }

  async rename(from: string, to: string): Promise<void> {
    // 있는 이름을 덮어쓰는 서버도 있어 먼저 본다.
    if (await this.lstat(to)) throw this.fail('exists')
    await this.act((done) => this.sftp.rename(from, to, done))
  }

  async replace(from: string, to: string): Promise<void> {
    if (this.atomic) return this.act((done) => this.sftp.ext_openssh_rename(from, to, done))
    if (await this.lstat(to)) await this.unlink(to)
    await this.act((done) => this.sftp.rename(from, to, done))
  }

  async mkdir(path: string): Promise<void> {
    if (await this.lstat(path)) throw this.fail('exists')
    await this.act((done) => this.sftp.mkdir(path, done))
  }

  unlink(path: string): Promise<void> {
    return this.act((done) => this.sftp.unlink(path, done))
  }

  rmdir(path: string): Promise<void> {
    return this.act((done) => this.sftp.rmdir(path, done))
  }

  chmod(path: string, mode: number): Promise<void> {
    return this.act((done) => this.sftp.chmod(path, mode, done))
  }

  chown(path: string, uid: number, gid: number): Promise<void> {
    return this.act((done) => this.sftp.chown(path, uid, gid, done))
  }

  setModified(path: string, at: number): Promise<void> {
    const seconds = Math.floor(at / 1000)
    return this.act((done) => this.sftp.utimes(path, seconds, seconds, done))
  }

  close(): void {
    if (this.gone) return
    this.gone = true
    this.sftp.end()
  }

  /** 서버는 달라는 것보다 짧게 줄 수 있다. 다 찰 때까지 이어 읽는다. */
  private async piece(handle: Buffer, at: number, size: number): Promise<Buffer> {
    const buf = Buffer.allocUnsafe(size)
    let got = 0
    while (got < size) {
      const off = got
      const n = await this.call<number>((done) => this.sftp.read(handle, buf, off, size - off, at + off, done))
      if (n === 0) throw new RemoteFileError('source_changed', '읽는 동안 서버의 파일이 짧아졌다')
      got += n
    }
    return buf
  }

  private shut(handle: Buffer): Promise<void> {
    return this.act((done) => this.sftp.close(handle, done)).catch(() => {})
  }

  private act(f: (done: (e?: Error | null) => void) => void): Promise<void> {
    return this.call<void>((done) => f((e) => done(e, undefined)))
  }

  private async maybe(f: (done: Done<Stats>) => void): Promise<RemoteStat | undefined> {
    try {
      return statOf(await this.call(f))
    } catch (e) {
      if (e instanceof RemoteFileError && e.code === 'not_found') return undefined
      throw e
    }
  }

  private call<T>(f: (done: Done<T>) => void): Promise<T> {
    if (this.gone) return Promise.reject(this.fail('lost'))
    return new Promise<T>((resolve, reject) => {
      f((e, value) => {
        if (!e) return resolve(value)
        const code = (e as { code?: unknown }).code
        // 코드가 없는 오류는 서버의 답이 아니라 채널이 닫힌 것이다.
        reject(this.fail(typeof code === 'number' ? (CODES[code] ?? 'failed') : 'lost', e))
      })
    })
  }

  private fail(code: FileFailure, cause?: Error): RemoteFileError {
    const message = MESSAGES[code] ?? '서버가 요청을 처리하지 못했다'
    return new RemoteFileError(code, message, cause ? { cause } : undefined)
  }
}
