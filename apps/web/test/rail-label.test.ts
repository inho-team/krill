import { expect, test } from 'vitest'
import { railLabel, promptAge } from '../src/agent/RailPreview.js'

test('검색에 쓰는 소문자와 원문의 길이가 달라도 강조할 범위는 원문을 따른다', () => {
  expect(railLabel('İstanbul 한국어', '한국', true)).toEqual({ before: 'İstanbul ', hit: '한국', after: '어' })
  expect(railLabel('👩‍💻 작업', '💻', false).hit).toBe('👩‍💻')
  expect(railLabel('e\u0301cho', 'e', true).hit).toBe('e\u0301')
})

test('검색어가 뒤에 있으면 가까운 낱말부터 보여 주되 선택한 행은 앞부분을 더 남긴다', () => {
  const text = '123456789012345678901234567890 new Message'
  expect(railLabel(text, 'message', false)).toEqual({ before: '…new ', hit: 'Message', after: '' })
  expect(railLabel(text, 'message', true).before).toBe('123456789012345678901234567890 new ')
  expect(railLabel('가'.repeat(60) + '테스트', '테스트', false).before).toBe('…')
})

test('질문 시각은 영어에서 큰 단위 두 개까지, 한국어에서 한 개까지 쓴다', () => {
  const now = (1440 + 3 * 60 + 12) * 60000
  expect(promptAge(0, now, 'en')).toBe('1d 3h ago')
  expect(promptAge(0, now, 'ko')).toBe(new Intl.RelativeTimeFormat('ko', { style: 'narrow' }).format(-1, 'day'))
  expect(promptAge(now + 1, now, 'en')).toBe('now')
})
