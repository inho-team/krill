// 자료 읽기를 자료마다 새로 띄우는 자식 프로세스에 맡긴다. 한 번에 하나만 읽는다.
import { existsSync } from 'node:fs'
import { KnowledgeError } from './errors.js'
import type { ReadJob, ReadResult } from './reader/types.js'

/** 띄운 읽기 프로세스. */
export type ReaderChild = {
  send(job: ReadJob): void
  kill(): void
  onMessage(cb: (result: ReadResult) => void): void
  /** 끝나면 한 번 부른다. 띄우지 못했으면 까닭을 넘긴다. */
  onEnd(cb: (unstarted?: string) => void): void
}
/**
 * 읽기 프로세스를 띄우는 방법. 앱의 환경 변수(토큰 등)를 넘기지 않고 메모리를 제한해야 한다.
 * 설치한 앱의 실행 파일은 Node로 돌지 않으므로 child_process의 fork를 쓸 수 없어 앱이 정한다.
 */
export type ReaderSpawn = (file: string) => ReaderChild

export type ReaderOptions = {
  /** 묶은 읽기 파일(reader.mjs). 없으면 자료를 읽을 수 없다. */
  file: string | undefined
  /** 하나를 읽는 제한 시간(ms). 기본 60초. */
  ms?: number
  spawn: ReaderSpawn
}

/** 앱이 꺼져 읽기를 그만두었다. 자료의 잘못이 아니다. */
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
      return Promise.reject(new KnowledgeError('knowledge_unavailable', '자료를 읽는 부분이 이 앱에 들어 있지 않다.'))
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
        // 띄우지 못한 것은 자료 탓이 아니다.
        else if (unstarted !== undefined)
          reject(new KnowledgeError('knowledge_unavailable', `자료를 읽는 프로세스를 띄우지 못했다: ${unstarted}`))
        // 읽다가 죽었다. 그 자료가 원인이다.
        else resolve({ ok: false, reason: 'broken' })
      })
      child.send(job)
    })
  }
}
