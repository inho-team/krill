// Hands the reading of each source to a newly started child process. Reads only one at a time.
import { existsSync } from 'node:fs'
import { KnowledgeError } from './errors.js'
import type { ReadJob, ReadResult } from './reader/types.js'

/** The started reading process. */
export type ReaderChild = {
  send(job: ReadJob): void
  kill(): void
  onMessage(cb: (result: ReadResult) => void): void
  /** Called once when it ends. If it could not start, passes the reason. */
  onEnd(cb: (unstarted?: string) => void): void
}
/**
 * How to start the reading process. It must not pass on the app's environment variables (such as tokens) and must limit memory.
 * The installed app's executable does not run as Node, so child_process fork cannot be used and the app decides.
 */
export type ReaderSpawn = (file: string) => ReaderChild

export type ReaderOptions = {
  /** Bundled reader file (reader.mjs). Without it, sources cannot be read. */
  file: string | undefined
  /** Time limit for reading one source (ms). Default 60 seconds. */
  ms?: number
  spawn: ReaderSpawn
}

/** Reading was abandoned because the app is quitting. It is not the source's fault. */
export class ReadStopped extends Error {}

export class SourceReader {
  private child: ReaderChild | undefined
  private closed = false
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly opts: ReaderOptions) {}

  available(): boolean {
    return !!this.opts.file && existsSync(this.opts.file)
  }

  read(job: ReadJob): Promise<ReadResult> {
    const run = this.tail.then(() => this.start(job))
    this.tail = run.catch(() => {})
    return run
  }

  close(): void {
    this.closed = true
    this.child?.kill()
  }

  private start(job: ReadJob): Promise<ReadResult> {
    const { file, ms = 60_000, spawn } = this.opts
    if (this.closed) return Promise.reject(new ReadStopped())
    if (!file || !this.available())
      return Promise.reject(
        new KnowledgeError('knowledge_unavailable', 'This app does not include the part that reads sources.'),
      )
    return new Promise((resolve, reject) => {
      const child = spawn(file)
      this.child = child
      let result: ReadResult | undefined
      const timer = setTimeout(() => {
        result = { ok: false, reason: 'timeout' }
        child.kill()
      }, ms)
      child.onMessage((message) => {
        result ??= message
      })
      child.onEnd((unstarted) => {
        clearTimeout(timer)
        this.child = undefined
        if (result) resolve(result)
        else if (this.closed) reject(new ReadStopped())
        // Failing to start is not the source's fault.
        else if (unstarted !== undefined)
          reject(
            new KnowledgeError('knowledge_unavailable', `Could not start the process that reads sources: ${unstarted}`),
          )
        // It died while reading. The source is the cause.
        else resolve({ ok: false, reason: 'broken' })
      })
      child.send(job)
    })
  }
}
