// 입력 칸들의 모양만 보고 로그인 양식을 가려낸다. orca의 browser-password-{field-rules,form-parser}.ts에서 옮겼다
// (Chromium form_data_parser.cc의 동작을 따른다).
import type { FormKind } from './messages.js'

export type Field = {
  /** 소문자. 모르는 종류는 'text'다. */
  type: string
  /** 한 번이라도 비밀번호 칸이었다. 비밀번호 보기를 눌러도 비밀번호로 본다. */
  secret: boolean
  name: string
  id: string
  autocomplete: string
  placeholder: string
  aria: string
  label: string
  /** 사용자가 적었거나 우리가 채운 값. */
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
/** 인증 번호, 주민번호류, 카드 번호 칸. */
const NOT_LOGIN = [
  /one.?time|\b(otp|otc|totp|sms|2fa|mfa)\b|verif(y|ication)?.?code|two.?factor|2.?factor|security.?code/i,
  /ssn|social.?security/i,
  /cvc|cvv|csc|card.?(verification|security)/i,
]
const USER_WORDS = /user.?name|login|email|e-mail|account|userid|user.?id|identifier|아이디|이메일|계정/i
const SEARCH_WORDS = new Set(['search', 'query', 'find'])
const NEWSLETTER = /newsletter|subscri(be|ption)|mailing.?list|뉴스레터|구독/i
const NEXT_STEP = /sign.?in|log.?in|continue|next|로그인|계속|다음/i

/** autocomplete의 마지막 낱말. webauthn은 뺀다. */
export function roleOf(autocomplete: string): string {
  const all = autocomplete.trim().toLowerCase().split(/\s+/)
  if (all.at(-1) === 'webauthn') all.pop()
  return all.at(-1) ?? ''
}
export const isCredentialType = (type: string, secret: boolean) => type === 'password' || secret || TEXTUAL.has(type)
const isSecret = (f: Field) => f.type === 'password' || f.secret
/** `searchInput`, `site-search`, `q_find`를 모두 낱말로 나눈다. */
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
/** 채우기가 덮어도 되는 아이디 칸의 값. */
export const isFiller = (value: string) => {
  const v = value.trim().toLowerCase()
  return ['', 'email', 'username', 'username or email'].includes(v) || v.startsWith('@')
}

type Roles<F> = { password: F | null; newPassword: F | null; confirm: F | null }
function rolesOf<F extends Field>(secrets: readonly F[]): Roles<F> {
  // 페이지가 스스로 밝힌 것이 있으면 그것만 믿는다.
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
  // 셋 다 비어 있으면 '지금·새것·확인'이다.
  if (b.value === c.value) return { password: a, newPassword: b, confirm: c }
  return a.value === b.value ? makes : only
}

function userBefore<F extends Field>(all: readonly F[], first: F): F | null {
  const before = all.slice(0, all.indexOf(first)).filter((f) => !isSecret(f) && !isSearch(f))
  const visible = before.filter((f) => f.visible)
  const pool = visible.length ? visible : before
  return pool.filter(saysUser).at(-1) ?? pool.at(-1) ?? null
}

/** 아이디만 먼저 묻는 단계. 문의나 구독 양식의 이메일 칸과 가려야 한다. */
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

/** fields는 문서 순서. text는 양식의 글이고, 양식이 없으면 단추의 글이다. */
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
