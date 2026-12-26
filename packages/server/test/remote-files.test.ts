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
/** macOS가 드물게 끊긴 것을 알리지 않는다. 그때는 15초마다 보내는 keepalive가 알아챈다. */
const LOST_MS = 20_000
const box = { seal: async (t: string) => Buffer.from(t), open: async (b: Buffer) => b.toString() }
const PIN = '482913'
const running: FakeSshd[] = []
afterEach(async () => {
  for (const s of running.splice(0)) await s.stop()
  // 큰 파일을 만드는 시험이 있어 남겨 두면 디스크가 찬다. Windows는 늦게 놓는 파일이 있어 몇 번 더 해 본다.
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
      name: '시험',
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
  if (opened.state !== 'files') throw new Error(`열지 못했다: ${opened.state}`)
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
/** 임시 파일이 남지 않았는지 본다. */
const parts = (dir: string) => fs.readdirSync(dir, { recursive: true }).filter((x) => String(x).includes('.pitter-'))

describe('파일', () => {
  test('열기 전에는 closed고, 열면 목록을 준다', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, '폴더'))
    fs.writeFileSync(join(s.remote, 'a.txt'), 'abc')
    const r = await s.call<FolderListing>(`${s.files}?${s.q(s.home)}`)
    expect(r.body.entries.map((x) => x.name.normalize('NFC')).sort()).toEqual(['a.txt', '폴더'])
    expect(failed(await s.call(`${s.files}?${s.q(s.at('없음'))}`))).toBe('not_found')
    s.sshd.drop()
    await until(async () => expect(failed(await s.call(`${s.files}?${s.q(s.home)}`))).toBe('closed'))
    expect((await s.open()).state).toBe('files')
    expect((await s.call(`${s.files}?${s.q(s.home)}`)).status).toBe(200)
  })

  test.skipIf(windows)('링크가 가리키는 것을 알린다', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, 'd'))
    fs.symlinkSync('d', join(s.remote, 'to-d'))
    fs.symlinkSync('없음', join(s.remote, 'broken'))
    const { entries } = (await s.call<FolderListing>(`${s.files}?${s.q(s.home)}`)).body
    expect(entries.find((x) => x.name === 'to-d')).toMatchObject({ kind: 'link', target: 'dir' })
    expect(entries.find((x) => x.name === 'broken')).not.toHaveProperty('target')
  })

  test('새 폴더, 이름 바꾸기는 있는 이름을 덮어쓰지 않는다', async () => {
    const s = await setup()
    expect((await s.call(`${s.files}/folder`, 'POST', { path: s.at('새 폴더') })).status).toBe(200)
    expect(failed(await s.call(`${s.files}/folder`, 'POST', { path: s.at('새 폴더') }))).toBe('exists')
    fs.writeFileSync(join(s.remote, 'a'), '1')
    fs.writeFileSync(join(s.remote, 'b'), '2')
    const move = (from: string, to: string) => s.call(`${s.files}/rename`, 'POST', { from: s.at(from), to: s.at(to) })
    expect(failed(await move('a', 'b'))).toBe('exists')
    expect((await move('a', 'c')).status).toBe(200)
    expect(fs.readFileSync(join(s.remote, 'b'), 'utf8')).toBe('2')
  })

  test('지우기 전에 세고, 홈 폴더는 지우지 않는다', async () => {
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

  test.skipIf(windows)('폴더를 지울 때 링크 너머는 건드리지 않는다', async () => {
    const s = await setup()
    const outside = temp('outside')
    fs.writeFileSync(join(outside, 'keep'), '1')
    fs.mkdirSync(join(s.remote, 'd'))
    fs.symlinkSync(outside, join(s.remote, 'd/link'))
    expect((await s.call(`${s.files}/remove`, 'POST', { paths: [s.at('d')] })).status).toBe(200)
    expect(fs.readdirSync(outside)).toEqual(['keep'])
  })

  test('운영 서버의 폴더는 이름을 적어야 지운다', async () => {
    const s = await setup({ connection: { production: true } })
    fs.mkdirSync(join(s.remote, 'www'))
    const paths = [s.at('www')]
    expect((await s.call<RemoveCount>(`${s.files}/remove/check`, 'POST', { paths })).body.confirm).toBe('www')
    expect(failed(await s.call(`${s.files}/remove`, 'POST', { paths }))).toBe('denied')
    expect(fs.existsSync(join(s.remote, 'www'))).toBe(true)
    expect((await s.call(`${s.files}/remove`, 'POST', { paths, confirm: 'www' })).status).toBe(200)
  })
})

