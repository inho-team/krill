// 자료 넣기: 폴더에 넣고, 읽기 프로세스에 맡기고, 꺼낸 글을 다시 폴더에 둔다.
import type { KnowledgeReason, KnowledgeSource } from '@pitter/protocol'
import { KnowledgeError } from './errors.js'
import type { Added, KnowledgeFolder, NewSource, Original } from './folder.js'
import { ReadStopped, type SourceReader } from './reader-process.js'
import type { ReadJob } from './reader/types.js'
import { FetchError, fetchPage, type FetchOptions } from './web-fetch.js'

export type IntakeOptions = {
  folder: KnowledgeFolder
  reader: SourceReader
  /** 자료를 다 읽었거나 읽지 못했다. duplicate면 넣은 자료가 사라지고 있던 자료가 남았다. */
  onRead: (added: Added) => void
  log: (line: string) => void
  /** 웹 글 받기(시험용). */
  fetch?: (url: string, options: FetchOptions) => ReturnType<typeof fetchPage>
}

/** 한꺼번에 받거나 여는 자료의 수. 파일이 커서 많이 열면 메모리를 쓴다. */
const AT_ONCE = 2
const EXT = { web: 'html', pdf: 'pdf', text: 'txt' } as const

export class KnowledgeIntake {
  private readonly stop = new AbortController()
  private readonly waiting: KnowledgeSource[] = []
  private readonly running = new Set<Promise<void>>()

  constructor(private readonly opts: IntakeOptions) {}

  /** 넣자마자 돌아온다. 읽기가 끝나면 onRead로 알린다. */
  async add(input: NewSource): Promise<Added> {
    this.ready()
    const added = await this.opts.folder.add(input)
    if (!added.duplicate) this.enqueue(added.source)
    return added
  }

  /** 앱이 꺼져 읽다 만 자료를 이어서 읽는다. */
  resume(): void {
    if (!this.opts.reader.available()) return
    for (const source of this.opts.folder.sources()) if (source.status === 'reading') this.enqueue(source)
  }

  /** 지금 읽는 것이 모두 끝날 때까지 기다린다. */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.all(this.running)
  }

  /** 읽던 자료는 `reading`으로 남아 다음에 켤 때 다시 읽는다. */
  close(): void {
    this.waiting.length = 0
    this.stop.abort()
    this.opts.reader.close()
  }

  private ready(): void {
    if (!this.opts.reader.available())
      throw new KnowledgeError('knowledge_unavailable', '자료를 읽는 부분이 이 앱에 들어 있지 않다.')
  }

  private enqueue(source: KnowledgeSource): void {
    this.waiting.push(source)
    this.pump()
  }

  private pump(): void {
    while (this.running.size < AT_ONCE && this.waiting.length) {
      const run = this.read(this.waiting.shift()!).then((added) => {
        this.running.delete(run)
        this.pump()
        if (added) this.opts.onRead(added)
      })
      this.running.add(run)
    }
  }

  private async read(source: KnowledgeSource): Promise<Added | undefined> {
    const { folder, reader, log } = this.opts
    try {
      const { job, original, title } = await this.job(source)
      const result = await reader.read(job)
      if (!result.ok) return await this.fail(source, result.reason)
      const named = result.title ?? title
      return await folder.finish(source.id, {
        text: result.text,
        ...(source.kind === 'web' && named ? { title: named } : {}),
        ...(original ? { original } : {}),
      })
    } catch (e) {
      if (this.stop.signal.aborted || e instanceof ReadStopped) return undefined
      // not_found: 읽는 동안 사용자가 지웠다. knowledge_unavailable: 자료 탓이 아니므로 다음에 켤 때 다시 읽는다.
      if (e instanceof KnowledgeError) return undefined
      if (e instanceof FetchError) return this.fail(source, e.reason)
      log(`knowledge: 자료를 읽지 못했다(${(e as Error).name})`)
      return this.fail(source, 'broken')
    }
  }

  private async fail(source: KnowledgeSource, reason: KnowledgeReason): Promise<Added | undefined> {
    try {
      return { source: await this.opts.folder.fail(source.id, reason), duplicate: false }
    } catch (e) {
      if (!(e instanceof KnowledgeError)) this.opts.log(`knowledge: 상태를 적지 못했다(${(e as Error).name})`)
      return undefined
    }
  }

  private async job(source: KnowledgeSource): Promise<{ job: ReadJob; original?: Original; title?: string }> {
    if (source.kind !== 'web') return { job: { kind: source.kind, bytes: await this.opts.folder.original(source.id) } }
    const page = await (this.opts.fetch ?? fetchPage)(source.url!, { signal: this.stop.signal })
    const name = fileName(page.url)
    return {
      job: { kind: page.kind, bytes: page.bytes, url: page.url, ...(page.charset ? { charset: page.charset } : {}) },
      original: { bytes: page.bytes, ext: EXT[page.kind] },
      ...(page.kind !== 'web' && name ? { title: name } : {}),
    }
  }
}

/** 주소의 마지막 부분. 웹에서 받은 PDF와 글 파일의 제목으로 쓴다. */
function fileName(url: string): string {
  const last = new URL(url).pathname.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}
