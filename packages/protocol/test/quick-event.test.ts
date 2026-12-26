import { expect, test } from 'vitest'
import { quickEvent } from '../src/quick-event.js'
const parse = (text: string) => quickEvent(text, '2026-12-31', '2027-01-10')
test('reads relative dates, repeats, morning and afternoon, and tags from quick input', () => {
  expect(parse('내일 오후 3시 30분에 회의 #제품')).toMatchObject({
    date: '2027-01-01',
    time: '15:30',
    title: '회의',
    tags: ['제품'],
  })
  expect(parse('매주 월요일 오전 9시에 지난주 개발 내역 정리')).toMatchObject({
    date: '2027-01-04',
    time: '09:00',
    repeat: 'weekly',
    title: '지난주 개발 내역 정리',
  })
  expect(parse('매월 31일 14:00 정산')).toMatchObject({ date: '2026-12-31', time: '14:00', repeat: 'monthly' })
  expect(parse('tomorrow 3pm Review')).toMatchObject({ date: '2027-01-01', time: '15:00', title: 'Review' })
  expect(parse('회의 준비')).toMatchObject({ date: '2027-01-10', title: '회의 준비' })
  expect(parse('오늘 오전 12시 점검')?.time).toBe('00:00')
  expect(parse('내일 25:10 오류')).toBeNull()
  expect(parse('2027-02-29 없는 날짜')).toBeNull()
})
