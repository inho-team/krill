// Decides per tab whether the typed login worked. Ported from orca's browser-password-login-tracker.ts.
import { siteOf } from '@pitter/server'
import type { Form, Typed } from './messages.js'

/** If the submitted form stays in the same document this long, treat it as failed. */
const STAYED_MS = 6000
/** How long to wait for the next document to show the same form again. */
const SETTLE_MS = 2500
/** How long to remember the username typed in the previous step. */
const USER_MS = 5 * 60_000

export type Worked = { origin: string; typed: Typed; username: string }
type Try = { origin: string; typed: Typed; stage: 'sent' | 'moving' | 'loaded' }

const secretIn = (t: Typed) => t.password ?? t.newPassword
const isSame = (f: Form, t: Typed) =>
  f.form === t.form ||
  (!!f.action && f.action === t.action) ||
  (f.pass !== null && f.pass === t.pass && f.user === t.user)

export class LoginTracker {
  private typed: { origin: string; typed: Typed } | undefined
  private now: Try | undefined
  private timer: NodeJS.Timeout | undefined
  private users: { site: string; username: string; at: number }[] = []

  constructor(private readonly worked: (w: Worked) => void) {}

  type(origin: string, typed: Typed): void {
    if (secretIn(typed)) this.typed = { origin, typed }
    else if (this.typed?.origin === origin && this.typed.typed.form === typed.form) this.typed = undefined
  }

  submit(origin: string, typed: Typed): void {
    if (secretIn(typed)) {
      this.begin({ origin, typed, stage: 'sent' })
      this.after(STAYED_MS, () => this.drop())
      return
    }
    const site = siteOf(origin)
    if (site && typed.username)
      this.users = [
        { site, username: typed.username, at: Date.now() },
        ...this.users.filter((u) => u.site !== site),
      ].slice(0, 10)
  }

  /** byPage: the page navigated, not the address bar or back. */
  leave(byPage: boolean): void {
    if (this.now && (this.now.stage === 'sent' || byPage)) {
      clearTimeout(this.timer)
      this.now.stage = 'moving'
    } else if (this.typed && byPage) this.begin({ ...this.typed, stage: 'moving' })
    else this.drop()
  }

  arrive(status: number): void {
    if (this.now?.stage === 'moving' && status >= 400) this.drop()
  }

  ready(): void {
    if (this.now?.stage !== 'moving') return
    this.now.stage = 'loaded'
    this.after(SETTLE_MS, () => this.succeed())
  }

  /** Whether the forms of the next document need to be seen. */
  get waiting(): boolean {
    return this.now?.stage === 'loaded'
  }

  see(forms: Form[]): void {
    const { now } = this
    if (now?.stage === 'loaded' && forms.some((f) => isSame(f, now.typed))) this.drop()
  }

  gone(form: string): void {
    if (this.now && this.now.stage !== 'moving' && this.now.typed.form === form) this.succeed()
  }

  drop(): void {
    clearTimeout(this.timer)
    this.typed = this.now = undefined
  }

  private begin(t: Try): void {
    this.drop()
    this.now = t
  }

  private after(ms: number, run: () => void): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(run, ms)
  }

  private succeed(): void {
    const { now } = this
    this.drop()
    if (!now) return
    const site = siteOf(now.origin)
    const before = this.users.find((u) => u.site === site && u.at > Date.now() - USER_MS)
    if (!now.typed.username && before) this.users = this.users.filter((u) => u !== before)
    this.worked({ ...now, username: (now.typed.username ?? before?.username ?? '').trim() })
  }
}
