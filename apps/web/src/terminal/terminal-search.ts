// Orca의 검색어 정규화와 검색 강조 색을 가져왔다. 출처는 NOTICE.md에 있다.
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

// 받침이 있는 음절을 그 앞부분만으로 잘못 찾지 않는다.
const DECOMPOSED_LETTER_TAIL = '[\\u0300-\\u0344\\u0346-\\u036f\\u11a8-\\u11ff\\u3099\\u309a]'

const CAPITAL_BY_LOWERCASE = new Map(
  Array.from('\u1e9e\u03f4\u2126\u212a\u212bᾈᾉᾊᾋᾌᾍᾎᾏᾘᾙᾚᾛᾜᾝᾞᾟᾨᾩᾪᾫᾬᾭᾮᾯᾼῌῼ', (capital) => [
    capital.toLowerCase(),
    capital,
  ]),
)

// macOS의 파일명과 입력한 한글이 서로 다른 정규화 형식이어도 찾는다.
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

/** Orca는 정규화하거나 정규식을 만들기 전에 검색어를 UTF-8 기준 2KiB로 제한한다. */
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
