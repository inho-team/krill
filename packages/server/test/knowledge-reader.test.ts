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

/** 자식 프로세스에서 돌릴 짧은 스크립트. */
function script(code: string) {
  const file = join(temp(), 'reader.mjs')
  writeFileSync(file, code)
  return file
}

describe('PDF', () => {
  test('글꼴을 넣지 않은 한국어를 쪽 표시와 함께 읽고, 낱말 가운데서 바뀐 줄을 붙인다', async () => {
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

  test('두 단은 왼쪽 단을 다 읽고 오른쪽으로 간다. 표는 한 행이 한 줄이다', async () => {
    const columns = await text({ kind: 'pdf', bytes: pdf('columns') })
    expect(columns.indexOf('[왼쪽10]')).toBeLessThan(columns.indexOf('[오른쪽01]'))
    expect(await text({ kind: 'pdf', bytes: pdf('table') })).toContain('카드 환불 정산팀 3영업일')
  })

  test('그림만 있는 것, 암호, 잘린 것을 이유로 구분한다', async () => {
    const whole = pdf('korean')
    expect(await read({ kind: 'pdf', bytes: pdf('scan') })).toEqual({ ok: false, reason: 'no_text' })
    expect(await read({ kind: 'pdf', bytes: pdf('locked') })).toEqual({ ok: false, reason: 'locked' })
    expect(await read({ kind: 'pdf', bytes: whole.subarray(0, whole.length >> 1) })).toEqual({
      ok: false,
      reason: 'broken',
    })
  })

  test('붙임표와 제어 문자를 다듬고, 자료에 적힌 쪽 표시는 표시로 보지 않는다', () => {
    const found = pdfText(['presenta\uFFFEtion\u0001of\r\n<!-- 쪽 99 -->\n끝'])
    expect(found).toBe('<!-- 쪽 1 -->\npresentation of\n< !-- 쪽 99 -->\n끝')
    expect(sections(found, 'page').map((s) => s.n)).toEqual([1])
  })

  test('줄 끝 빈칸이 하나도 없는 문서와 짧은 줄은 붙이지 않는다', () => {
    expect(pdfText(['환불은 승인한 날부터 삼 영업일\n안에 끝난다'])).toContain('영업일\n안에')
    const titled = pdfText(['환불 안내\n환불은 승인한 날부터 영업일로 삼 \n일 안에 끝나고 결과를 문자로 알\n린다'])
    expect(titled).toContain('환불 안내\n환불은')
    expect(titled).toContain('문자로 알린다')
  })
})

describe('글과 CSV', () => {
  test('EUC-KR과 앞머리 표시가 있는 글을 읽는다', async () => {
    // '환불 절차'의 EUC-KR
    const euckr = new Uint8Array([0xc8, 0xaf, 0xba, 0xd2, 0x20, 0xc0, 0xfd, 0xc2, 0xf7])
    expect(await text({ kind: 'text', bytes: euckr })).toBe('환불 절차')
    expect(await text({ kind: 'text', bytes: utf8('\uFEFF가\r\n나') })).toBe('가\n나')
    expect(await read({ kind: 'text', bytes: new Uint8Array([1, 0, 2]) })).toEqual({ ok: false, reason: 'broken' })
    expect(await read({ kind: 'text', bytes: utf8(' \n') })).toEqual({ ok: false, reason: 'no_text' })
  })

  test('따옴표 안의 쉼표와 줄바꿈, 따옴표를 지킨다', () => {
    expect(parseCsv('a,"b,""c""\nd",e\n1,,\n')).toEqual([
      ['a', 'b,"c"\nd', 'e'],
      ['1', '', ''],
    ])
    expect(parseCsv('a,"닫지 않음\nb')).toEqual([['a', '닫지 않음\nb']])
    expect(parseCsv('')).toEqual([])
  })

  test('행마다 머리글과 값으로 펼치고, 빈 행이 있어도 행 번호가 표와 같다', () => {
    const found = csvText('항목,기한,\n카드 환불,"3\n영업일",부분\n,,\n계좌 환불,5영업일,\n')
    expect(sections(found, 'row').map((s) => [s.n, found.slice(s.start, s.end).trim()])).toEqual([
      [2, '항목: 카드 환불\n기한: 3 영업일\n열 3: 부분'],
      [4, '항목: 계좌 환불\n기한: 5영업일'],
    ])
  })
})

describe('웹 글', () => {
  const html = (body: string) => `<!doctype html><html><head><title>환불 안내</title></head><body>${body}</body></html>`
  const long = '환불은 승인한 날부터 영업일로 사흘 안에 끝난다. '.repeat(12)
  const web = (bytes: Uint8Array, charset?: string) =>
    read({ kind: 'web', bytes, url: 'https://example.test/docs/refund', ...(charset ? { charset } : {}) })

  test('본문과 표, 코드를 남기고 화면 부품과 스크립트를 뺀다', async () => {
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

  test('역슬래시가 표의 칸이나 링크의 끝을 깨지 않는다', () => {
    const body = '<p>환불은 결제 승인 번호를 확인한 뒤 시작한다. 카드 환불은 사흘 걸린다.</p>'.repeat(10)
    const { text } = readHtml(
      String.raw`<html><body><article>${body}
      <table><tr><th>식</th><th>뜻</th></tr><tr><td>a\|b</td><td>C:\</td></tr></table>
      <p><img src="/a.png" alt="경로\"> <a href="/find?q=a\">찾기</a></p></article></body></html>`,
      'https://example.com/',
    )
    expect(text).toContain(String.raw`| a\\\|b | C:\\ |`)
    expect(text).toContain('[그림: 경로](<https://example.com/a.png>)')
    expect(text).toContain('[찾기](<https://example.com/find?q=a%5C>)')
  })

  test('상대 주소를 풀고, 그림은 링크로만 남기고, 스크립트 주소는 버린다', async () => {
    const body = `<article><p>${long}<a href="../api">API</a> <a href="javascript:alert(1)">누름</a></p>
      <p>${long}<img src="/a.png" alt="흐름"></p></article>`
    const found = await web(utf8(html(body)))
    const t = found.ok ? found.text : ''
    expect(t).toContain('[API](<https://example.test/api>)')
    expect(t).toContain('[그림: 흐름](<https://example.test/a.png>)')
    expect(t).toContain('누름')
    expect(t).not.toMatch(/!\[|javascript:/)
  })

  test('머리글의 문자 집합, 다음으로 meta의 문자 집합을 쓴다', async () => {
    const body = (meta: string) =>
      Buffer.concat([
        Buffer.from(`<html><head>${meta}</head><body><p>`),
        Buffer.from([0xc8, 0xaf, 0xba, 0xd2]),
        Buffer.from('</p></body></html>'),
      ])
    expect(await web(body('<meta charset="euc-kr">'))).toMatchObject({ text: '환불' })
    expect(await web(body('<meta charset="utf-8">'), 'euc-kr')).toMatchObject({ text: '환불' })
  })

  test('html과 body 태그를 줄여 쓴 글을 읽고, 본문이 없으면 이유를 낸다', async () => {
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

describe('읽기 프로세스', () => {
  const real = () => new SourceReader({ file: main, spawn: nodeReader })

  test('자식 프로세스에서 읽고 결과를 받는다', async () => {
    const reader = real()
    const [a, b] = await Promise.all([
      reader.read({ kind: 'pdf', bytes: pdf('korean') }),
      reader.read({ kind: 'text', bytes: utf8('글') }),
    ])
    expect(a).toMatchObject({ ok: true, text: expect.stringContaining('배포 절차') })
    expect(b).toEqual({ ok: true, text: '글' })
  })

  test('시간이 지나면 그 프로세스만 끝내고 다음 자료를 읽는다', async () => {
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

  test('읽다가 죽으면 그 자료를 읽지 못한 것으로 하고, 앱의 환경 변수를 넘기지 않는다', async () => {
    const dead = new SourceReader({ file: script(`process.on('message', () => process.abort())`), spawn: nodeReader })
    expect(await dead.read({ kind: 'text', bytes: utf8('') })).toEqual({ ok: false, reason: 'broken' })
    process.env.PITTER_TEST_SECRET = '비밀'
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

  test('읽기 파일이 없으면 자료 탓으로 돌리지 않고, 끄면 읽던 것을 그만둔다', async () => {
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

describe('자료 넣기', () => {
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

  test('넣으면 읽는 중으로 돌아오고, 끝나면 글이나 이유가 남는다', async () => {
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

  test('앱이 꺼져 읽다 만 자료를 다음에 이어서 읽는다', async () => {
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
