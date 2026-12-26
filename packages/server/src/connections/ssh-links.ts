import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { SshAuth, SshLink, SshPrompt } from '@pitter/connections'
import type { Connection, ConnectionFailure, ConnectionPrompt, HostKey } from '@pitter/protocol'
import type { ConnectionsStore } from './connections-store.js'

/** A private key file is no larger than this. Filters out a path pointing to some other file. */
const KEY_BYTES = 32 * 1024

export type Ask = (connectionId: string, kind: ConnectionPrompt['kind'], prompts: SshPrompt[]) => Promise<string[]>

/** Could not connect. Holds which connection it stopped at (possibly one it goes through). */
export class OpenFailed extends Error {
  constructor(
    readonly connectionId: string,
    readonly code: ConnectionFailure,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'OpenFailed'
  }
}

/** The user has to check the host key. */
export class HostKeyUnknown extends Error {
  constructor(
    readonly connectionId: string,
    readonly seen: HostKey,
    readonly previous: HostKey | undefined,
  ) {
    super('The host key must be checked')
    this.name = 'HostKeyUnknown'
  }
}

/** A borrowed SSH connection. Disconnects when all shells using it end. */
export type Held = { connectionId: string; link: SshLink; users: number; parent?: Held }

/** Opens SSH connections. Shared by several shells of one connection and by connections that go through it. */
export class SshLinks {
  private readonly live = new Map<string, Held>()

  constructor(
    private readonly store: ConnectionsStore,
    private readonly agentSocket: () => string | undefined,
  ) {}

  async take(id: string, ask: Ask): Promise<Held> {
    const live = this.live.get(id)
    if (live?.link.state === 'open') {
      live.users++
      return live
    }
    const c = this.store.get(id)
    const parent = c.via === undefined ? undefined : await this.take(c.via, ask)
    try {
      const link = await this.connect(c, parent, ask)
      const held: Held = { connectionId: id, link, users: 1, ...(parent ? { parent } : {}) }
      this.live.set(id, held)
      link.on('state', () => this.forget(id, held))
      return held
    } catch (e) {
      if (parent) this.give(parent)
      throw e
    }
  }

  /** Uses an already borrowed connection in one more place. Return it with give when done. */
  share(held: Held): Held {
    held.users++
    return held
  }

  give(held: Held): void {
    if (--held.users > 0) return
    this.forget(held.connectionId, held)
    held.link.close()
    if (held.parent) this.give(held.parent)
  }

  /** Keeps newly opened shells from reusing this connection. Shells in use are left alone. */
  forget(id: string, only?: Held): void {
    if (!only || this.live.get(id) === only) this.live.delete(id)
  }

  private async connect(c: Connection, parent: Held | undefined, ask: Ask): Promise<SshLink> {
    // Load it only when used.
    const { SshFailure, SshLink } = await import('@pitter/connections')
    const trusted = this.store.hostKey(c.id)
    try {
      // Without an accepted host key, always stop before authentication. Do not take out or ask for secrets.
      const auth: SshAuth = trusted ? await this.auth(c, ask) : { kind: 'keyboard' }
      const sock = parent && (await parent.link.openTunnel(c.host, c.port))
      const link = new SshLink(
        { host: c.host, port: c.port, user: c.user, auth, ...(trusted ? { trusted } : {}) },
        { answer: (prompts) => ask(c.id, 'server', prompts), ...(sock ? { sock } : {}) },
      )
      await link.connect()
      return link
    } catch (e) {
      if (!(e instanceof SshFailure)) throw e
      if (e.hostKey) throw new HostKeyUnknown(c.id, e.hostKey.seen, e.hostKey.previous)
      throw new OpenFailed(c.id, e.code, e.message, { cause: e })
    }
  }

  private async auth(c: Connection, ask: Ask): Promise<SshAuth> {
    if (c.auth === 'keyboard') return { kind: 'keyboard' }
    if (c.auth === 'agent') {
      const socket = this.agentSocket()
      if (!socket) throw new OpenFailed(c.id, 'auth', 'Could not find ssh-agent on this computer')
      return { kind: 'agent', socket }
    }
    const saved = await this.store.secrets(c.id)
    const askOne = async (kind: 'password' | 'passphrase') =>
      (await ask(c.id, kind, [{ prompt: '', echo: false }]))[0] ?? ''
    if (c.auth === 'password') return { kind: 'password', password: saved.password ?? (await askOne('password')) }
    const { needsPassphrase } = await import('@pitter/connections')
    const privateKey = saved.privateKey ?? (await this.readKey(c))
    const passphrase = needsPassphrase(privateKey) ? (saved.passphrase ?? (await askOne('passphrase'))) : undefined
    return { kind: 'key', privateKey, ...(passphrase === undefined ? {} : { passphrase }) }
  }

  /** Leaves the path out of errors. The text also goes to phones, and the path contains the user name. */
  private async readKey(c: Connection): Promise<string> {
    if (c.keyPath === undefined) throw new OpenFailed(c.id, 'key', 'There is no private key')
    const file = await open(c.keyPath.replace(/^~(?=[/\\])/, homedir()), 'r').catch((e: unknown) => {
      throw new OpenFailed(c.id, 'key', 'Could not open the private key file', { cause: e })
    })
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > KEY_BYTES) throw new OpenFailed(c.id, 'key', 'It is not a private key file')
      return await file.readFile('utf8')
    } finally {
      await file.close()
    }
  }
}
