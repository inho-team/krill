import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { ConnectionResult, ConnectionTerminal } from '@pitter/protocol'
import { SSH_PREFIX } from '../shared/terminal-id.js'
import { ConnectionRefused } from './connections-store.js'
import type { Held } from './ssh-links.js'
import { SshOpener, type SshOpenerOptions } from './ssh-opener.js'
import type { SshSession, SshSink } from './ssh-session.js'

/** 앱이 뒤로 가거나 망이 바뀌어 화면이 끊겨도 이만큼은 셸을 남긴다. */
const IDLE_MS = 5 * 60_000
const MAX_TERMINALS = 20

type Size = { cols: number; rows: number }
type Opened = { session: SshSession; held: Held; connectionId: string; openedAt: number }

export type SshTerminalsOptions = SshOpenerOptions & { idleMs?: number }

/** 연결 하나의 터미널들. 데몬 연결과 같은 모양이라 터미널 요청이 같은 길로 온다. */
export type SshHost = {
  readonly state: 'connected'
  readonly sessions: readonly (Size & { id: string; alive: boolean })[]
  open(id: string, sink: SshSink): { close(): void }
  input(id: string, data: string): void
  resize(id: string, cols: number, rows: number): Promise<void>
  closeSession(id: string): Promise<void>
}

/**
 * 저장한 서버의 SSH 터미널. 셸은 서버가 쥐고, 화면은 다른 터미널과 같은 메시지로 붙는다.
 * 'changed'는 열린 터미널이 바뀔 때, 'sessions'는 그 hostId의 크기를 다시 맞춰야 할 때다.
 */
export class SshTerminals extends EventEmitter<{ changed: []; sessions: [hostId: string] }> {
  /** 붙는 일. 파일도 같은 것을 써서 한 연결을 나눈다. */
  readonly opener: SshOpener
  private readonly opened = new Map<string, Opened>()
  /** 운영 터미널을 쓰도록 잠금을 푼 기기. */
  private readonly granted = new Map<string, Set<string>>()

  constructor(private readonly opts: SshTerminalsOptions) {
    super()
    this.opener = new SshOpener(opts)
  }

  list(): ConnectionTerminal[] {
    return [...this.opened].map(([id, o]) => ({
      connectionId: o.connectionId,
      hostId: SSH_PREFIX + o.connectionId,
      terminalId: SSH_PREFIX + id,
      openedAt: o.openedAt,
    }))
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
    return !o || !this.opener.production(o.connectionId) || this.granted.get(id)?.has(deviceId) === true
  }

  /** 연다. 묻는 말이 있으면 그 말로 답하고, 화면이 opener.answer로 잇는다. */
  open(connectionId: string, size: Size): Promise<ConnectionResult> {
    if (this.opened.size >= MAX_TERMINALS)
      throw new ConnectionRefused('bad_input', `SSH 터미널은 ${MAX_TERMINALS}개까지 연다. 쓰지 않는 것을 닫는다.`)
    return this.opener.open(connectionId, async (held) => {
      // 쓸 때만 불러온다.
      const { SshSession } = await import('./ssh-session.js')
      const shell = await held.link.openShell(size)
      return { state: 'opened', terminal: this.add(SshSession, connectionId, held, shell, size) }
    })
  }

  /** 연결을 지웠다. 그 터미널을 닫는다. */
  removed(connectionId: string): void {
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
    this.opener.close()
    for (const o of this.opened.values()) o.session.close()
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
        this.opener.links.give(held)
        this.emit('sessions', hostId)
        this.emit('changed')
      },
    })
    const openedAt = Date.now()
    this.opened.set(id, { session, held, connectionId, openedAt })
    this.emit('changed')
    return { connectionId, hostId, terminalId: SSH_PREFIX + id, openedAt }
  }
}
