import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { joinPath, nameOf, parentOf, RemoteFileError, safeName, SshLink, type RemoteFiles } from '../src/index.js'
import { startFakeSshd } from './fake-sshd.js'

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f()
})

async function open(plain = false) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-sftp-test-'))
  const sshd = await startFakeSshd({ password: 'pw', sftp: { dir, plain } })
  cleanup.push(() => sshd.stop())
  const link = new SshLink({
    host: '127.0.0.1',
    port: sshd.port,
    user: 'u',
    auth: { kind: 'password', password: 'pw' },
    trusted: sshd.hostKey,
  })
  cleanup.push(() => link.close())
  await link.connect()
  const files = await link.openFiles()
  const home = await files.home()
  const at = (name: string) => joinPath(home, name)
  return { dir, sshd, link, files, home, at }
}
const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof RemoteFileError ? e.code : String(e)),
  )
async function text(files: RemoteFiles, path: string) {
  const { size } = (await files.stat(path))!
  const out: Buffer[] = []
  await files.read(path, { from: 0, size }, (b) => void out.push(b))
  return Buffer.concat(out).toString()
}
const windows = process.platform === 'win32'

describe.each([
  ['system server', false],
  ['server without extensions', true],
])('%s', (_name, plain) => {
  test('writes names with Korean and quotes, and reads the list and info', async () => {
    const { files, home, at } = await open(plain)
    for (const name of windows ? ['설정 파일.txt'] : ['설정 파일.txt', 'b\'"$x.txt'])
      await files.write(at(name), [Buffer.from('값')])
    await files.mkdir(at('폴더'))
    const list = await files.list(home)
    expect(list.find((x) => x.name.normalize('NFC') === '설정 파일.txt')).toMatchObject({ kind: 'file', size: 3 })
    expect(list.find((x) => x.kind === 'dir')?.name.normalize('NFC')).toBe('폴더')
    expect(await text(files, at('설정 파일.txt'))).toBe('값')
    expect(await files.stat(at('missing'))).toBeUndefined()
    expect(await failure(files.list(at('missing')))).toBe('not_found')
  })

  test('rename does not overwrite an existing name, and replace does', async () => {
    const { files, at } = await open(plain)
    await files.write(at('a'), [Buffer.from('new value')])
    await files.write(at('b'), [Buffer.from('old value')])
    expect(files.atomic).toBe(!plain && !windows)
    expect(await failure(files.rename(at('a'), at('b')))).toBe('exists')
    expect(await text(files, at('b'))).toBe('old value')
    await files.replace(at('a'), at('b'))
    expect(await text(files, at('b'))).toBe('new value')
    expect(await files.lstat(at('a'))).toBeUndefined()
    await files.rename(at('b'), at('c'))
    expect(await text(files, at('c'))).toBe('new value')
  })

  test('moves a file larger than a chunk, and resuming from the middle gives the same result', async () => {
    const { files, at, dir } = await open(plain)
    const data = randomBytes(3 * 1024 * 1024 + 123)
    const acks: number[] = []
    await files.write(at('big'), [data.subarray(0, 100_001), data.subarray(100_001)], { acked: (n) => acks.push(n) })
    expect(readFileSync(join(dir, 'big')).equals(data)).toBe(true)
    expect(acks.at(-1)).toBe(data.length)
    expect(acks).toEqual([...acks].sort((a, b) => a - b))

    const half = 1_500_000
    await files.write(at('part'), [data.subarray(0, half)])
    await files.write(at('part'), [data.subarray(half)], { from: half })
    expect(readFileSync(join(dir, 'part')).equals(data)).toBe(true)

    const got: Buffer[] = []
    await files.read(at('big'), { from: half, size: data.length }, (b) => void got.push(b))
    expect(Buffer.concat(got).equals(data.subarray(half))).toBe(true)
    // A file that became shorter than expected does not end silently.
    expect(await failure(files.read(at('big'), { from: 0, size: data.length + 10 }, () => {}))).toBe('source_changed')
  })

  test('cannot delete a non-empty folder or a missing file', async () => {
    const { files, at } = await open(plain)
    await files.mkdir(at('d'))
    expect(await failure(files.mkdir(at('d')))).toBe('exists')
    await files.write(at('d/a'), [Buffer.from('1')])
    expect(await failure(files.rmdir(at('d')))).toBe('failed')
    await files.unlink(at('d/a'))
    await files.rmdir(at('d'))
    expect(await failure(files.unlink(at('d')))).toBe('not_found')
  })

  test('when disconnected midway, all pending requests end with lost', async () => {
    const { files, at, sshd } = await open(plain)
    async function* slow() {
      yield Buffer.alloc(200_000)
      sshd.drop()
      await new Promise((r) => setTimeout(r, 50))
      yield Buffer.alloc(200_000)
    }
    expect(await failure(files.write(at('x'), slow()))).toBe('lost')
    expect(files.closed).toBe(true)
    expect(await failure(files.list('/'))).toBe('lost')
  })

  test('stopping ends right there and the channel stays usable', async () => {
    const { files, at } = await open(plain)
    await files.write(at('big'), [Buffer.alloc(4 * 1024 * 1024)])
    const stop = new AbortController()
    let got = 0
    const reading = files.read(
      at('big'),
      { from: 0, size: 4 * 1024 * 1024 },
      (b) => {
        got += b.length
        if (got > 100_000) stop.abort()
      },
      stop.signal,
    )
    expect(await failure(reading)).toContain('AbortError')
    expect(got).toBeLessThan(1024 * 1024)
    expect((await files.stat(at('big')))!.size).toBe(4 * 1024 * 1024)
  })
})

