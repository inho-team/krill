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
  ['시스템의 서버', false],
  ['확장이 없는 서버', true],
])('%s', (_name, plain) => {
  test('한글과 따옴표가 든 이름을 쓰고, 목록과 정보를 읽는다', async () => {
    const { files, home, at } = await open(plain)
    for (const name of windows ? ['설정 파일.txt'] : ['설정 파일.txt', 'b\'"$x.txt'])
      await files.write(at(name), [Buffer.from('값')])
    await files.mkdir(at('폴더'))
    const list = await files.list(home)
    expect(list.find((x) => x.name.normalize('NFC') === '설정 파일.txt')).toMatchObject({ kind: 'file', size: 3 })
    expect(list.find((x) => x.kind === 'dir')?.name.normalize('NFC')).toBe('폴더')
    expect(await text(files, at('설정 파일.txt'))).toBe('값')
    expect(await files.stat(at('없음'))).toBeUndefined()
    expect(await failure(files.list(at('없음')))).toBe('not_found')
  })

  test('이름 바꾸기는 있는 이름을 덮어쓰지 않고, replace는 덮어쓴다', async () => {
    const { files, at } = await open(plain)
    await files.write(at('a'), [Buffer.from('새 값')])
    await files.write(at('b'), [Buffer.from('옛 값')])
    expect(files.atomic).toBe(!plain && !windows)
    expect(await failure(files.rename(at('a'), at('b')))).toBe('exists')
    expect(await text(files, at('b'))).toBe('옛 값')
    await files.replace(at('a'), at('b'))
    expect(await text(files, at('b'))).toBe('새 값')
    expect(await files.lstat(at('a'))).toBeUndefined()
    await files.rename(at('b'), at('c'))
    expect(await text(files, at('c'))).toBe('새 값')
  })

  test('조각보다 큰 파일을 옮기고, 가운데부터 이어도 같다', async () => {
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
    // 알던 것보다 짧아진 파일은 조용히 끝내지 않는다.
    expect(await failure(files.read(at('big'), { from: 0, size: data.length + 10 }, () => {}))).toBe('source_changed')
  })

  test('비지 않은 폴더와 없는 파일은 지우지 못한다', async () => {
    const { files, at } = await open(plain)
    await files.mkdir(at('d'))
    expect(await failure(files.mkdir(at('d')))).toBe('exists')
    await files.write(at('d/a'), [Buffer.from('1')])
    expect(await failure(files.rmdir(at('d')))).toBe('failed')
    await files.unlink(at('d/a'))
    await files.rmdir(at('d'))
    expect(await failure(files.unlink(at('d')))).toBe('not_found')
  })

  test('도중에 끊기면 기다리던 요청이 모두 lost로 끝난다', async () => {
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

  test('멈추면 그 자리에서 끝나고 채널은 계속 쓴다', async () => {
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

test.skipIf(windows)('링크를 링크로 보고, 권한과 시각을 바꾼다', async () => {
  const { files, at, dir } = await open()
  writeFileSync(join(dir, 'real'), 'x')
  symlinkSync('real', join(dir, 'link'))
  symlinkSync('없음', join(dir, 'broken'))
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

test.skipIf(windows || process.getuid?.() === 0)('권한이 없으면 denied다', async () => {
  const { files, at, dir } = await open()
  mkdirSync(join(dir, 'locked'))
  chmodSync(join(dir, 'locked'), 0o500)
  expect(await failure(files.write(at('locked/a'), [Buffer.from('1')]))).toBe('denied')
})

test('파일 기능이 없는 서버는 이유를 알린다', async () => {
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

test('경로를 나누고, 폴더 밖을 가리키는 이름을 거른다', () => {
  expect(joinPath('/', 'a')).toBe('/a')
  expect(joinPath('/a', 'b')).toBe('/a/b')
  expect([parentOf('/a/b'), parentOf('/a'), parentOf('/')]).toEqual(['/a', '/', '/'])
  expect(nameOf('/a/b/')).toBe('b')
  // 서버가 준 경로에 /가 길게 이어져도 바로 끝난다(정규식이면 수십 초).
  const long = `${'/'.repeat(300_000)}a`
  expect([nameOf(long), nameOf(`${long}/`)]).toEqual(['a', 'a'])
  expect(parentOf(long)).toHaveLength(299_999)
  expect(['a', '..', '.', '', 'a/b', '...'].map(safeName)).toEqual([true, false, false, false, false, true])
})
