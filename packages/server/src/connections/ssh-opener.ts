import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { SshPrompt } from '@pitter/connections'
import type { ConnectionPrompt, ConnectionResult, HostKey } from '@pitter/protocol'
import { ConnectionRefused, type ConnectionsStore } from './connections-store.js'
import { HostKeyUnknown, OpenFailed, SshLinks, type Held } from './ssh-links.js'

/** 묻는 말에 답을 기다리는 시간. SSH 쪽의 한도와 같다. */
const ANSWER_MS = 120_000

class Canceled extends Error {}

/** 열기 하나. 묻는 말이 있으면 화면과 여러 번 주고받는다. */
class Attempt {
  readonly id = randomUUID()
  private settle!: (r: ConnectionResult) => void
  private turn!: Promise<ConnectionResult>
  private asked: { resolve(answers: string[]): void; reject(e: Error): void } | undefined

  constructor() {
    this.renew()
  }

  /** 다음에 화면에 알릴 일. */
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

  /** 묻고 있지 않으면 false. */
  answer(answers: string[] | null): boolean {
    if (!this.asked) return false
    if (answers) this.asked.resolve(answers)
    else {
      this.canceled = true
      this.asked.reject(new Canceled())
    }
    return true
  }
  /** 서버가 묻던 중에 그만두면 SSH 쪽은 인증 실패로 끝난다. 화면에는 그만둔 것으로 알린다. */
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
 * 저장한 서버에 붙는 일. 터미널과 파일이 함께 쓴다. 묻는 말과 호스트 키 확인을 화면과 주고받는다.
 * 'dropped'는 연결을 고치거나 지워 쓰던 것을 놓아야 할 때다.
 */
export class SshOpener extends EventEmitter<{ dropped: [connectionId: string] }> {
  readonly links: SshLinks
  private readonly attempts = new Map<string, Attempt>()
  /** 마지막으로 본 호스트 키. 사용자가 받아들일 수 있는 것은 이것뿐이다. */
  private readonly seen = new Map<string, HostKey>()

  constructor(private readonly opts: SshOpenerOptions) {
    super()
    this.links = new SshLinks(opts.store, opts.agentSocket ?? agentSocket)
  }

  /**
   * 붙은 다음 work를 한다. 묻는 말이 있으면 그 말로 답하고, 화면이 answer로 잇는다.
   * work가 성공하면 빌린 연결은 work가 돌려준다.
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
    if (!attempt?.answer(answers)) throw new ConnectionRefused('not_found', '기다리던 물음이 끝났다. 다시 연다.')
    return attempt.next()
  }

  /** 사용자가 본 키를 받아 둔다. 그 뒤 다시 열면 서버가 내미는 키를 또 견준다. */
  trust(connectionId: string, key: HostKey): void {
    const seen = this.seen.get(connectionId)
    if (!seen || seen.algorithm !== key.algorithm || seen.fingerprint !== key.fingerprint)
      throw new ConnectionRefused('bad_input', '방금 확인한 호스트 키가 아니다. 다시 연다.')
    this.opts.store.trustHostKey(connectionId, key)
    this.seen.delete(connectionId)
  }

  /** 받아 둔 키가 있어 바뀐 키를 받아들이는 일인가. */
  replacesKey(connectionId: string): boolean {
    return this.opts.store.hostKey(connectionId) !== undefined
  }

  /** 운영 서버이거나 운영 서버를 거쳐 간다. */
  production(connectionId: string): boolean {
    for (let id: string | undefined = connectionId; id !== undefined;) {
      const c = this.opts.store.get(id)
      if (c.production) return true
      id = c.via
    }
    return false
  }

  /** 연결을 고쳤거나 지웠다. 새로 여는 것은 새 설정으로 붙는다. */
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
    // 주소와 사용자 이름이 로그에 남지 않게 종류만 적는다.
    this.opts.log(`SSH 연결을 열지 못했다: ${e instanceof Error ? e.name : '알 수 없는 오류'}`)
    return { state: 'failed', connectionId, failure: 'network', message: '연결을 열지 못했다' }
  }
}
