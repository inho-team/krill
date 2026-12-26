import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { ConnectionResult, ConnectionTerminal } from '@pitter/protocol'
import { SSH_PREFIX } from '../shared/terminal-id.js'
import { ConnectionRefused } from './connections-store.js'
import type { Held } from './ssh-links.js'
import { SshOpener, type SshOpenerOptions } from './ssh-opener.js'
import type { SshSession, SshSink } from './ssh-session.js'

/** The shell is kept for this long even if the screen disconnects because the app went to the background or the network changed. */
const IDLE_MS = 5 * 60_000
const MAX_TERMINALS = 20

type Size = { cols: number; rows: number }
type Opened = { session: SshSession; held: Held; connectionId: string; openedAt: number }

export type SshTerminalsOptions = SshOpenerOptions & { idleMs?: number }

/** The terminals of one connection. Same shape as a daemon connection, so terminal requests come the same way. */
export type SshHost = {
  readonly state: 'connected'
  readonly sessions: readonly (Size & { id: string; alive: boolean })[]
  open(id: string, sink: SshSink): { close(): void }
  input(id: string, data: string): void
  resize(id: string, cols: number, rows: number): Promise<void>
  closeSession(id: string): Promise<void>
}

/**
 * SSH terminals of saved servers. The server holds the shell, and screens attach with the same messages as other terminals.
 * 'changed' is when the open terminals change, 'sessions' when the size for that hostId must be fitted again.
 */
export class SshTerminals extends EventEmitter<{ changed: []; sessions: [hostId: string] }> {
  /** Connecting. Files use the same one, so a connection is shared. */
  readonly opener: SshOpener
  private readonly opened = new Map<string, Opened>()
  /** Devices that opened the lock to use production terminals. */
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

  /** Whether a registered device may use this terminal. Even if it learns the id, it cannot attach to a production terminal without having opened the lock. */
  allows(terminalId: string, deviceId: string): boolean {
    const id = terminalId.slice(SSH_PREFIX.length)
    const o = this.opened.get(id)
    return !o || !this.opener.production(o.connectionId) || this.granted.get(id)?.has(deviceId) === true
  }

  /** Opens it. If there is a prompt, answers with it, and the screen continues with opener.answer. */
  open(connectionId: string, size: Size): Promise<ConnectionResult> {
    if (this.opened.size >= MAX_TERMINALS)
      throw new ConnectionRefused(
        'bad_input',
        `Up to ${MAX_TERMINALS} SSH terminals can be open. Close ones you do not use.`,
      )
    return this.opener.open(connectionId, async (held) => {
      // Load it only when used.
      const { SshSession } = await import('./ssh-session.js')
      const shell = await held.link.openShell(size)
      return { state: 'opened', terminal: this.add(SshSession, connectionId, held, shell, size) }
    })
  }

  /** The connection was deleted. Closes its terminals. */
  removed(connectionId: string): void {
    for (const o of this.opened.values()) if (o.connectionId === connectionId) o.session.close()
  }

  host(hostId: string): SshHost {
    const connectionId = hostId.slice(SSH_PREFIX.length)
    const find = (id: string) => {
      const o = this.opened.get(id)
      if (o?.connectionId !== connectionId) throw new Error('This SSH terminal has ended')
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
