import { expect, test } from 'vitest'
import { parseRepeat, repeatRule } from '../src/settings/automation-time.js'
test('자동화 반복 규칙은 매시간, 매일, 평일, 매주와 cron을 보존한다', () => {
  for (const rule of [
    'FREQ=HOURLY;BYMINUTE=5',
    'FREQ=DAILY;BYHOUR=0;BYMINUTE=0',
    'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=12;BYMINUTE=15',
    'FREQ=WEEKLY;BYDAY=FR,SU;BYHOUR=23;BYMINUTE=59',
    '30 9 * * 1-5',
  ]) {
    expect(repeatRule(parseRepeat(rule))).toBe(rule)
  }
  expect(parseRepeat('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=12;BYMINUTE=15').preset).toBe('autoWeekdays')
  expect(repeatRule({ ...parseRepeat('FREQ=WEEKLY;BYDAY=MO'), days: [] })).toBe('')
})
