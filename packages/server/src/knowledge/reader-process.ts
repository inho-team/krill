// 자료 읽기를 자료마다 새로 띄우는 자식 프로세스에 맡긴다. 한 번에 하나만 읽는다.
import { fork, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { KnowledgeError } from './errors.js'
import type { ReadJob, ReadResult } from './reader/types.js'

export type ReaderOptions = {
  /** 묶은 읽기 파일(reader.mjs). 없으면 자료를 읽을 수 없다. */
  file: string | undefined
  /** 하나를 읽는 제한 시간(ms). 기본 60초. */
  ms?: number
  /** Node 실행 인자(시험용). */
  execArgv?: string[]
}

/** 앱이 꺼져 읽기를 그만두었다. 자료의 잘못이 아니다. */
export class ReadStopped extends Error {}

export class SourceReader {
  private child: ChildProcess | undefined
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
    const { file, ms = 60_000, execArgv = [] } = this.opts
    if (this.closed) return Promise.reject(new ReadStopped())
    if (!file || !this.available())
      return Promise.reject(new KnowledgeError('knowledge_unavailable', '자료를 읽는 부분이 이 앱에 들어 있지 않다.'))
    return new Promise((resolve, reject) => {
      const child = fork(file, [], {
        // 앱의 환경 변수(토큰 등)를 넘기지 않는다. 메모리를 다 쓰면 이 프로세스만 끝난다.
        env: { ELECTRON_RUN_AS_NODE: '1' },
        execArgv: ['--max-old-space-size=1024', ...execArgv],
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      })
      this.child = child
      let result: ReadResult | undefined
      const timer = setTimeout(() => {
        result = { ok: false, reason: 'timeout' }
        child.kill()
      }, ms)
      child.once('message', (message) => {
        result ??= message as ReadResult
      })
      const end = () => {
        clearTimeout(timer)
        this.child = undefined
        if (result) resolve(result)
        else if (this.closed) reject(new ReadStopped())
        // 읽다가 죽었다. 그 자료가 원인이다.
        else resolve({ ok: false, reason: 'broken' })
      }
      child.once('close', end)
      child.once('error', (e) => {
        // 띄우지 못한 것은 자료 탓이 아니다. 보내다 끊긴 것은 close가 처리한다.
        if (child.pid !== undefined) return
        clearTimeout(timer)
        this.child = undefined
        reject(new KnowledgeError('knowledge_unavailable', `자료를 읽는 프로세스를 띄우지 못했다: ${e.message}`))
      })
      child.send(job, () => {})
    })
  }
}
