import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'
import { KnowledgeFolder } from '../src/knowledge/folder.js'
import { KnowledgeIntake } from '../src/knowledge/intake.js'
import { SourceReader } from '../src/knowledge/reader-process.js'
import { nodeReader } from './node-reader.js'
import { fetchPage, isPublic, PAGE_MAX, type FetchOptions } from '../src/knowledge/web-fetch.js'

// ::1 plays the 'public server'. Only in the tests does ::1 count as a public address.
let hits = 0
let inner: http.Server
let open: http.Server
let P = 0
let Q = 0
const long = '환불은 승인한 날부터 영업일로 사흘 안에 끝난다. '.repeat(12)

const answers = new Map<string, (res: http.ServerResponse) => void>(
  Object.entries({
    '/ok': (res) => res.end('OK'),
    '/big': (res) => res.end(Buffer.alloc(PAGE_MAX + 1, 'a')),
    '/bomb': (res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(PAGE_MAX + 1))),
    '/br': (res) => res.writeHead(200, { 'content-encoding': 'br' }).end(brotliCompressSync('compressed text')),
    '/bad-gzip': (res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end('not compressed'),
    '/slow': () => {},
    '/drip': (res) => void res.write('a'),
    '/gone': (res) => res.writeHead(404).end('gone'),
    '/image': (res) => res.writeHead(200, { 'content-type': 'image/png' }).end('x'),
    '/euckr': (res) =>
      res
        .writeHead(200, { 'content-type': 'text/html; charset=euc-kr' })
        .end(
          Buffer.concat([Buffer.from('<html><body><p>'), Buffer.from([0xc8, 0xaf, 0xba, 0xd2]), Buffer.from('</p>')]),
        ),
    '/article': (res) =>
      res
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          `<html><head><title>환불 안내</title></head><body><article><p>${long}</p><a href="next">Next</a></article>`,
        ),
  }),
)

const listen = (server: http.Server, host: string) =>
  new Promise<number>((done) => server.listen(0, host, () => done((server.address() as AddressInfo).port)))

beforeAll(async () => {
  inner = http.createServer((_, res) => {
    hits++
    res.end('SECRET')
  })
  P = await listen(inner, '127.0.0.1')
  const to: Record<string, string> = {
    '/go-ok': '/ok',
    '/go-local': `http://127.0.0.1:${P}/`,
    '/go-name': `http://inner.test:${P}/`,
    '/go-file': 'file:///etc/hosts',
    '/go-meta': 'http://169.254.169.254/latest/',
    '/loop': '/loop',
  }
  open = http.createServer((req, res) => {
    const next = to[req.url!]
    if (next) return res.writeHead(302, { location: next }).end()
    res.setHeader('content-type', 'text/plain')
    const answer = answers.get(req.url!)
    if (typeof answer !== 'function') return res.writeHead(404).end()
    return answer(res)
  })
  Q = await listen(open, '::1')
})
afterAll(() => {
  for (const server of [inner, open]) {
    server.closeAllConnections()
    server.close()
  }
})

const outside = { address: '::1', family: 6 }
const inside = { address: '127.0.0.1', family: 4 }
let lookups = 0
const names: Record<string, () => { address: string; family: number }[]> = {
  'pub.test': () => [outside],
  'inner.test': () => [inside],
  'mixed.test': () => [outside, inside],
  // Resolves to a public address first and to an internal one after that.
  'rebind.test': () => (lookups++ === 0 ? [outside] : [inside]),
}
const open6: FetchOptions = {
  resolve: async (host) => names[host]!(),
  allow: (a) => a === '::1' || isPublic(a),
  anyPort: true,
  ms: 1500,
}
const got = (url: string, options: FetchOptions = open6) =>
  fetchPage(url, options).then(
    (page) => page.bytes.toString(),
    (e: { reason?: string }) => e.reason ?? String(e),
  )
const pub = (path: string) => got(`http://pub.test:${Q}${path}`)

test('accepts a public address and a redirect to a public address', async () => {
  expect(await pub('/ok')).toBe('OK')
  expect(await pub('/go-ok')).toBe('OK')
  expect(await pub('/br')).toBe('compressed text')
})

test.each(['/go-local', '/go-name', '/go-file', '/go-meta'])('blocks a redirect to the inside: %s', async (path) => {
  expect(await pub(path)).toBe('blocked')
  expect(hits).toBe(0)
})

