// 적은 로그인이 통했는지 탭마다 판단한다. orca의 browser-password-login-tracker.ts에서 옮겼다.
import { siteOf } from '@pitter/server'
import type { Form, Typed } from './messages.js'

/** 보낸 양식이 같은 문서에 이만큼 남아 있으면 실패로 본다. */
const STAYED_MS = 6000
/** 다음 문서가 같은 양식을 다시 보일 때까지 기다리는 시간. */
const SETTLE_MS = 2500
/** 앞 단계에서 적은 아이디를 기억하는 시간. */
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

  /** byPage: 주소 줄이나 뒤로 가기가 아니라 페이지가 옮겼다. */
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

  /** 다음 문서의 양식을 봐야 하는지. */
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
