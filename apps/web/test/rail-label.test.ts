import { expect, test } from 'vitest'
import { railLabel, promptAge } from '../src/agent/RailPreview.js'

test('the highlighted range follows the source even when the lowercase used for search has a different length', () => {
  expect(railLabel('İstanbul 한국어', '한국', true)).toEqual({ before: 'İstanbul ', hit: '한국', after: '어' })
  expect(railLabel('👩‍💻 작업', '💻', false).hit).toBe('👩‍💻')
  expect(railLabel('e\u0301cho', 'e', true).hit).toBe('e\u0301')
})

test('when the match is far in, starts from nearby words, and a selected row keeps more of the beginning', () => {
  const text = '123456789012345678901234567890 new Message'
  expect(railLabel(text, 'message', false)).toEqual({ before: '…new ', hit: 'Message', after: '' })
  expect(railLabel(text, 'message', true).before).toBe('123456789012345678901234567890 new ')
  expect(railLabel('가'.repeat(60) + '테스트', '테스트', false).before).toBe('…')
})

test('question ages use up to two large units in English and one in Korean', () => {
  const now = (1440 + 3 * 60 + 12) * 60000
  expect(promptAge(0, now, 'en')).toBe('1d 3h ago')
  expect(promptAge(0, now, 'ko')).toBe(new Intl.RelativeTimeFormat('ko', { style: 'narrow' }).format(-1, 'day'))
  expect(promptAge(now + 1, now, 'en')).toBe('now')
})