test('blocks names that resolve to the inside and names that mix public and internal addresses', async () => {
  expect(await got(`http://inner.test:${P}/`)).toBe('blocked')
  expect(await got(`http://mixed.test:${P}/`)).toBe('blocked')
  expect(hits).toBe(0)
})

test('connects only to the checked address even when DNS changes to an internal one', async () => {
  expect(await got(`http://rebind.test:${Q}/ok`)).toBe('OK')
  expect(lookups).toBe(1)
  expect(await got(`http://rebind.test:${P}/`)).toBe('blocked')
  expect(hits).toBe(0)
})

test.each([
  'http://localhost:P/',
  'http://2130706433:P/',
  'http://0x7f.1:P/',
  'http://0177.0.0.1:P/',
  'http://[::ffff:127.0.0.1]:P/',
  'http://[::]:P/',
  'http://[::1]:P/',
  'http://0:P/',
  'http://100.100.100.100/',
  'http://[fd00::1]/',
  'http://[fe80::1]/',
  'http://[64:ff9b::7f00:1]/',
  'http://user:pw@example.com/',
  'file:///etc/hosts',
])('blocks notations that point to the inside: %s', async (url) => {
  expect(await got(url.replace('P', String(P)), { anyPort: true, ms: 1500 })).toBe('blocked')
  expect(hits).toBe(0)
})

test('blocks ports other than 80 and 443', async () => {
  expect(await got('http://example.com:8080/', { ms: 1500 })).toBe('blocked')
  expect(hits).toBe(0)
})

test('draws the boundary of public addresses correctly', () => {
  for (const a of ['8.8.8.8', '100.63.255.255', '100.128.0.1', '172.32.0.1', '2606:4700::1111', '2001:4860::8888'])
    expect(isPublic(a), a).toBe(true)
  for (const a of [
    '100.64.0.1',
    '172.31.0.1',
    '192.168.0.1',
    '198.18.0.1',
    '255.255.255.255',
    '2001:db8::1',
    '2002::1',
  ])
    expect(isPublic(a), a).toBe(false)
})

test('cuts off endless redirects, large responses, responses that grow when decompressed and servers that do not answer', async () => {
  expect(await pub('/loop')).toBe('network')
  expect(await pub('/big')).toBe('too_big')
  expect(await pub('/bomb')).toBe('too_big')
  expect(await pub('/bad-gzip')).toBe('network')
  expect(await Promise.all([pub('/slow'), pub('/drip')])).toEqual(['timeout', 'timeout'])
  expect(await pub('/gone')).toBe('network')
  expect(await pub('/image')).toBe('broken')
})

test('adds the received text as a source and leaves a reason for a blocked address', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pitter-web-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const folder = new KnowledgeFolder(root)
  const topic = await folder.createTopic({ name: 'Web', kind: 'dev' })
  const file = fileURLToPath(new URL('../src/knowledge/reader/main.ts', import.meta.url))
  const intake = new KnowledgeIntake({
    folder,
    reader: new SourceReader({ file, spawn: nodeReader }),
    onRead: () => {},
    log: () => {},
    fetch: (url, o) => fetchPage(url, { ...open6, ...o }),
  })
  const add = async (path: string) => {
    const url = `http://pub.test:${Q}${path}`
    const { source } = await intake.add({ topicId: topic.id, kind: 'web', title: url, url })
    await intake.idle()
    return source.id
  }
  const article = await add('/article')
  expect(folder.source(article)).toMatchObject({ status: 'ready', title: '환불 안내', original: 'original.html' })
  expect(await folder.text(article)).toContain(`[Next](<http://pub.test:${Q}/next>)`)
  // Adding the same text again does not increase the count.
  await add('/article')
  expect(folder.sources()).toHaveLength(1)
  expect(await folder.text(await add('/euckr'))).toBe('환불')
  expect(folder.source(await add('/ok'))).toMatchObject({ title: 'ok', original: 'original.txt' })
  for (const path of ['/go-local', '/go-name', '/go-file', '/go-meta'])
    expect(folder.source(await add(path))).toMatchObject({ status: 'unreadable', reason: 'blocked' })
  expect(hits).toBe(0)
})
