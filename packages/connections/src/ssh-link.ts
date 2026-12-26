import { EventEmitter } from 'node:events'
import type { Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import type { ConnectionFailure, ConnectionState, HostKey } from '@pitter/protocol'
import ssh2 from 'ssh2'
import type { Client, ClientChannel, ConnectConfig } from 'ssh2'
import { hostKeyOf, sameHostKey } from './host-key.js'
import type { RemoteFiles } from './remote-files.js'
import { SftpFiles } from './sftp-files.js'

export type SshAuth =
  | { kind: 'password'; password: string }
  | { kind: 'key'; privateKey: string; passphrase?: string }
  /** Socket path of ssh-agent. */
  | { kind: 'agent'; socket: string }
  | { kind: 'keyboard' }

export type SshTarget = {
  host: string
  port: number
  user: string
  auth: SshAuth
  /** The host key the user has accepted. If it is missing or different, do not connect. */
  trusted?: HostKey
}

export type SshPrompt = { prompt: string; echo: boolean }

export type SshOptions = {
  /** How long to wait for the connection. Allow more for authentication where a person answers prompts. */
  readyTimeoutMs?: number
  /** Keepalive interval, and how many missed replies to tolerate. */
  keepaliveMs?: number
  keepaliveMisses?: number
  /** Answers the server's prompts (keyboard authentication). */
  answer?(prompts: SshPrompt[]): Promise<string[]>
  /** Connects over an already open path (a tunnel of another SSH connection). */
  sock?: Duplex
}

/** Why it could not connect or was disconnected. The message never contains secrets. */
export class SshFailure extends Error {
  constructor(
    readonly code: ConnectionFailure,
    message: string,
    /** When code is host_key: the key the server presented and the accepted key. */
    readonly hostKey?: { seen: HostKey; previous?: HostKey },
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'SshFailure'
  }
}

export type ShellExit = { code?: number; signal?: string }
type ShellEvents = { data: [text: string]; exit: [exit: ShellExit]; newListener: [name: string | symbol] }

/** One shell on the server (one SSH channel). The server opens the PTY. */
export class SshShell extends EventEmitter<ShellEvents> {
  private ended = false
  /** Output that arrived before a listener was attached. Keeps the greeting that comes as soon as the shell opens. */
  private early: string[] | undefined = []

  constructor(private readonly channel: ClientChannel) {
    super()
    // Decode with a buffer so that a Korean character split across two chunks does not break.
    const out = new StringDecoder('utf8')
    const say = (text: string) => {
      if (text === '') return
      if (this.early) this.early.push(text)
      else this.emit('data', text)
    }
    const push = (chunk: Buffer) => say(out.write(chunk))
    this.on('newListener', (name) => {
      if (name !== 'data' || !this.early) return
      // Deliver what was buffered after the listener is registered.
      queueMicrotask(() => {
        const held = this.early
        this.early = undefined
        if (held?.length) this.emit('data', held.join(''))
      })
    })
    channel.on('data', push)
    channel.stderr.on('data', push)
    let exit: ShellExit = {}
    channel.on('exit', (code: number | null, signal?: string) => {
      exit = { ...(typeof code === 'number' ? { code } : {}), ...(signal ? { signal } : {}) }
    })
    channel.on('close', () => {
      if (this.ended) return
      this.ended = true
      say(out.end())
      this.emit('exit', exit)
    })
  }

  get closed(): boolean {
    return this.ended
  }

  write(data: string): void {
    if (!this.ended) this.channel.write(data)
  }

  resize(cols: number, rows: number): void {
    if (!this.ended) this.channel.setWindow(rows, cols, 0, 0)
  }

  /** When the receiver falls behind, keeps the server from sending more. */
  pause(): void {
    if (this.ended) return
    this.channel.pause()
    this.channel.stderr.pause()
  }

  resume(): void {
    if (this.ended) return
    this.channel.resume()
    this.channel.stderr.resume()
  }

  close(): void {
    if (!this.ended) this.channel.close()
  }
}

const READY_MS = 20_000
/** Time to find and type a one-time code. */
const READY_ASKING_MS = 120_000
const KEEPALIVE_MS = 15_000
const KEEPALIVE_MISSES = 3

type LinkEvents = { state: [state: ConnectionState, failure: SshFailure | undefined] }

/**
 * One SSH connection. Several shells share it.
 * It only reports a disconnect. The shells on the server do not come back after reconnecting, so it never reconnects by itself.
 */
export class SshLink extends EventEmitter<LinkEvents> {
  private current: ConnectionState = 'closed'
  private client: Client | undefined
  /** If disconnected while connecting, ends the pending request. */
  private abort: (() => void) | undefined

  constructor(
    private readonly target: SshTarget,
    private readonly options: SshOptions = {},
  ) {
    super()
  }

  get state(): ConnectionState {
    return this.current
  }

  /** Connects. On failure, rejects with SshFailure. */
  connect(): Promise<void> {
    if (this.current === 'connecting' || this.current === 'open') throw new Error('Already connected or connecting')
    const { target, options } = this
    const client = new ssh2.Client()
    this.client = client
    this.set('connecting')

    return new Promise<void>((resolve, reject) => {
      let hostKey: { seen: HostKey; previous?: HostKey } | undefined
      let opened = false
      let done = false
      const fail = (failure: SshFailure) => {
        if (done) return
        done = true
        if (this.client === client) this.client = undefined
        client.destroy()
        this.set(opened ? 'closed' : 'failed', failure)
        if (!opened) reject(failure)
      }

      this.abort = () => {
        if (done) return
        done = true
        this.set('closed')
        if (!opened) reject(new SshFailure('lost', 'Disconnected before connecting'))
      }
      client.on('ready', () => {
        opened = true
        this.set('open')
        resolve()
      })
      client.on('error', (e: Error & { level?: string; code?: string }) => {
        if (hostKey) return fail(new SshFailure('host_key', hostKeyMessage(hostKey), hostKey))
        fail(opened ? lost(e) : explain(e))
      })
      client.on('close', () => {
        if (done) return
        // We disconnected.
        if (this.client !== client) return this.abort?.()
        fail(opened ? lost() : new SshFailure('network', 'The server closed the connection'))
      })
      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        const asked = prompts.map((p) => ({ prompt: p.prompt, echo: p.echo === true }))
        // Some servers accept a password only this way. Answer with the password only for a single hidden prompt.
        if (target.auth.kind === 'password')
          return finish(asked.length === 1 && !asked[0]!.echo ? [target.auth.password] : [])
        if (!options.answer) return finish([])
        options.answer(asked).then(finish, () => finish([]))
      })

      const asking = target.auth.kind === 'keyboard'
      const config: ConnectConfig = {
        host: target.host,
        port: target.port,
        username: target.user,
        readyTimeout: options.readyTimeoutMs ?? (asking ? READY_ASKING_MS : READY_MS),
        keepaliveInterval: options.keepaliveMs ?? KEEPALIVE_MS,
        keepaliveCountMax: options.keepaliveMisses ?? KEEPALIVE_MISSES,
        hostVerifier: (raw: Buffer) => {
          let seen: HostKey
          try {
            seen = hostKeyOf(raw)
          } catch {
            return false
          }
          if (target.trusted && sameHostKey(target.trusted, seen)) return true
          // Stop before authentication starts. Never send a password to an unknown server.
          hostKey = { seen, ...(target.trusted ? { previous: target.trusted } : {}) }
          return false
        },
        ...(options.sock ? { sock: options.sock } : {}),
        ...authConfig(target.auth),
      }
      try {
        client.connect(config)
      } catch (e) {
        // ssh2 throws here if it cannot read the private key.
        fail(
          new SshFailure('key', 'Could not read the private key. Check its format and passphrase', undefined, {
            cause: e,
          }),
        )
      }
    })
  }

  /** Opens a shell. Can be called several times on one connection. */
  openShell(size: { cols: number; rows: number }, term = 'xterm-256color'): Promise<SshShell> {
    const client = this.client
    if (!client || this.current !== 'open') return Promise.reject(new SshFailure('lost', 'The connection is not open'))
    return new Promise((resolve, reject) => {
      client.shell({ term, cols: size.cols, rows: size.rows }, (e, channel) => {
        if (e) reject(new SshFailure('network', 'The server did not open a shell', undefined, { cause: e }))
        else resolve(new SshShell(channel))
      })
    })
  }

  /** Opens a channel for files. Uses the same connection as the shells. */
  openFiles(): Promise<RemoteFiles> {
    const client = this.client
    if (!client || this.current !== 'open') return Promise.reject(new SshFailure('lost', 'The connection is not open'))
    return new Promise((resolve, reject) => {
      client.sftp((e, sftp) => {
        if (e)
          reject(new SshFailure('network', 'The server did not open the file feature (SFTP)', undefined, { cause: e }))
        else resolve(new SftpFiles(sftp))
      })
    })
  }

  /** A path through this server to another server. Pass it as the sock of another SshLink. */
  openTunnel(host: string, port: number): Promise<Duplex> {
    const client = this.client
    if (!client || this.current !== 'open') return Promise.reject(new SshFailure('lost', 'The connection is not open'))
    return new Promise((resolve, reject) => {
      client.forwardOut('127.0.0.1', 0, host, port, (e, channel) => {
        if (e)
          reject(new SshFailure('network', 'The intermediate server did not open the path', undefined, { cause: e }))
        else resolve(channel)
      })
    })
  }

  /** Disconnects. Open shells end with it. */
  close(): void {
    const client = this.client
    if (!client) return
    this.client = undefined
    if (this.current === 'connecting') {
      // If no socket is attached yet, no close event will come.
      client.destroy()
      this.abort?.()
    } else client.end()
  }

  private set(state: ConnectionState, failure?: SshFailure): void {
    if (this.current === state && !failure) return
    this.current = state
    this.emit('state', state, failure)
  }
}

