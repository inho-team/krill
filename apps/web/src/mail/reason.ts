import { MailFailure, type MailAccount } from '@pitter/protocol'
import { ApiFailure } from '../api/client.js'
import type { Translate } from '../i18n/index.js'

/** A failure of the mail service, or the words of any other error. */
export type Reason = { failure: MailFailure } | { message: string }

export function reasonOf(e: unknown): Reason {
  const known = e instanceof ApiFailure ? MailFailure.safeParse((e.error as { failure?: unknown }).failure) : undefined
  return known?.success ? { failure: known.data } : { message: e instanceof Error ? e.message : String(e) }
}
export const reasonText = (t: Translate, r: Reason) => ('failure' in r ? t(`mail.failure.${r.failure}`) : r.message)

/** Only a new app password helps. */
export const needsPassword = (a: MailAccount) => a.state === 'auth_failed' || a.failure === 'secret'

/** What is going on with an account, or undefined when there is nothing to say. */
export function stateText(t: Translate, lang: string, a: MailAccount): string | undefined {
  if (needsPassword(a)) return t(a.failure === 'secret' ? 'mail.failure.secret' : 'mail.state.auth')
  if (a.state === 'offline') {
    const why = a.failure ? t(`mail.failure.${a.failure}`) : t('mail.failure.lost')
    return a.syncedAt ? `${why} ${t('mail.lastRead', { time: fullTime(lang, a.syncedAt) })}` : why
  }
  if (a.syncing) return t('mail.state.syncing')
  return a.state === 'connecting' ? t('mail.state.connecting') : undefined
}

export const fullTime = (lang: string, at: number) =>
  new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(at)

/** The time for today, the day within this year, and the full date before that. */
export function shortTime(lang: string, at: number, now = new Date()): string {
  const d = new Date(at)
  const today = d.toDateString() === now.toDateString()
  const style: Intl.DateTimeFormatOptions = today
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }
  return new Intl.DateTimeFormat(lang, style).format(at)
}
export const fileSize = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
