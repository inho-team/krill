import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { SshPrompt } from '@pitter/connections'
import type { ConnectionPrompt, ConnectionResult, HostKey } from '@pitter/protocol'
import { ConnectionRefused, type ConnectionsStore } from './connections-store.js'
import { HostKeyUnknown, OpenFailed, SshLinks, type Held } from './ssh-links.js'

/** How long to wait for an answer to a prompt. Same as the limit on the SSH side. */
const ANSWER_MS = 120_000

class Canceled extends Error {}

/** One opening. If there are prompts, it goes back and forth with the screen several times. */
class Attempt {
  readonly id = randomUUID()
  private settle!: (r: ConnectionResult) => void
  private turn!: Promise<ConnectionResult>
  private asked: { resolve(answers: string[]): void; reject(e: Error): void } | undefined

  constructor() {
    this.renew()
  }

  /** What to tell the screen next. */
  next(): Promise<ConnectionResult> {
    return this.turn
  }

  finish(result: ConnectionResult): void {
    this.settle(result)
  }

  ask(connectionId: string, kind: ConnectionPrompt['kind'], prompts: SshPrompt[]): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.answer(null), ANSWER_MS)
      timer.unref()
      const done = () => {
        clearTimeout(timer)
        this.asked = undefined
        this.renew()
      }
      this.asked = {
        resolve: (answers) => (done(), resolve(answers)),
        reject: (e) => (done(), reject(e)),
      }
      this.settle({ state: 'prompt', prompt: { attempt: this.id, connectionId, kind, prompts } })
    })
  }

  /** false if it is not asking. */
  answer(answers: string[] | null): boolean {
    if (!this.asked) return false
    if (answers) this.asked.resolve(answers)
    else {
      this.canceled = true
      this.asked.reject(new Canceled())
    }
    return true
  }
  /** If abandoned while the server was asking, the SSH side ends as an authentication failure. The screen is told it was canceled. */
  canceled = false

  private renew(): void {
    this.turn = new Promise((r) => (this.settle = r))
  }
}

export type SshOpenerOptions = {
  store: ConnectionsStore
  log(line: string): void
  agentSocket?: () => string | undefined
}

const agentSocket = () =>
  process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : undefined)

/**
 * Connecting to saved servers. Shared by terminals and files. Exchanges prompts and host key checks with the screen.
 * 'dropped' is when a connection was changed or deleted and what was in use must be let go.
 */
export class SshOpener extends EventEmitter<{ dropped: [connectionId: string] }> {
  readonly links: SshLinks
  private readonly attempts = new Map<string, Attempt>()
  /** The host key last seen. This is the only one the user can accept. */
  private readonly seen = new Map<string, HostKey>()

  constructor(private readonly opts: SshOpenerOptions) {
    super()
    this.links = new SshLinks(opts.store, opts.agentSocket ?? agentSocket)
  }

  /**
   * Does work after connecting. If there is a prompt, answers with it, and the screen continues with answer.
   * If work succeeds, work returns the borrowed connection.
   */
  open(connectionId: string, work: (held: Held) => Promise<ConnectionResult>): Promise<ConnectionResult> {
    this.opts.store.get(connectionId)
    const attempt = new Attempt()
    this.attempts.set(attempt.id, attempt)
    void this.run(attempt, connectionId, work).then((result) => {
      this.attempts.delete(attempt.id)
      attempt.finish(attempt.canceled ? { state: 'canceled' } : result)
    })
    return attempt.next()
  }

  answer(attemptId: string, answers: string[] | null): Promise<ConnectionResult> {
    const attempt = this.attempts.get(attemptId)
    if (!attempt?.answer(answers))
      throw new ConnectionRefused('not_found', 'The prompt that was waiting has ended. Open it again.')
    return attempt.next()
  }

  /** Keeps the key the user saw. When opened again, the key the server presents is compared once more. */
  trust(connectionId: string, key: HostKey): void {
    const seen = this.seen.get(connectionId)
    if (!seen || seen.algorithm !== key.algorithm || seen.fingerprint !== key.fingerprint)
      throw new ConnectionRefused('bad_input', 'This is not the host key you just checked. Open it again.')
    this.opts.store.trustHostKey(connectionId, key)
    this.seen.delete(connectionId)
  }

  /** Whether this accepts a changed key while one is already kept. */
  replacesKey(connectionId: string): boolean {
    return this.opts.store.hostKey(connectionId) !== undefined
  }

  /** A production server, or goes through one. */
  production(connectionId: string): boolean {
    for (let id: string | undefined = connectionId; id !== undefined;) {
      const c = this.opts.store.get(id)
      if (c.production) return true
      id = c.via
    }
    return false
  }

  /** The connection was changed or deleted. New openings use the new settings. */
  drop(connectionId: string): void {
    this.links.forget(connectionId)
    this.seen.delete(connectionId)
    this.emit('dropped', connectionId)
  }

  close(): void {
    for (const attempt of this.attempts.values()) attempt.answer(null)
  }

  private async run(
    attempt: Attempt,
    connectionId: string,
    work: (held: Held) => Promise<ConnectionResult>,
  ): Promise<ConnectionResult> {
    let held: Held | undefined
    try {
      held = await this.links.take(connectionId, (id, kind, prompts) => attempt.ask(id, kind, prompts))
      return await work(held)
    } catch (e) {
      if (held) this.links.give(held)
      return this.failure(connectionId, e)
    }
  }

  private async failure(connectionId: string, e: unknown): Promise<ConnectionResult> {
    if (e instanceof Canceled) return { state: 'canceled' }
    if (e instanceof HostKeyUnknown) {
      this.seen.set(e.connectionId, e.seen)
      const base = { connectionId: e.connectionId, seen: e.seen }
      return {
        state: 'host_key',
        question: e.previous ? { kind: 'changed', ...base, previous: e.previous } : { kind: 'first', ...base },
      }
    }
    if (e instanceof OpenFailed)
      return { state: 'failed', connectionId: e.connectionId, failure: e.code, message: e.message }
    if (e instanceof ConnectionRefused) return { state: 'failed', connectionId, failure: 'key', message: e.message }
    const { SshFailure } = await import('@pitter/connections')
    if (e instanceof SshFailure) return { state: 'failed', connectionId, failure: e.code, message: e.message }
    // Write only the kind, so addresses and user names do not stay in the log.
    this.opts.log(`could not open the SSH connection: ${e instanceof Error ? e.name : 'unknown error'}`)
    return { state: 'failed', connectionId, failure: 'network', message: 'Could not open the connection' }
  }
}
