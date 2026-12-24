import { test, expect } from 'vitest'
import { safeFind } from '../src/terminal/terminal-search.js'

test('파일명에 섞인 조합형 한글을 찾고 받침 앞에서 잘못 끊지 않는다', () => {
  const matches = (term: string, text: string) =>
    safeFind((value, opts) => (opts?.regex ? new RegExp(value).test(text) : text.includes(value)), term)
  expect(matches('김치.txt', '김'.normalize('NFD') + '치.txt')).toBe(true)
  expect(matches('기', '김'.normalize('NFD'))).toBe(false)
  expect(matches('김치.txt', '김치Xtxt')).toBe(false)
})
