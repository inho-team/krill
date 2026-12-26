import { serverKorean } from './server.js'
import { validationInKorean } from './validation.js'

/** Every message the server words in English, with its Korean. Korean screens look messages up here. */
export const KOREAN_TEXT: [en: string, ko: string][] = [...serverKorean]

type Template = { pattern: RegExp; nested: boolean[]; ko: string; fixed: number }
const SLOT = /\{\d+\*?\}/g
/** One or two words without a full stop, such as `not verified`. Too common to be taken for a whole message. */
const isFragment = (en: string) => en.search(SLOT) < 0 && !/[.?!]$/.test(en) && en.split(' ').length <= 2

function template(en: string, ko: string): Template {
  const nested = (en.match(SLOT) ?? []).map((slot) => slot.endsWith('*}'))
  const fixed = en.split(SLOT)
  // Only nested server text may span lines, so a name slot cannot swallow the output of another program.
  const source = fixed
    .map((s, i) => (i ? (nested[i - 1] ? '([\\s\\S]*?)' : '(.*?)') : '') + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('')
  return { pattern: new RegExp(`^${source}$`), nested, ko, fixed: fixed.join('').length }
}

const whole = new Map<string, string>()
const fragments = new Map<string, string>()
const templates: Template[] = []
for (const [en, ko] of KOREAN_TEXT) {
  if (en.includes('{0')) templates.push(template(en, ko))
  else (isFragment(en) ? fragments : whole).set(en, ko)
}
// The more fixed text a template has, the surer the match.
templates.sort((a, b) => b.fixed - a.fixed)

function find(text: string, depth: number): string | undefined {
  const same = whole.get(text)
  if (same !== undefined) return same
  for (const t of templates) {
    const m = t.pattern.exec(text)
    if (!m) continue
    return t.ko.replace(/\{(\d+)\}/g, (_, n: string) => {
      const arg = m[Number(n) + 1] ?? ''
      if (!t.nested[Number(n)] || depth > 3) return arg
      return fragments.get(arg) ?? find(arg, depth + 1) ?? arg
    })
  }
  return validationInKorean(text) ?? issues(text)
}

/** Several validation messages in one line, each after the name of its field: `name Too small: …; body Invalid input`. */
function issues(text: string): string | undefined {
  const said = text.split('; ').map((part) => {
    const at = part.indexOf(' ')
    const field = part.slice(0, at + 1)
    const message = part.slice(at + 1)
    const ko = whole.get(message) ?? validationInKorean(message)
    return /^[\w.]* $/.test(field) && ko !== undefined ? field + ko : (whole.get(part) ?? validationInKorean(part))
  })
  return said.every((s) => s !== undefined) ? said.join('; ') : undefined
}

/**
 * The Korean for a message the server worded in English. Names, paths and numbers in it stay as they are, and text
 * that is not a known message, such as output from another program, is returned unchanged.
 */
export function koreanText(text: string): string {
  if (!/[A-Za-z]/.test(text) || text.length > 4000) return text
  return find(text, 0) ?? text
}

/** The label a review step puts on the first line of its reply. The reply itself is an agent's text and is left alone. */
export function koreanReviewLabel(text: string): string {
  return text
    .replace(/^\[Fix round (\d+) → ([^\n]*)\]\n/, (_, n: string, who: string) => `[수정 ${n}차 → ${who}]\n`)
    .replace(/^\[Re-review passed\]\n/, '[재검수 통과]\n')
}
