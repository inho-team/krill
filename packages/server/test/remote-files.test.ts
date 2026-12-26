import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  UNLOCK_HEADER,
  type Connection,
  type ConnectionResult,
  type FileError,
  type FolderListing,
  type RemoteText,
  type RemoteTextSaved,
  type RemoveCount,
  type Transfer,
  type TransferPlan,
  type Unlocked,
} from '@pitter/protocol'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { startFakeSshd, type FakeSshd } from '../../connections/test/fake-sshd.js'
import { fitWindows } from '../src/connections/transfer-sides.js'
import { pair, start } from './external-fixture.js'

const windows = process.platform === 'win32'
const until = (f: () => void | Promise<void>, timeout = 8000) => vi.waitFor(f, { timeout, interval: 20 })
/** macOS rarely fails to report a disconnect. The keepalive sent every 15 seconds notices it then. */
const LOST_MS = 20_000
const box = { seal: async (t: string) => Buffer.from(t), open: async (b: Buffer) => b.toString() }
const PIN = '482913'
const running: FakeSshd[] = []
afterEach(async () => {
  for (const s of running.splice(0)) await s.stop()
  // Some tests make large files that would fill the disk if left. Windows releases some files late, so it tries a few more times.
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})
const made: string[] = []
const temp = (name: string) => {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), `pitter-${name}-`)))
  made.push(dir)
  return dir
}

type Reply<T> = { status: number; body: T }
type Call = <T>(path: string, method?: string, body?: unknown) => Promise<Reply<T>>

