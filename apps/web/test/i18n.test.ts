import { expect, test } from 'vitest'
import { en } from '../src/i18n/en.js'
import { pickDefaultLanguage } from '../src/i18n/index.js'
import { ko } from '../src/i18n/ko.js'

test('the Korean text has the same keys as the English', () => {
  expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort())
})

test('Korean when the OS language is ko-KR, otherwise English', () => {
  expect(pickDefaultLanguage('ko-KR')).toBe('ko')
  expect(pickDefaultLanguage('ko')).toBe('ko')
  expect(pickDefaultLanguage('en-US')).toBe('en')
  expect(pickDefaultLanguage('ja-JP')).toBe('en')
})
