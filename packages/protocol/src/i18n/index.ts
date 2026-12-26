import { desktopKorean } from './desktop.js'
import { orcaKorean } from './orca.js'
import { protocolKorean } from './protocol.js'
import { serverKorean } from './server.js'
import { validationInKorean } from './validation.js'

/** Every message the server words in English, with its Korean. Korean screens look messages up here. */
export const KOREAN_TEXT: [en: string, ko: string][] = [
  ...serverKorean,
  ...orcaKorean,
  ...desktopKorean,
  ...protocolKorean,
]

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
  return validationInKorean(text) ?? issues(text) ?? fromOrca(text, depth)
}

const BAD_SHAPE = 'unexpected orca response format: '
/** An error with the orca method in front, and the code when orca gave one: `git.discard: unsupported: …`. */
function fromOrca(text: string, depth: number): string | undefined {
  const m = /^([a-z]\w*\.[\w.]+: )([a-z]\w*: )?([\s\S]+)$/.exec(text)
  if (depth > 1) return undefined
  if (!m) return ipc(text)
  const [, method, code = '', said = ''] = m
  if (!code && said.startsWith(BAD_SHAPE)) {
    const why = said.slice(BAD_SHAPE.length)
    return `${method}orca 응답 형식이 예상과 다르다: ${find(why, depth + 1) ?? why}`
  }
  const ko = find(said, depth + 1)
  return ko === undefined ? undefined : method + code + ko
}

/** An error thrown in the desktop app. Electron puts the name of the channel in front. */
function ipc(text: string): string | undefined {
  const m = /^(Error invoking remote method '[^']*': (?:\w*Error: )?)([\s\S]+)$/.exec(text)
  const ko = m && find(m[2]!, 1)
  return ko ? m[1] + ko : undefined
}

/** Several validation messages in one line, each after the name of its field: `name Too small: …; body Invalid input`. */
function issues(text: string): string | undefined {
  const said = text.split('; ').map((part) => {
    const at = part.indexOf(' ')
    const field = part.slice(0, at + 1)
    const message = part.slice(at + 1)
    const ko = whole.get(message) ?? validationInKorean(message)
    return /^([\w.]*|\(root\)) $/.test(field) && ko !== undefined
      ? field + ko
      : (whole.get(part) ?? validationInKorean(part))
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
