import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, onTestFinished, test } from 'vitest'
import { chunksOf } from '../src/knowledge/chunks.js'
import { KnowledgeFolder } from '../src/knowledge/folder.js'
import { KnowledgeIndex } from '../src/knowledge/index-client.js'
import { IndexDb } from '../src/knowledge/index-db.js'
import { csvText } from '../src/knowledge/reader/csv.js'
import { pdfText } from '../src/knowledge/reader/pdf.js'
import { askWords, indexWords } from '../src/knowledge/words.js'

const worker = fileURLToPath(new URL('../src/knowledge/index-worker.ts', import.meta.url))

function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-index-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

describe('words and excerpts', () => {
  test('splits into two-letter pieces, separates particles attached to English and joins lines broken inside a word', () => {
    expect(indexWords('API는 환불을')).toBe('api 는 환불 불을')
    expect(indexWords('정\n책연구')).toBe('정책 책연 연구')
    expect(indexWords('환불'.normalize('NFD'))).toBe('환불')
    expect(askWords('API는 뭐야')).toEqual(['api', '뭐야'])
  })

  test('excerpts split at paragraphs, do not cross pages, and their places match the original', () => {
    const paragraph = `${'환불은 사흘 걸린다. '.repeat(50).trim()}`
    const text = pdfText([`${paragraph}\n\n${paragraph}\n\n${paragraph}`, '둘째 쪽'])
    const chunks = chunksOf(text, 'page')
    expect(chunks.map((c) => c.page)).toEqual([1, 1, 1, 2])
    expect(chunks.map((c) => text.slice(c.start, c.end))).toEqual([paragraph, paragraph, paragraph, '둘째 쪽'])
    const long = chunksOf(`${'가'.repeat(799)}😀${'나'.repeat(900)}`, undefined)
    expect(long.every((c) => c.end - c.start <= 800)).toBe(true)
    expect(long[0]!.end).toBe(799)
  })

  test('CSV does not split rows and groups consecutive ones', () => {
    const text = csvText(
      `이름,설명\n${Array.from({ length: 30 }, (_, i) => `행${i + 2},${'글'.repeat(100)}`).join('\n')}`,
    )
    const chunks = chunksOf(text, 'row')
    expect(chunks.length).toBeGreaterThan(3)
    expect(chunks[0]!.row).toBe(2)
    for (const c of chunks) {
      const part = text.slice(c.start, c.end)
      expect(part).toMatch(/^이름: 행\d+/)
      expect(part.endsWith('글'.repeat(100))).toBe(true)
    }
  })
})

const NOTES = {
  refund: '환불 절차는 결제 승인 번호를 확인한 뒤 시작한다. API로도 환불을 요청할 수 있다.',
  deploy: '배포는 회의에서 정한다. 배포한 뒤 응답 시간을 확인한다.',
  secret: '비밀 계약의 환불 조건은 따로 정한다.',
}

