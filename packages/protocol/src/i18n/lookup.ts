import { validationInKorean } from './validation.js'

/** English server text and its Korean. {0} is an argument; {0*} may itself be server text. */
export type Row = [en: string, ko: string]
type Template = { parts: string[]; nested: boolean[]; ko: string; fixed: number; weak: boolean }
type Options = {
  /** What may stand in front of a message, as `(prefix)(message)`. */
  prefixes?: RegExp[]
  /** Takes a template with few letters of its own, such as `error: {0*}`, only when it also knows the text inside. */
  strict?: boolean
}

const SLOT = /\{\d+\*?\}/g
const MAX_DEPTH = 4
/** One or two words without a full stop, such as `not verified`. Too common to be taken for a whole message. */
const isFragment = (en: string) => en.search(SLOT) < 0 && !/[.?!]$/.test(en) && en.split(' ').length <= 2

function template([en, ko]: Row): Template {
  const parts = en.split(SLOT)
  return {
    parts,
    nested: (en.match(SLOT) ?? []).map((slot) => slot.endsWith('*}')),
    ko,
    fixed: parts.join('').length,
    weak: parts.join('').replace(/[^A-Za-z]/g, '').length < 12,
  }
}

/**
 * The arguments when the text has the fixed parts of the template in order. It looks for each part once, so long text
 * from another program cannot make the screen wait as a regular expression with several slots would.
 */
function argsOf({ parts, nested }: Template, text: string): string[] | undefined {
  const last = parts.length - 1
  let at = parts[0]!.length
  const end = text.length - parts[last]!.length
  if (end < at || !text.startsWith(parts[0]!) || !text.endsWith(parts[last]!)) return undefined
  const args: string[] = []
  for (let i = 1; i <= last; i++) {
    const next = i === last ? end : text.indexOf(parts[i]!, at)
    if (next < at || next > end) return undefined
    const arg = text.slice(at, next)
    // Only nested text may span lines, so a name cannot swallow the output of another program.
    if (!nested[i - 1] && arg.includes('\n')) return undefined
    args.push(arg)
    at = next + parts[i]!.length
  }
  return args
}

/** What the server puts in front of a message. The name in front stays as it is. */
const PREFIXES = [
  // The orca method, and the code when orca gave one: `git.discard: unsupported: …`.
  /^([a-z]\w*\.[\w.]+: (?:[a-z]\w*: )?)([\s\S]+)$/,
  // The workflow step that failed: `Review(node-1): …`.
  /^(.{0,200}?\([\w-]+\): )([\s\S]+)$/,
  // An error thrown in the desktop app. Electron adds the name of the channel.
  /^(Error invoking remote method '[^']*': (?:\w*Error: )?)([\s\S]+)$/,
]
const BAD_SHAPE = /^([a-z]\w*\.[\w.]+: )unexpected orca response format: ([\s\S]+)$/

/** Finds the Korean for a whole message in the rows. Gives undefined when the message is not one of them. */
export function koreanLookup(
  rows: Row[],
  { prefixes = [], strict = false }: Options = {},
): (text: string) => string | undefined {
  const whole = new Map<string, string>()
  const fragments = new Map<string, string>()
  const withSlots: Row[] = []
  for (const row of rows)
    if (row[0].includes('{0')) withSlots.push(row)
    else (isFragment(row[0]) ? fragments : whole).set(...row)
  let templates: Template[] | undefined

  function find(text: string, depth: number): string | undefined {
    if (depth > MAX_DEPTH) return undefined
    const same = whole.get(text)
    if (same !== undefined) return same
    // The more fixed text a template has, the surer the match. Built on first use to keep the start fast.
    templates ??= withSlots.map(template).sort((a, b) => b.fixed - a.fixed)
    for (const t of templates) {
      const said = argsOf(t, text)
      if (!said) continue
      const args = said.map((arg, i) => (t.nested[i] ? (fragments.get(arg) ?? find(arg, depth + 1)) : undefined))
      if (strict && t.weak && args.every((a) => a === undefined)) continue
      return t.ko.replace(/\{(\d+)\}/g, (_, n: string) => args[Number(n)] ?? said[Number(n)] ?? '')
    }
    return validationInKorean(text) ?? issues(text) ?? prefixed(text, depth)
  }

  /** Several messages about input in one line, each after the name of its field: `name Too small: …; body Invalid input`. */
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

  function prefixed(text: string, depth: number): string | undefined {
    const bad = BAD_SHAPE.exec(text)
    if (bad) return `${bad[1]}orca 응답 형식이 예상과 다르다: ${find(bad[2]!, depth + 1) ?? bad[2]}`
    for (const p of [...PREFIXES, ...prefixes]) {
      const m = p.exec(text)
      const ko = m && find(m[2]!, depth + 1)
      if (ko) return m[1] + ko
    }
    return undefined
  }

  return (text) => (/[A-Za-z]/.test(text) && text.length <= 4000 ? find(text, 0) : undefined)
}