describe('글 파일', () => {
  const read = async (s: Awaited<ReturnType<typeof setup>>, name: string) =>
    s.call<RemoteText>(`${s.files}/text?${s.q(s.at(name))}`)
  const save = (s: Awaited<ReturnType<typeof setup>>, body: object) =>
    s.call<RemoteTextSaved>(`${s.files}/text`, 'PUT', body)

  test.skipIf(windows)('권한과 줄바꿈을 지키고 링크가 가리키는 파일에 저장한다', async () => {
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
    // 저장한 뒤의 표시로 이어서 저장한다.
    if (r.body.state !== 'saved') throw new Error('저장하지 못했다')
    expect((await save(s, { path: file.path, text: 'c', base: r.body.file.hash })).body.state).toBe('saved')
  })

  test('연 뒤에 바뀐 파일은 저장하지 않고 지금 내용을 준다', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.remote, 'a.conf'), '처음')
    const { body: file } = await read(s, 'a.conf')
    // 크기와 시각이 같아도 내용이 다르면 바뀐 것이다.
    const { mtime } = fs.statSync(join(s.remote, 'a.conf'))
    fs.writeFileSync(join(s.remote, 'a.conf'), '다음')
    fs.utimesSync(join(s.remote, 'a.conf'), mtime, mtime)
    const r = await save(s, { path: file.path, text: '내 글', base: file.hash })
    expect(r.body).toMatchObject({ state: 'changed', current: { text: '다음' } })
    expect(fs.readFileSync(join(s.remote, 'a.conf'), 'utf8')).toBe('다음')
  })

  test('바꿔치기를 못 하는 서버에서는 먼저 묻는다', async () => {
    const s = await setup({ plain: true })
    fs.writeFileSync(join(s.remote, 'a.conf'), '처음')
    const { body: file } = await read(s, 'a.conf')
    const q = { path: file.path, text: '다음', base: file.hash }
    expect((await save(s, q)).body).toEqual({ state: 'confirm_in_place' })
    expect(fs.readFileSync(join(s.remote, 'a.conf'), 'utf8')).toBe('처음')
    expect((await save(s, { ...q, inPlace: true })).body.state).toBe('saved')
    expect(fs.readFileSync(join(s.remote, 'a.conf'), 'utf8')).toBe('다음')
  })

  test.skipIf(windows || process.getuid?.() === 0)('쓸 수 없는 폴더의 파일도 물은 뒤 제자리에 쓴다', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.remote, 'd'))
    fs.writeFileSync(join(s.remote, 'd/a'), '처음')
    fs.chmodSync(join(s.remote, 'd'), 0o500)
    const { body: file } = await read(s, 'd/a')
    const q = { path: file.path, text: '다음', base: file.hash }
    expect((await save(s, q)).body.state).toBe('confirm_in_place')
    expect((await save(s, { ...q, inPlace: true })).body.state).toBe('saved')
    fs.chmodSync(join(s.remote, 'd'), 0o700)
  })

  test('글이 아닌 파일과 큰 파일은 열지 않는다', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.remote, 'bin'), Buffer.from([0xff, 0xfe, 0x00]))
    fs.writeFileSync(join(s.remote, 'nul'), 'a\0b')
    fs.writeFileSync(join(s.remote, 'big'), Buffer.alloc(2 * 1024 * 1024 + 1, 'a'))
    expect(failed(await read(s, 'bin'))).toBe('not_text')
    expect(failed(await read(s, 'nul'))).toBe('not_text')
    expect(failed(await read(s, 'big'))).toBe('too_large')
  })
})

