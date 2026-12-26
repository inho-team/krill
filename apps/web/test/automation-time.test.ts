import { expect, test } from 'vitest'
import { parseRepeat, repeatRule } from '../src/settings/automation-time.js'
test('automation repeat rules preserve hourly, daily, weekdays, weekly and cron', () => {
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
