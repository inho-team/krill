// Messages between pages of my tabs and main. The page's process cannot be trusted, so main checks everything it receives again.

/** page → main. */
export const PASSWORD_SAYS = 'pitter:browser:password:says'
/** main → page: starts watching. */
export const PASSWORD_WATCH = 'pitter:browser:password:watch'
/** main → page: fills the chosen login. */
export const PASSWORD_FILL = 'pitter:browser:password:fill'

export type FormKind = 'login' | 'signup' | 'change' | 'username'
export type Form = { form: string; kind: FormKind; user: string | null; pass: string | null; action: string | null }
/** Holds only values the user typed. */
export type Typed = Form & { username: string | null; password: string | null; newPassword: string | null }
export type Box = { x: number; y: number; width: number; height: number }
export type Focus = { field: string; box: Box; viewport: number }
export type Says =
  | { say: 'typed' | 'submitted'; typed: Typed }
  /** The submitted form disappeared from the screen. */
  | { say: 'gone'; form: string }
  | { say: 'forms'; forms: Form[] }
  | { say: 'focus'; focus: Focus }
  /** left: the user clicked elsewhere and left. Otherwise its position changed. */
  | { say: 'blur'; left: boolean }
  | { say: 'filled'; id: string; ok: boolean }
export type Watch = { forms: boolean }
export type Fill = { id: string; field: string; username: string; password: string }

const KINDS: readonly unknown[] = ['login', 'signup', 'change', 'username'] satisfies FormKind[]
const LONG = 2048
const SECRET = 1000
type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown, max = LONG): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const orNull = (v: unknown, max: number) => v === null || (typeof v === 'string' && v.length <= max)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function readForm(v: unknown): Form | undefined {
  if (!isRec(v) || !isText(v.form) || !KINDS.includes(v.kind)) return undefined
  if (![v.user, v.pass, v.action].every((x) => orNull(x, LONG))) return undefined
  const { form, kind, user, pass, action } = v
  return { form, kind, user, pass, action } as Form
}

function readTyped(v: unknown): Typed | undefined {
  const form = readForm(v)
  const t = v as Rec
  if (!form || ![t.username, t.password, t.newPassword].every((x) => orNull(x, SECRET))) return undefined
  const { username, password, newPassword } = t as Typed
  return { ...form, username: username || null, password: password || null, newPassword: newPassword || null }
}

function readFocus(f: unknown): Focus | undefined {
  if (!isRec(f) || !isText(f.field) || !isNumber(f.viewport) || !isRec(f.box)) return undefined
  const { x, y, width, height } = f.box
  if (!isNumber(x) || !isNumber(y) || !isNumber(width) || !isNumber(height)) return undefined
  return { field: f.field, viewport: f.viewport, box: { x, y, width, height } }
}

export function readSays(v: unknown): Says | undefined {
  if (!isRec(v)) return undefined
  switch (v.say) {
    case 'typed':
    case 'submitted': {
      const typed = readTyped(v.typed)
      return typed && { say: v.say, typed }
    }
    case 'gone':
      return isText(v.form) ? { say: 'gone', form: v.form } : undefined
    case 'forms': {
      if (!Array.isArray(v.forms) || v.forms.length > 50) return undefined
      const forms = v.forms.map(readForm).filter((f) => f !== undefined)
      return forms.length === v.forms.length ? { say: 'forms', forms } : undefined
    }
    case 'focus': {
      const focus = readFocus(v.focus)
      return focus && { say: 'focus', focus }
    }
    case 'blur':
      return { say: 'blur', left: v.left === true }
    case 'filled':
      return isText(v.id) ? { say: 'filled', id: v.id, ok: v.ok === true } : undefined
    default:
      return undefined
  }
}
