import { test, expect } from 'vitest'
import { safeFind, terminalSearchError } from '../src/terminal/terminal-search.js'

test('finds decomposed Hangul in file names and does not split before a final consonant', () => {
  const matches = (term: string, text: string) =>
    safeFind((value, opts) => (opts?.regex ? new RegExp(value).test(text) : text.includes(value)), term)
  expect(matches('김치.txt', '김'.normalize('NFD') + '치.txt')).toBe(true)
  expect(matches('기', '김'.normalize('NFD'))).toBe(false)
  expect(matches('김치.txt', '김치Xtxt')).toBe(false)
})

test('accepts search terms up to 2 KiB in UTF-8 and checks syntax only for regular expressions', () => {
  expect(terminalSearchError('한'.repeat(682) + 'ab', false)).toBeNull()
  expect(terminalSearchError('한'.repeat(682) + 'abc', false)).toBe('term.shortenSearch')
  expect(terminalSearchError('('.repeat(2049), true)).toBe('term.shortenSearch')
  expect(terminalSearchError('(', false)).toBeNull()
  expect(terminalSearchError('(', true)).toBe('term.invalidRegex')
})
