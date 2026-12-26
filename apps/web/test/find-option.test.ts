import { expect, test } from 'vitest'
import { finds } from '../src/theme/find.js'

test('keeps the option listed while Hangul is being composed', () => {
  for (const typed of ['ㅎ', '하', '할', '하리', '하린']) expect(finds('하린', typed), typed).toBe(true)
  for (const typed of ['ㄷ', '다', '달', '닭', '달갸', '달걀']) expect(finds('달걀', typed), typed).toBe(true)
  expect(finds('김진성', 'ㄱㅈㅅ')).toBe(true)
  expect(finds('김진성', '기')).toBe(true)
})

test('filters out other text and ignores case', () => {
  expect(finds('하린', '한')).toBe(false)
  expect(finds('하린', '서하')).toBe(false)
  expect(finds('Release manager', 'MANA')).toBe(true)
  expect(finds('Release', '  ')).toBe(true)
})
