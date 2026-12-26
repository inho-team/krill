import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Connection, ConnectionCreate, ConnectionSecrets, ConnectionUpdate, HostKey } from '@pitter/protocol'
import type { SavedConnection, SavedHostKey, SavedSecrets, SecretName } from '../storage/records.js'
import type { Store } from '../storage/store.js'

type ConnectionTables = Pick<Store, 'connections' | 'connectionSecrets' | 'connectionHostKeys'>

/** 비밀값을 잠그고 여는 곳(설치한 앱에서는 키체인). */
export type SecretBox = { seal(text: string): Promise<Buffer>; open(data: Buffer): Promise<string> }

export class ConnectionRefused extends Error {
  constructor(
    readonly code: 'not_found' | 'bad_input' | 'no_keychain' | 'in_use' | 'secret_unreadable',
    message: string,
  ) {
    super(message)
    this.name = 'ConnectionRefused'
  }
}

const SECRET_NAMES = ['password', 'privateKey', 'passphrase'] as const satisfies readonly SecretName[]

/** 호스트 키는 서버 주소마다 하나다. 같은 서버를 가리키는 연결들이 함께 쓴다. */
const endpoint = (c: { host: string; port: number }) => `[${c.host.toLowerCase()}]:${c.port}`

/**
 * 연결 목록(Pitter 고유 상태). 바뀌면 'changed'를, 지우면 'removed'도 알린다.
 * 비밀값은 잠근 채로만 저장하고 화면에는 있는지만 알린다.
 */
export class ConnectionsStore extends EventEmitter<{ changed: []; removed: [id: string] }> {
  private readonly items = new Map<string, SavedConnection>()
  private readonly sealed = new Map<string, SavedSecrets>()
  private readonly hostKeys = new Map<string, SavedHostKey>()

