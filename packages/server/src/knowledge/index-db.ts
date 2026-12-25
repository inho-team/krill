// 색인(knowledge.db). 언제든 지우고 지식 폴더에서 다시 만든다. 작업 스레드에서만 연다.
import { chmodSync, closeSync, openSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { chunksOf, type Chunk } from './chunks.js'
import type { MarkKind } from './marks.js'
import { allOf, anyOf, askWords, indexWords } from './words.js'

/** 표나 나누는 방법을 바꾸면 올린다. 번호가 다르면 지우고 다시 만든다. */
const FORMAT = 1
/** 조각이 이보다 많으면 흔한 두 글자를 빼고 찾는다. */
const MANY = 1000
const COMMON = 0.1
const KEEP = 3

export type IndexTopic = { id: string; ai: boolean }
/** 색인할 자료. 새 판만 넣는다. */
export type IndexSource = { id: string; topicId: string; ai: boolean; marks?: MarkKind }
export type Hit = Chunk & { sourceId: string; text: string }

export class IndexDb {
  private db: DatabaseSync

  constructor(private readonly file: string) {
    try {
      this.db = this.open()
    } catch {
      this.db = this.create()
    }
  }

  close(): void {
    this.db.close()
  }

  /** 모두 지우고 빈 색인으로 시작한다. */
  reset(): void {
    this.db.close()
    this.db = this.create()
  }

  /**
   * 목록에 없는 자료를 빼고 보내도 되는지를 맞춘다. stamp가 다르거나 없는 자료의 ID를 돌려준다.
   * 돌려준 자료는 `put`으로 글을 넣어야 찾을 수 있다.
   */
  sync(topics: IndexTopic[], sources: (IndexSource & { stamp: string })[]): string[] {
    let removed = false
    const stale = this.transaction(() => {
      const { db } = this
      const listed = new Set(sources.map((s) => s.id))
      const had = new Map(
        db
          .prepare('SELECT id, stamp FROM sources')
          .all()
          .map((r) => [r.id as string, r.stamp as string]),
      )
      for (const id of had.keys()) if (!listed.has(id)) removed = this.remove(id) || removed
      if (removed) db.exec("INSERT INTO words(words) VALUES ('optimize')")
      db.exec('DELETE FROM topics')
      const topic = db.prepare('INSERT INTO topics(id, ai) VALUES (?, ?)')
      for (const t of topics) topic.run(t.id, Number(t.ai))
      const flags = db.prepare('UPDATE sources SET topic_id = ?, ai = ? WHERE id = ?')
      for (const s of sources) flags.run(s.topicId, Number(s.ai), s.id)
      return sources.filter((s) => had.get(s.id) !== s.stamp).map((s) => s.id)
    })
    // 지운 글이 WAL 파일에도 남지 않게 한다.
    if (removed) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    return stale
  }

  put(source: IndexSource & { stamp: string }, text: string): void {
    this.transaction(() => {
      const { db } = this
      if (this.remove(source.id)) db.exec("INSERT INTO words(words) VALUES ('optimize')")
      db.prepare('INSERT INTO sources(id, topic_id, ai, stamp) VALUES (?, ?, ?, ?)').run(
        source.id,
        source.topicId,
        Number(source.ai),
        source.stamp,
      )
      const chunk = db.prepare(
        'INSERT INTO chunks(source_id, start_at, end_at, page, line, text) VALUES (?, ?, ?, ?, ?, ?)',
      )
      const words = db.prepare('INSERT INTO words(rowid, text) VALUES (?, ?)')
      for (const c of chunksOf(text, source.marks)) {
        const part = text.slice(c.start, c.end)
        const { lastInsertRowid } = chunk.run(source.id, c.start, c.end, c.page ?? null, c.row ?? null, part)
        words.run(lastInsertRowid, indexWords(part))
      }
    })
  }

  /** 화면 검색. 적은 낱말이 모두 든 조각을 찾는다. 주제를 정하지 않으면 모든 주제에서 찾는다. */
  search(text: string, topicId: string | undefined, limit: number): Hit[] {
    const match = allOf(text)
    return match === undefined ? [] : this.find(match, topicId === undefined ? {} : { topicId }, limit)
  }

  /** AI에 보낼 조각. 자료와 주제가 모두 AI에 보내도 되는 것만 찾는다. 화면 검색과 섞어 쓰지 않는다. */
  forAi(question: string, topicId: string, limit: number): Hit[] {
    const words = this.telling(askWords(question))
    return words.length ? this.find(anyOf(words), { topicId, ai: true }, limit) : []
  }

  /** 색인에 있는 말 가운데 너무 흔한 것을 뺀다. 남는 것이 적으면 드문 순서로 채운다. */
  private telling(words: string[]): string[] {
    const { db } = this
    const total = Number(db.prepare('SELECT count(*) AS n FROM chunks').get()!.n)
    const count = db.prepare('SELECT doc FROM vocab WHERE term = ?')
    const known = words
      .map((word) => ({ word, n: Number(count.get(word)?.doc ?? 0) }))
      .filter(({ n }) => n > 0)
      .sort((a, b) => a.n - b.n)
    const rare = total > MANY ? known.filter(({ n }) => n <= total * COMMON) : known
    return (rare.length >= KEEP ? rare : known.slice(0, KEEP)).map(({ word }) => word)
  }

  private find(match: string, only: { topicId?: string; ai?: true }, limit: number): Hit[] {
    const where = [
      'words MATCH ?',
      ...(only.topicId === undefined ? [] : ['s.topic_id = ?']),
      ...(only.ai ? ['s.ai = 1', 't.ai = 1'] : []),
    ]
    const params = [match, ...(only.topicId === undefined ? [] : [only.topicId]), limit]
    // 점수가 같을 때의 순서가 넣은 차례에 따라 바뀌지 않게 자료와 자리로 정한다.
    const rows = this.db
      .prepare(
        `SELECT c.source_id, c.start_at, c.end_at, c.page, c.line, c.text FROM words
         JOIN chunks c ON c.id = words.rowid JOIN sources s ON s.id = c.source_id JOIN topics t ON t.id = s.topic_id
         WHERE ${where.join(' AND ')} ORDER BY words.rank, c.source_id, c.start_at LIMIT ?`,
      )
      .all(...params)
    return rows.map((r) => ({
      sourceId: r.source_id as string,
      start: Number(r.start_at),
      end: Number(r.end_at),
      ...(r.page === null ? {} : { page: Number(r.page) }),
      ...(r.line === null ? {} : { row: Number(r.line) }),
      text: r.text as string,
    }))
  }

  /** 자료의 조각을 모두 뺀다. 뺀 것이 있으면 true. */
  private remove(id: string): boolean {
    const { db } = this
    db.prepare('DELETE FROM words WHERE rowid IN (SELECT id FROM chunks WHERE source_id = ?)').run(id)
    db.prepare('DELETE FROM chunks WHERE source_id = ?').run(id)
    return db.prepare('DELETE FROM sources WHERE id = ?').run(id).changes > 0
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  private open(): DatabaseSync {
    closeSync(openSync(this.file, 'r+'))
    const db = connect(this.file)
    try {
      if (Number(db.prepare('PRAGMA user_version').get()!.user_version) !== FORMAT) throw new Error('다른 형식')
      if (db.prepare('PRAGMA quick_check').get()!.quick_check !== 'ok') throw new Error('깨진 색인')
      return this.ready(db)
    } catch (e) {
      db.close()
      throw e
    }
  }

  private create(): DatabaseSync {
    for (const tail of ['', '-wal', '-shm']) rmSync(this.file + tail, { force: true })
    closeSync(openSync(this.file, 'w', 0o600))
    chmodSync(this.file, 0o600)
    const db = this.ready(connect(this.file))
    db.exec(`
      CREATE TABLE topics (id TEXT PRIMARY KEY, ai INTEGER NOT NULL);
      CREATE TABLE sources (id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, ai INTEGER NOT NULL, stamp TEXT NOT NULL);
      CREATE TABLE chunks (
        id INTEGER PRIMARY KEY, source_id TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
        page INTEGER, line INTEGER, text TEXT NOT NULL
      );
      CREATE INDEX chunks_source ON chunks(source_id);
      CREATE VIRTUAL TABLE words USING fts5(text, content='', contentless_delete=1);
      CREATE VIRTUAL TABLE vocab USING fts5vocab(words, row);
      PRAGMA user_version = ${FORMAT};
    `)
    return db
  }

  private ready(db: DatabaseSync): DatabaseSync {
    // 지운 자료의 글이 파일에 남지 않게 한다.
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON')
    return db
  }
}

/** FTS5에서 지우면 lastInsertRowid가 2^53을 넘어 run()이 오류를 낸다. 정수를 BigInt로 받는다. */
const connect = (file: string) => new DatabaseSync(file, { readBigInts: true })
