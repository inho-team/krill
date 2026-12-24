import { occurs, type ScheduleItem } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { shift } from './quick-event.js'

export type View = 'month' | 'week' | 'dailyView'
export function Planner({
  day,
  today,
  view,
  setDay,
  visible,
  jobs,
  move,
}: {
  day: string
  today: string
  view: View
  setDay: (d: string) => void
  visible: ScheduleItem[]
  jobs: { time: string; w: { name: string } }[]
  move: (date: string) => void
}) {
  const { lang, t } = useI18n()
  const [over, setOver] = useState('')
  const date = new Date(day)
  const month = view === 'month'
  const week = view === 'week'
  const first = month ? day.slice(0, 8) + '01' : day
  const start = shift(first, -new Date(first).getUTCDay())
  const days = Array.from({ length: month ? 42 : 7 }, (_, i) => shift(start, i))
  const format = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(d).toLocaleDateString(lang, { ...opts, timeZone: 'UTC' })
  const jump = (n: number) =>
    month
      ? new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n, 1)).toISOString().slice(0, 10)
      : shift(day, n * (week ? 7 : 1))
  const valid = (d: string) => d.length === 10 && d >= '1000-01-01'
  return (
    <>
      <nav>
        <strong>{format(day, { year: 'numeric', month: 'long', ...(!month ? { day: 'numeric' } : {}) })}</strong>
        <button onClick={() => setDay(today)}>{t('cal.today')}</button>
        <button
          aria-label={t(month ? 'cal.prev' : 'cal.previous')}
          disabled={!valid(jump(-1))}
          onClick={() => setDay(jump(-1))}
        >
          ‹
        </button>
        <button
          aria-label={t(month ? 'cal.next' : 'cal.nextPeriod')}
          disabled={!valid(jump(1))}
          onClick={() => setDay(jump(1))}
        >
          ›
        </button>
      </nav>
      <div className={week ? 'sc-week' : 'sc-grid'}>
        {!week && days.slice(0, 7).map((d) => <small key={d}>{format(d, { weekday: 'short' })}</small>)}
        {days.map((d) => {
          const list = visible.filter((x) => occurs(x, d) && !x.done.includes(d))
          const summaries = week
            ? [...list, ...jobs.map((x) => ({ time: x.time, title: x.w.name }))].sort((a, b) =>
                a.time.localeCompare(b.time),
              )
            : []
          return (
            <button
              key={d}
              disabled={!valid(d)}
              aria-label={d}
              aria-pressed={day === d}
              aria-current={today === d ? 'date' : undefined}
              className={over === d ? 'sc-over' : month && d.slice(0, 7) !== day.slice(0, 7) ? 'outside' : ''}
              onClick={() => setDay(d)}
              onDragOver={(e) => {
                e.preventDefault()
                setOver(d)
              }}
              onDragLeave={() => setOver('')}
              onDrop={(e) => {
                e.preventDefault()
                setOver('')
                move(d)
              }}
            >
              {week ? (
                <>
                  <b>{format(d, { weekday: 'short', day: 'numeric' })}</b>
                  <span>
                    {summaries
                      .slice(0, 2)
                      .map((x) => [x.time, x.title].filter(Boolean).join(' '))
                      .join(' · ') || '—'}
                  </span>
                  {summaries.length > 2 && <em>{t('cal.more', { n: summaries.length - 2 })}</em>}
                </>
              ) : (
                <>
                  {Number(d.slice(-2))}
                  <span>
                    {list.some((x) => !x.ticketId && !x.workflowId && !x.memberId) && <i />}
                    {list.some((x) => x.ticketId) && <i className="tickets" />}
                    {(jobs.length > 0 || list.some((x) => x.workflowId || x.memberId)) && <i className="agent" />}
                  </span>
                </>
              )}
            </button>
          )
        })}
      </div>
    </>
  )
}
