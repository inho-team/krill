import { afterAll, beforeAll, expect, test } from 'vitest'
import { FILE_CHUNK_BYTES, orcaFiles, orcaGit, SAFE_WRITE_CAPABILITY, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Saving files (M4). Edits only files in the test worktree. Deletes the test worktree at the end.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
let conn: OrcaConnection
let wt: string

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  wt = (await prepareScratchWorktree(conn)).id
})
afterAll(async () => void (conn && (await destroyScratchWorktrees(conn))))

const here = () => ({ worktree: `id:${wt}`, expectedExecutionHostId: 'local' })
/** Writes raw bytes, as if another program had edited the file. writeBase64 only creates new files, so the file is deleted first. */
const put = async (relativePath: string, bytes: Buffer | string) => {
  await raw(conn, 'files.delete', { ...here(), relativePath })
  await raw(conn, 'files.writeBase64', {
    ...here(),
    relativePath,
    contentBase64: Buffer.from(bytes).toString('base64'),
  })
}
const read = (path: string) => orcaFiles.read(conn, wt, path)
const write = (path: string, content: string, version: string, recreate?: true) =>
  orcaFiles.write(conn, wt, { path, content, version, recreate })

test('orca on this device knows conditional saves', async () => {
  const s = (await raw(conn, 'status.get')) as { capabilities?: string[] }
  expect(s.capabilities).toContain(SAFE_WRITE_CAPABILITY)
})

test('saves only if unchanged since the read, and keeps line endings and the BOM', { timeout: 60_000 }, async () => {
  const path = '한글 폴더/a #1.txt'
  for (const text of ['one\ntwo\n', '\uFEFFone\r\ntwo\r\n']) {
    await put(path, text)
    const first = await read(path)
    expect(first).toMatchObject({ content: text, truncated: false })
    const mine = `${text}mine 😀\r\n`
    const saved = await write(path, mine, first.version!)
    expect(saved).toEqual({ state: 'saved', version: (await read(path)).version })
    expect((await read(path)).content).toBe(mine)
    // Sending the same save again after losing the answer gives the same result.
    expect(await write(path, mine, first.version!)).toEqual(saved)
    // The agent edited it in the meantime.
    await put(path, 'agent\n')
    expect(await write(path, 'late\n', first.version!)).toEqual({ state: 'conflict', reason: 'changed' })
    expect((await read(path)).content).toBe('agent\n')
  }
})

test('a deleted file is recreated only when asked to', async () => {
  await put('gone.txt', 'x\n')
  const { version } = await read('gone.txt')
  await raw(conn, 'files.delete', { ...here(), relativePath: 'gone.txt' })
  expect(await write('gone.txt', 'y\n', version!)).toEqual({ state: 'conflict', reason: 'missing' })
  expect(await write('gone.txt', 'y\n', version!, true)).toMatchObject({ state: 'saved' })
  expect((await read('gone.txt')).content).toBe('y\n')
})

test('a file that is not UTF-8 cannot be edited', async () => {
  await put('euckr.txt', Buffer.from([0xb0, 0xa1, 0x0a]))
  const file = await read('euckr.txt')
  expect(file).toMatchObject({ locked: 'encoding' })
  expect(file.version).toBeUndefined()
  expect((await orcaGit.status(conn, wt)).changes.length).toBeGreaterThan(0)
})

test('creates, renames and deletes. Does not overwrite an existing file', async () => {
  const gone = async (path: string) => {
    await expect(read(path)).rejects.toMatchObject({ name: 'OrcaRpcError' })
  }
  await orcaFiles.create(conn, wt, 'new dir/새 파일.txt')
  expect(await read('new dir/새 파일.txt')).toMatchObject({ content: '' })
  await put('keep.txt', 'keep\n')
  expect(await orcaFiles.create(conn, wt, 'keep.txt')).toEqual({ state: 'exists' })
  expect(await orcaFiles.rename(conn, wt, { from: 'new dir/새 파일.txt', to: 'keep.txt' })).toEqual({ state: 'exists' })
  await expect(orcaFiles.remove(conn, wt, { path: 'new dir', folder: false })).rejects.toMatchObject({
    name: 'OrcaRpcError',
  })
  expect((await read('keep.txt')).content).toBe('keep\n')
  await orcaFiles.rename(conn, wt, { from: 'new dir', to: 'moved' })
  await gone('new dir/새 파일.txt')
  expect(await read('moved/새 파일.txt')).toMatchObject({ content: '' })
  await orcaFiles.remove(conn, wt, { path: 'moved', folder: true })
  await gone('moved/새 파일.txt')
})

