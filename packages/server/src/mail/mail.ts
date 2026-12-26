import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import type { CleanerOptions, MailCleaner, MailEndpoint, MailReader, MessageRow } from '@pitter/mail'
import type {
  MailAccount,
  MailAccountCreate,
  MailAccountUpdate,
  MailAttachment,
  MailBody,
  MailFailure,
  MailPage,
  MailProvider,
  MailRow,
  MailSearchResult,
} from '@pitter/protocol'
import type { SecretBox } from '../shared/secret-box.js'
import type { SavedMailAccount } from '../storage/records.js'
import type { Store } from '../storage/store.js'
import { MailAccounts } from './accounts.js'
import { failureOf, MailFailed, MailRefused } from './errors.js'
import { MailDb, type Position } from './mail-db.js'
import { AccountSync, KEEP_MS, type SyncTimes } from './sync.js'

const PAGE = 50
const SEARCH_LIMIT = 100
const SEARCH_MS = 15_000
const BODIES = 20
const BODY_BYTES = 20_000_000
const NOTIFY_MS = 200

export type MailOptions = {
  store: Pick<Store, 'mailAccounts' | 'mailSecrets' | 'transaction'>
  box: SecretBox | undefined
  dataDir: string
  cleaner: CleanerOptions
  log(line: string): void
  now?: () => number
  /** Test servers. */
  endpoints?: Partial<Record<MailProvider, MailEndpoint>>
  times?: Partial<SyncTimes>
  searchMs?: number
}

const loadMail = () => import('@pitter/mail')

type At = { accountId: string; validity: string; uid: number }
const idOf = ({ accountId, validity, uid }: At) => `${accountId}.${validity}.${uid}`
function parseId(id: string): At {
  const m = /^([\w-]{1,64})\.(\d{1,20})\.(\d{1,10})$/.exec(id)
  if (!m) throw new MailRefused('not_found', 'There is no such message.')
  return { accountId: m[1]!, validity: m[2]!, uid: Number(m[3]) }
}

export function parsePosition(text: string): Position | undefined {
  const m = /^(\d{1,16})\.([\w-]{1,64})\.(\d{1,10})$/.exec(text)
  return m ? { at: Number(m[1]), accountId: m[2]!, uid: Number(m[3]) } : undefined
}

/** Read-only mail of several accounts. Emits 'changed' when the accounts or the list changed. */
export class MailService extends EventEmitter<{ changed: [] }> {
  private readonly accounts: MailAccounts
  private readonly syncs = new Map<string, AccountSync>()
  private readonly bodies = new Map<string, { body: MailBody; size: number }>()
  private readonly now: () => number
  private db: MailDb | undefined
  private cleaner: MailCleaner | undefined
  private notice: NodeJS.Timeout | undefined
  private closed = false

  constructor(private readonly opts: MailOptions) {
    super()
    this.now = opts.now ?? Date.now
    this.accounts = new MailAccounts(opts.store, opts.box, this.now)
  }

  /** Starts reading in the background. Without accounts nothing is opened or loaded. */
  start(): void {
    const accounts = this.accounts.list()
    if (!accounts.length) return
    this.cache().prune(
      this.now() - KEEP_MS,
      accounts.map((a) => a.id),
    )
    for (const a of accounts) this.sync(a)
  }

  list(): MailAccount[] {
    return this.accounts.list().map((a) => this.view(a))
  }

  /** Signs in first and saves only when that worked. */
  async create(input: MailAccountCreate): Promise<MailAccount> {
    this.accounts.checkNew(input)
    await this.verify(input)
    const account = await this.accounts.create(input)
    this.sync(account)
    this.changed()
    return this.view(account)
  }

  async update(id: string, { password, ...rest }: MailAccountUpdate): Promise<MailAccount> {
    const account = this.accounts.get(id)
    if (password !== undefined) {
      await this.verify({ ...account, password })
      await this.accounts.setPassword(id, password)
    }
    this.accounts.rename(id, rest)
    if (password !== undefined) this.syncs.get(id)?.restart()
    this.changed()
    return this.view(this.accounts.get(id))
  }

  remove(id: string): void {
    this.accounts.remove(id)
    this.syncs.get(id)?.stop()
    this.syncs.delete(id)
    this.cache().prune(
      0,
      this.accounts.list().map((a) => a.id),
    )
    for (const key of this.bodies.keys()) if (key.startsWith(`${id}.`)) this.bodies.delete(key)
    this.changed()
  }

  page(accountId?: string, before?: Position): MailPage {
    if (accountId !== undefined) this.accounts.get(accountId)
    const accounts = this.list()
    if (!accounts.length) return { rows: [], accounts }
    const found = this.cache().page(PAGE + 1, accountId, before)
    const rows = found.slice(0, PAGE).map(({ uid, validity, ...row }) => ({
      ...row,
      id: idOf({ accountId: row.accountId, validity, uid }),
    }))
    const last = found[PAGE - 1]
    return {
      rows,
      accounts,
      ...(found.length > PAGE && last ? { next: `${last.at}.${last.accountId}.${last.uid}` } : {}),
    }
  }

