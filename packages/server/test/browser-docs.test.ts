import type { DocChunk, DocRefusal } from '@pitter/orca-client'
import { expect, test } from 'vitest'
import { BrowserDocs, docType, readDocUrl, type DocRead } from '../src/browser/browser-docs.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const DOC = { hostId: 'h1', worktreeId: 'w1', path: '문서/a b.html' }
const LIMIT = 384 * 1024
const signal = new AbortController().signal

/** A device that has files. Gives only what is in the document's folder and the allowed folders. */
function device(files: Record<string, Buffer | DocRefusal>) {
  const reads: Parameters<DocRead>[1][] = []
  const read: DocRead = async (_doc, a): Promise<DocChunk | DocRefusal> => {
    reads.push(a)
    const folder = a.entry.split('/').slice(0, -1).join('/')
    if (![folder, ...a.roots].some((r) => a.path.startsWith(`${r}/`))) return 'denied'
    const file = files[a.path] ?? 'missing'
    if (typeof file === 'string') return file
    return { bytes: file.subarray(a.offset, a.offset + a.length), size: file.length, version: String(file[0]) }
  }
  return { reads, read }
}
const beside = (url: string, path: string) => new URL(path, url).href

test('gives the document and the files next to it, with rules that keep it from sending anything out', async () => {
  const { read } = device({ '문서/a b.html': Buffer.from('<h1>가</h1>'), '문서/s.css': Buffer.from('p{}') })
  const docs = new BrowserDocs(read)
  const url = docs.open(DOC, () => {})
  expect(url).toMatch(/^pitter-preview:\/\/[0-9a-f]{32}\/%EB%AC%B8%EC%84%9C\/a%20b\.html$/)
  expect(readDocUrl(url)?.path).toBe(DOC.path)
  const r = await docs.respond({ url, signal })
  expect([r.status, await r.text()]).toEqual([200, '<h1>가</h1>'])
  expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8')
  const policy = r.headers.get('content-security-policy')
  expect(policy).toContain("connect-src 'self'")
  expect(policy).toContain("form-action 'none'")
  const css = await docs.respond({ url: beside(url, 's.css'), signal })
  expect([css.headers.get('content-type'), await css.text()]).toEqual(['text/css; charset=utf-8', 'p{}'])
})

test('does not ask the device for an unknown name, a closed document or a path outside the worktree', async () => {
  const { read, reads } = device({ '문서/a b.html': Buffer.from('x') })
  const docs = new BrowserDocs(read)
  const url = docs.open(DOC, () => {})
  const status = async (u: string) => (await docs.respond({ url: u, signal })).status
  expect(await status(`pitter-preview://${'0'.repeat(32)}/문서/a b.html`)).toBe(404)
  expect(await status(beside(url, '/..%2F..%2Fetc/passwd'))).toBe(404)
  expect(await status(beside(url, '/%2Fetc/passwd'))).toBe(404)
  docs.close(url)
  expect(await status(url)).toBe(404)
  expect(reads).toEqual([])
})

test('reads a large file in parts and can give just a range', async () => {
  const big = Buffer.alloc(LIMIT * 2 + 10, 7)
  big[LIMIT + 1] = 9
  const { read, reads } = device({ '문서/v.mp4': big })
  const docs = new BrowserDocs(read)
  const url = beside(
    docs.open(DOC, () => {}),
    'v.mp4',
  )
  const all = await docs.respond({ url, signal })
  expect(Buffer.from(await all.arrayBuffer()).equals(big)).toBe(true)
  expect(reads.map((r) => r.offset)).toEqual([0, LIMIT, LIMIT * 2])
  const part = async (range: string) => {
    const r = await docs.respond({ url, range, signal })
    return [r.status, r.headers.get('content-range'), [...new Uint8Array(await r.arrayBuffer())]]
  }
  expect(await part(`bytes=${LIMIT}-${LIMIT + 2}`)).toEqual([
    206,
    `bytes ${LIMIT}-${LIMIT + 2}/${big.length}`,
    [7, 9, 7],
  ])
  expect(await part('bytes=-2')).toEqual([206, `bytes ${big.length - 2}-${big.length - 1}/${big.length}`, [7, 7]])
  expect((await part(`bytes=${big.length}-`))[0]).toBe(416)
})

