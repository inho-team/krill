import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { SshPrompt } from '@pitter/connections'
import type { ConnectionPrompt, ConnectionResult, ConnectionTerminal, HostKey } from '@pitter/protocol'
import { SSH_PREFIX } from '../shared/terminal-id.js'
import { ConnectionRefused, type ConnectionsStore } from './connections-store.js'
import { HostKeyUnknown, OpenFailed, SshLinks, type Held } from './ssh-links.js'
import type { SshSession, SshSink } from './ssh-session.js'

/** 앱이 뒤로 가거나 망이 바뀌어 화면이 끊겨도 이만큼은 셸을 남긴다. */
const IDLE_MS = 5 * 60_000
/** 묻는 말에 답을 기다리는 시간. SSH 쪽의 한도와 같다. */
const ANSWER_MS = 120_000
const MAX_TERMINALS = 20

type Size = { cols: number; rows: number }
type Opened = { session: SshSession; held: Held; connectionId: string; openedAt: number }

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

export type SshTerminalsOptions = {
  store: ConnectionsStore
  log(line: string): void
  agentSocket?: () => string | undefined
  idleMs?: number
}

/** 연결 하나의 터미널들. 데몬 연결과 같은 모양이라 터미널 요청이 같은 길로 온다. */
export type SshHost = {
  readonly state: 'connected'
  readonly sessions: readonly (Size & { id: string; alive: boolean })[]
  open(id: string, sink: SshSink): { close(): void }
  input(id: string, data: string): void
  resize(id: string, cols: number, rows: number): Promise<void>
  closeSession(id: string): Promise<void>
}

const agentSocket = () =>
  process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : undefined)

/**
 * 저장한 서버의 SSH 터미널. 셸은 서버가 쥐고, 화면은 다른 터미널과 같은 메시지로 붙는다.
 * 'changed'는 열린 터미널이 바뀔 때, 'sessions'는 그 hostId의 크기를 다시 맞춰야 할 때다.
 */
export class SshTerminals extends EventEmitter<{ changed: []; sessions: [hostId: string] }> {
  private readonly links: SshLinks
  private readonly opened = new Map<string, Opened>()
  private readonly attempts = new Map<string, Attempt>()
  /** 마지막으로 본 호스트 키. 사용자가 받아들일 수 있는 것은 이것뿐이다. */
  private readonly seen = new Map<string, HostKey>()
  /** 운영 터미널을 쓰도록 잠금을 푼 기기. */
  private readonly granted = new Map<string, Set<string>>()

  constructor(private readonly opts: SshTerminalsOptions) {
    super()
    this.links = new SshLinks(opts.store, opts.agentSocket ?? agentSocket)
  }

  list(): ConnectionTerminal[] {
    return [...this.opened].map(([id, o]) => ({
      connectionId: o.connectionId,
      hostId: SSH_PREFIX + o.connectionId,
      terminalId: SSH_PREFIX + id,
      openedAt: o.openedAt,
    }))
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

  grant(terminalId: string, deviceId: string): void {
    const id = terminalId.slice(SSH_PREFIX.length)
    if (!this.opened.has(id)) return
    this.granted.set(id, (this.granted.get(id) ?? new Set()).add(deviceId))
  }

  /** 등록한 기기가 이 터미널을 써도 되는가. id를 알아내도 잠금을 푼 적이 없으면 운영 터미널에 붙지 못한다. */
  allows(terminalId: string, deviceId: string): boolean {
    const id = terminalId.slice(SSH_PREFIX.length)
    const o = this.opened.get(id)
    return !o || !this.production(o.connectionId) || this.granted.get(id)?.has(deviceId) === true
  }

  /** 연다. 묻는 말이 있으면 그 말로 답하고, 화면이 answer로 잇는다. */
  open(connectionId: string, size: Size): Promise<ConnectionResult> {
    this.opts.store.get(connectionId)
    if (this.opened.size >= MAX_TERMINALS)
      throw new ConnectionRefused('bad_input', `SSH 터미널은 ${MAX_TERMINALS}개까지 연다. 쓰지 않는 것을 닫는다.`)
    const attempt = new Attempt()
    this.attempts.set(attempt.id, attempt)
    void this.run(attempt, connectionId, size).then((result) => {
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

  /** 연결을 고쳤다. 새로 여는 터미널은 새 설정으로 붙는다. */
  updated(connectionId: string): void {
    this.links.forget(connectionId)
  }

  /** 연결을 지웠다. 그 터미널을 닫는다. */
  removed(connectionId: string): void {
    this.links.forget(connectionId)
    this.seen.delete(connectionId)
    for (const o of this.opened.values()) if (o.connectionId === connectionId) o.session.close()
  }

  host(hostId: string): SshHost {
    const connectionId = hostId.slice(SSH_PREFIX.length)
    const find = (id: string) => {
      const o = this.opened.get(id)
      if (o?.connectionId !== connectionId) throw new Error('끝난 SSH 터미널이다')
      return o.session
    }
    return {
      state: 'connected',
      sessions: [...this.opened.values()].filter((o) => o.connectionId === connectionId).map((o) => o.session),
      open: (id, sink) => find(id).open(sink),
      input: (id, data) => find(id).input(data),
      resize: async (id, cols, rows) => find(id).resize(cols, rows),
      closeSession: async (id) => this.opened.get(id)?.session.close(),
    }
  }

  close(): void {
    for (const attempt of this.attempts.values()) attempt.answer(null)
    for (const o of this.opened.values()) o.session.close()
  }

  private async run(attempt: Attempt, connectionId: string, size: Size): Promise<ConnectionResult> {
    let held: Held | undefined
    try {
      // 쓸 때만 불러온다.
      const { SshSession } = await import('./ssh-session.js')
      held = await this.links.take(connectionId, (id, kind, prompts) => attempt.ask(id, kind, prompts))
      const shell = await held.link.openShell(size)
      return { state: 'opened', terminal: this.add(SshSession, connectionId, held, shell, size) }
    } catch (e) {
      if (held) this.links.give(held)
      return this.failure(connectionId, e)
    }
  }

  private add(
    Session: typeof SshSession,
    connectionId: string,
    held: Held,
    shell: Awaited<ReturnType<Held['link']['openShell']>>,
    size: Size,
  ): ConnectionTerminal {
    const id = randomUUID()
    const hostId = SSH_PREFIX + connectionId
    const session = new Session(id, size, {
      shell,
      lost: () => held.link.state !== 'open',
      idleMs: this.opts.idleMs ?? IDLE_MS,
      ended: () => {
        this.opened.delete(id)
        this.granted.delete(id)
        this.links.give(held)
        this.emit('sessions', hostId)
        this.emit('changed')
      },
    })
    const openedAt = Date.now()
    this.opened.set(id, { session, held, connectionId, openedAt })
    this.emit('changed')
    return { connectionId, hostId, terminalId: SSH_PREFIX + id, openedAt }
  }

  private failure(connectionId: string, e: unknown): ConnectionResult {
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
    // 주소와 사용자 이름이 로그에 남지 않게 종류만 적는다.
    this.opts.log(`SSH 터미널을 열지 못했다: ${e instanceof Error ? e.name : '알 수 없는 오류'}`)
    return { state: 'failed', connectionId, failure: 'network', message: '터미널을 열지 못했다' }
  }
}
