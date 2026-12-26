import type { ScheduleItem } from './schedule.js'

/** Moves a date (YYYY-MM-DD) by a number of days. */
export function shiftDate(date: string, days: number) {
  const d = new Date(date)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const pad = (n: number) => String(n).padStart(2, '0')
const valid = (date: string) => Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date

/** Reads only the date and time at the start of the input, so that numbers and links in the body are preserved. */
export function quickEvent(input: string, today: string, selected: string) {
  let date = selected
  let repeat: ScheduleItem['repeat'] = 'once'
  let time = ''
  let text = input.trim()
  const tags: string[] = []
  text = text
    .replace(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu, (_, tag: string) => {
      tags.push(tag)
      return ' '
    })
    .trim()
  const take = (re: RegExp) => {
    const m = text.match(re)
    if (m) text = text.slice(m[0].length).trim()
    return m
  }
  const cycle = take(/^(매일|매주|매월|daily\b|weekly\b|monthly\b)\s*/i)?.[1]?.toLowerCase()
  if (cycle)
    repeat =
      cycle === '매일' || cycle === 'daily' ? 'daily' : cycle === '매주' || cycle === 'weekly' ? 'weekly' : 'monthly'
  const relative = take(/^(오늘|내일|모레|today|tomorrow)(?:에)?(?=\s|$)/i)?.[1]?.toLowerCase()
  if (relative)
    date = shiftDate(today, relative === '모레' ? 2 : relative === '내일' || relative === 'tomorrow' ? 1 : 0)
  else {
    const explicit = take(/^(\d{4})-(\d\d)-(\d\d)(?:에)?(?=\s|$)/)
    const md = explicit ? null : take(/^(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일(?:에)?(?=\s|$)/)
    if (explicit || md) {
      const a = explicit || md!
      let y = Number(a[1] || today.slice(0, 4))
      const suffix = '-' + pad(Number(a[2])) + '-' + pad(Number(a[3]))
      if (!a[1] && y + suffix < today) y++
      date = y + suffix
    } else if (repeat === 'monthly') {
      const dom = take(/^(\d{1,2})일(?:에)?(?=\s|$)/)
      if (dom) {
        const n = Number(dom[1])
        if (n < 1 || n > 31) return null
        const d = new Date(today.slice(0, 8) + '01')
        do {
          date = d.toISOString().slice(0, 8) + pad(n)
          d.setUTCMonth(d.getUTCMonth() + 1)
        } while (date < today || !valid(date))
      }
    } else {
      const week = take(/^(?:(다음\s*주|이번\s*주)\s*)?([일월화수목금토])요일(?:에)?(?=\s|$)/)
      if (week) {
        const target = '월화수목금토일'.indexOf(week[2]!)
        const diff = target - ((new Date(today).getUTCDay() + 6) % 7)
        date = shiftDate(today, week[1]?.startsWith('다음') ? diff + 7 : week[1] ? diff : (diff + 7) % 7)
      }
    }
  }
  if (!valid(date)) return null
  const clock = take(
    /^(?:(오전|오후)\s*)?(\d{1,2})(?::(\d{2})|시(?:\s*(\d{1,2})분|\s*(반))?|\s*(am|pm))(?:에)?(?=\s|$)/i,
  )
  if (clock) {
    const meridiem = (clock[1] || clock[6])?.toLowerCase()
    let hour = Number(clock[2])
    const min = Number(clock[3] || clock[4] || (clock[5] ? 30 : 0))
    if (min > 59 || hour > 23 || (meridiem && (hour > 12 || hour === 0))) return null
    if (meridiem) hour = (hour % 12) + (meridiem === '오후' || meridiem === 'pm' ? 12 : 0)
    time = pad(hour) + ':' + pad(min)
  }
  return { date, repeat, time, title: text.replace(/\s+/g, ' '), tags: [...new Set(tags)] }
}