describe('전송', { timeout: 3 * LOST_MS }, () => {
  test('폴더를 올리고 내려받으면 내용과 시각이 같다', async () => {
    const s = await setup()
    const data = randomBytes(2_500_000)
    fs.mkdirSync(join(s.local, '자료/안/빈 폴더'), { recursive: true })
    fs.writeFileSync(join(s.local, '자료/big.bin'), data)
    fs.writeFileSync(join(s.local, '자료/안/빈 파일'), '')
    fs.utimesSync(join(s.local, '자료/big.bin'), 1_700_000_000, 1_700_000_000)
    const check = await s.call<TransferPlan>('/transfers/check', 'POST', {
      connectionId: s.c.id,
      direction: 'up',
      from: [join(s.local, '자료')],
      to: s.home,
    })
    expect(check.body).toEqual({ files: 2, folders: 3, bytes: data.length, skipped: 0, conflicts: 0, names: [] })
    const up = await s.wait((await s.send('up', [join(s.local, '자료')], s.home)).body.id, 'done')
    expect(up).toMatchObject({ files: { done: 2, total: 2 }, bytes: { done: data.length, total: data.length } })
    expect(fs.readFileSync(join(s.remote, '자료/big.bin')).equals(data)).toBe(true)
    expect(fs.statSync(join(s.remote, '자료/big.bin')).mtimeMs).toBe(1_700_000_000_000)
    expect(fs.existsSync(join(s.remote, '자료/안/빈 폴더'))).toBe(true)

    const back = temp('back')
    await s.wait((await s.send('down', [s.at('자료')], back)).body.id, 'done')
    expect(fs.readFileSync(join(back, '자료/big.bin')).equals(data)).toBe(true)
    expect(fs.readFileSync(join(back, '자료/안/빈 파일'), 'utf8')).toBe('')
    expect([...parts(s.remote), ...parts(back)]).toEqual([])
  })

  test.skipIf(windows)('풀어 쓴 한글 이름은 합쳐서 올리고 링크는 건너뛴다', async () => {
    const s = await setup()
    fs.mkdirSync(join(s.local, 'd'))
    fs.writeFileSync(join(s.local, 'd', '한글'.normalize('NFD')), '1')
    fs.symlinkSync('/etc', join(s.local, 'd/etc'))
    const t = await s.wait((await s.send('up', [join(s.local, 'd')], s.home)).body.id, 'done')
    expect(t.skipped).toBe(1)
    expect(fs.readdirSync(join(s.remote, 'd'))).toEqual(['한글'.normalize('NFC')])
  })

  test('겹치는 이름은 고르기 전에 시작하지 않고, 고른 대로 한다', async () => {
    const s = await setup()
    const put = (root: string, files: Record<string, string>) => {
      for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(join(root, 'd'), { recursive: true })
        fs.writeFileSync(join(root, 'd', name), text)
      }
    }
    put(s.local, { a: '새 a', 'b.txt': '새 b', c: '새 c', e: '새 e' })
    put(s.remote, { a: '옛 a', 'b.txt': '옛 b', c: '옛 c' })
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
    expect(now).toEqual({ a: '옛 a', 'b.txt': '옛 b', 'b (2).txt': '새 b', c: '새 c', e: '새 e' })
  })

  test('파일과 폴더의 이름이 겹치면 덮어쓰지 않는다', async () => {
    const s = await setup()
    fs.writeFileSync(join(s.local, 'x'), '파일')
    fs.mkdirSync(join(s.remote, 'x'))
    expect(failed(await s.send('up', [join(s.local, 'x')], s.home, { onConflict: 'overwrite' }))).toBe('exists')
    await s.wait((await s.send('up', [join(s.local, 'x')], s.home, { onConflict: 'rename' })).body.id, 'done')
    expect(fs.readFileSync(join(s.remote, 'x (2)'), 'utf8')).toBe('파일')
  })

  /** 큰 파일을 옮기기 시작해 앞부분이 옮겨질 때까지 기다린다. */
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
  /** 도중에 연결이 끊긴 전송. */
  async function cut(s: Awaited<ReturnType<typeof setup>>, direction: 'up' | 'down') {
    const x = await begin(s, direction)
    s.sshd.drop()
    expect((await s.wait(x.id, 'failed', LOST_MS)).failure).toBe('lost')
    expect(fs.existsSync(x.dst)).toBe(false)
    return x
  }
  const act = (s: Awaited<ReturnType<typeof setup>>, id: string, action: string) =>
    s.call<Transfer>(`/transfers/${id}`, 'POST', { action })

  test.each(['up', 'down'] as const)('끊긴 전송(%s)을 다시 열어 이으면 내용이 같다', async (direction) => {
    const s = await setup()
    const { id, src, dst } = await cut(s, direction)
    expect(failed(await act(s, id, 'resume'))).toBe('closed')
    expect((await s.open()).state).toBe('files')
    expect((await act(s, id, 'resume')).status).toBe(200)
    await s.wait(id, 'done')
    expect(fs.readFileSync(dst).equals(fs.readFileSync(src))).toBe(true)
  })

  test('멈추면 이을 때까지 그대로 있고, 다른 전송은 돈다', async () => {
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

  test('원본이 바뀌었으면 잇지 않고, 처음부터 다시 옮길 수 있다', async () => {
    const s = await setup()
    const { id, src, dst } = await cut(s, 'up')
    fs.writeFileSync(src, '작아진 파일')
    await s.open()
    await act(s, id, 'resume')
    expect((await s.wait(id, 'failed')).failure).toBe('source_changed')
    await act(s, id, 'restart')
    const done = await s.wait(id, 'done')
    expect(done.bytes).toEqual({ done: Buffer.byteLength('작아진 파일'), total: Buffer.byteLength('작아진 파일') })
    expect(fs.readFileSync(dst, 'utf8')).toBe('작아진 파일')
    expect(parts(s.remote)).toEqual([])
  })

  test('취소하면 덜 올라간 파일을 지운다. 연결이 없으면 남은 자리를 알린다', async () => {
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
    '작은 파일 하나가 실패해도 함께 옮기던 것은 마치고, 이으면 남은 것만 옮긴다',
    async () => {
      const s = await setup()
      fs.mkdirSync(join(s.local, 'd'))
      for (let i = 0; i < 20; i++) fs.writeFileSync(join(s.local, 'd', `f${i}`), `내용 ${i}`)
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
      // 권한은 계획을 세울 때의 것을 따른다.
      fs.chmodSync(join(s.remote, 'd', basename(blocked)), 0o644)
      for (let i = 0; i < 20; i++) expect(fs.readFileSync(join(s.remote, 'd', `f${i}`), 'utf8')).toBe(`내용 ${i}`)
      // 이미 옮긴 것은 다시 만들지 않는다.
      expect(kept.map((x) => fs.statSync(join(s.remote, 'd', x)).ino)).toEqual(inodes)
      expect(parts(s.remote)).toEqual([])
    },
  )

  test.skipIf(windows)('작은 파일을 옮기다 멈추고 취소하면 임시 파일이 남지 않고, 이으면 모두 옮긴다', async () => {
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

  test('Pitter를 다시 켜면 멈춤으로 보이고, 이으면 끝난다', async () => {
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

describe('폰', () => {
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

  test('운영이 아닌 서버의 파일은 바로 쓰고, 전송과 이 컴퓨터의 폴더는 잠겨 있다', async () => {
    const s = await phone(false)
    expect((await s.raw(`${s.files}?${s.q(s.home)}`)).status).toBe(200)
    for (const path of ['/transfers', '/local-files', '/local-files?path=/'])
      expect((await s.raw(path)).status).toBe(403)
    expect((await s.raw('/transfers/check', { method: 'POST', body: '{}' })).status).toBe(403)
    const token = await s.unlock()
    expect((await s.raw('/transfers', {}, token)).status).toBe(200)
    expect((await s.raw(`/local-files?${s.q(s.local)}`, {}, token)).status).toBe(200)
  })

  test('운영 서버의 파일은 잠금을 풀어야 연다', async () => {
    const s = await phone(true)
    const path = `${s.files}?${s.q(s.home)}`
    expect((await s.raw(path)).status).toBe(403)
    expect((await s.raw(`${s.files}/open`, { method: 'POST' })).status).toBe(403)
    expect((await s.raw(`${s.files}/content?${s.q(s.at('a'))}`)).status).toBe(403)
    expect((await s.raw(`${s.files}/content?${s.q(s.at('a'))}`, { method: 'PUT', body: '1' })).status).toBe(403)
    expect((await s.raw('/connections/없음/files')).status).toBe(404)
    expect((await s.raw(path, {}, await s.unlock())).status).toBe(200)
  })

  test('폰의 파일을 바로 올리고 내려받는다. 있는 이름은 고른 뒤에만 덮어쓴다', async () => {
    const s = await phone(false)
    const data = randomBytes(3_000_000)
    const at = `${s.files}/content?${s.q(s.at('사진 1.jpg'))}`
    expect((await s.raw(at, { method: 'PUT', body: data })).status).toBe(200)
    expect(fs.readFileSync(join(s.remote, '사진 1.jpg')).equals(data)).toBe(true)
    const got = await s.raw(at)
    expect(got.headers.get('content-length')).toBe(String(data.length))
    expect(Buffer.from(await got.arrayBuffer()).equals(data)).toBe(true)
    expect((await s.raw(at, { method: 'PUT', body: '새것' })).status).toBe(409)
    expect((await s.raw(`${at}&overwrite=1`, { method: 'PUT', body: '새것' })).status).toBe(200)
    expect(fs.readFileSync(join(s.remote, '사진 1.jpg'), 'utf8')).toBe('새것')
    expect(parts(s.remote)).toEqual([])
  })

  test('오류에 비밀번호와 이 컴퓨터의 경로가 없다', async () => {
    const s = await phone(false)
    const token = await s.unlock()
    const r = await s.raw(`/local-files?${s.q(join(s.local, '없는 폴더'))}`, {}, token)
    expect(r.status).toBe(404)
    const text = await r.text()
    expect(text).not.toContain('없는 폴더')
    expect(text).not.toContain(s.local)
  })
})

test('Windows가 받지 않는 이름을 바꾼다', () => {
  expect(['a:b?.txt', 'con', 'NUL.txt', '끝 점.', '보통.txt'].map(fitWindows)).toEqual([
    'a_b_.txt',
    '_con',
    '_NUL.txt',
    '끝 점_',
    '보통.txt',
  ])
})
