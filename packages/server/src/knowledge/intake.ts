// Adding sources: puts them in the folder, hands them to the reading process, and stores the extracted text back in the folder.
import type { KnowledgeReason, KnowledgeSource } from '@pitter/protocol'
import { KnowledgeError } from './errors.js'
import type { Added, KnowledgeFolder, NewSource, Original } from './folder.js'
import { ReadStopped, type SourceReader } from './reader-process.js'
import type { ReadJob } from './reader/types.js'
import { FetchError, fetchPage, type FetchOptions } from './web-fetch.js'

export type IntakeOptions = {
  folder: KnowledgeFolder
  reader: SourceReader
  /** A source was read, or could not be. With duplicate, the added source is gone and the existing one remains. */
  onRead: (added: Added) => void
  log: (line: string) => void
  /** Fetches web pages (for tests). */
  fetch?: (url: string, options: FetchOptions) => ReturnType<typeof fetchPage>
}

/** Number of sources fetched or opened at once. Files are large, so opening many uses memory. */
const AT_ONCE = 2
const EXT = { web: 'html', pdf: 'pdf', text: 'txt' } as const

export class KnowledgeIntake {
  private readonly stop = new AbortController()
  private readonly waiting: KnowledgeSource[] = []
  private readonly running = new Set<Promise<void>>()

  constructor(private readonly opts: IntakeOptions) {}

  /** Returns right after adding. onRead tells when reading is done. */
  async add(input: NewSource): Promise<Added> {
    this.ready()
    const added = await this.opts.folder.add(input)
    if (!added.duplicate) this.enqueue(added.source)
    return added
  }

  /** Continues reading sources that were left unread because the app quit. */
  resume(): void {
    if (!this.opts.reader.available()) return
    for (const source of this.opts.folder.sources()) if (source.status === 'reading') this.enqueue(source)
  }

  /** Waits until everything being read now is done. */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.all(this.running)
  }

  /** Sources being read stay as `reading` and are read again at the next start. */
  close(): void {
    this.waiting.length = 0
    this.stop.abort()
    this.opts.reader.close()
  }

  private ready(): void {
    if (!this.opts.reader.available())
      throw new KnowledgeError('knowledge_unavailable', 'This app does not include the part that reads sources.')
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
      // not_found: the user deleted it while it was being read. knowledge_unavailable: not the source's fault, so read it again at the next start.
      if (e instanceof KnowledgeError) return undefined
      if (e instanceof FetchError) return this.fail(source, e.reason)
      log(`knowledge: could not read a source (${(e as Error).name})`)
      return this.fail(source, 'broken')
    }
  }

  private async fail(source: KnowledgeSource, reason: KnowledgeReason): Promise<Added | undefined> {
    try {
      return { source: await this.opts.folder.fail(source.id, reason), duplicate: false }
    } catch (e) {
      if (!(e instanceof KnowledgeError)) this.opts.log(`knowledge: could not write the state (${(e as Error).name})`)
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

/** The last part of the address. Used as the title of PDFs and text files fetched from the web. */
function fileName(url: string): string {
  const last = new URL(url).pathname.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}
