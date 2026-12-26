// Identifies login forms from the shape of the input fields alone. Ported from orca's browser-password-{field-rules,form-parser}.ts
// (follows the behavior of Chromium's form_data_parser.cc).
import type { FormKind } from './messages.js'

export type Field = {
  /** Lowercase. Unknown types are 'text'. */
  type: string
  /** Was a password field at least once. Still counts as a password after pressing show password. */
  secret: boolean
  name: string
  id: string
  autocomplete: string
  placeholder: string
  aria: string
  label: string
  /** A value the user typed or we filled. */
  value: string
  visible: boolean
}
export type Parsed<F extends Field> = {
  kind: FormKind
  username: F | null
  password: F | null
  newPassword: F | null
  confirm: F | null
}

const TEXTUAL = new Set(['text', 'email', 'number', 'search', 'tel', 'url'])
/** Fields for verification codes, national id numbers, and card numbers. */
const NOT_LOGIN = [
  /one.?time|\b(otp|otc|totp|sms|2fa|mfa)\b|verif(y|ication)?.?code|two.?factor|2.?factor|security.?code/i,
  /ssn|social.?security/i,
  /cvc|cvv|csc|card.?(verification|security)/i,
]
const USER_WORDS = /user.?name|login|email|e-mail|account|userid|user.?id|identifier|아이디|이메일|계정/i
const SEARCH_WORDS = new Set(['search', 'query', 'find'])
const NEWSLETTER = /newsletter|subscri(be|ption)|mailing.?list|뉴스레터|구독/i
const NEXT_STEP = /sign.?in|log.?in|continue|next|로그인|계속|다음/i

/** The last word of autocomplete. webauthn is skipped. */
export function roleOf(autocomplete: string): string {
  const all = autocomplete.trim().toLowerCase().split(/\s+/)
  if (all.at(-1) === 'webauthn') all.pop()
  return all.at(-1) ?? ''
}
export const isCredentialType = (type: string, secret: boolean) => type === 'password' || secret || TEXTUAL.has(type)
const isSecret = (f: Field) => f.type === 'password' || f.secret
/** Splits `searchInput`, `site-search`, and `q_find` all into words. */
const words = (text: string) =>
  text
    .split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
const isSearch = (f: Field) =>
  f.type === 'search' || [f.name, f.id, f.placeholder].some((t) => words(t).some((w) => SEARCH_WORDS.has(w)))
const isCandidate = (f: Field) => {
  const role = roleOf(f.autocomplete)
  const name = words(`${f.name} ${f.id}`).join(' ')
  return role !== 'one-time-code' && !role.startsWith('cc-') && !NOT_LOGIN.some((r) => r.test(name))
}
const saysUser = (f: Field) => [f.name, f.id, f.label, f.placeholder, f.aria].some((t) => USER_WORDS.test(t))
/** Username field values that filling may overwrite. */
export const isFiller = (value: string) => {
  const v = value.trim().toLowerCase()
  return ['', 'email', 'username', 'username or email'].includes(v) || v.startsWith('@')
}

type Roles<F> = { password: F | null; newPassword: F | null; confirm: F | null }
function rolesOf<F extends Field>(secrets: readonly F[]): Roles<F> {
  // If the page states something itself, trust only that.
  const now = secrets.find((f) => roleOf(f.autocomplete) === 'current-password') ?? null
  const fresh = secrets.filter((f) => roleOf(f.autocomplete) === 'new-password')
  if (now || fresh.length) return { password: now, newPassword: fresh[0] ?? null, confirm: fresh[1] ?? null }
  const visible = secrets.filter((f) => f.visible)
  const [a, b, c] = visible.length ? visible : secrets
  const only = { password: a ?? null, newPassword: null, confirm: null }
  if (!a || !b) return only
  const makes = { password: null, newPassword: a, confirm: b }
  if (!c) return a.value && a.value === b.value ? makes : { password: a, newPassword: b, confirm: null }
  if (a.value && a.value === b.value && a.value === c.value) return only
  // If all three are empty, they are current, new, and confirm.
  if (b.value === c.value) return { password: a, newPassword: b, confirm: c }
  return a.value === b.value ? makes : only
}

function userBefore<F extends Field>(all: readonly F[], first: F): F | null {
  const before = all.slice(0, all.indexOf(first)).filter((f) => !isSecret(f) && !isSearch(f))
  const visible = before.filter((f) => f.visible)
  const pool = visible.length ? visible : before
  return pool.filter(saysUser).at(-1) ?? pool.at(-1) ?? null
}

/** A step that asks only for the username first. Must be told apart from the email field of a contact or subscription form. */
function userAlone<F extends Field>(texts: readonly F[], text: string): F | null {
  if (NEWSLETTER.test(text) || texts.some((f) => NEWSLETTER.test(`${f.name} ${f.id}`))) return null
  const visible = texts.filter((f) => f.visible)
  const only = visible.length === 1 ? visible[0]! : null
  const marked = texts.find((f) => {
    const role = roleOf(f.autocomplete)
    return role === 'username' || (role === 'email' && f === only)
  })
  return marked ?? (only && NEXT_STEP.test(text) ? only : null)
}

/** fields are in document order. text is the form's text, or the button's text when there is no form. */
export function parseForm<F extends Field>(fields: readonly F[], text: string): Parsed<F> | undefined {
  const all = fields.filter(isCandidate)
  const secrets = all.filter(isSecret)
  const texts = all.filter((f) => !isSecret(f) && !isSearch(f))
  if (!secrets.length) {
    const username = userAlone(texts, text)
    return username ? { kind: 'username', username, password: null, newPassword: null, confirm: null } : undefined
  }
  const roles = rolesOf(secrets)
  const used = [roles.password, roles.newPassword, roles.confirm].filter((f) => f !== null)
  const first = all.find((f) => used.includes(f))
  if (!first) return undefined
  return {
    kind: roles.password && roles.newPassword ? 'change' : roles.newPassword ? 'signup' : 'login',
    username: texts.find((f) => roleOf(f.autocomplete) === 'username') ?? userBefore(all, first),
    ...roles,
  }
}
