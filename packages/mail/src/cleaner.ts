import { Worker } from 'node:worker_threads'
import type { CleanInput, CleanResult } from './clean-html.js'
import { MailError } from './errors.js'

export type CleanerOptions = {
  /** The bundled clean-worker.mjs. */
  worker: string
  /** Node arguments (tests). */
  execArgv?: string[]
  timeoutMs?: number
}

/** Runs the cleaning in a thread and stops it when it takes too long. */
export class MailCleaner {
  private readonly running = new Set<Worker>()

  constructor(private readonly opts: CleanerOptions) {}

  clean(input: CleanInput): Promise<CleanResult> {
    const { worker: script, execArgv, timeoutMs = 5000 } = this.opts
    return new Promise((resolve, reject) => {
      const worker = new Worker(script, { workerData: input, ...(execArgv ? { execArgv } : {}) })
      this.running.add(worker)
      const timer = setTimeout(() => void worker.terminate(), timeoutMs)
      worker.once('message', (r: CleanResult) => resolve(r))
      // The error may quote the mail, so it is not passed on.
      worker.once('error', () => reject(new MailError('protocol', 'CLEAN')))
      worker.once('exit', () => {
        clearTimeout(timer)
        this.running.delete(worker)
        reject(new MailError('timeout', 'CLEAN'))
      })
    })
  }

  close(): void {
    for (const w of this.running) void w.terminate()
  }
}
