// 저장한 로그인을 프로필마다 암호화한 파일 하나에 둔다. 값은 로그와 오류에 담지 않는다.
// 판단은 orca의 browser-password-{store,origin,save-decision,import-merge}.ts에서 옮겼다.
import type { PasswordFail, PasswordMerge, PasswordRow, PasswordState, SavedLogin } from '@pitter/protocol'
import { isLoopbackHost } from '@pitter/protocol'
import { siteOf } from '@pitter/server'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { Cipher } from '../login-store.js'
import type { FormKind } from './messages.js'

/** 다른 기기의 localhost인지. 주소는 이 컴퓨터의 것과 같아 보이지만 다른 서버다. 저장하지도 채우지도 않는다. */
export const isElsewhere = (away: boolean, origin: string) => away && isLoopbackHost(URL.parse(origin)?.hostname ?? '')

type Entry = SavedLogin & { password: string; note?: string }
type Data = { logins: Entry[]; never: string[] }
export class VaultError extends Error {
  constructor(readonly why: PasswordFail) {
    super(why)
  }
}

/** http(s) 주소의 출처. 쉼표가 든 호스트는 주소 여러 개를 이어 붙인 것이다. */
export function webOrigin(url: string): string | undefined {
  const u = URL.parse(url)
  return u && /^https?:$/.test(u.protocol) && !u.hostname.includes(',') ? u.origin : undefined
}
const siteKey = (origin: string) => {
  const u = new URL(origin)
  return `${u.protocol} ${u.port} ${siteOf(origin) ?? u.hostname}`
}
const recent = (a: Entry, b: Entry) => (b.usedAt ?? -1) - (a.usedAt ?? -1) || b.updatedAt - a.updatedAt
const bare = ({ password: _p, note: _n, ...login }: Entry): SavedLogin => login

export type SaveChoice =
  { to: 'none'; used?: string } | { to: 'save'; username: string } | { to: 'update'; id: string; username: string }
/** 통한 로그인을 저장할지, 바꿀지. 크롬과 같다. */
export function decideSave(saved: Entry[], login: { username: string; password: string; kind: FormKind }): SaveChoice {
  const { username, password } = login
  if (username) {
    const same = saved.find((e) => e.username === username)
    if (!same) return { to: 'save', username }
    return same.password === password ? { to: 'none', used: same.id } : { to: 'update', id: same.id, username }
  }
  // 아이디 칸이 없는 양식(다시 확인, 비밀번호 바꾸기)은 비밀번호로 맞춘다.
  const same = saved.find((e) => e.password === password)
  if (same) return { to: 'none', used: same.id }
  const only = saved.length === 1 ? saved[0] : undefined
  if (login.kind === 'change' && only) return { to: 'update', id: only.id, username: only.username }
  return { to: 'save', username: '' }
}