  async open(id: string, remoteImages: boolean): Promise<MailBody> {
    const key = `${id}|${remoteImages}`
    const kept = this.bodies.get(key)
    if (kept) {
      // Opened again, so it is the last to go.
      this.bodies.delete(key)
      this.bodies.set(key, kept)
      return kept.body
    }
    const { reader, at } = this.message(id)
    const m = await reader.open(at.uid)
    if (!m) throw new MailRefused('not_found', 'This message is no longer in the inbox.')
    const { texts, images, to, attachments, truncated } = m
    this.cleaner ??= new (await loadMail()).MailCleaner(this.opts.cleaner)
    const { html, blockedImages } = await this.cleaner.clean({ texts, images, remoteImages })
    const body = { row: this.row(at, m.row), to, html, blockedImages, truncated, attachments }
    // The account may have been removed while the message was read.
    if (this.syncs.has(at.accountId)) this.keep(key, body)
    return body
  }

  async attachment(id: string, part: string): Promise<{ file: MailAttachment; content: Readable }> {
    const { reader, at } = this.message(id)
    const found = await reader.attachment(at.uid, part)
    if (!found) throw new MailRefused('not_found', 'There is no such attachment.')
    return found
  }

  /** Searches on the services. One slow or failed account does not hide the results of the others. */
  async search(text: string, accountId?: string): Promise<MailSearchResult> {
    const targets = accountId === undefined ? this.accounts.list() : [this.accounts.get(accountId)]
    const failed: { accountId: string; failure: MailFailure }[] = []
    const more: string[] = []
    const rows = await Promise.all(
      targets.map(async ({ id }): Promise<MailRow[]> => {
        const sync = this.syncs.get(id)
        try {
          const reader = sync?.use()
          if (!reader) return []
          const { validity } = reader
          const hits = await this.limited(reader.search(text, SEARCH_LIMIT), () => sync?.restart())
          if (hits.more) more.push(id)
          return hits.rows.map((r) => this.row({ accountId: id, validity, uid: r.uid }, r))
        } catch (e) {
          const failure = failureOf(e)
          if (!failure) throw e
          failed.push({ accountId: id, failure })
          return []
        }
      }),
    )
    return { rows: rows.flat().sort((a, b) => b.at - a.at), failed, more }
  }

  /** The computer woke up. Old connections look open but are dead. */
  wake(): void {
    for (const s of this.syncs.values()) s.wake()
  }

  close(): void {
    this.closed = true
    clearTimeout(this.notice)
    for (const s of this.syncs.values()) s.stop()
    this.syncs.clear()
    this.cleaner?.close()
    this.db?.close()
    this.db = undefined
  }

  private cache(): MailDb {
    return (this.db ??= new MailDb(join(this.opts.dataDir, 'mail.db')))
  }

  private async reader(a: { provider: MailProvider; address: string }, password: string, signal?: AbortSignal) {
    const { ENDPOINTS, openReader } = await loadMail()
    const endpoint = this.opts.endpoints?.[a.provider] ?? ENDPOINTS[a.provider]
    return openReader(endpoint, { address: a.address, password }, signal)
  }

  private async verify(a: { provider: MailProvider; address: string; password: string }): Promise<void> {
    ;(await this.reader(a, a.password)).close()
  }

  private sync(account: SavedMailAccount): void {
    if (this.closed) return
    const { id } = account
    const sync = new AccountSync({
      accountId: id,
      open: async (signal) => this.reader(account, await this.accounts.password(id), signal),
      db: this.cache(),
      changed: () => this.changed(),
      log: this.opts.log,
      now: this.now,
      ...(this.opts.times ? { times: this.opts.times } : {}),
    })
    this.syncs.set(id, sync)
    sync.restart()
  }

  private view(a: SavedMailAccount): MailAccount {
    const status = this.syncs.get(a.id)?.status ?? { state: 'connecting', syncing: true }
    const syncedAt = this.cache().syncedAt(a.id)
    return { ...a, ...status, temporary: this.accounts.temporary, ...(syncedAt === undefined ? {} : { syncedAt }) }
  }

  private message(id: string): { reader: MailReader; at: At } {
    const at = parseId(id)
    this.accounts.get(at.accountId)
    const sync = this.syncs.get(at.accountId)
    if (!sync) throw new MailFailed('lost')
    const reader = sync.use()
    // After renumbering, the same number can be another message.
    if (reader.validity !== at.validity) throw new MailRefused('not_found', 'This message is no longer in the inbox.')
    return { reader, at }
  }

  private row(at: At, { uid: _uid, ...row }: MessageRow): MailRow {
    return { ...row, accountId: at.accountId, id: idOf(at) }
  }

  private keep(key: string, body: MailBody): void {
    const size = body.html.length * 2
    if (size > BODY_BYTES) return
    this.bodies.set(key, { body, size })
    let total = 0
    for (const b of this.bodies.values()) total += b.size
    for (const [old, b] of this.bodies) {
      if (this.bodies.size <= BODIES && total <= BODY_BYTES) break
      this.bodies.delete(old)
      total -= b.size
    }
  }

  private async limited<T>(work: Promise<T>, onLate: () => void): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new MailFailed('timeout'))
        // The unanswered command would hold up everything behind it.
        onLate()
      }, this.opts.searchMs ?? SEARCH_MS)
    })
    try {
      return await Promise.race([work, late])
    } finally {
      clearTimeout(timer)
    }
  }

  private changed(): void {
    if (this.closed) return
    this.notice ??= setTimeout(() => {
      this.notice = undefined
      this.emit('changed')
    }, NOTIFY_MS)
  }
}