/** Whether the private key is locked with a passphrase. An unreadable key is reported as a key error when connecting. */
export function needsPassphrase(privateKey: string): boolean {
  const parsed = ssh2.utils.parseKey(privateKey)
  return parsed instanceof Error && /encrypted/i.test(parsed.message)
}

function authConfig(auth: SshAuth): ConnectConfig {
  switch (auth.kind) {
    case 'password':
      return { password: auth.password, tryKeyboard: true }
    case 'key':
      return {
        privateKey: auth.privateKey,
        ...(auth.passphrase !== undefined ? { passphrase: auth.passphrase } : {}),
      }
    case 'agent':
      return { agent: auth.socket }
    case 'keyboard':
      return { tryKeyboard: true }
  }
}

const hostKeyMessage = (k: { previous?: HostKey }) =>
  k.previous
    ? 'The host key of the server differs from the accepted one'
    : 'This server is new. Its host key must be verified'

const lost = (cause?: Error) =>
  new SshFailure('lost', 'The connection was lost', undefined, cause ? { cause } : undefined)

/** Turns an error raised while connecting into a reason. */
function explain(e: Error & { level?: string; code?: string }): SshFailure {
  const cause = { cause: e }
  if (e.level === 'client-authentication')
    return new SshFailure('auth', 'The server did not accept the user name or credentials', undefined, cause)
  if (e.level === 'client-timeout' || e.code === 'ETIMEDOUT')
    return new SshFailure('timeout', 'The server did not answer in time', undefined, cause)
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN')
    return new SshFailure('dns', 'Could not resolve the server name to an address', undefined, cause)
  if (e.code === 'ECONNREFUSED') return new SshFailure('refused', 'The server refused the connection', undefined, cause)
  if (e.level === 'agent') return new SshFailure('auth', 'Could not get a key from ssh-agent', undefined, cause)
  return new SshFailure('network', 'Could not connect to the server', undefined, cause)
}
