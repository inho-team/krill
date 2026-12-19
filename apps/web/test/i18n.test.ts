import { expect, test } from 'vitest'
import { en } from '../src/i18n/en.js'
import { pickDefaultLanguage } from '../src/i18n/index.js'
import { ko } from '../src/i18n/ko.js'

test('한국어 문구는 영어와 키가 같다', () => {
  expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort())
})

test('OS 언어가 ko-KR이면 한국어, 아니면 영어', () => {
  expect(pickDefaultLanguage('ko-KR')).toBe('ko')
  expect(pickDefaultLanguage('ko')).toBe('ko')
  expect(pickDefaultLanguage('en-US')).toBe('en')
  expect(pickDefaultLanguage('ja-JP')).toBe('en')
})
