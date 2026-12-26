import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, onTestFinished, test } from 'vitest'
import { KnowledgeFolder } from '../src/knowledge/folder.js'
import { KnowledgeIntake } from '../src/knowledge/intake.js'
import { sections } from '../src/knowledge/marks.js'
import { ReadStopped, SourceReader } from '../src/knowledge/reader-process.js'
import { csvText, parseCsv } from '../src/knowledge/reader/csv.js'
import { readHtml } from '../src/knowledge/reader/html.js'
import { pdfText } from '../src/knowledge/reader/pdf.js'
import { read } from '../src/knowledge/reader/read.js'
import type { ReadJob } from '../src/knowledge/reader/types.js'
import { nodeReader } from './node-reader.js'

const pdf = (name: string) => readFileSync(new URL(`knowledge-pdf/${name}.pdf`, import.meta.url))
const utf8 = (text: string) => new TextEncoder().encode(text)
const text = async (job: ReadJob) => {
  const result = await read(job)
  if (!result.ok) throw new Error(result.reason)
  return result.text
}
const main = fileURLToPath(new URL('../src/knowledge/reader/main.ts', import.meta.url))

function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-reader-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** A short script to run in a child process. */
function script(code: string) {
  const file = join(temp(), 'reader.mjs')
  writeFileSync(file, code)
  return file
}

describe('PDF', () => {
  test('reads Korean without embedded fonts along with page marks, and joins lines broken in the middle of a word', async () => {
    const found = await text({ kind: 'pdf', bytes: pdf('korean') })
    const pages = sections(found, 'page').map((s) => [s.n, found.slice(s.start, s.end).trim()])
    expect(pages).toEqual([
      [1, '글꼴을 넣지 않은 문서다. 배포 절차와 환불 절차를 적는다.'],
      [
        2,
        '둘째 쪽에는 결재 문서와 회의에서 정한 내용을 적는다. 승인한 사람과 날짜 \n그리고 바꾼 까닭을 함께 남겨야 한다.',
      ],
    ])
  })

  test('with two columns, reads the whole left column before the right one; a table row is one line', async () => {
    const columns = await text({ kind: 'pdf', bytes: pdf('columns') })
    expect(columns.indexOf('[왼쪽10]')).toBeLessThan(columns.indexOf('[오른쪽01]'))
    expect(await text({ kind: 'pdf', bytes: pdf('table') })).toContain('카드 환불 정산팀 3영업일')
  })

  test('tells apart image-only, encrypted and truncated files by reason', async () => {
    const whole = pdf('korean')
    expect(await read({ kind: 'pdf', bytes: pdf('scan') })).toEqual({ ok: false, reason: 'no_text' })
    expect(await read({ kind: 'pdf', bytes: pdf('locked') })).toEqual({ ok: false, reason: 'locked' })
    expect(await read({ kind: 'pdf', bytes: whole.subarray(0, whole.length >> 1) })).toEqual({
      ok: false,
      reason: 'broken',
    })
  })

  test('cleans up hyphens and control characters, and does not take a page mark written in the source as a mark', () => {
    const found = pdfText(['presenta\uFFFEtion\u0001of\r\n<!-- 쪽 99 -->\n끝'])
    expect(found).toBe('<!-- 쪽 1 -->\npresentation of\n< !-- 쪽 99 -->\n끝')
    expect(sections(found, 'page').map((s) => s.n)).toEqual([1])
  })

  test('does not join lines in a document without any trailing spaces, nor short lines', () => {
    expect(pdfText(['환불은 승인한 날부터 삼 영업일\n안에 끝난다'])).toContain('영업일\n안에')
    const titled = pdfText(['환불 안내\n환불은 승인한 날부터 영업일로 삼 \n일 안에 끝나고 결과를 문자로 알\n린다'])
    expect(titled).toContain('환불 안내\n환불은')
    expect(titled).toContain('문자로 알린다')
  })
})

