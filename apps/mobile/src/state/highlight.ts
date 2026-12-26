import { extOf, nameOf } from './files'

export type Tone = 'keyword' | 'string' | 'number' | 'call' | 'comment'
export type Span = { text: string; tone?: Tone }
/** Inside a comment or string that spans lines. It ends when end appears. */
export type Carry = { end: string; tone: Tone } | undefined

type Lang = {
  line: string[]
  /** Things that can span lines. Longer openers come first. */
  block: [open: string, close: string, tone: Tone][]
  quotes: string
  words: Set<string>
  /** Case is ignored, as in SQL. */
  anyCase?: true
}

const words = (s: string) => new Set(s.split(' '))
const C_BLOCK: Lang['block'] = [['/*', '*/', 'comment']]
const SCRIPT = words(
  'abstract any as async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let namespace never new null number object of override private protected public readonly return satisfies set static string super switch symbol this throw true try type typeof undefined unknown var void while yield',
)
const GENERAL = words(
  'abstract actor as assert async await bool boolean break byte case catch char class companion const continue data default defer do double dyn else enum extends extension external false fileprivate final finally float fn for func fun guard if impl implements import in init inline int interface internal is let long loop match mod mut namespace new nil null object open operator out override package private protected protocol pub public ref return sealed self Self short sizeof static struct super suspend switch this throw throws trait true try type typealias typedef union unsafe unsigned use using val var virtual void volatile when where while yield',
)
const LANGS: Record<string, Lang> = {
  script: { line: ['//'], block: [...C_BLOCK, ['`', '`', 'string']], quotes: '"\'', words: SCRIPT },
  general: { line: ['//'], block: [['"""', '"""', 'string'], ...C_BLOCK], quotes: '"\'', words: GENERAL },
  go: {
    line: ['//'],
    block: [...C_BLOCK, ['`', '`', 'string']],
    quotes: '"\'',
    words: words(
      'break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var',
    ),
  },
  python: {
    line: ['#'],
    block: [
      ['"""', '"""', 'string'],
      ["'''", "'''", 'string'],
    ],
    quotes: '"\'',
    words: words(
      'and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield',
    ),
  },
  shell: {
    line: ['#'],
    block: [],
    quotes: '"\'',
    words: words(
      'case do done elif else esac export false fi for function if in local return then true until while null yes no on off',
    ),
  },
  data: { line: [], block: [], quotes: '"', words: words('true false null') },
  style: { line: ['//'], block: C_BLOCK, quotes: '"\'', words: words('important') },
  sql: {
    line: ['--'],
    block: C_BLOCK,
    quotes: '\'"',
    anyCase: true,
    words: words(
      'add alter and as asc begin between by case check column commit constraint create default delete desc distinct drop else end exists foreign from group having if in index inner insert into is join key left like limit not null on or order outer primary references returning right rollback select set table then union unique update values view when where with',
    ),
  },
}
const BY_EXT: Record<string, keyof typeof LANGS> = {
  ...Object.fromEntries('ts tsx mts cts js jsx mjs cjs'.split(' ').map((e) => [e, 'script'])),
  ...Object.fromEntries(
    'rs swift kt kts java c h cc cpp hpp cs m mm dart scala php zig'.split(' ').map((e) => [e, 'general']),
  ),
  go: 'go',
  py: 'python',
  ...Object.fromEntries('sh bash zsh fish yml yaml toml rb ini conf env'.split(' ').map((e) => [e, 'shell'])),
  ...Object.fromEntries('json jsonc json5'.split(' ').map((e) => [e, 'data'])),
  ...Object.fromEntries('css scss less'.split(' ').map((e) => [e, 'style'])),
  sql: 'sql',
}
const BY_NAME: Record<string, keyof typeof LANGS> = { dockerfile: 'shell', makefile: 'shell', '.gitignore': 'shell' }

/** The name of the format, if it is one we can color. */
export const langOf = (path: string): string | undefined => BY_EXT[extOf(path)] ?? BY_NAME[nameOf(path).toLowerCase()]

/** Lines that are too long are not colored. */
const MAX_PAINT = 2000
const WORD = /[A-Za-z_$][\w$]*/y
const NUMBER = /\d[\w.]*/y

/** Colors one line. carry is a comment or string left open by the previous line. */
export function paint(line: string, lang: string, carry: Carry): { spans: Span[]; carry: Carry } {
  const l = LANGS[lang]!
  const spans: Span[] = []
  const put = (text: string, tone?: Tone) => {
    const last = spans.at(-1)
    if (!text) return
    if (last && last.tone === tone) last.text += text
    else spans.push(tone ? { text, tone } : { text })
  }
  let i = 0
  /** Colors up to where end appears. If it is not on this line, carries over to the next. */
  const until = (from: number, end: string, tone: Tone): Carry => {
    const at = line.indexOf(end, from)
    put(line.slice(i, at < 0 ? undefined : at + end.length), tone)
    i = at < 0 ? line.length : at + end.length
    return at < 0 ? { end, tone } : undefined
  }
  if (carry) carry = until(0, carry.end, carry.tone)
  if (line.length > MAX_PAINT) {
    put(line.slice(i))
    return { spans, carry }
  }
  scan: while (i < line.length) {
    if (l.line.some((c) => line.startsWith(c, i))) {
      put(line.slice(i), 'comment')
      break
    }
    for (const [open, close, tone] of l.block)
      if (line.startsWith(open, i)) {
        carry = until(i + open.length, close, tone)
        continue scan
      }
    const c = line[i]!
    if (l.quotes.includes(c)) {
      let j = i + 1
      while (j < line.length && line[j] !== c) j += line[j] === '\\' ? 2 : 1
      put(line.slice(i, j + 1), 'string')
      i = j + 1
      continue
    }
    const before = i > 0 ? line[i - 1]! : ' '
    if (!/[\w$]/.test(before)) {
      NUMBER.lastIndex = WORD.lastIndex = i
      const number = NUMBER.exec(line)?.[0]
      if (number) {
        put(number, 'number')
        i += number.length
        continue
      }
      const word = WORD.exec(line)?.[0]
      if (word) {
        const known = l.words.has(l.anyCase ? word.toLowerCase() : word)
        put(word, known ? 'keyword' : /^\s*\(/.test(line.slice(i + word.length)) ? 'call' : undefined)
        i += word.length
        continue
      }
    }
    put(c)
    i++
  }
  return { spans, carry }
}

/** Colors consecutively read lines in order. */
export function paintAll(lines: string[], lang: string, carry: Carry): { painted: Span[][]; carry: Carry } {
  const painted = lines.map((line) => {
    const r = paint(line, lang, carry)
    carry = r.carry
    return r.spans
  })
  return { painted, carry }
}
