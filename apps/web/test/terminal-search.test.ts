import { test, expect } from 'vitest'
import { safeFind, terminalSearchError } from '../src/terminal/terminal-search.js'

test('파일명에 섞인 조합형 한글을 찾고 받침 앞에서 잘못 끊지 않는다', () => {
  const matches = (term: string, text: string) =>
    safeFind((value, opts) => (opts?.regex ? new RegExp(value).test(text) : text.includes(value)), term)
  expect(matches('김치.txt', '김'.normalize('NFD') + '치.txt')).toBe(true)
  expect(matches('기', '김'.normalize('NFD'))).toBe(false)
  expect(matches('김치.txt', '김치Xtxt')).toBe(false)
})

test('검색어는 UTF-8 기준으로 2KiB까지 받으며 정규식만 문법을 검사한다', () => {
  expect(terminalSearchError('한'.repeat(682) + 'ab', false)).toBeNull()
  expect(terminalSearchError('한'.repeat(682) + 'abc', false)).toBe('term.shortenSearch')
  expect(terminalSearchError('('.repeat(2049), true)).toBe('term.shortenSearch')
  expect(terminalSearchError('(', false)).toBeNull()
  expect(terminalSearchError('(', true)).toBe('term.invalidRegex')
})
