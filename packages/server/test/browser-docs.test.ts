import type { DocChunk, DocRefusal } from '@pitter/orca-client'
import { expect, test } from 'vitest'
import { BrowserDocs, docType, readDocUrl, type DocRead } from '../src/browser/browser-docs.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const DOC = { hostId: 'h1', worktreeId: 'w1', path: '문서/a b.html' }
const LIMIT = 384 * 1024
const signal = new AbortController().signal

/** 파일을 가진 기기. 문서의 폴더와 허락한 폴더 안만 준다. */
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

test('문서와 옆의 파일을 주고, 밖으로 보내지 못하게 하는 규칙을 붙인다', async () => {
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

test('모르는 이름, 닫은 문서, 워크트리 밖을 가리키는 경로는 기기에 묻지 않는다', async () => {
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

test('큰 파일은 나눠 읽고 구간만 줄 수 있다', async () => {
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

test('빈 파일도 준다', async () => {
  const { read } = device({ '문서/a b.html': Buffer.alloc(0) })
  const docs = new BrowserDocs(read)
  const r = await docs.respond({ url: docs.open(DOC, () => {}), signal })
  expect([r.status, await r.text()]).toEqual([200, ''])
})

test('읽는 사이 파일이 바뀌면 이어 붙이지 않는다', async () => {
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
  // 미리 읽은 조각이 있어도 뒤는 새 판이다.
  await expect(r.arrayBuffer()).rejects.toThrow()
  expect(told).toEqual([{ why: 'changed', path: '문서/v.mp4' }])
})

test.each([
  ['a.html', 'text/html; charset=utf-8'],
  ['a.PDF', 'application/pdf'],
  ['a.woff2', 'font/woff2'],
])('%s의 종류는 %s', (path, type) => expect(docType(path)).toBe(type))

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

test('폴더 밖의 파일은 화면에서 본 것만 허락하고 다시 읽는다', async () => {
  const t = service({ '문서/a b.html': Buffer.from('x'), '그림/a.png': Buffer.from('y'), '비밀/b': Buffer.from('z') })
  const { id } = t.browser.openDoc(DOC)
  expect(t.fake.calls[0]).toMatch(/^open me-p1 user pitter-preview:.* doc$/)
  t.fake.events.state(id, { loading: false, title: '' })
  expect(t.page()).toMatchObject({ title: 'a b.html', doc: DOC })
  expect(await t.get('../그림/a.png')).toBe(403)
  expect(await t.get('../비밀/b')).toBe(403)
  // 먼저 것만 묻는다.
  expect(t.page().doc?.problem).toEqual({ why: 'denied', path: '그림/a.png' })
  await t.browser.act(id, { do: 'docAllow', path: '비밀/b' })
  expect(t.fake.calls).not.toContain('reload me-p1')
  await t.browser.act(id, { do: 'docAllow', path: '그림/a.png' })
  expect(t.fake.calls.at(-1)).toBe('reload me-p1')
  expect(t.page().doc).not.toHaveProperty('problem')
  expect(await t.get('../그림/a.png')).toBe(200)
  expect(await t.get('../비밀/b')).toBe(403)
})

test('탭은 파일로 적어 두고 되살리며, 웹 주소로 가면 보통 탭이 된다', () => {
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

test('닫은 미리보기를 다시 열면 새 이름으로 연다', () => {
  const t = service({})
  const { id, url } = t.browser.openDoc(DOC)
  t.browser.closePage(id)
  const again = t.browser.reopen()!
  expect(again.doc).toEqual(DOC)
  expect(again.url).not.toBe(url)
})
