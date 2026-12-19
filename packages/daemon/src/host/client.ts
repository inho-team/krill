import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { encodeJson, encodeWrite, FrameDecoder, type HostFrame } from './frame.js'
import { connectHost } from './process.js'

export type HostSession = {
  ptyId: number
  pid: number
  cols: number
  rows: number
  isAlive: boolean
  usesSystemConpty?: boolean
  meta?: string
}
export type HostHello = {
  pid: number
  nextPtyId: number
  sessions: HostSession[]
  exitedSessions: { ptyId: number; exitCode: number }[]
}

type Events = { data: [ptyId: number, data: Buffer]; exit: [ptyId: number, exitCode: number]; close: [reason: string] }
type Waiter = { ok(v: unknown): void; fail(e: Error): void }
type Reply = { id?: number; ok?: boolean; payload?: unknown; error?: string }
type HostEvent = { event?: string; ptyId?: number; exitCode?: number }

const CALL_TIMEOUT_MS = 15_000

/** 이미 다른 데몬이 붙어 있거나, 호스트가 답 없이 연결을 끊었다. */
export class HostRefused extends Error {}

export class HostClient extends EventEmitter<Events> {
  hello!: HostHello
  private nextId = 1
  private closed: string | undefined
  private readonly waiting = new Map<number, Waiter>()

  private constructor(private readonly socket: Socket) {
    super()
    const decoder = new FrameDecoder()
    socket.on('data', (chunk) => {
      try {
        for (const frame of decoder.push(chunk)) this.receive(frame)
      } catch (e) {
        this.end((e as Error).message)
      }
    })
    socket.on('error', (e) => this.end(e.message))
    socket.on('close', () => this.end('호스트 연결이 닫혔다'))
  }

  static async connect(opts: {
    endpoint: string
    tokenPath: string
    startBuffered: boolean
    timeoutMs?: number
  }): Promise<HostClient> {
    const client = new HostClient(await connectHost(opts.endpoint, opts.timeoutMs ?? 5000))
    try {
      client.hello = await client.call<HostHello>({
        op: 'hello',
        token: readFileSync(opts.tokenPath, 'utf8').trim(),
        claimController: false,
        startBuffered: opts.startBuffered,
      })
      return client
    } catch (e) {
      const reason = (e as Error).message
      const refused = client.closed !== undefined || reason === 'controller_already_connected'
      client.destroy()
      if (refused) throw new HostRefused(`호스트가 연결을 받지 않았다(다른 데몬이 붙어 있을 수 있다): ${reason}`)
      throw e
    }
  }

  /** onReply는 응답 바로 뒤의 출력보다 먼저 불린다. Promise는 같은 조각의 출력을 모두 처리한 뒤에 풀린다. */
  call<T = unknown>(command: { op: string; [key: string]: unknown }, onReply?: () => void): Promise<T> {
    if (this.closed) return Promise.reject(new Error(this.closed))
    const id = this.nextId++
    return new Promise<T>((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        fail(new Error(`호스트 응답 없음: ${command.op}`))
      }, CALL_TIMEOUT_MS)
      const done = () => {
        clearTimeout(timer)
        this.waiting.delete(id)
      }
      this.waiting.set(id, {
        ok: (v) => (done(), onReply?.(), ok(v as T)),
        fail: (e) => (done(), fail(e)),
      })
      this.socket.write(encodeJson({ id, ...command }))
    })
  }

  write(ptyId: number, data: Buffer): void {
    this.socket.write(encodeWrite(ptyId, data))
  }

  destroy(): void {
    this.end('연결을 닫았다')
  }

  private receive(frame: HostFrame): void {
    if (frame.kind === 'data') {
      this.emit('data', frame.ptyId, frame.data)
      return
    }
    const message = frame.value as Reply & HostEvent
    if (typeof message.id === 'number') {
      const waiter = this.waiting.get(message.id)
      if (message.ok) waiter?.ok(message.payload)
      else waiter?.fail(new Error(message.error ?? '호스트 오류'))
    } else if (message.event === 'exit') {
      this.emit('exit', message.ptyId!, message.exitCode!)
    } else if (message.event !== 'inputClosed') {
      throw new Error(`모르는 호스트 이벤트: ${JSON.stringify(message).slice(0, 200)}`)
    }
  }

  private end(reason: string): void {
    if (this.closed) return
    this.closed = reason
    this.socket.destroy()
    for (const w of this.waiting.values()) w.fail(new Error(reason))
    this.emit('close', reason)
  }
}