  constructor(
    private readonly store: ConnectionTables,
    /** 없으면 비밀값을 저장하지 않는다(개발 실행). */
    private readonly box: SecretBox | undefined,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {
    super()
    for (const c of store.connections.list()) this.items.set(c.id, c)
    for (const s of store.connectionSecrets.list()) this.sealed.set(s.id, s)
    for (const k of store.connectionHostKeys.list()) this.hostKeys.set(k.id, k)
  }

  list(): Connection[] {
    return [...this.items.values()].map((c) => this.view(c))
  }

  get(id: string): Connection {
    return this.view(this.saved(id))
  }

  async create(input: ConnectionCreate): Promise<Connection> {
    const sealed = await this.seal(input.secrets ?? {})
    const { secrets: _secrets, ...rest } = input
    const c: SavedConnection = { ...rest, id: this.newId(), createdAt: this.now() }
    this.check(c, sealed)
    this.items.set(c.id, c)
    this.store.connections.save(c.id, c, c.createdAt)
    this.saveSecrets(c.id, sealed)
    this.emit('changed')
    return this.view(c)
  }

  async update(id: string, patch: ConnectionUpdate): Promise<Connection> {
    this.saved(id)
    const { secrets, ...fields } = patch
    const fresh = await this.seal(secrets ?? {})
    // 잠그는 동안 지워졌을 수 있으므로 다시 읽는다.
    const before = this.saved(id)
    const next: SavedConnection = { ...before }
    for (const [name, value] of Object.entries(fields) as [keyof SavedConnection, unknown][]) {
      if (value === null) delete next[name]
      else if (value !== undefined) Object.assign(next, { [name]: value })
    }
    const sealed: SavedSecrets = { ...this.sealed.get(id), ...fresh, id }
    for (const name of SECRET_NAMES) if (secrets?.[name] === null) delete sealed[name]
    this.check(next, sealed)
    this.items.set(id, next)
    this.store.connections.save(id, next, next.createdAt)
    this.saveSecrets(id, sealed)
    if (endpoint(before) !== endpoint(next)) this.dropUnusedHostKey(endpoint(before))
    this.emit('changed')
    return this.view(next)
  }

  /** 지운다. 비밀값도 지우고, 다른 연결이 쓰지 않는 호스트 키도 지운다. */
  remove(id: string): void {
    const c = this.saved(id)
    const user = [...this.items.values()].find((x) => x.via === id)
    if (user) throw new ConnectionRefused('in_use', `"${user.name}" 연결이 이 연결을 거쳐 간다. 먼저 그 연결을 고친다.`)
    this.items.delete(id)
    this.store.connections.delete(id)
    this.saveSecrets(id, {})
    this.dropUnusedHostKey(endpoint(c))
    this.emit('removed', id)
    this.emit('changed')
  }

  /** 붙을 때 쓰는 비밀값. 서버 안에서만 쓰고 화면이나 로그로 내보내지 않는다. */
  async secrets(id: string): Promise<ConnectionSecrets> {
    this.saved(id)
    const sealed = this.sealed.get(id)
    const out: ConnectionSecrets = {}
    for (const name of SECRET_NAMES) {
      const value = sealed?.[name]
      if (value === undefined) continue
      if (!this.box) throw new ConnectionRefused('no_keychain', '키체인을 쓸 수 없어 저장한 비밀값을 열지 못한다.')
      try {
        out[name] = await this.box.open(Buffer.from(value, 'base64'))
      } catch {
        throw new ConnectionRefused('secret_unreadable', '저장한 비밀값을 열지 못했다. 다시 입력해 저장한다.')
      }
    }
    return out
  }

  /** Reseals the stored secrets one by one. Secrets edited or removed meanwhile are left alone. */
  async reseal(change: (data: Buffer) => Promise<Buffer | undefined>): Promise<void> {
    for (const id of this.sealed.keys())
      for (const name of SECRET_NAMES) {
        const before = this.sealed.get(id)?.[name]
        if (before === undefined) continue
        const next = await change(Buffer.from(before, 'base64'))
        const now = this.sealed.get(id)
        if (next && now?.[name] === before) this.saveSecrets(id, { ...now, [name]: next.toString('base64') })
      }
  }

  /** 사용자가 받아 둔 호스트 키. */
  hostKey(id: string): HostKey | undefined {
    return this.hostKeys.get(endpoint(this.saved(id)))?.key
  }

  /** 사용자가 확인한 호스트 키를 받아 둔다. 바뀐 키를 받아들이면 옛 키를 덮어쓴다. */
  trustHostKey(id: string, key: HostKey): void {
    const at = endpoint(this.saved(id))
    const doc: SavedHostKey = { id: at, key, trustedAt: this.now() }
    this.hostKeys.set(at, doc)
    this.store.connectionHostKeys.save(at, doc, doc.trustedAt)
  }

  private saved(id: string): SavedConnection {
    const c = this.items.get(id)
    if (!c) throw new ConnectionRefused('not_found', '연결을 찾을 수 없다.')
    return c
  }

  private view(c: SavedConnection): Connection {
    const s = this.sealed.get(c.id)
    return {
      ...c,
      saved: {
        password: s?.password !== undefined,
        privateKey: s?.privateKey !== undefined,
        passphrase: s?.passphrase !== undefined,
      },
    }
  }

  /** 새 비밀값을 잠근다. 키체인이 없으면 평문으로 대신 저장하지 않고 거절한다. */
  private async seal(
    secrets: Partial<Record<SecretName, string | null>>,
  ): Promise<Partial<Record<SecretName, string>>> {
    const out: Partial<Record<SecretName, string>> = {}
    for (const name of SECRET_NAMES) {
      const value = secrets[name]
      if (typeof value !== 'string') continue
      if (!this.box)
        throw new ConnectionRefused(
          'no_keychain',
          '키체인을 쓸 수 없어 비밀값을 저장하지 않는다. 설치한 앱에서 저장한다.',
        )
      out[name] = (await this.box.seal(value)).toString('base64')
    }
    return out
  }

  private saveSecrets(id: string, sealed: Partial<Record<SecretName, string>>): void {
    const doc: SavedSecrets = { id }
    for (const name of SECRET_NAMES) if (sealed[name] !== undefined) doc[name] = sealed[name]
    if (Object.keys(doc).length === 1) {
      this.sealed.delete(id)
      this.store.connectionSecrets.delete(id)
      return
    }
    this.sealed.set(id, doc)
    this.store.connectionSecrets.save(id, doc, this.now())
  }

  private dropUnusedHostKey(at: string): void {
    if ([...this.items.values()].some((c) => endpoint(c) === at)) return
    if (this.hostKeys.delete(at)) this.store.connectionHostKeys.delete(at)
  }

  /** 고친 결과가 말이 되는지 본다. */
  private check(c: SavedConnection, sealed: Partial<Record<SecretName, string>>): void {
    if (c.auth === 'key' && c.keyPath === undefined && sealed.privateKey === undefined)
      throw new ConnectionRefused('bad_input', '개인 키 파일의 경로나 내용이 필요하다.')
    const seen = new Set([c.id])
    for (let via = c.via; via !== undefined;) {
      if (seen.has(via)) throw new ConnectionRefused('bad_input', '거쳐 가는 연결이 자기 자신으로 돌아온다.')
      seen.add(via)
      const hop = via === c.id ? c : this.items.get(via)
      if (!hop) throw new ConnectionRefused('bad_input', '거쳐 갈 연결을 찾을 수 없다.')
      if (hop.kind !== 'ssh') throw new ConnectionRefused('bad_input', 'SSH 연결만 거쳐 갈 수 있다.')
      via = hop.via
    }
  }
}
