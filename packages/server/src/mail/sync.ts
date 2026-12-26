import type { MailReader } from '@pitter/mail'
import type { MailAccountState, MailFailure } from '@pitter/protocol'
import { failureOf, MailFailed } from './errors.js'
import type { MailDb } from './mail-db.js'

export const KEEP_MS = 90 * 86_400_000
const BATCH = 200

export type SyncTimes = {
  /** Reads the unread marks again. Not every service reports a change to them. */
  pollMs: number
  /** Collects several notices from the service into one look. */
  settleMs: number
  retryMs: number
  retryMaxMs: number
}
export const TIMES: SyncTimes = { pollMs: 5 * 60_000, settleMs: 300, retryMs: 5000, retryMaxMs: 5 * 60_000 }

export type SyncStatus = {
  state: MailAccountState
  failure?: MailFailure
  syncing: boolean
}

type Options = {
  accountId: string
  open(signal: AbortSignal): Promise<MailReader>
  db: MailDb
  changed(): void
  log(line: string): void
  now(): number
  times?: Partial<SyncTimes>
}

/** Keeps one connection to an account and the cached list equal to its inbox. */
export class AccountSync {
  private current: SyncStatus = { state: 'connecting', syncing: true }
  private reader: MailReader | undefined
  /** Work that started under an older turn must not write anything any more. */
  private turn = 0
  private abort: AbortController | undefined
  private timer: NodeJS.Timeout | undefined
  private failures = 0
  private readonly times: SyncTimes

  constructor(private readonly opts: Options) {
    this.times = { ...TIMES, ...opts.times }
  }

  get status(): SyncStatus {
    return this.current
  }

  /** Connects anew: at the start, after sleep, and with a new password. */
  restart(): void {
    this.failures = 0
    this.set({ state: 'connecting', syncing: true })
    void this.connect()
  }

  /** After sleep. A refused password is left alone, because trying it again can lock the account. */
  wake(): void {
    if (this.current.state !== 'auth_failed') this.restart()
  }

  stop(): void {
    this.leave()
  }

  /** The open connection. Fails at once when there is none. */
  use(): MailReader {
    if (!this.reader) throw new MailFailed(this.current.failure ?? 'lost')
    return this.reader
  }

  private leave(): number {
    clearTimeout(this.timer)
    this.abort?.abort()
    this.reader?.close()
    this.reader = undefined
    return ++this.turn
  }

  private async connect(): Promise<void> {
    const turn = this.leave()
    const abort = (this.abort = new AbortController())
    try {
      const reader = await this.opts.open(abort.signal)
      if (turn !== this.turn) return reader.close()
      this.reader = reader
      let pulling = false
      let again = false
      const pull = async () => {
        if (turn !== this.turn) return
        if (pulling) {
          again = true
          return
        }
        pulling = true
        try {
          await this.pull(reader, turn)
        } catch (e) {
          this.failed(e, turn)
        }
        pulling = false
        if (turn !== this.turn) return
        this.later(() => void pull(), again ? this.times.settleMs : this.times.pollMs)
        again = false
      }
      reader.onLost(() => this.failed(new MailFailed('lost'), turn))
      reader.watch(() => {
        if (pulling) again = true
        else if (turn === this.turn) this.later(() => void pull(), this.times.settleMs)
      })
      await pull()
    } catch (e) {
      this.failed(e, turn)
    }
  }

  private async pull(reader: MailReader, turn: number): Promise<void> {
    const { db, accountId, now, changed } = this.opts
    const { uids, unread } = await reader.list(new Date(now() - KEEP_MS))
    if (turn !== this.turn) return
    db.useValidity(accountId, reader.validity)
    const { missing, changed: differs } = db.match(accountId, uids, unread)
    if (differs) changed()
    // The newest messages come first and show up while the rest is still being read.
    missing.sort((a, b) => b - a)
    for (let i = 0; i < missing.length; i += BATCH) {
      const rows = await reader.rows(missing.slice(i, i + BATCH))
      if (turn !== this.turn) return
      db.put(accountId, rows)
      changed()
    }
    db.synced(accountId, now())
    this.failures = 0
    this.set({ state: 'ready', syncing: false })
  }

  private failed(e: unknown, turn: number): void {
    if (turn !== this.turn) return
    this.leave()
    const failure = failureOf(e)
    // Anything else is a mistake of ours. Only its name is safe to log.
    this.opts.log(`mail: ${this.opts.accountId.slice(0, 8)} ${failure ?? (e as Error)?.name ?? 'error'}`)
    if (failure === 'auth' || failure === 'secret') return this.set({ state: 'auth_failed', failure, syncing: false })
    this.set({ state: 'offline', failure: failure ?? 'protocol', syncing: false })
    const wait = Math.min(this.times.retryMs * 2 ** this.failures++, this.times.retryMaxMs)
    this.later(() => void this.connect(), wait)
  }

  private later(fn: () => void, ms: number): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(fn, ms)
    this.timer.unref()
  }

  private set(next: SyncStatus): void {
    this.current = next
    this.opts.changed()
  }
}