describe('text and CSV', () => {
  test('reads EUC-KR text and text with a byte order mark', async () => {
    // '환불 절차' in EUC-KR
    const euckr = new Uint8Array([0xc8, 0xaf, 0xba, 0xd2, 0x20, 0xc0, 0xfd, 0xc2, 0xf7])
    expect(await text({ kind: 'text', bytes: euckr })).toBe('환불 절차')
    expect(await text({ kind: 'text', bytes: utf8('\uFEFF가\r\n나') })).toBe('가\n나')
    expect(await read({ kind: 'text', bytes: new Uint8Array([1, 0, 2]) })).toEqual({ ok: false, reason: 'broken' })
    expect(await read({ kind: 'text', bytes: utf8(' \n') })).toEqual({ ok: false, reason: 'no_text' })
  })

  test('keeps commas, line breaks and quotes inside quotes', () => {
    expect(parseCsv('a,"b,""c""\nd",e\n1,,\n')).toEqual([
      ['a', 'b,"c"\nd', 'e'],
      ['1', '', ''],
    ])
    expect(parseCsv('a,"not closed\nb')).toEqual([['a', 'not closed\nb']])
    expect(parseCsv('')).toEqual([])
  })

  test('spreads each row into headers and values, and row numbers match the table even with empty rows', () => {
    const found = csvText('항목,기한,\n카드 환불,"3\n영업일",부분\n,,\n계좌 환불,5영업일,\n')
    expect(sections(found, 'row').map((s) => [s.n, found.slice(s.start, s.end).trim()])).toEqual([
      [2, '항목: 카드 환불\n기한: 3 영업일\nColumn 3: 부분'],
      [4, '항목: 계좌 환불\n기한: 5영업일'],
    ])
  })
})