test('searches by name and by content', async () => {
  await put('find/Needle One.ts', 'const needle = 1\nconst Needles = 2\n')
  await put('find/두번째.md', `${'x'.repeat(3000)} needle ${'y'.repeat(3000)}\n`)
  const named = await orcaFiles.find(conn, wt, 'needle one')
  expect(named.files[0]).toEqual({ path: 'find/Needle One.ts', binary: false })
  expect(await orcaFiles.find(conn, wt, '')).toMatchObject({ files: [] })
  const search = (query: string, o: object = {}) =>
    orcaFiles.search(conn, wt, { query, caseSensitive: false, wholeWord: false, regex: false, ...o })
  const lines = async (query: string, o?: object) =>
    (await search(query, o)).files.flatMap((f) => f.matches.map((m) => `${f.path}:${m.line}:${m.match}`)).toSorted()
  expect(await lines('needle')).toEqual([
    'find/Needle One.ts:1:needle',
    'find/Needle One.ts:2:Needle',
    'find/두번째.md:1:needle',
  ])
  expect(await lines('Needle', { caseSensitive: true })).toEqual(['find/Needle One.ts:2:Needle'])
  expect(await lines('needle', { wholeWord: true })).toEqual(['find/Needle One.ts:1:needle', 'find/두번째.md:1:needle'])
  expect(await lines('needles? = \\d', { regex: true })).toHaveLength(2)
  const long = (await search('needle')).files.find((f) => f.path === 'find/두번째.md')!.matches[0]!
  expect(long.before.length).toBeLessThan(100)
  expect(await search('(', { regex: true })).toMatchObject({ files: [], badPattern: true })
  // Cancelling ends it right away.
  const stop = new AbortController()
  stop.abort()
  await expect(orcaFiles.find(conn, wt, 'needle', stop.signal)).rejects.toThrow()
})

test('reads a range of a file as raw bytes', { timeout: 60_000 }, async () => {
  const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251))
  await put('한글 폴더/shot #1.png', bytes)
  const chunk = (path: string, offset: number, length: number) => orcaFiles.chunk(conn, wt, { path, offset, length })
  const head = await chunk('한글 폴더/shot #1.png', 0, 262_144)
  expect(head?.size).toBe(300_000)
  const tail = await chunk('한글 폴더/shot #1.png', 262_144, 262_144)
  expect(Buffer.concat([head!.bytes, tail!.bytes]).equals(bytes)).toBe(true)
  // A range past the end gives empty bytes and the size.
  expect(await chunk('한글 폴더/shot #1.png', 900_000, 10)).toEqual({ bytes: Buffer.alloc(0), size: 300_000 })
  expect(await chunk('none.png', 0, 10)).toBeUndefined()
  expect(await chunk('한글 폴더', 0, 10)).toBeUndefined()
  await expect(chunk('한글 폴더/shot #1.png', 0, FILE_CHUNK_BYTES + 1)).rejects.toThrow()
})

test("reads only the previewed document's folder and allowed folders", async () => {
  await put('docs/a.html', '<img src="../art/i.txt">')
  await put('docs/b.css', 'body{}')
  await put('art/i.txt', '0123456789')
  const chunk = (path: string, roots: string[] = [], offset = 0, length = 1024) =>
    orcaFiles.docChunk(conn, wt, { path, entry: 'docs/a.html', roots, offset, length })
  expect(await chunk('docs/b.css')).toMatchObject({ size: 6, bytes: Buffer.from('body{}') })
  expect(await chunk('art/i.txt')).toBe('denied')
  expect(await chunk('art/i.txt', ['art'], 2, 3)).toMatchObject({ size: 10, bytes: Buffer.from('234') })
  expect(await chunk('docs/none.css')).toBe('missing')
})
