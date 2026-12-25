// 시험용 서버의 Google 캘린더. 진짜 계정 없이 읽기, 만들기, 고치기, 지우기와 판이 어긋난 때를 흉내 낸다.
import { shiftDate, type CalendarChange, type CalendarEvent } from '@pitter/protocol'
import { CalendarConflict, type CalendarService } from '../../../packages/server/src/schedule/calendar.js'

export function fakeCalendar(): CalendarService {
  const today = new Date().toLocaleDateString('sv-SE')
  const event = (id: string, over: Partial<CalendarEvent>): CalendarEvent => ({
    id,
    version: '1',
    locked: false,
    recurring: false,
    title: '',
    date: today,
    lastDate: today,
    time: '',
    end: '',
    note: '',
    repeat: 'once',
    ...over,
  })
  let events = [
    event('trip', { title: '출장', lastDate: shiftDate(today, 2) }),
    event('locked', { title: '회사 전체 회의', time: '16:00', end: '17:00', locked: true }),
  ]
  let made = 0
  const write = (c: CalendarChange) => {
    if (c.type === 'create') {
      events.push(event(`made${++made}`, { ...c.event, lastDate: c.event.date }))
      return
    }
    const now = events.find((e) => e.id === c.id)
    if (!now || now.version !== c.version) throw new CalendarConflict()
    events = events.filter((e) => e !== now)
    if (c.type === 'update')
      events.push({ ...now, ...c.event, lastDate: c.event.date, version: String(Number(now.version) + 1) })
  }
  return {
    status: () => ({ connected: true }),
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),
    list: (month) =>
      Promise.resolve(events.filter((e) => e.date.slice(0, 7) <= month && month <= e.lastDate.slice(0, 7))),
    write: (c) => Promise.resolve().then(() => write(c)),
  }
}
