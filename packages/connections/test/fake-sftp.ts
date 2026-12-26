// SFTP for tests. macOS and Linux use the system's sftp-server. On Windows, and when testing a server without extensions, it answers by itself.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { join } from 'node:path'
import ssh2 from 'ssh2'
import type { Attributes, SFTPWrapper, Session, ServerChannel } from 'ssh2'

const { utils } = ssh2
const { STATUS_CODE, OPEN_MODE } = utils.sftp

const SYSTEM = ['/usr/libexec/sftp-server', '/usr/lib/openssh/sftp-server', '/usr/libexec/openssh/sftp-server'].find(
  (p) => fs.existsSync(p),
)

export type FakeSftp = {
  /** The folder shown first. */
  dir: string
  /** Answers by itself even if the system has a server. This server lacks the extension for swapping in one step. */
  plain?: boolean
}

export function serveSftp(session: Session, opts: FakeSftp): void {
  // The self-answering side listens for 'sftp', and the side that attaches the system server listens for 'subsystem'.
  if (SYSTEM && !opts.plain) {
    session.on('subsystem', (accept, reject, info) => {
      if (info.name !== 'sftp') return void reject?.()
      const channel: ServerChannel = accept()
      const server = spawn(SYSTEM, [], { cwd: opts.dir })
      channel.pipe(server.stdin)
      server.stdout.pipe(channel)
      server.stdin.on('error', () => {})
      channel.on('close', () => server.kill())
      channel.on('error', () => server.kill())
    })
    return
  }
  session.on('sftp', (accept) => answer(accept() as unknown as SFTPWrapper, opts.dir))
}

/** A small SFTP server that shows dir as `/`. */
function answer(sftp: SFTPWrapper, dir: string): void {
  const handles = new Map<number, { fd: number } | { list: fs.Dirent[] | undefined; path: string }>()
  let last = 0
  const real = (path: string) => join(dir, path)
  const keep = (id: number, value: { fd: number } | { list: fs.Dirent[]; path: string }) => {
    const key = ++last
    handles.set(key, value)
    const buf = Buffer.alloc(4)
    buf.writeUInt32BE(key)
    sftp.handle(id, buf)
  }
  const held = (handle: Buffer) => {
    const found = handles.get(handle.readUInt32BE())
    if (!found) throw new Error('Unknown handle')
    return found
  }
  const file = (handle: Buffer) => {
    const found = held(handle)
    if (!('fd' in found)) throw new Error('Not a file')
    return found.fd
  }
  const attrs = (s: fs.Stats): Attributes => ({
    mode: s.mode,
    uid: s.uid,
    gid: s.gid,
    size: s.size,
    atime: Math.floor(s.atimeMs / 1000),
    mtime: Math.floor(s.mtimeMs / 1000),
  })
  /** Work that sent no reply is answered with success. Failures become SFTP codes. */
  const run = (id: number, f: () => boolean | void) => {
    try {
      if (f() !== true) sftp.status(id, STATUS_CODE.OK)
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException
      if (code === 'ENOENT') sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
      else if (code === 'EACCES' || code === 'EPERM') sftp.status(id, STATUS_CODE.PERMISSION_DENIED)
      else sftp.status(id, STATUS_CODE.FAILURE)
    }
  }
  const change = (path: string, a: Attributes) => {
    if (a.size !== undefined) fs.truncateSync(path, a.size)
    if (a.mode !== undefined) fs.chmodSync(path, a.mode & 0o7777)
    if (a.mtime !== undefined) fs.utimesSync(path, a.atime ?? a.mtime, a.mtime)
  }

  sftp.on('REALPATH', (id, path) =>
    run(id, () => {
      const at = fs.realpathSync(real(path === '.' ? '/' : path))
      const filename = at.slice(fs.realpathSync(dir).length).replaceAll('\\', '/') || '/'
      sftp.name(id, [{ filename, longname: filename, attrs: {} as Attributes }])
      return true
    }),
  )
  sftp.on('OPEN', (id, path, flags, a) =>
    run(id, () => {
      const write = (flags & OPEN_MODE.WRITE) !== 0
      const how = !write ? 'r' : (flags & OPEN_MODE.TRUNC) !== 0 ? 'w' : 'r+'
      keep(id, { fd: fs.openSync(real(path), how, a.mode) })
      return true
    }),
  )
  sftp.on('READ', (id, handle, offset, len) =>
    run(id, () => {
      const buf = Buffer.alloc(len)
      const n = fs.readSync(file(handle), buf, 0, len, offset)
      if (n === 0) sftp.status(id, STATUS_CODE.EOF)
      else sftp.data(id, buf.subarray(0, n))
      return true
    }),
  )
  sftp.on('WRITE', (id, handle, offset, data) =>
    run(id, () => void fs.writeSync(file(handle), data, 0, data.length, offset)),
  )
  sftp.on('CLOSE', (id, handle) =>
    run(id, () => {
      const found = held(handle)
      handles.delete(handle.readUInt32BE())
      if ('fd' in found) fs.closeSync(found.fd)
    }),
  )
  sftp.on('OPENDIR', (id, path) =>
    run(id, () => {
      keep(id, { list: fs.readdirSync(real(path), { withFileTypes: true }), path: real(path) })
      return true
    }),
  )
  sftp.on('READDIR', (id, handle) =>
    run(id, () => {
      const found = held(handle)
      if ('fd' in found) throw new Error('Not a folder')
      const { list, path } = found
      found.list = undefined
      if (!list?.length) sftp.status(id, STATUS_CODE.EOF)
      else
        sftp.name(
          id,
          list.map((x) => ({ filename: x.name, longname: x.name, attrs: attrs(fs.lstatSync(join(path, x.name))) })),
        )
      return true
    }),
  )
  sftp.on('LSTAT', (id, path) => run(id, () => (sftp.attrs(id, attrs(fs.lstatSync(real(path)))), true)))
  sftp.on('STAT', (id, path) => run(id, () => (sftp.attrs(id, attrs(fs.statSync(real(path)))), true)))
  sftp.on('SETSTAT', (id, path, a) => run(id, () => change(real(path), a)))
  sftp.on('REMOVE', (id, path) => run(id, () => fs.unlinkSync(real(path))))
  sftp.on('RMDIR', (id, path) => run(id, () => fs.rmdirSync(real(path))))
  sftp.on('MKDIR', (id, path) => run(id, () => void fs.mkdirSync(real(path))))
  sftp.on('RENAME', (id, from, to) => run(id, () => fs.renameSync(real(from), real(to))))
}