test.skipIf(windows)('sees links as links, and changes permissions and times', async () => {
  const { files, at, dir } = await open()
  writeFileSync(join(dir, 'real'), 'x')
  symlinkSync('real', join(dir, 'link'))
  symlinkSync('missing', join(dir, 'broken'))
  expect((await files.lstat(at('link')))!.kind).toBe('link')
  expect((await files.stat(at('link')))!.kind).toBe('file')
  expect(await files.stat(at('broken'))).toBeUndefined()
  expect(await files.realpath(at('link'))).toBe(at('real'))
  await files.chmod(at('real'), 0o640)
  await files.setModified(at('real'), 1_700_000_000_000)
  expect(statSync(join(dir, 'real')).mode & 0o777).toBe(0o640)
  expect((await files.stat(at('real')))!.modifiedAt).toBe(1_700_000_000_000)
  await files.truncate(at('real'), 0)
  expect(statSync(join(dir, 'real')).size).toBe(0)
})

test.skipIf(windows || process.getuid?.() === 0)('is denied without permission', async () => {
  const { files, at, dir } = await open()
  mkdirSync(join(dir, 'locked'))
  chmodSync(join(dir, 'locked'), 0o500)
  expect(await failure(files.write(at('locked/a'), [Buffer.from('1')]))).toBe('denied')
})

test('a server without the file feature reports the reason', async () => {
  const sshd = await startFakeSshd({ password: 'pw' })
  cleanup.push(() => sshd.stop())
  const link = new SshLink({
    host: '127.0.0.1',
    port: sshd.port,
    user: 'u',
    auth: { kind: 'password', password: 'pw' },
    trusted: sshd.hostKey,
  })
  cleanup.push(() => link.close())
  await link.connect()
  await expect(link.openFiles()).rejects.toMatchObject({ code: 'network' })
})

test('splits paths, and filters out names that point outside the folder', () => {
  expect(joinPath('/', 'a')).toBe('/a')
  expect(joinPath('/a', 'b')).toBe('/a/b')
  expect([parentOf('/a/b'), parentOf('/a'), parentOf('/')]).toEqual(['/a', '/', '/'])
  expect(nameOf('/a/b/')).toBe('b')
  // Ends right away even if a path from the server has a long run of slashes (a regex would take tens of seconds).
  const long = `${'/'.repeat(300_000)}a`
  expect([nameOf(long), nameOf(`${long}/`)]).toEqual(['a', 'a'])
  expect(parentOf(long)).toHaveLength(299_999)
  expect(['a', '..', '.', '', 'a/b', '...'].map(safeName)).toEqual([true, false, false, false, false, true])
})
