import type { RemoteFiles } from '@pitter/connections'
import type { ConnectionResult } from '@pitter/protocol'
import type { Held } from './ssh-links.js'
import type { SshOpener } from './ssh-opener.js'

/** Disconnects after this long without files being viewed. */
const IDLE_MS = 5 * 60_000

type Session = { held: Held; files: RemoteFiles; home: string; idle?: NodeJS.Timeout }
export type Lease = { files: RemoteFiles; release(): void }

/** Connections for files on saved servers. If a terminal is open, only adds a channel to its connection. */
export class RemoteSessions {
  private readonly live = new Map<string, Session>()
  /** With transfers left, does not disconnect even when nobody is viewing. */
  busy: (connectionId: string) => boolean = () => false

  constructor(
    private readonly opener: SshOpener,
    private readonly idleMs = IDLE_MS,
  ) {
    opener.on('dropped', (id) => this.drop(id))
  }

  /** Opens it. If already open, uses that one. */
  async open(connectionId: string): Promise<ConnectionResult> {
    const opened = (home: string) => ({ state: 'files', connectionId, home }) as const
    const now = this.find(connectionId)
    if (now) return opened(now.home)
    return this.opener.open(connectionId, async (held) => {
      const files = await held.link.openFiles()
      const home = await files.home()
      // If two screens opened it together, use the one that opened first.
      const other = this.find(connectionId)
      if (other) {
        files.close()
        this.opener.links.give(held)
        return opened(other.home)
      }
      const session: Session = { held, files, home }
      this.live.set(connectionId, session)
      this.touch(connectionId, session)
      return opened(home)
    })
  }

  /** Gives it if open. Every use postpones the disconnect. */
  find(connectionId: string): { files: RemoteFiles; home: string } | undefined {
    const session = this.live.get(connectionId)
    if (!session) return undefined
    if (session.files.closed) {
      this.end(connectionId, session)
      return undefined
    }
    this.touch(connectionId, session)
    return session
  }

  /** A channel for one transfer. Opened separately so a large transfer does not block folder viewing. undefined if no connection is open. */
  async lease(connectionId: string): Promise<Lease | undefined> {
    if (!this.find(connectionId)) return undefined
    const held = this.opener.links.share(this.live.get(connectionId)!.held)
    const give = () => this.opener.links.give(held)
    try {
      const files = await held.link.openFiles()
      return {
        files,
        release: () => {
          files.close()
          give()
        },
      }
    } catch (e) {
      give()
      throw e
    }
  }

  close(): void {
    for (const id of this.live.keys()) this.drop(id)
  }

  private drop(connectionId: string): void {
    const session = this.live.get(connectionId)
    if (session) this.end(connectionId, session)
  }

  private end(connectionId: string, session: Session): void {
    clearTimeout(session.idle)
    this.live.delete(connectionId)
    session.files.close()
    this.opener.links.give(session.held)
  }

  private touch(connectionId: string, session: Session): void {
    clearTimeout(session.idle)
    session.idle = setTimeout(() => {
      if (this.busy(connectionId)) this.touch(connectionId, session)
      else this.end(connectionId, session)
    }, this.idleMs)
    session.idle.unref()
  }
}
