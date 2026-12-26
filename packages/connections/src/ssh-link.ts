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
  /** ssh-agent의 소켓 경로. */
  | { kind: 'agent'; socket: string }
  | { kind: 'keyboard' }

export type SshTarget = {
  host: string
  port: number
  user: string
  auth: SshAuth
  /** 사용자가 받아 둔 호스트 키. 없거나 다르면 붙지 않는다. */
  trusted?: HostKey
}

export type SshPrompt = { prompt: string; echo: boolean }

export type SshOptions = {
  /** 붙을 때까지 기다리는 시간. 묻는 말에 사람이 답하는 인증은 더 길게 준다. */
  readyTimeoutMs?: number
  /** 살아 있는지 묻는 간격과, 답이 없어도 참는 횟수. */
  keepaliveMs?: number
  keepaliveMisses?: number
  /** 서버가 묻는 말에 답한다(keyboard 인증). */
  answer?(prompts: SshPrompt[]): Promise<string[]>
  /** 이미 열린 길(다른 SSH 연결의 터널) 위에서 붙는다. */
  sock?: Duplex
}

/** 붙지 못했거나 끊긴 이유. 글에는 비밀값을 넣지 않는다. */
export class SshFailure extends Error {
  constructor(
    readonly code: ConnectionFailure,
    message: string,
    /** code가 host_key일 때 서버가 내민 키와 받아 둔 키. */
    readonly hostKey?: { seen: HostKey; previous?: HostKey },
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'SshFailure'
  }
}

export type ShellExit = { code?: number; signal?: string }
type ShellEvents = { data: [text: string]; exit: [exit: ShellExit]; newListener: [name: string | symbol] }

/** 서버의 셸 하나(SSH 채널 하나). PTY는 서버가 연다. */
export class SshShell extends EventEmitter<ShellEvents> {
  private ended = false
  /** 듣는 곳이 붙기 전에 온 출력. 셸을 열자마자 오는 인사말을 잃지 않는다. */
  private early: string[] | undefined = []

