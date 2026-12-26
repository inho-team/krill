import { ago, t } from '../i18n'
import { dayIn } from '../state/schedule'
import { fullDate } from './month'
import { clock } from './parts'

const DAY = 86_400_000

/** The time if today, otherwise how many days ago. */
export const stamp = (at: number, now: number) => (dayIn(at) === dayIn(now) ? clock(at) : ago(t, at, now))

/** Date divider in a conversation. */
export function dayLabel(day: string, now: number): string {
  if (day === dayIn(now)) return t('cal.today')
  return day === dayIn(now - DAY) ? t('time.yesterday') : fullDate(day)
}
