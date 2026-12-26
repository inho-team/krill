// The part of Orca's prompt-hidden-characters.ts that applies to whole quotes, ported. The source is in NOTICE.md.
export type HiddenCharacterKind = 'tag' | 'zero-width' | 'direction' | 'variation-selector' | 'control' | 'other'

export type HiddenCharacterRemoval = {
  count: number
  kinds: HiddenCharacterKind[]
}

const SUBDIVISION_FLAG =
  /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/u
// oxlint-disable-next-line no-control-regex -- control characters are what this removes
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u
const TAG = /[\u{E0000}-\u{E007F}]/u
const DIRECTION = /[\u202A-\u202E\u2066-\u2069]/u
const DIRECTION_MARK = /[\u061C\u200E\u200F]/u
const JOINER = /[\u200C\u200D]/u
// oxlint-disable-next-line no-misleading-character-class -- lone joiners are what this removes
const ZERO_WIDTH = /[\u00AD\u034F\u180E\u200B\u2060-\u2064\uFEFF]/u
const VARIATION_SELECTOR = /[\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u
const OTHER =
  // oxlint-disable-next-line no-misleading-character-class -- lone invisible marks are what this removes
  /[\u115F\u1160\u17B4\u17B5\u2065\u206A-\u206F\u3164\uFFA0\uFFF0-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0080}-\u{E00FF}\u{E01F0}-\u{E0FFF}\uD800-\uDFFF]/u
// oxlint-disable-next-line no-misleading-character-class -- VS16 alone before a joiner
const EMOJI_BEFORE_JOINER = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F]/u
const EMOJI = /\p{Extended_Pictographic}/u
const STANDARDIZED_VARIANT_BASE =
  // oxlint-disable-next-line no-misleading-character-class -- Myanmar bases include vowel signs
  /[\u0030\u1000\u1002\u1004\u1010\u1011\u1015\u1019\u101A\u101C\u101D\u1022\u1031\u1075\u1078\u107A\u1080\u2018\u2019\u201C\u201D\u210B\u2110\u2112\u211B\u212C\u2130\u2131\u2133\u2205\u2229\u222A\u223D\u2242\u2243\u2248\u2268\u2269\u2272\u2273\u228A\u228B\u2293-\u2295\u2297\u229C\u22CD\u22DA-\u22DD\u29B7\u2A3C\u2A3D\u2A6C\u2A9D\u2A9E\u2AAC\u2AAD\u2ACB\u2ACC\u3001\u3002\u31C0\u31C6\u31C9\u31CF-\u31D2\u31D4\u31D5\u31D7\u31DB-\u31DD\u31E5\uA856\uA85C\uA85E-\uA860\uA868\uAA60-\uAA66\uAA6B\uAA6C\uAA6F\uAA7A\uFF01\uFF0C\uFF0E\uFF10\uFF1A\uFF1B\uFF1F\u{10AC5}\u{10AC6}\u{10AD6}\u{10AD7}\u{10AE1}\u{1D49C}\u{1D49E}\u{1D49F}\u{1D4A2}\u{1D4A5}\u{1D4A6}\u{1D4A9}-\u{1D4AC}\u{1D4AE}-\u{1D4B5}\u{1D4CF}\u{1DB10}\p{sc=Egyptian_Hieroglyphs}]/u
const JOINING_SCRIPT =
  /[\p{sc=Arabic}\p{sc=Syriac}\p{sc=Nko}\p{sc=Devanagari}\p{sc=Bengali}\p{sc=Gurmukhi}\p{sc=Gujarati}\p{sc=Oriya}\p{sc=Tamil}\p{sc=Telugu}\p{sc=Kannada}\p{sc=Malayalam}\p{sc=Sinhala}\p{sc=Myanmar}\p{sc=Khmer}\p{sc=Tibetan}\p{sc=Mongolian}]/u
const RTL_SCRIPT = /[\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}\p{sc=Adlam}]/u
const LINE_BREAKS = /\r\n?|[\u2028\u2029]/g

const INVISIBLE = new RegExp(
  [CONTROL, TAG, DIRECTION, DIRECTION_MARK, JOINER, ZERO_WIDTH, VARIATION_SELECTOR, OTHER]
    .map((pattern) => pattern.source)
    .join('|'),
  'u',
)