  constructor(private readonly channel: ClientChannel) {
    super()
    // 한글 한 글자가 두 조각으로 나뉘어 와도 깨지지 않게 모아 푼다.
    const out = new StringDecoder('utf8')
    const say = (text: string) => {
      if (text === '') return
      if (this.early) this.early.push(text)
      else this.emit('data', text)
    }
    const push = (chunk: Buffer) => say(out.write(chunk))
    this.on('newListener', (name) => {
      if (name !== 'data' || !this.early) return
      // 듣는 곳이 등록된 다음에 모아 둔 것을 준다.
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

  /** 받는 쪽이 밀리면 서버가 더 보내지 않게 한다. */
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
/** 일회용 코드를 찾아 입력하는 시간. */
const READY_ASKING_MS = 120_000
const KEEPALIVE_MS = 15_000
const KEEPALIVE_MISSES = 3

type LinkEvents = { state: [state: ConnectionState, failure: SshFailure | undefined] }

/**
 * SSH 연결 하나. 셸 여러 개가 이 연결을 함께 쓴다.
 * 끊기면 알리기만 한다. 다시 붙어도 서버의 셸은 돌아오지 않으므로 스스로 다시 붙지 않는다.
 */
export class SshLink extends EventEmitter<LinkEvents> {
  private current: ConnectionState = 'closed'
  private client: Client | undefined
  /** 붙는 중에 끊으면 기다리던 요청을 끝낸다. */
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

  /** 붙는다. 실패하면 SshFailure로 거절한다. */
  connect(): Promise<void> {
    if (this.current === 'connecting' || this.current === 'open') throw new Error('이미 붙었거나 붙는 중이다')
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
        if (!opened) reject(new SshFailure('lost', '붙기 전에 끊었다'))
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
        // 우리가 끊었다.
        if (this.client !== client) return this.abort?.()
        fail(opened ? lost() : new SshFailure('network', '서버가 연결을 닫았다'))
      })
      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        const asked = prompts.map((p) => ({ prompt: p.prompt, echo: p.echo === true }))
        // 비밀번호를 이 방식으로만 받는 서버가 있다. 가리고 묻는 말 하나에만 비밀번호로 답한다.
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
          // 인증을 시작하기 전에 멈춘다. 모르는 서버에 비밀번호를 보내지 않는다.
          hostKey = { seen, ...(target.trusted ? { previous: target.trusted } : {}) }
          return false
        },
        ...(options.sock ? { sock: options.sock } : {}),
        ...authConfig(target.auth),
      }
      try {
        client.connect(config)
      } catch (e) {
        // ssh2는 개인 키를 읽지 못하면 여기서 던진다.
        fail(new SshFailure('key', '개인 키를 읽지 못했다. 형식과 암호를 확인한다', undefined, { cause: e }))
      }
    })
  }

  /** 셸을 연다. 한 연결에서 여러 번 열 수 있다. */
  openShell(size: { cols: number; rows: number }, term = 'xterm-256color'): Promise<SshShell> {
    const client = this.client
    if (!client || this.current !== 'open') return Promise.reject(new SshFailure('lost', '연결이 열려 있지 않다'))
    return new Promise((resolve, reject) => {
      client.shell({ term, cols: size.cols, rows: size.rows }, (e, channel) => {
        if (e) reject(new SshFailure('network', '서버가 셸을 열어 주지 않았다', undefined, { cause: e }))
        else resolve(new SshShell(channel))
      })
    })
  }

  /** 파일용 채널을 연다. 셸과 같은 연결을 쓴다. */
  openFiles(): Promise<RemoteFiles> {
    const client = this.client
    if (!client || this.current !== 'open') return Promise.reject(new SshFailure('lost', '연결이 열려 있지 않다'))
    return new Promise((resolve, reject) => {
      client.sftp((e, sftp) => {
        if (e) reject(new SshFailure('network', '서버가 파일 기능(SFTP)을 열어 주지 않았다', undefined, { cause: e }))
        else resolve(new SftpFiles(sftp))
      })
    })
  }

  /** 이 서버를 거쳐 다른 서버로 가는 길. 다른 SshLink의 sock으로 넘긴다. */
  openTunnel(host: string, port: number): Promise<Duplex> {
    const client = this.client
    if (!client || this.current !== 'open') return Promise.reject(new SshFailure('lost', '연결이 열려 있지 않다'))
    return new Promise((resolve, reject) => {
      client.forwardOut('127.0.0.1', 0, host, port, (e, channel) => {
        if (e) reject(new SshFailure('network', '거쳐 가는 서버가 길을 열어 주지 않았다', undefined, { cause: e }))
        else resolve(channel)
      })
    })
  }

  /** 끊는다. 열린 셸도 함께 끝난다. */
  close(): void {
    const client = this.client
    if (!client) return
    this.client = undefined
    if (this.current === 'connecting') {
      // 아직 소켓이 붙지 않았으면 닫힘 알림이 오지 않는다.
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

/** 암호로 잠근 개인 키인가. 읽지 못하는 키는 붙을 때 key 오류로 알린다. */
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
  k.previous ? '서버의 호스트 키가 받아 둔 것과 다르다' : '처음 보는 서버다. 호스트 키를 확인해야 한다'

const lost = (cause?: Error) => new SshFailure('lost', '연결이 끊겼다', undefined, cause ? { cause } : undefined)

/** 붙는 중에 난 오류를 이유로 바꾼다. */
function explain(e: Error & { level?: string; code?: string }): SshFailure {
  const cause = { cause: e }
  if (e.level === 'client-authentication')
    return new SshFailure('auth', '서버가 사용자 이름이나 인증 정보를 받지 않았다', undefined, cause)
  if (e.level === 'client-timeout' || e.code === 'ETIMEDOUT')
    return new SshFailure('timeout', '시간 안에 서버의 답이 없다', undefined, cause)
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN')
    return new SshFailure('dns', '서버 이름을 주소로 바꾸지 못했다', undefined, cause)
  if (e.code === 'ECONNREFUSED') return new SshFailure('refused', '서버가 연결을 거절했다', undefined, cause)
  if (e.level === 'agent') return new SshFailure('auth', 'ssh-agent에서 키를 받지 못했다', undefined, cause)
  return new SshFailure('network', '서버에 붙지 못했다', undefined, cause)
}
