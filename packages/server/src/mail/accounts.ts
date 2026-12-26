import { randomUUID } from 'node:crypto'
import type { MailAccountCreate } from '@pitter/protocol'
import type { SecretBox } from '../shared/secret-box.js'
import type { SavedMailAccount } from '../storage/records.js'
import type { Store } from '../storage/store.js'
import { MailFailed, MailRefused } from './errors.js'

type Tables = Pick<Store, 'mailAccounts' | 'mailSecrets' | 'transaction'>

/** The saved accounts. App passwords are stored locked, or kept in memory when there is no keychain. */
export class MailAccounts {
  private readonly items = new Map<string, SavedMailAccount>()
  private readonly locked = new Map<string, string>()
  private readonly inMemory = new Map<string, string>()

  constructor(
    private readonly store: Tables,
    private readonly box: SecretBox | undefined,
    private readonly now: () => number = Date.now,
  ) {
    for (const a of store.mailAccounts.list()) this.items.set(a.id, a)
    for (const s of store.mailSecrets.list()) this.locked.set(s.id, s.password)
  }

  /** True when passwords are gone after a restart. */
  get temporary(): boolean {
    return !this.box
  }

  list(): SavedMailAccount[] {
    return [...this.items.values()]
  }

  get(id: string): SavedMailAccount {
    const a = this.items.get(id)
    if (!a) throw new MailRefused('not_found', 'There is no such mail account.')
    return a
  }

  checkNew({ provider, address }: Pick<MailAccountCreate, 'provider' | 'address'>): void {
    const same = (a: SavedMailAccount) => a.provider === provider && a.address.toLowerCase() === address.toLowerCase()
    if (this.list().some(same)) throw new MailRefused('conflict', 'This mail account is already connected.')
  }

  async create({ password, ...rest }: MailAccountCreate): Promise<SavedMailAccount> {
    const sealed = await this.seal(password)
    this.checkNew(rest)
    const account: SavedMailAccount = { ...rest, id: randomUUID(), createdAt: this.now() }
    this.store.transaction(() => {
      this.store.mailAccounts.save(account.id, account, account.createdAt)
      if (sealed !== undefined)
        this.store.mailSecrets.save(account.id, { id: account.id, password: sealed }, account.createdAt)
    })
    this.items.set(account.id, account)
    this.remember(account.id, password, sealed)
    return account
  }

  rename(id: string, patch: { label?: string | undefined; color?: string | undefined }): void {
    const { label, color } = patch
    const next = { ...this.get(id), ...(label ? { label } : {}), ...(color ? { color } : {}) }
    this.store.mailAccounts.save(id, next, next.createdAt)
    this.items.set(id, next)
  }

  async setPassword(id: string, password: string): Promise<void> {
    const sealed = await this.seal(password)
    // The account may have been removed while the keychain was asked.
    this.get(id)
    if (sealed !== undefined) this.store.mailSecrets.save(id, { id, password: sealed }, this.now())
    this.remember(id, password, sealed)
  }

  remove(id: string): void {
    this.get(id)
    this.store.transaction(() => {
      this.store.mailAccounts.delete(id)
      this.store.mailSecrets.delete(id)
    })
    this.items.delete(id)
    this.locked.delete(id)
    this.inMemory.delete(id)
  }

  /** For signing in only. Never send it to a screen or a log. */
  async password(id: string): Promise<string> {
    const kept = this.inMemory.get(id)
    if (kept !== undefined) return kept
    const sealed = this.locked.get(id)
    if (sealed === undefined || !this.box) throw new MailFailed('secret')
    try {
      return await this.box.open(Buffer.from(sealed, 'base64'))
    } catch {
      throw new MailFailed('secret')
    }
  }

  private async seal(password: string): Promise<string | undefined> {
    if (!this.box) return undefined
    try {
      return (await this.box.seal(password)).toString('base64')
    } catch {
      throw new MailFailed('secret')
    }
  }

  private remember(id: string, password: string, sealed: string | undefined): void {
    if (sealed === undefined) this.inMemory.set(id, password)
    else this.locked.set(id, sealed)
  }
}
