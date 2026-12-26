import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { SshAuth, SshLink, SshPrompt } from '@pitter/connections'
import type { Connection, ConnectionFailure, ConnectionPrompt, HostKey } from '@pitter/protocol'
import type { ConnectionsStore } from './connections-store.js'

/** 개인 키 파일은 이보다 크지 않다. 다른 파일을 잘못 가리킨 것을 가려낸다. */
const KEY_BYTES = 32 * 1024

export type Ask = (connectionId: string, kind: ConnectionPrompt['kind'], prompts: SshPrompt[]) => Promise<string[]>

/** 붙지 못했다. 어느 연결(거쳐 가는 연결일 수 있다)에서 멈췄는지 담는다. */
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

/** 호스트 키를 사용자가 확인해야 한다. */
export class HostKeyUnknown extends Error {
  constructor(
    readonly connectionId: string,
    readonly seen: HostKey,
    readonly previous: HostKey | undefined,
  ) {
    super('호스트 키를 확인해야 한다')
    this.name = 'HostKeyUnknown'
  }
}

/** 빌려 쓰는 SSH 연결. 쓰는 셸이 모두 끝나면 끊는다. */
export type Held = { connectionId: string; link: SshLink; users: number; parent?: Held }

/** SSH 연결을 연다. 한 연결의 셸 여럿과, 그 연결을 거쳐 가는 연결이 함께 쓴다. */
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

  /** 이미 빌린 연결을 한 곳에서 더 쓴다. 다 쓰면 give로 돌려준다. */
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

  /** 새로 여는 셸이 이 연결을 다시 쓰지 않게 한다. 쓰던 셸은 그대로 둔다. */
  forget(id: string, only?: Held): void {
    if (!only || this.live.get(id) === only) this.live.delete(id)
  }

  private async connect(c: Connection, parent: Held | undefined, ask: Ask): Promise<SshLink> {
    // 쓸 때만 불러온다.
    const { SshFailure, SshLink } = await import('@pitter/connections')
    const trusted = this.store.hostKey(c.id)
    try {
      // 받아 둔 호스트 키가 없으면 인증 전에 반드시 멈춘다. 비밀값을 꺼내거나 묻지 않는다.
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
      if (!socket) throw new OpenFailed(c.id, 'auth', '이 컴퓨터에서 ssh-agent를 찾지 못했다')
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

  /** 오류에 경로를 넣지 않는다. 폰에도 가는 글이고 경로에 사용자 이름이 들어 있다. */
  private async readKey(c: Connection): Promise<string> {
    if (c.keyPath === undefined) throw new OpenFailed(c.id, 'key', '개인 키가 없다')
    const file = await open(c.keyPath.replace(/^~(?=[/\\])/, homedir()), 'r').catch((e: unknown) => {
      throw new OpenFailed(c.id, 'key', '개인 키 파일을 열지 못했다', { cause: e })
    })
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > KEY_BYTES) throw new OpenFailed(c.id, 'key', '개인 키 파일이 아니다')
      return await file.readFile('utf8')
    } finally {
      await file.close()
    }
  }
}