describe('web text', () => {
  const html = (body: string) => `<!doctype html><html><head><title>환불 안내</title></head><body>${body}</body></html>`
  const long = '환불은 승인한 날부터 영업일로 사흘 안에 끝난다. '.repeat(12)
  const web = (bytes: Uint8Array, charset?: string) =>
    read({ kind: 'web', bytes, url: 'https://example.test/docs/refund', ...(charset ? { charset } : {}) })

  test('keeps the body, tables and code, and removes screen parts and scripts', async () => {
    const body = `<nav><a href="/">첫 화면</a></nav><article><h2>절차</h2><p>${long}</p>
      <table><tr><th>항목</th><th>기한</th></tr><tr><td>카드|계좌</td><td>3일</td></tr></table>
      <pre>a = 1\n  b = 2</pre><template><p>부품</p></template><script>alert(1)</script><style>p{}</style></article>`
    const found = await web(utf8(html(body)))
    expect(found).toMatchObject({ ok: true, title: '환불 안내' })
    const t = found.ok ? found.text : ''
    expect(t).toContain('## 절차')
    expect(t).toContain('| 항목 | 기한 |\n| --- | --- |\n| 카드\\|계좌 | 3일 |')
    expect(t).toContain('```\na = 1\n  b = 2\n```')
    expect(t).not.toMatch(/부품|alert|p\{\}/)
  })

  test('a backslash does not break the end of a table cell or a link', () => {
    const body = '<p>환불은 결제 승인 번호를 확인한 뒤 시작한다. 카드 환불은 사흘 걸린다.</p>'.repeat(10)
    const { text } = readHtml(
      String.raw`<html><body><article>${body}
      <table><tr><th>식</th><th>뜻</th></tr><tr><td>a\|b</td><td>C:\</td></tr></table>
      <p><img src="/a.png" alt="경로\"> <a href="/find?q=a\">찾기</a></p></article></body></html>`,
      'https://example.com/',
    )
    expect(text).toContain(String.raw`| a\\\|b | C:\\ |`)
    expect(text).toContain('[Image: 경로](<https://example.com/a.png>)')
    expect(text).toContain('[찾기](<https://example.com/find?q=a%5C>)')
  })

  test('resolves relative addresses, leaves pictures only as links and drops script addresses', async () => {
    const body = `<article><p>${long}<a href="../api">API</a> <a href="javascript:alert(1)">누름</a></p>
      <p>${long}<img src="/a.png" alt="흐름"></p></article>`
    const found = await web(utf8(html(body)))
    const t = found.ok ? found.text : ''
    expect(t).toContain('[API](<https://example.test/api>)')
    expect(t).toContain('[Image: 흐름](<https://example.test/a.png>)')
    expect(t).toContain('누름')
    expect(t).not.toMatch(/!\[|javascript:/)
  })

  test('uses the charset of the header, then the charset of meta', async () => {
    const body = (meta: string) =>
      Buffer.concat([
        Buffer.from(`<html><head>${meta}</head><body><p>`),
        Buffer.from([0xc8, 0xaf, 0xba, 0xd2]),
        Buffer.from('</p></body></html>'),
      ])
    expect(await web(body('<meta charset="euc-kr">'))).toMatchObject({ text: '환불' })
    expect(await web(body('<meta charset="utf-8">'), 'euc-kr')).toMatchObject({ text: '환불' })
  })

  test('reads text written with html and body tags left out, and gives a reason when there is no body', async () => {
    expect(await web(utf8(`<!doctype html><title>짧은 글</title><p>${long}`))).toMatchObject({
      ok: true,
      title: '짧은 글',
    })
    expect(await web(utf8(html('<div id="root"></div><script>draw()</script>')))).toEqual({
      ok: false,
      reason: 'no_text',
    })
    expect(await web(utf8(''))).toEqual({ ok: false, reason: 'no_text' })
  })
})

describe('reading process', () => {
  const real = () => new SourceReader({ file: main, spawn: nodeReader })

  test('reads in a child process and gets the result', async () => {
    const reader = real()
    const [a, b] = await Promise.all([
      reader.read({ kind: 'pdf', bytes: pdf('korean') }),
      reader.read({ kind: 'text', bytes: utf8('글') }),
    ])
    expect(a).toMatchObject({ ok: true, text: expect.stringContaining('배포 절차') })
    expect(b).toEqual({ ok: true, text: '글' })
  })

  test('when time runs out, ends only that process and reads the next source', async () => {
    const file = script(`process.on('message', (job) => {
      if (job.kind === 'pdf') for (;;);
      process.send({ ok: true, text: String(process.pid) }, () => process.exit())
    })`)
    const reader = new SourceReader({ file, ms: 3000, spawn: nodeReader })
    const stuck = reader.read({ kind: 'pdf', bytes: utf8('') })
    const next = reader.read({ kind: 'text', bytes: utf8('') })
    expect(await stuck).toEqual({ ok: false, reason: 'timeout' })
    expect(await next).toMatchObject({ ok: true })
  })

  test("when it dies while reading, that source counts as unreadable, and the app's environment variables are not passed on", async () => {
    const dead = new SourceReader({ file: script(`process.on('message', () => process.abort())`), spawn: nodeReader })
    expect(await dead.read({ kind: 'text', bytes: utf8('') })).toEqual({ ok: false, reason: 'broken' })
    process.env.PITTER_TEST_SECRET = 'secret'
    onTestFinished(() => void delete process.env.PITTER_TEST_SECRET)
    const env = new SourceReader({
      file: script(
        `process.on('message', () => process.send({ ok: true, text: JSON.stringify(process.env) }, () => process.exit()))`,
      ),
      spawn: nodeReader,
    })
    const seen = await env.read({ kind: 'text', bytes: utf8('') })
    expect(seen).toMatchObject({ ok: true })
    expect(seen).not.toMatchObject({ text: expect.stringContaining('PITTER_TEST_SECRET') })
  })

  test('does not blame the source when the reader file is missing, and stops reading when closed', async () => {
    await expect(
      new SourceReader({ file: undefined, spawn: nodeReader }).read({ kind: 'text', bytes: utf8('') }),
    ).rejects.toMatchObject({
      code: 'knowledge_unavailable',
    })
    const reader = new SourceReader({ file: script('setInterval(() => {}, 1000)'), spawn: nodeReader })
    const run = reader.read({ kind: 'text', bytes: utf8('') })
    setTimeout(() => reader.close(), 200)
    await expect(run).rejects.toBeInstanceOf(ReadStopped)
  })
})

describe('adding sources', () => {
  async function opened(root = join(temp(), '지식'), file: string = main) {
    const folder = new KnowledgeFolder(root)
    await folder.load()
    const reader = new SourceReader({ file, spawn: nodeReader })
    const read: string[] = []
    const intake = new KnowledgeIntake({
      folder,
      reader,
      onRead: ({ source }) => read.push(`${source.title}:${source.reason ?? source.status}`),
      log: () => {},
    })
    return { folder, intake, read, root }
  }

  test('adding returns while reading, and leaves the text or a reason when done', async () => {
    const { folder, intake, read } = await opened()
    const topic = await folder.createTopic({ name: '환불', kind: 'study' })
    const add = (title: string) =>
      intake.add({ topicId: topic.id, kind: 'pdf', title, original: { bytes: pdf(title), ext: 'pdf' } })
    const { source } = await add('korean')
    expect(source.status).toBe('reading')
    await add('scan')
    await intake.idle()
    expect(read.sort()).toEqual(['korean:ready', 'scan:no_text'])
    expect(await folder.text(source.id)).toContain('배포 절차')
  })

  test('a source left half read when the app quit is read again next time', async () => {
    const first = await opened(undefined, script('setInterval(() => {}, 1000)'))
    const topic = await first.folder.createTopic({ name: '환불', kind: 'study' })
    const { source } = await first.intake.add({
      topicId: topic.id,
      kind: 'csv',
      title: '표',
      original: { bytes: utf8('항목,기한\n카드,3일'), ext: 'csv' },
    })
    first.intake.close()
    await first.intake.idle()
    expect(first.folder.source(source.id).status).toBe('reading')

    const again = await opened(first.root)
    again.intake.resume()
    await again.intake.idle()
    expect(await again.folder.text(source.id)).toContain('기한: 3일')
  })
})