async function setup(over: { plain?: boolean; connection?: Record<string, unknown>; dataDir?: string } = {}) {
  const remote = temp('remote')
  const local = temp('local')
  const sshd = await startFakeSshd({ password: 'pw', sftp: { dir: remote, plain: over.plain ?? false } })
  running.push(sshd)
  const t = await start('ok', undefined, { secrets: box, ...(over.dataDir ? { dataDir: over.dataDir } : {}) })
  const call: Call = async (path, method = 'GET', body) => {
    const r = await t.local(`/api/v1${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, body: (await r.json()) as never }
  }
  const c = (
    await call<Connection>('/connections', 'POST', {
      name: 'Test',
      kind: 'ssh',
      host: '127.0.0.1',
      port: sshd.port,
      user: 'me',
      auth: 'password',
      secrets: { password: 'pw' },
      ...over.connection,
    })
  ).body
  const open = async () => {
    const r = (await call<ConnectionResult>(`/connections/${c.id}/files/open`, 'POST')).body
    if (r.state !== 'host_key') return r
    await call(`/connections/${c.id}/host-key`, 'POST', { accept: true, seen: r.question.seen })
    return (await call<ConnectionResult>(`/connections/${c.id}/files/open`, 'POST')).body
  }
  const opened = await open()
  if (opened.state !== 'files') throw new Error(`could not open: ${opened.state}`)
  const at = (name: string) => (opened.home === '/' ? `/${name}` : `${opened.home}/${name}`)
  const files = `/connections/${c.id}/files`
  const q = (path: string) => `path=${encodeURIComponent(path)}`
  const wait = async (id: string, state: Transfer['state'], timeout?: number) => {
    let found!: Transfer
    await until(async () => {
      found = (await call<Transfer[]>('/transfers')).body.find((x) => x.id === id)!
      expect(found.state).toBe(state)
    }, timeout)
    return found
  }
  const send = (direction: 'up' | 'down', from: string[], to: string, more: object = {}) =>
    call<Transfer>('/transfers', 'POST', { connectionId: c.id, direction, from, to, ...more })
  return { t, call, c, sshd, remote, local, home: opened.home, at, files, q, open, wait, send }
}
const failed = (r: Reply<unknown>) => (r.body as FileError).failure
/** Checks that no temporary file is left. */
const parts = (dir: string) => fs.readdirSync(dir, { recursive: true }).filter((x) => String(x).includes('.pitter-'))

describe('files', () => {
  test('closed before opening, and a list once open', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, 'folder'))
    fs.writeFileSync(join(s.remote, 'a.txt'), 'abc')
    const r = await s.call<FolderListing>(`${s.files}?${s.q(s.home)}`)
    expect(r.body.entries.map((x) => x.name.normalize('NFC')).sort()).toEqual(['a.txt', 'folder'])
    expect(failed(await s.call(`${s.files}?${s.q(s.at('missing'))}`))).toBe('not_found')
    s.sshd.drop()
    await until(async () => expect(failed(await s.call(`${s.files}?${s.q(s.home)}`))).toBe('closed'))
    expect((await s.open()).state).toBe('files')
    expect((await s.call(`${s.files}?${s.q(s.home)}`)).status).toBe(200)
  })

  test.skipIf(windows)('tells what a link points to', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, 'd'))
    fs.symlinkSync('d', join(s.remote, 'to-d'))
    fs.symlinkSync('missing', join(s.remote, 'broken'))
    const { entries } = (await s.call<FolderListing>(`${s.files}?${s.q(s.home)}`)).body
    expect(entries.find((x) => x.name === 'to-d')).toMatchObject({ kind: 'link', target: 'dir' })
    expect(entries.find((x) => x.name === 'broken')).not.toHaveProperty('target')
  })

  test('a new folder or a rename does not overwrite an existing name', async () => {
    const s = await setup()
    expect((await s.call(`${s.files}/folder`, 'POST', { path: s.at('new folder') })).status).toBe(200)
    expect(failed(await s.call(`${s.files}/folder`, 'POST', { path: s.at('new folder') }))).toBe('exists')
    fs.writeFileSync(join(s.remote, 'a'), '1')
    fs.writeFileSync(join(s.remote, 'b'), '2')
    const move = (from: string, to: string) => s.call(`${s.files}/rename`, 'POST', { from: s.at(from), to: s.at(to) })
    expect(failed(await move('a', 'b'))).toBe('exists')
    expect((await move('a', 'c')).status).toBe(200)
    expect(fs.readFileSync(join(s.remote, 'b'), 'utf8')).toBe('2')
  })

  test('counts before deleting, and does not delete the home folder', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, 'd/e'), { recursive: true })
    fs.writeFileSync(join(s.remote, 'd/a'), 'abc')
    fs.writeFileSync(join(s.remote, 'd/e/b'), 'de')
    const check = (paths: string[]) => s.call<RemoveCount>(`${s.files}/remove/check`, 'POST', { paths })
    expect((await check([s.at('d')])).body).toEqual({ files: 2, folders: 2, links: 0, bytes: 5, more: false })
    expect(failed(await check([s.home]))).toBe('denied')
    expect(failed(await check([`${s.at('d')}/..`]))).toBe('denied')
    expect(failed(await s.call(`${s.files}/remove`, 'POST', { paths: ['/'] }))).toBe('denied')
    expect((await s.call(`${s.files}/remove`, 'POST', { paths: [s.at('d')] })).status).toBe(200)
    expect(fs.readdirSync(s.remote)).toEqual([])
  })

  test.skipIf(windows)('deleting a folder does not touch what is beyond a link', async () => {
    const s = await setup()
    const outside = temp('outside')
    fs.writeFileSync(join(outside, 'keep'), '1')
    fs.mkdirSync(join(s.remote, 'd'))
    fs.symlinkSync(outside, join(s.remote, 'd/link'))
    expect((await s.call(`${s.files}/remove`, 'POST', { paths: [s.at('d')] })).status).toBe(200)
    expect(fs.readdirSync(outside)).toEqual(['keep'])
  })

  test('deleting a folder on a production server needs its name typed', async () => {
    const s = await setup({ connection: { production: true } })
    fs.mkdirSync(join(s.remote, 'www'))
    const paths = [s.at('www')]
    expect((await s.call<RemoveCount>(`${s.files}/remove/check`, 'POST', { paths })).body.confirm).toBe('www')
    expect(failed(await s.call(`${s.files}/remove`, 'POST', { paths }))).toBe('denied')
    expect(fs.existsSync(join(s.remote, 'www'))).toBe(true)
    expect((await s.call(`${s.files}/remove`, 'POST', { paths, confirm: 'www' })).status).toBe(200)
  })
})

describe('text files', () => {
  const read = async (s: Awaited<ReturnType<typeof setup>>, name: string) =>
    s.call<RemoteText>(`${s.files}/text?${s.q(s.at(name))}`)
  const save = (s: Awaited<ReturnType<typeof setup>>, body: object) =>
    s.call<RemoteTextSaved>(`${s.files}/text`, 'PUT', body)

  test.skipIf(windows)('keeps permissions and line endings, and saves to the file a link points to', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.remote, 'real.conf'), 'a\r\n값\r\n', { mode: 0o640 })
    fs.symlinkSync('real.conf', join(s.remote, 'link.conf'))
    const { body: file } = await read(s, 'link.conf')
    expect(file.text).toBe('a\r\n값\r\n')
    const r = await save(s, { path: file.path, text: 'b\r\n', base: file.hash })
    expect(r.body).toMatchObject({ state: 'saved', file: { text: 'b\r\n' } })
    expect(fs.readFileSync(join(s.remote, 'real.conf'), 'utf8')).toBe('b\r\n')
    expect(fs.statSync(join(s.remote, 'real.conf')).mode & 0o777).toBe(0o640)
    expect(fs.lstatSync(join(s.remote, 'link.conf')).isSymbolicLink()).toBe(true)
    expect(parts(s.remote)).toEqual([])
    // Saves again from the mark after the save.
    if (r.body.state !== 'saved') throw new Error('could not save')
    expect((await save(s, { path: file.path, text: 'c', base: r.body.file.hash })).body.state).toBe('saved')
  })

  test('does not save a file that changed after it was opened, and gives the current content', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.remote, 'a.conf'), 'first')
    const { body: file } = await read(s, 'a.conf')
    // Even with the same size and time, different content means it changed.
    const { mtime } = fs.statSync(join(s.remote, 'a.conf'))
    fs.writeFileSync(join(s.remote, 'a.conf'), 'other')
    fs.utimesSync(join(s.remote, 'a.conf'), mtime, mtime)
    const r = await save(s, { path: file.path, text: 'my text', base: file.hash })
    expect(r.body).toMatchObject({ state: 'changed', current: { text: 'other' } })
    expect(fs.readFileSync(join(s.remote, 'a.conf'), 'utf8')).toBe('other')
  })

  test('asks first on a server that cannot swap files', async () => {
    const s = await setup({ plain: true })
    fs.writeFileSync(join(s.remote, 'a.conf'), 'first')
    const { body: file } = await read(s, 'a.conf')
    const q = { path: file.path, text: 'other', base: file.hash }
    expect((await save(s, q)).body).toEqual({ state: 'confirm_in_place' })
    expect(fs.readFileSync(join(s.remote, 'a.conf'), 'utf8')).toBe('first')
    expect((await save(s, { ...q, inPlace: true })).body.state).toBe('saved')
    expect(fs.readFileSync(join(s.remote, 'a.conf'), 'utf8')).toBe('other')
  })

  test.skipIf(windows || process.getuid?.() === 0)('after asking, writes in place in a read-only folder', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, 'd'))
    fs.writeFileSync(join(s.remote, 'd/a'), 'first')
    fs.chmodSync(join(s.remote, 'd'), 0o500)
    const { body: file } = await read(s, 'd/a')
    const q = { path: file.path, text: 'other', base: file.hash }
    expect((await save(s, q)).body.state).toBe('confirm_in_place')
    expect((await save(s, { ...q, inPlace: true })).body.state).toBe('saved')
    fs.chmodSync(join(s.remote, 'd'), 0o700)
  })

  test('does not open files that are not text or are large', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.remote, 'bin'), Buffer.from([0xff, 0xfe, 0x00]))
    fs.writeFileSync(join(s.remote, 'nul'), 'a\0b')
    fs.writeFileSync(join(s.remote, 'big'), Buffer.alloc(2 * 1024 * 1024 + 1, 'a'))
    expect(failed(await read(s, 'bin'))).toBe('not_text')
    expect(failed(await read(s, 'nul'))).toBe('not_text')
    expect(failed(await read(s, 'big'))).toBe('too_large')
  })
})

describe('transfers', { timeout: 3 * LOST_MS }, () => {
  test('uploading and downloading a folder keeps the content and the time', async () => {
    const s = await setup()
    const data = randomBytes(2_500_000)
    fs.mkdirSync(join(s.local, 'docs/in/empty folder'), { recursive: true })
    fs.writeFileSync(join(s.local, 'docs/big.bin'), data)
    fs.writeFileSync(join(s.local, 'docs/in/empty file'), '')
    fs.utimesSync(join(s.local, 'docs/big.bin'), 1_700_000_000, 1_700_000_000)
    const check = await s.call<TransferPlan>('/transfers/check', 'POST', {
      connectionId: s.c.id,
      direction: 'up',
      from: [join(s.local, 'docs')],
      to: s.home,
    })
    expect(check.body).toEqual({ files: 2, folders: 3, bytes: data.length, skipped: 0, conflicts: 0, names: [] })
    const up = await s.wait((await s.send('up', [join(s.local, 'docs')], s.home)).body.id, 'done')
    expect(up).toMatchObject({ files: { done: 2, total: 2 }, bytes: { done: data.length, total: data.length } })
    expect(fs.readFileSync(join(s.remote, 'docs/big.bin')).equals(data)).toBe(true)
    expect(fs.statSync(join(s.remote, 'docs/big.bin')).mtimeMs).toBe(1_700_000_000_000)
    expect(fs.existsSync(join(s.remote, 'docs/in/empty folder'))).toBe(true)

    const back = temp('back')
    await s.wait((await s.send('down', [s.at('docs')], back)).body.id, 'done')
    expect(fs.readFileSync(join(back, 'docs/big.bin')).equals(data)).toBe(true)
    expect(fs.readFileSync(join(back, 'docs/in/empty file'), 'utf8')).toBe('')
    expect([...parts(s.remote), ...parts(back)]).toEqual([])
  })

  test.skipIf(windows)('a decomposed Korean name is composed before uploading, and links are skipped', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.local, 'd'))
    fs.writeFileSync(join(s.local, 'd', '한글'.normalize('NFD')), '1')
    fs.symlinkSync('/etc', join(s.local, 'd/etc'))
    const t = await s.wait((await s.send('up', [join(s.local, 'd')], s.home)).body.id, 'done')
    expect(t.skipped).toBe(1)
    expect(fs.readdirSync(join(s.remote, 'd'))).toEqual(['한글'.normalize('NFC')])
  })

  test('clashing names do not start before a choice is made, and are handled as chosen', async () => {
    const s = await setup()
    const put = (root: string, files: Record<string, string>) => {
      for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(join(root, 'd'), { recursive: true })
        fs.writeFileSync(join(root, 'd', name), text)
      }
    }
    put(s.local, { a: 'new a', 'b.txt': 'new b', c: 'new c', e: 'new e' })
    put(s.remote, { a: 'old a', 'b.txt': 'old b', c: 'old c' })
    const from = [join(s.local, 'd')]
    const q = { connectionId: s.c.id, direction: 'up', from, to: s.home }
    const { body: plan } = await s.call<TransferPlan>('/transfers/check', 'POST', q)
    expect(plan.names.map((x) => x.path).sort()).toEqual(['d/a', 'd/b.txt', 'd/c'])
    expect(failed(await s.send('up', from, s.home))).toBe('exists')
    expect(failed(await s.send('up', from, s.home, { each: { 'd/a': 'skip' } }))).toBe('exists')
    const each = { 'd/a': 'skip', 'd/b.txt': 'rename' }
    await s.wait((await s.send('up', from, s.home, { each, onConflict: 'overwrite' })).body.id, 'done')
    const now = Object.fromEntries(
      fs.readdirSync(join(s.remote, 'd')).map((x) => [x, fs.readFileSync(join(s.remote, 'd', x), 'utf8')]),
    )
    expect(now).toEqual({ a: 'old a', 'b.txt': 'old b', 'b (2).txt': 'new b', c: 'new c', e: 'new e' })
  })

  test('does not overwrite when a file and a folder have the same name', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.local, 'x'), 'file')
    fs.mkdirSync(join(s.remote, 'x'))
    expect(failed(await s.send('up', [join(s.local, 'x')], s.home, { onConflict: 'overwrite' }))).toBe('exists')
    await s.wait((await s.send('up', [join(s.local, 'x')], s.home, { onConflict: 'rename' })).body.id, 'done')
    expect(fs.readFileSync(join(s.remote, 'x (2)'), 'utf8')).toBe('file')
  })

  /** Starts moving a large file and waits until the first part is moved. */
  async function begin(s: Awaited<ReturnType<typeof setup>>, direction: 'up' | 'down') {
    const size = 64 * 1024 * 1024
    const [src, dst] = direction === 'up' ? [s.local, s.remote] : [s.remote, s.local]
    const fd = fs.openSync(join(src, 'big'), 'w')
    const block = randomBytes(1024 * 1024)
    for (let i = 0; i < size / block.length; i++) {
      block.writeUInt32BE(i)
      fs.writeSync(fd, block)
    }
    fs.closeSync(fd)
    const from = direction === 'up' ? join(s.local, 'big') : s.at('big')
    const { id } = (await s.send(direction, [from], direction === 'up' ? s.home : s.local)).body
    await until(() => {
      const [part] = parts(dst)
      expect(part && fs.statSync(join(dst, String(part))).size).toBeGreaterThan(4 * 1024 * 1024)
    })
    return { id, src: join(src, 'big'), dst: join(dst, 'big') }
  }
  /** A transfer whose connection broke midway. */
  async function cut(s: Awaited<ReturnType<typeof setup>>, direction: 'up' | 'down') {
    const x = await begin(s, direction)
    s.sshd.drop()
    expect((await s.wait(x.id, 'failed', LOST_MS)).failure).toBe('lost')
    expect(fs.existsSync(x.dst)).toBe(false)
    return x
  }
  const act = (s: Awaited<ReturnType<typeof setup>>, id: string, action: string) =>
    s.call<Transfer>(`/transfers/${id}`, 'POST', { action })

  test.each(['up', 'down'] as const)('a broken transfer (%s) can be continued', async (direction) => {
    const s = await setup()
    const { id, src, dst } = await cut(s, direction)
    expect(failed(await act(s, id, 'resume'))).toBe('closed')
    expect((await s.open()).state).toBe('files')
    expect((await act(s, id, 'resume')).status).toBe(200)
    await s.wait(id, 'done')
    expect(fs.readFileSync(dst).equals(fs.readFileSync(src))).toBe(true)
  })

  test('when stopped it stays as is until continued, and other transfers keep running', async () => {
    const s = await setup()
    const { id, src, dst } = await begin(s, 'up')
    expect((await act(s, id, 'pause')).body.state).toBe('paused')
    fs.writeFileSync(join(s.local, 'small'), '1')
    await s.wait((await s.send('up', [join(s.local, 'small')], s.home)).body.id, 'done')
    expect((await s.call<Transfer[]>('/transfers')).body[0]).toMatchObject({ id, state: 'paused' })
    await act(s, id, 'resume')
    await s.wait(id, 'done')
    expect(fs.readFileSync(dst).equals(fs.readFileSync(src))).toBe(true)
  })

  test('does not continue when the original changed, and can move it again from the start', async () => {
    const s = await setup()
    const { id, src, dst } = await cut(s, 'up')
    fs.writeFileSync(src, 'smaller file')
    await s.open()
    await act(s, id, 'resume')
    expect((await s.wait(id, 'failed')).failure).toBe('source_changed')
    await act(s, id, 'restart')
    const done = await s.wait(id, 'done')
    expect(done.bytes).toEqual({ done: Buffer.byteLength('smaller file'), total: Buffer.byteLength('smaller file') })
    expect(fs.readFileSync(dst, 'utf8')).toBe('smaller file')
    expect(parts(s.remote)).toEqual([])
  })

  test('a cancel deletes a partly uploaded file; without a connection it tells where the rest was left', async () => {
    const s = await setup()
    const first = await cut(s, 'up')
    const r = await s.call<{ leftover?: string }>(`/transfers/${first.id}`, 'DELETE')
    expect(r.body.leftover).toContain('.pitter-')
    for (const x of parts(s.remote)) fs.unlinkSync(join(s.remote, String(x)))
    await s.open()
    const second = await cut(s, 'up')
    await s.open()
    expect((await s.call(`/transfers/${second.id}`, 'DELETE')).body).toEqual({ ok: true })
    expect(parts(s.remote)).toEqual([])
    expect((await s.call<Transfer[]>('/transfers')).body).toEqual([])
  })

  test.skipIf(windows || process.getuid?.() === 0)(
    'when one small file fails the ones moved with it still finish, and continuing moves only what is left',
    async () => {
      const s = await setup()
      fs.mkdirSync(join(s.local, 'd'))
      for (let i = 0; i < 20; i++) fs.writeFileSync(join(s.local, 'd', `f${i}`), `content ${i}`)
      const bytes = fs.readdirSync(join(s.local, 'd')).reduce((n, x) => n + fs.statSync(join(s.local, 'd', x)).size, 0)
      const blocked = join(s.local, 'd', fs.readdirSync(join(s.local, 'd'))[2]!)
      fs.chmodSync(blocked, 0)
      const { id } = (await s.send('up', [join(s.local, 'd')], s.home)).body
      const stopped = await s.wait(id, 'failed')
      expect(stopped.failure).toBe('denied')
      expect(stopped.files).toEqual({ done: 7, total: 20 })
      const kept = fs.readdirSync(join(s.remote, 'd')).filter((x) => !x.includes('.pitter-'))
      expect(kept).toHaveLength(7)
      const inodes = kept.map((x) => fs.statSync(join(s.remote, 'd', x)).ino)
      fs.chmodSync(blocked, 0o644)
      await act(s, id, 'resume')
      expect(await s.wait(id, 'done')).toMatchObject({
        files: { done: 20, total: 20 },
        bytes: { done: bytes, total: bytes },
      })
      // Permissions follow those from when the plan was made.
      fs.chmodSync(join(s.remote, 'd', basename(blocked)), 0o644)
      for (let i = 0; i < 20; i++) expect(fs.readFileSync(join(s.remote, 'd', `f${i}`), 'utf8')).toBe(`content ${i}`)
      // What was already moved is not made again.
      expect(kept.map((x) => fs.statSync(join(s.remote, 'd', x)).ino)).toEqual(inodes)
      expect(parts(s.remote)).toEqual([])
    },
  )

  test.skipIf(windows)('cancelling small files leaves no temporary files; continuing moves all', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.local, 'd'))
    const data = randomBytes(200 * 1024)
    for (let i = 0; i < 400; i++) fs.writeFileSync(join(s.local, 'd', `f${i}`), data)
    const go = async (onConflict?: string) => {
      const { id } = (await s.send('up', [join(s.local, 'd')], s.home, onConflict ? { onConflict } : {})).body
      await until(async () => {
        const t = (await s.call<Transfer[]>('/transfers')).body.find((x) => x.id === id)!
        expect(t.files.done).toBeGreaterThan(8)
      })
      const paused = (await act(s, id, 'pause')).body
      expect(paused.state).toBe('paused')
      expect(paused.files.done).toBeLessThan(400)
      return id
    }
    expect((await s.call(`/transfers/${await go()}`, 'DELETE')).body).toEqual({ ok: true })
    expect(parts(s.remote)).toEqual([])
    const id = await go('overwrite')
    await act(s, id, 'resume')
    const done = await s.wait(id, 'done', 30_000)
    expect(done.bytes).toEqual({ done: 400 * data.length, total: 400 * data.length })
    expect(fs.readdirSync(join(s.remote, 'd'))).toHaveLength(400)
    for (let i = 0; i < 400; i++) expect(fs.readFileSync(join(s.remote, 'd', `f${i}`)).equals(data)).toBe(true)
  })

  test('after Pitter restarts it shows as stopped, and finishes when continued', async () => {
    const dataDir = temp('data')
    const s = await setup({ dataDir })
    const { id, src, dst } = await begin(s, 'up')
    await s.t.stop()
    expect(fs.existsSync(dst)).toBe(false)
    const t = await start('ok', undefined, { secrets: box, dataDir })
    const call = async (path: string, method = 'GET', body?: unknown) =>
      (await t.local(`/api/v1${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })).json()
    expect(await call('/transfers')).toMatchObject([{ id, state: 'paused' }])
    expect(await call(`${s.files}/open`, 'POST')).toMatchObject({ state: 'files' })
    await call(`/transfers/${id}`, 'POST', { action: 'resume' })
    await until(async () => expect(await call('/transfers')).toMatchObject([{ id, state: 'done' }]))
    expect(fs.readFileSync(dst).equals(fs.readFileSync(src))).toBe(true)
  })
})

