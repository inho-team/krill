import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { encodeJson, encodeWrite, FrameDecoder, type HostFrame } from './frame.js'
import { connectHost } from './host-process.js'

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
type Reply = { id?: number; ok?: boolean; payload?: unknown; error?: string }
type HostEvent = { event?: string; ptyId?: number; exitCode?: number }

const CALL_TIMEOUT_MS = 15_000

/** Another daemon is already attached, or the host dropped the connection without an answer. */
export class HostRefused extends Error {}

export class HostClient extends EventEmitter<Events> {
  hello!: HostHello
  private nextId = 1
  private closed: string | undefined
  private readonly waiting = new Map<number, { ok(v: unknown): void; fail(e: Error): void }>()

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
    socket.on('close', () => this.end('the host connection closed'))
  }

  static async connect(opts: { endpoint: string; tokenPath: string; startBuffered: boolean }): Promise<HostClient> {
    const client = new HostClient(await connectHost(opts.endpoint, 5000))
    try {
      client.hello = (await client.call({
        op: 'hello',
        token: readFileSync(opts.tokenPath, 'utf8').trim(),
        claimController: false,
        startBuffered: opts.startBuffered,
      })) as HostHello
      return client
    } catch (e) {
      const reason = (e as Error).message
      const refused = client.closed !== undefined || reason === 'controller_already_connected'
      client.destroy()
      if (refused) throw new HostRefused(`the host did not accept the connection (another daemon may be attached): ${reason}`)
      throw e
    }
  }

  call(command: object): Promise<any> {
    if (this.closed) return Promise.reject(new Error(this.closed))
    const id = this.nextId++
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        fail(new Error(`no response from the host: ${(command as { op?: string }).op}`))
      }, CALL_TIMEOUT_MS)
      const done = () => {
        clearTimeout(timer)
        this.waiting.delete(id)
      }
      this.waiting.set(id, {
        ok: (v) => (done(), ok(v)),
        fail: (e) => (done(), fail(e)),
      })
      this.socket.write(encodeJson({ id, ...command }))
    })
  }

  write(ptyId: number, data: Buffer): void {
    this.socket.write(encodeWrite(ptyId, data))
  }

  destroy(): void {
    this.end('closed the connection')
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
      else waiter?.fail(new Error(message.error ?? 'host error'))
    } else if (message.event === 'exit') {
      this.emit('exit', message.ptyId!, message.exitCode!)
    } else if (message.event !== 'inputClosed') {
      throw new Error(`unknown host event: ${JSON.stringify(message).slice(0, 200)}`)
    }
  }

  private end(reason: string): void {
    if (this.closed) return
    this.closed = reason
    this.socket.destroy()
    for (const w of [...this.waiting.values()]) w.fail(new Error(reason))
    this.emit('close', reason)
  }
}