export class Vault {
  private data: Data = { logins: [], never: [] }
  private now: PasswordState | 'new' | 'gone' = 'new'
  private started: Promise<void> | undefined
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher | undefined,
  ) {}

  get state(): PasswordState {
    return this.now === 'new' ? 'locked' : this.now === 'gone' ? 'off' : this.now
  }

  /** 파일을 연다. 키체인이 답할 때까지 끝나지 않을 수 있다. */
  ready(): Promise<void> {
    return (this.started ??= this.load())
  }

  list(): { logins: SavedLogin[]; never: string[] } {
    const byHost = (e: Entry) => `${new URL(e.origin).host}\n${e.username}`
    const logins = this.data.logins.toSorted((a, b) => byHost(a).localeCompare(byHost(b))).map(bare)
    return { logins, never: this.data.never.toSorted() }
  }

  /** 이 출처의 것이 앞이고, 같은 사이트의 다른 주소가 뒤다. 최근에 쓴 것이 앞이다. */
  match(origin: string): { exact: Entry[]; near: Entry[] } {
    const { logins } = this.data
    if (!webOrigin(origin)) return { exact: [], near: [] }
    const key = siteKey(origin)
    return {
      exact: logins.filter((e) => e.origin === origin).sort(recent),
      near: logins.filter((e) => e.origin !== origin && siteKey(e.origin) === key).sort(recent),
    }
  }

  find(id: string): Entry | undefined {
    return this.data.logins.find((e) => e.id === id)
  }

  isNever(origin: string): boolean {
    return this.data.never.includes(origin)
  }

  add(a: { origin: string; username: string; password: string; note?: string }): Promise<void> {
    return this.change((d) => {
      if (!a.password) throw new VaultError('bad_password')
      const username = a.username.trim()
      if (d.logins.some((e) => e.origin === a.origin && e.username === username)) throw new VaultError('duplicate')
      d.logins.push(made({ ...a, username }, Date.now()))
    })
  }

  edit(id: string, a: { username?: string; password?: string; note?: string }): Promise<void> {
    return this.change((d) => {
      const e = d.logins.find((x) => x.id === id)
      if (!e) throw new VaultError('gone')
      if (a.password === '') throw new VaultError('bad_password')
      const username = a.username?.trim() ?? e.username
      if (d.logins.some((x) => x !== e && x.origin === e.origin && x.username === username))
        throw new VaultError('duplicate')
      Object.assign(e, { username, updatedAt: Date.now() }, a.password ? { password: a.password } : {})
      if (a.note === '') delete e.note
      else if (a.note !== undefined) e.note = a.note
    })
  }

  used(id: string): Promise<void> {
    return this.change((d) => {
      const e = d.logins.find((x) => x.id === id)
      if (e) e.usedAt = Date.now()
    })
  }

  remove(id: string): Promise<void> {
    return this.change((d) => void (d.logins = d.logins.filter((e) => e.id !== id)))
  }

  removeAll(): Promise<void> {
    return this.change((d) => void Object.assign(d, { logins: [], never: [] }))
  }

  never(origin: string, on: boolean): Promise<void> {
    return this.change((d) => void (d.never = [...d.never.filter((o) => o !== origin), ...(on ? [origin] : [])]))
  }

  /** 없던 것만 넣는다. 다른 비밀번호가 이미 있으면 있던 것을 둔다. */
  merge(rows: PasswordRow[]): Promise<PasswordMerge> {
    return this.change((d) => {
      const done: PasswordMerge = { imported: 0, duplicates: 0, conflicts: 0, invalid: 0 }
      const key = (origin: string, username: string) => JSON.stringify([origin, username])
      const known = new Map(d.logins.map((e) => [key(e.origin, e.username), e]))
      const now = Date.now()
      for (const { url, ...row } of rows) {
        const origin = webOrigin(url)
        const username = row.username.trim()
        const old = origin && known.get(key(origin, username))
        if (!origin || !row.password) done.invalid++
        else if (old) done[old.password === row.password ? 'duplicates' : 'conflicts']++
        else {
          const e = made({ ...row, origin, username }, now)
          d.logins.push(e)
          known.set(key(origin, username), e)
          done.imported++
        }
      }
      return done
    })
  }

  /** 열지 못한 파일은 지우지 않고 옆에 둔다. */
  startOver(): void {
    if (this.now !== 'broken') return
    if (existsSync(this.file)) renameSync(this.file, `${this.file}.broken-${Date.now()}`)
    this.now = 'ready'
  }

  /** 프로필을 지웠다. */
  drop(): void {
    this.now = 'gone'
    this.data = { logins: [], never: [] }
    rmSync(this.file, { force: true })
  }

  private async load(): Promise<void> {
    if (!this.cipher) return void (this.now = 'off')
    let data = this.data
    let state: PasswordState = 'ready'
    try {
      if (existsSync(this.file)) data = parse(await this.cipher.open(readFileSync(this.file)))
    } catch {
      console.error('[pitter] 저장한 비밀번호를 열지 못했다')
      state = 'broken'
    }
    if ((this.now as string) === 'gone') return
    this.data = data
    this.now = state
  }

  /** 하나씩 차례로 바꾼다. 파일에 적은 뒤에만 바뀐 것으로 친다. */
  private change<T>(fn: (d: Data) => T): Promise<T> {
    const work = this.queue.then(async () => {
      if (this.now !== 'ready' || !this.cipher) throw new VaultError('unavailable')
      const next = structuredClone(this.data)
      const out = fn(next)
      const temp = `${this.file}.next`
      try {
        const sealed = await this.cipher.seal(JSON.stringify({ v: 1, ...next }))
        if ((this.now as string) === 'gone') throw new VaultError('unavailable')
        writeFileSync(temp, sealed, { mode: 0o600 })
        renameSync(temp, this.file)
      } catch {
        console.error('[pitter] 비밀번호를 저장하지 못했다')
        throw new VaultError('unavailable')
      }
      this.data = next
      return out
    })
    this.queue = work.catch(() => {})
    return work
  }
}

function made(
  a: { origin: string; username: string; password: string; note?: string | undefined; createdAt?: number | undefined },
  now: number,
): Entry {
  const at = a.createdAt && a.createdAt > 0 ? Math.min(a.createdAt, now) : now
  const { origin, username, password, note } = a
  return { id: randomUUID(), origin, username, password, ...(note ? { note } : {}), createdAt: at, updatedAt: now }
}

function parse(text: string): Data {
  const v = JSON.parse(text) as { v?: unknown } & Partial<Data>
  const good = (e: Partial<Entry> | null) =>
    !!e && [e.id, e.username, e.password].every((x) => typeof x === 'string') && webOrigin(e.origin ?? '') === e.origin
  if (v.v !== 1 || !Array.isArray(v.logins) || !Array.isArray(v.never) || !v.logins.every(good))
    throw new Error('모르는 형식이다')
  return { logins: v.logins, never: v.never }
}