describe('phone', () => {
  async function phone(production: boolean) {
    const s = await setup({ connection: { production } })
    const { port } = await s.t.enable()
    const ext = `http://127.0.0.1:${port}`
    const { cookie } = await pair(s.t, ext)
    const raw = (path: string, init: RequestInit = {}, unlock?: string) =>
      fetch(`${ext}/api/v1${path}`, {
        ...init,
        headers: { cookie, ...(unlock ? { [UNLOCK_HEADER]: unlock } : {}), ...init.headers },
      })
    const unlock = async () => {
      await s.t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: PIN }) })
      const r = await raw('/unlock/pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: PIN }),
      })
      return ((await r.json()) as Unlocked).token
    }
    return { ...s, raw, unlock }
  }

  test('files of a server that is not production are usable at once, while transfers and the folders of this computer are locked', async () => {
    const s = await phone(false)
    expect((await s.raw(`${s.files}?${s.q(s.home)}`)).status).toBe(200)
    for (const path of ['/transfers', '/local-files', '/local-files?path=/'])
      expect((await s.raw(path)).status).toBe(403)
    expect((await s.raw('/transfers/check', { method: 'POST', body: '{}' })).status).toBe(403)
    const token = await s.unlock()
    expect((await s.raw('/transfers', {}, token)).status).toBe(200)
    expect((await s.raw(`/local-files?${s.q(s.local)}`, {}, token)).status).toBe(200)
  })

  test('files of a production server open only after the lock is opened', async () => {
    const s = await phone(true)
    const path = `${s.files}?${s.q(s.home)}`
    expect((await s.raw(path)).status).toBe(403)
    expect((await s.raw(`${s.files}/open`, { method: 'POST' })).status).toBe(403)
    expect((await s.raw(`${s.files}/content?${s.q(s.at('a'))}`)).status).toBe(403)
    expect((await s.raw(`${s.files}/content?${s.q(s.at('a'))}`, { method: 'PUT', body: '1' })).status).toBe(403)
    expect((await s.raw('/connections/missing/files')).status).toBe(404)
    expect((await s.raw(path, {}, await s.unlock())).status).toBe(200)
  })

  test('uploads and downloads files of the phone directly, and overwrites an existing name only after a choice', async () => {
    const s = await phone(false)
    const data = randomBytes(3_000_000)
    const at = `${s.files}/content?${s.q(s.at('photo 1.jpg'))}`
    expect((await s.raw(at, { method: 'PUT', body: data })).status).toBe(200)
    expect(fs.readFileSync(join(s.remote, 'photo 1.jpg')).equals(data)).toBe(true)
    const got = await s.raw(at)
    expect(got.headers.get('content-length')).toBe(String(data.length))
    expect(Buffer.from(await got.arrayBuffer()).equals(data)).toBe(true)
    expect((await s.raw(at, { method: 'PUT', body: 'new' })).status).toBe(409)
    expect((await s.raw(`${at}&overwrite=1`, { method: 'PUT', body: 'new' })).status).toBe(200)
    expect(fs.readFileSync(join(s.remote, 'photo 1.jpg'), 'utf8')).toBe('new')
    expect(parts(s.remote)).toEqual([])
  })

  test('errors hold neither the password nor paths of this computer', async () => {
    const s = await phone(false)
    const token = await s.unlock()
    const r = await s.raw(`/local-files?${s.q(join(s.local, 'missing folder'))}`, {}, token)
    expect(r.status).toBe(404)
    const text = await r.text()
    expect(text).not.toContain('missing folder')
    expect(text).not.toContain(s.local)
  })
})

test('changes names that Windows does not accept', () => {
  expect(['a:b?.txt', 'con', 'NUL.txt', 'end dot.', 'plain.txt'].map(fitWindows)).toEqual([
    'a_b_.txt',
    '_con',
    '_NUL.txt',
    'end dot_',
    'plain.txt',
  ])
})