const invisible = (character: string | undefined): boolean => character !== undefined && INVISIBLE.test(character)

const visible = (character: string | undefined): boolean =>
  character !== undefined && !invisible(character) && !/\s/u.test(character)

function joins(previous: string | undefined, character: string, next: string | undefined) {
  if (character === '\u200D' && EMOJI_BEFORE_JOINER.test(previous ?? '') && EMOJI.test(next ?? '')) {
    return true
  }
  return JOINING_SCRIPT.test(previous ?? '') && (next === undefined || !invisible(next))
}

/** Whether a selector picks a form its base really has, so one per letter cannot carry a byte each. */
function selects(previous: string | undefined, selector: string): boolean {
  if (!visible(previous)) {
    return false
  }
  if (selector === '\uFE0E' || selector === '\uFE0F') {
    return /\p{Emoji}/u.test(previous!)
  }
  if (selector.codePointAt(0)! >= 0xe0100) {
    return /\p{Ideographic}/u.test(previous!)
  }
  if (selector < '\uFE00') {
    return /\p{sc=Mongolian}/u.test(previous!)
  }
  if (selector <= '\uFE02' && /\p{Ideographic}/u.test(previous!)) {
    return true
  }
  return selector <= '\uFE06' && STANDARDIZED_VARIANT_BASE.test(previous!)
}

const ALWAYS_HIDDEN: [RegExp, HiddenCharacterKind][] = [
  [CONTROL, 'control'],
  [TAG, 'tag'],
  [DIRECTION, 'direction'],
  [ZERO_WIDTH, 'zero-width'],
  [OTHER, 'other'],
]

function hiddenKind(
  previous: string | undefined,
  character: string,
  next: string | undefined,
  isRightToLeft: () => boolean,
): HiddenCharacterKind | null {
  if (DIRECTION_MARK.test(character)) {
    return isRightToLeft() && !(invisible(previous) && !VARIATION_SELECTOR.test(previous!)) ? null : 'direction'
  }
  if (JOINER.test(character)) {
    return joins(previous, character, next) ? null : 'zero-width'
  }
  if (VARIATION_SELECTOR.test(character)) {
    return selects(previous, character) ? null : 'variation-selector'
  }
  return ALWAYS_HIDDEN.find(([pattern]) => pattern.test(character))?.[1] ?? null
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff

function characterBefore(text: string, index: number): string | undefined {
  if (index === 0) {
    return undefined
  }
  const pair = isLowSurrogate(text.charCodeAt(index - 1)) && isHighSurrogate(text.charCodeAt(index - 2))
  return text.slice(pair ? index - 2 : index - 1, index)
}

function characterAt(text: string, index: number): string | undefined {
  return index < text.length ? String.fromCodePoint(text.codePointAt(index)!) : undefined
}

const HIDDEN_OR_FLAG = new RegExp(`(${SUBDIVISION_FLAG.source})|${INVISIBLE.source}`, 'gu')

export function stripHiddenPromptCharacters(raw: string): { text: string; removed: HiddenCharacterRemoval | null } {
  const normalized = raw.replace(LINE_BREAKS, '\n')
  if (!INVISIBLE.test(normalized)) {
    return { text: normalized, removed: null }
  }
  const kinds = new Set<HiddenCharacterKind>()
  let count = 0
  let rightToLeft: boolean | undefined
  const isRightToLeft = (): boolean => (rightToLeft ??= RTL_SCRIPT.test(normalized))
  let previousKept: string | undefined
  let scanned = 0
  const text = normalized.replace(HIDDEN_OR_FLAG, (match, flag: string | undefined, at: number) => {
    const previous = at > scanned ? characterBefore(normalized, at) : previousKept
    scanned = at + match.length
    const kind = flag ? null : hiddenKind(previous, match, characterAt(normalized, scanned), isRightToLeft)
    if (!kind) {
      previousKept = flag ? '\u{1F3F4}' : match
      return match
    }
    previousKept = previous
    count++
    kinds.add(kind)
    return ''
  })
  return { text, removed: count === 0 ? null : { count, kinds: [...kinds] } }
}
