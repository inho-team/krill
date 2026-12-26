import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { useNow } from '../settings/useNow.js'

const Calendar = createContext<ReturnType<typeof makeCalendar> | null>(null)

// Checks for a date change per conversation. Rows update only past midnight or when the time zone changes.
export function MessageCalendar({ children }: { children: ReactNode }) {
  const { lang } = useI18n()
  const tick = useNow(30_000)
  const { day, zone } = useMemo(
    () => ({ day: new Date(tick).setHours(0, 0, 0, 0), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    [tick],
  )
  const calendar = useMemo(() => makeCalendar(lang, day, zone), [lang, day, zone])
  return <Calendar.Provider value={calendar}>{children}</Calendar.Provider>
}
function makeCalendar(lang: string, day: number, zone: string) {
  const locale = lang === 'ko' ? 'ko-KR' : 'en-US'
  const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
  const dated: Intl.DateTimeFormatOptions = { ...time, month: 'short', day: 'numeric' }
  const format = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(locale, { ...options, timeZone: zone })
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      return new Intl.DateTimeFormat(locale, options)
    }
  }
  const now = new Date(day)
  const before = new Date(now)
  before.setDate(now.getDate() - 1)
  return {
    day: now.toDateString(),
    yesterday: before.toDateString(),
    year: now.getFullYear(),
    time: format(time),
    dated: format(dated),
    annual: format({ ...dated, year: 'numeric' }),
    full: format({ dateStyle: 'full', timeStyle: 'long' }),
  }
}
export function MessageTime({ at }: { at: number }) {
  const { t } = useI18n()
  const formats = useContext(Calendar)!
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return null
  const full = formats.full.format(date)
  const label =
    date.toDateString() === formats.day
      ? formats.time.format(date)
      : date.toDateString() === formats.yesterday
        ? t('agent.yesterday', { time: formats.time.format(date) })
        : (date.getFullYear() === formats.year ? formats.dated : formats.annual).format(date)
  return (
    <time dateTime={date.toISOString()} aria-label={full} title={full}>
      {label}
    </time>
  )
}