describe('index', () => {
  function opened(file = join(temp(), 'knowledge.db')) {
    const db = new IndexDb(file)
    onTestFinished(() => db.close())
    return { db, file }
  }
  const put = (db: IndexDb, id: string, text: string, more: { ai?: boolean; topicId?: string } = {}) =>
    db.put({ id, topicId: 'work', ai: true, stamp: '1', ...more }, text)
  function filled() {
    const o = opened()
    o.db.sync(
      [
        { id: 'work', ai: true },
        { id: 'closed', ai: false },
      ],
      [],
    )
    put(o.db, 'refund', NOTES.refund)
    put(o.db, 'deploy', NOTES.deploy)
    put(o.db, 'secret', NOTES.secret, { ai: false })
    put(o.db, 'other', '닫은 주제의 환불 글', { topicId: 'closed' })
    return o
  }
  const ids = (hits: { sourceId: string }[]) => hits.map((h) => h.sourceId).sort()

  test('screen search finds two-letter words, several words, one letter and English', () => {
    const { db } = filled()
    expect(ids(db.search('배포', undefined, 10))).toEqual(['deploy'])
    expect(ids(db.search('환불 승인', undefined, 10))).toEqual(['refund'])
    expect(ids(db.search('환불', 'work', 10))).toEqual(['refund', 'secret'])
    expect(ids(db.search('뒤', undefined, 10))).toEqual(['deploy', 'refund'])
    expect(ids(db.search('api', undefined, 10))).toEqual(['refund'])
    expect(db.search('결재', undefined, 10)).toEqual([])
    expect(db.search('  ?! ', undefined, 10)).toEqual([])
  })

  test('asking finds words with other particles too, and leaves out sources and topics that are not sent', () => {
    const { db } = filled()
    const hits = db.forAi('환불이랑 배포에서는 뭘 확인해?', 'work', 10)
    expect(ids(hits)).toEqual(['deploy', 'refund'])
    expect(hits[0]).toMatchObject({ start: 0, text: expect.any(String) })
    expect(db.forAi('환불', 'closed', 10)).toEqual([])
    db.sync([{ id: 'work', ai: false }], [{ id: 'refund', topicId: 'work', ai: true, stamp: '1' }])
    expect(db.forAi('환불', 'work', 10)).toEqual([])
    expect(ids(db.search('환불', undefined, 10))).toEqual(['refund'])
  })

  test('FTS5 syntax characters are searched only as words', () => {
    const { db } = filled()
    for (const text of [
      '"환불',
      '환불*',
      'NEAR(환불 승인)',
      '환불 OR 배포',
      'words:환불',
      '-환불',
      '^환불',
      "'; DROP TABLE x",
    ]) {
      expect(() => db.search(text, undefined, 10), text).not.toThrow()
      expect(() => db.forAi(text, 'work', 10), text).not.toThrow()
    }
    expect(ids(db.search('"환불"*', 'work', 10))).toEqual(['refund', 'secret'])
  })

  test('puts in only changed sources again and removes those not in the list', () => {
    const { db } = filled()
    const source = (id: string, stamp: string) => ({ id, topicId: 'work', ai: true, stamp })
    const stale = db.sync(
      [{ id: 'work', ai: true }],
      [source('refund', '1'), source('deploy', '2'), source('new', '1')],
    )
    expect(stale).toEqual(['deploy', 'new'])
    expect(db.search('비밀', undefined, 10)).toEqual([])
    db.put(source('deploy', '2'), '배포 규칙이 바뀌었다.')
    expect(db.search('회의', undefined, 10)).toEqual([])
    expect(ids(db.search('규칙', undefined, 10))).toEqual(['deploy'])
  })

  test('even at the size where common words are dropped, results after delete and insert or a rebuild match in order', () => {
    const word = (n: number) => String.fromCharCode(0xac00 + (n % 90) * 28, 0xac00 + ((n * 7) % 80) * 28 + 4)
    const texts = Array.from({ length: 60 }, (_, d) =>
      Array.from({ length: 25 }, (_, p) =>
        `공통 낱말 ${Array.from({ length: 60 }, (_, w) => word(d * 31 + p * 7 + w * w)).join(' ')}. `.repeat(2),
      ).join('\n\n'),
    )
    const id = (d: number) => `s${String(d).padStart(3, '0')}`
    const make = (order: number[]) => {
      const { db } = opened()
      db.sync([{ id: 'work', ai: true }], [])
      for (const d of order) put(db, id(d), texts[d]!)
      return db
    }
    const order = texts.map((_, d) => d)
    const seen = (db: IndexDb) =>
      order.map((d) =>
        db
          .forAi(`공통 낱말 ${word(d * 31 + 4)} ${word(d * 5)} ${word(d)}는`, 'work', 12)
          .map((h) => `${h.sourceId}:${h.start}`),
      )
    const a = make(order)
    const before = seen(a)
    expect(before.every((hits) => hits.length === 12)).toBe(true)
    for (const d of [3, 17, 40]) put(a, id(d), texts[d]!)
    expect(seen(a)).toEqual(before)
    expect(seen(make(order.toReversed()))).toEqual(before)
  })

  test('deletes a file with another format or a broken one and opens an empty index', () => {
    const file = join(temp(), 'knowledge.db')
    const first = new IndexDb(file)
    first.sync([{ id: 'work', ai: true }], [])
    put(first, 'refund', NOTES.refund)
    first.close()
    const again = new IndexDb(file)
    expect(ids(again.search('환불', undefined, 10))).toEqual(['refund'])
    again.close()
    writeFileSync(file, 'broken file'.repeat(1000))
    const { db } = opened(file)
    expect(db.search('환불', undefined, 10)).toEqual([])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  test('text of a deleted source does not stay in the file', () => {
    const file = join(temp(), 'knowledge.db')
    const db = new IndexDb(file)
    db.sync([{ id: 'work', ai: true }], [])
    put(db, 'deploy', NOTES.deploy)
    put(db, 'secret', NOTES.secret)
    db.sync([{ id: 'work', ai: true }], [{ id: 'deploy', topicId: 'work', ai: true, stamp: '1' }])
    db.close()
    const left = Buffer.concat(['', '-wal'].filter((t) => existsSync(file + t)).map((t) => readFileSync(file + t)))
    expect(left.includes('비밀 계약')).toBe(false)
    expect(left.includes('회의에서')).toBe(true)
  })
})

describe('worker thread', () => {
  async function opened() {
    const base = temp()
    const folder = new KnowledgeFolder(join(base, '지식'))
    const topic = await folder.createTopic({ name: '업무', kind: 'dev' })
    const logs: string[] = []
    const make = (script: string = worker) => {
      const index = new KnowledgeIndex({
        folder,
        worker: script,
        file: join(base, 'knowledge.db'),
        log: (l) => logs.push(l),
        execArgv: ['--import', 'tsx'],
      })
      onTestFinished(() => index.close())
      return index
    }
    const note = async (title: string, text: string) => {
      const original = { bytes: new TextEncoder().encode(text), ext: 'txt' }
      const { source } = await folder.add({ topicId: topic.id, kind: 'text', title, original })
      await folder.finish(source.id, { text })
      return source.id
    }
    return { base, folder, topic, make, note, logs }
  }

  test('follows the folder, and gives the same result after being deleted and rebuilt', async () => {
    const { folder, topic, make, note } = await opened()
    const refund = await note('환불', NOTES.refund)
    await note('배포', NOTES.deploy)
    const index = make()
    await index.sync()
    const before = await index.forAi('환불과 배포를 확인하는 방법', topic.id, 10)
    expect(before).toHaveLength(2)
    const hit = (await index.search('승인'))[0]!
    expect(hit.sourceId).toBe(refund)
    expect((await folder.text(refund)).slice(hit.start, hit.end)).toBe(hit.text)
    await index.rebuild()
    expect(await index.forAi('환불과 배포를 확인하는 방법', topic.id, 10)).toEqual(before)
    await folder.remove(refund)
    await index.sync()
    expect(await index.search('환불')).toEqual([])
  })

  test('once set not to be sent to the AI, it does not appear in asking even before the index is brought up to date', async () => {
    const { folder, topic, make, note } = await opened()
    const refund = await note('환불', NOTES.refund)
    const index = make()
    await index.sync()
    expect(await index.forAi('환불', topic.id, 10)).toHaveLength(1)
    await folder.setAi(refund, false)
    expect(await index.forAi('환불', topic.id, 10)).toEqual([])
    expect(await index.search('환불')).toHaveLength(1)
  })

  test('when the thread dies it is started again once, and reported when it dies again', async () => {
    const { base, make, note, logs } = await opened()
    await note('환불', NOTES.refund)
    // A thread that dies only the first time.
    const once = join(base, 'once.mjs')
    writeFileSync(
      once,
      `import { existsSync, writeFileSync } from 'node:fs'
       import { parentPort } from 'node:worker_threads'
       const seen = ${JSON.stringify(join(base, 'seen'))}
       if (!existsSync(seen)) parentPort.on('message', () => { writeFileSync(seen, ''); process.exit(1) })
       else await import(${JSON.stringify(new URL(`file://${worker}`).href)})`,
    )
    const index = make(once)
    await index.sync()
    expect(await index.search('환불')).toHaveLength(1)
    expect(logs.join()).toContain('restarting')

    const dead = join(base, 'dead.mjs')
    writeFileSync(dead, `dead`)
    await expect(make(dead).search('환불')).rejects.toMatchObject({ code: 'knowledge_unavailable' })
    await expect(make(join(base, 'none.mjs')).search('환불')).rejects.toMatchObject({ code: 'knowledge_unavailable' })
  })
})
