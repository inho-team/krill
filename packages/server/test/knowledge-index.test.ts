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

describe('낱말과 조각', () => {
  test('두 글자씩 끊고, 영어에 붙은 조사와 낱말 가운데서 바뀐 줄을 가른다', () => {
    expect(indexWords('API는 환불을')).toBe('api 는 환불 불을')
    expect(indexWords('정\n책연구')).toBe('정책 책연 연구')
    expect(indexWords('환불'.normalize('NFD'))).toBe('환불')
    expect(askWords('API는 뭐야')).toEqual(['api', '뭐야'])
  })

  test('조각은 문단에서 나누고 쪽을 넘지 않으며, 자리가 원문과 같다', () => {
    const paragraph = `${'환불은 사흘 걸린다. '.repeat(50).trim()}`
    const text = pdfText([`${paragraph}\n\n${paragraph}\n\n${paragraph}`, '둘째 쪽'])
    const chunks = chunksOf(text, 'page')
    expect(chunks.map((c) => c.page)).toEqual([1, 1, 1, 2])
    expect(chunks.map((c) => text.slice(c.start, c.end))).toEqual([paragraph, paragraph, paragraph, '둘째 쪽'])
    const long = chunksOf(`${'가'.repeat(799)}😀${'나'.repeat(900)}`, undefined)
    expect(long.every((c) => c.end - c.start <= 800)).toBe(true)
    expect(long[0]!.end).toBe(799)
  })

  test('CSV는 행을 가르지 않고 이어진 행을 묶는다', () => {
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

describe('색인', () => {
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

  test('화면 검색은 두 글자 낱말과 여러 낱말, 한 글자, 영어를 찾는다', () => {
    const { db } = filled()
    expect(ids(db.search('배포', undefined, 10))).toEqual(['deploy'])
    expect(ids(db.search('환불 승인', undefined, 10))).toEqual(['refund'])
    expect(ids(db.search('환불', 'work', 10))).toEqual(['refund', 'secret'])
    expect(ids(db.search('뒤', undefined, 10))).toEqual(['deploy', 'refund'])
    expect(ids(db.search('api', undefined, 10))).toEqual(['refund'])
    expect(db.search('결재', undefined, 10)).toEqual([])
    expect(db.search('  ?! ', undefined, 10)).toEqual([])
  })

  test('묻기는 조사가 바뀐 말도 찾고, 보내지 않는 자료와 주제를 뺀다', () => {
    const { db } = filled()
    const hits = db.forAi('환불이랑 배포에서는 뭘 확인해?', 'work', 10)
    expect(ids(hits)).toEqual(['deploy', 'refund'])
    expect(hits[0]).toMatchObject({ start: 0, text: expect.any(String) })
    expect(db.forAi('환불', 'closed', 10)).toEqual([])
    db.sync([{ id: 'work', ai: false }], [{ id: 'refund', topicId: 'work', ai: true, stamp: '1' }])
    expect(db.forAi('환불', 'work', 10)).toEqual([])
    expect(ids(db.search('환불', undefined, 10))).toEqual(['refund'])
  })

  test('FTS5 문법 글자를 넣어도 낱말로만 찾는다', () => {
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

  test('바뀐 자료만 다시 넣고, 목록에 없는 자료를 뺀다', () => {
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

  test('흔한 말을 빼는 크기에서도, 지웠다 넣거나 다시 만든 결과와 순서가 같다', () => {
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

  test('형식이 다르거나 깨진 파일은 지우고 빈 색인으로 연다', () => {
    const file = join(temp(), 'knowledge.db')
    const first = new IndexDb(file)
    first.sync([{ id: 'work', ai: true }], [])
    put(first, 'refund', NOTES.refund)
    first.close()
    const again = new IndexDb(file)
    expect(ids(again.search('환불', undefined, 10))).toEqual(['refund'])
    again.close()
    writeFileSync(file, '깨진 파일'.repeat(1000))
    const { db } = opened(file)
    expect(db.search('환불', undefined, 10)).toEqual([])
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  test('지운 자료의 글이 파일에 남지 않는다', () => {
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

describe('작업 스레드', () => {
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

  test('폴더에 맞추고, 지우고 다시 만들어도 결과가 같다', async () => {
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

  test('AI에 보내지 않게 바꾸면 색인을 맞추기 전에도 묻기에 나오지 않는다', async () => {
    const { folder, topic, make, note } = await opened()
    const refund = await note('환불', NOTES.refund)
    const index = make()
    await index.sync()
    expect(await index.forAi('환불', topic.id, 10)).toHaveLength(1)
    await folder.setAi(refund, false)
    expect(await index.forAi('환불', topic.id, 10)).toEqual([])
    expect(await index.search('환불')).toHaveLength(1)
  })

  test('스레드가 죽으면 한 번 다시 띄우고, 또 죽으면 알린다', async () => {
    const { base, make, note, logs } = await opened()
    await note('환불', NOTES.refund)
    // 처음 한 번만 죽는 스레드.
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
    expect(logs.join()).toContain('다시 띄운다')

    const dead = join(base, 'dead.mjs')
    writeFileSync(dead, `throw new Error('죽음')`)
    await expect(make(dead).search('환불')).rejects.toMatchObject({ code: 'knowledge_unavailable' })
    await expect(make(join(base, 'none.mjs')).search('환불')).rejects.toMatchObject({ code: 'knowledge_unavailable' })
  })
})
