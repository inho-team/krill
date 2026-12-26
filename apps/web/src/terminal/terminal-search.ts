// Query normalization and search highlight colors taken from Orca. The source is in NOTICE.md.
import type { SearchAddon } from '@xterm/addon-search'
export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

type SearchOptions = Parameters<SearchAddon['findNext']>[1]

export function safeFind(
  search: (term: string, options?: SearchOptions) => boolean,
  term: string,
  options?: SearchOptions,
): boolean {
  try {
    return search(...matchEitherNormalForm(term, options))
  } catch (error) {
    if (isDecorationPositiveIntegerError(error)) {
      return false
    }
    if (options?.regex && error instanceof SyntaxError) {
      return search('', options)
    }
    throw error
  }
}

// Does not wrongly match a syllable with a final consonant by its first part alone.
const DECOMPOSED_LETTER_TAIL = '[\\u0300-\\u0344\\u0346-\\u036f\\u11a8-\\u11ff\\u3099\\u309a]'

const CAPITAL_BY_LOWERCASE = new Map(
  Array.from('\u1e9e\u03f4\u2126\u212a\u212bᾈᾉᾊᾋᾌᾍᾎᾏᾘᾙᾚᾛᾜᾝᾞᾟᾨᾩᾪᾫᾬᾭᾮᾯᾼῌῼ', (capital) => [
    capital.toLowerCase(),
    capital,
  ]),
)

// Matches even when macOS file names and typed Hangul use different normalization forms.
function matchEitherNormalForm(term: string, options?: SearchOptions): [string, SearchOptions] {
  const composed = term.normalize('NFC')
  if (options?.regex || composed === term.normalize('NFD')) {
    return [term, options]
  }
  const letters = Array.from(composed, (letter) => {
    const variants = new Set([letter, letter.normalize('NFD')])
    const lowercase = letter.toLowerCase()
    const capital = options?.caseSensitive ? undefined : CAPITAL_BY_LOWERCASE.get(lowercase)
    if (capital) {
      variants.add(letter === capital ? lowercase : capital)
    }
    return variants.size === 1 ? escapeRegex(letter) : `(?:${[...variants].join('|')})`
  })
  const spellings = `(?:${escapeRegex(term)}|${letters.join('')})`
  return [`${spellings}(?!${DECOMPOSED_LETTER_TAIL})`, { ...options, regex: true }]
}

function isDecorationPositiveIntegerError(error: unknown): boolean {
  return error instanceof Error && /only accepts positive integers/i.test(error.message)
}

const TERMINAL_SEARCH_DECORATIONS = {
  matchBackground: '#5c4a00',
  matchBorder: '#5c4a00',
  matchOverviewRuler: '#ffcc00',
  activeMatchBackground: '#c4580e',
  activeMatchBorder: '#ffcf6b',
  activeMatchColorOverviewRuler: '#ff9900',
}

export function buildTerminalSearchOptions(state: {
  wholeWord?: boolean
  caseSensitive: boolean
  regex: boolean
  incremental?: boolean
}): SearchOptions {
  return {
    ...(state.wholeWord ? { wholeWord: true } : {}),
    caseSensitive: state.caseSensitive,
    regex: state.regex,
    incremental: state.incremental ?? false,
    decorations: TERMINAL_SEARCH_DECORATIONS,
  }
}

/** Orca limits the query to 2KiB of UTF-8 before normalizing it or building a regular expression. */
export function terminalSearchError(query: string, regex: boolean) {
  if (query.length > 2048 || new TextEncoder().encode(query).length > 2048) return 'term.shortenSearch'
  if (regex) {
    try {
      new RegExp(query)
    } catch {
      return 'term.invalidRegex'
    }
  }
  return null
}