test('gives an empty file too', async () => {
  const { read } = device({ '문서/a b.html': Buffer.alloc(0) })
  const docs = new BrowserDocs(read)
  const r = await docs.respond({ url: docs.open(DOC, () => {}), signal })
  expect([r.status, await r.text()]).toEqual([200, ''])
})

test('does not join parts when the file changes while being read', async () => {
  const files = { '문서/v.mp4': Buffer.alloc(LIMIT + 5, 1) }
  const { read } = device(files)
  const told: unknown[] = []
  const docs = new BrowserDocs(read)
  const url = beside(
    docs.open(DOC, (p) => told.push(p)),
    'v.mp4',
  )
  const r = await docs.respond({ url, signal })
  files['문서/v.mp4'] = Buffer.alloc(LIMIT + 5, 2)
  // Even with a piece read ahead, the rest is the new version.
  await expect(r.arrayBuffer()).rejects.toThrow()
  expect(told).toEqual([{ why: 'changed', path: '문서/v.mp4' }])
})

test.each([
  ['a.html', 'text/html; charset=utf-8'],
  ['a.PDF', 'application/pdf'],
  ['a.woff2', 'font/woff2'],
])('the type of %s is %s', (path, type) => expect(docType(path)).toBe(type))

function service(files: Record<string, Buffer | DocRefusal>, saved: unknown[] = []) {
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>([['browser.tabs', saved]])
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, v),
  }
  const { read, reads } = device(files)
  const browser = new BrowserService({ store, host: fake.host, pitterPorts: () => [], readDoc: read })
  const page = () => browser.snapshot().pages[0]!
  const get = async (path: string) =>
    (await fake.events.readDoc({ url: beside(page().url, path), range: undefined, signal })).status
  return { fake, browser, settings, reads, page, get }
}

test('allows a file outside the folder only if it was seen on the screen, and reads it again', async () => {
  const t = service({
    '문서/a b.html': Buffer.from('x'),
    'images/a.png': Buffer.from('y'),
    'secret/b': Buffer.from('z'),
  })
  const { id } = t.browser.openDoc(DOC)
  expect(t.fake.calls[0]).toMatch(/^open me-p1 user pitter-preview:.* doc$/)
  t.fake.events.state(id, { loading: false, title: '' })
  expect(t.page()).toMatchObject({ title: 'a b.html', doc: DOC })
  expect(await t.get('../images/a.png')).toBe(403)
  expect(await t.get('../secret/b')).toBe(403)
  // Only the first one is asked about.
  expect(t.page().doc?.problem).toEqual({ why: 'denied', path: 'images/a.png' })
  await t.browser.act(id, { do: 'docAllow', path: 'secret/b' })
  expect(t.fake.calls).not.toContain('reload me-p1')
  await t.browser.act(id, { do: 'docAllow', path: 'images/a.png' })
  expect(t.fake.calls.at(-1)).toBe('reload me-p1')
  expect(t.page().doc).not.toHaveProperty('problem')
  expect(await t.get('../images/a.png')).toBe(200)
  expect(await t.get('../secret/b')).toBe(403)
})

test('a tab is saved and restored as a file, and becomes an ordinary tab when it goes to a web address', () => {
  const t = service({}, [{ url: '', doc: DOC }])
  expect(t.page()).toMatchObject({ sleeping: true, doc: DOC })
  const before = t.page().url
  t.browser.reload('me-p1')
  expect(t.fake.calls.at(-1)).toMatch(/^open me-p1 .* doc$/)
  t.browser.openMine('example.com')
  expect(t.settings.get('browser.tabs')).toEqual([{ url: '', doc: DOC }, 'https://example.com/'])
  t.browser.navigate('me-p1', 'https://example.com/b')
  expect(t.fake.calls.slice(-2)).toEqual(['close me-p1', 'open me-p1 user https://example.com/b'])
  expect(t.page()).not.toHaveProperty('doc')
  expect(before).toMatch(/^pitter-preview:/)
})

test('reopening a closed preview opens it under a new name', () => {
  const t = service({})
  const { id, url } = t.browser.openDoc(DOC)
  t.browser.closePage(id)
  const again = t.browser.reopen()!
  expect(again.doc).toEqual(DOC)
  expect(again.url).not.toBe(url)
})
