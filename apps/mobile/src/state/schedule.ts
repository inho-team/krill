import {
  calendarTrigger,
  occurs,
  shiftDate,
  ticketKey,
  type CalendarEvent,
  type CalendarFields,
  type ScheduleChange,
  type ScheduleItem,
  type ScheduleSnapshot,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import type { Lists } from './lists'

/** The date in that time zone (YYYY-MM-DD). */
export function dayIn(at: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(at)
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${of('year').padStart(4, '0')}-${of('month')}-${of('day')}`
}

/** The 6 weeks containing that month, starting on Sunday. */
export function monthDays(day: string): string[] {
  const first = `${day.slice(0, 8)}01`
  const start = shiftDate(first, -new Date(first).getUTCDay())
  return Array.from({ length: 42 }, (_, i) => shiftDate(start, i))
}

/** The first day of the month that many months later. */
export const jumpMonth = (day: string, n: number): string => {
  const d = new Date(day)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10)
}

/** One event placed in the list. A Google event can span several days. */
export type Entry = { from: 'pitter'; item: ScheduleItem } | { from: 'google'; event: CalendarEvent }
export type Filter = 'all' | 'personal' | 'tickets' | 'agent'
export const FILTERS: readonly Filter[] = ['all', 'personal', 'tickets', 'agent']

/** The kind that decides the dot's color. */
export function entryKind(e: Entry): 'personal' | 'tickets' | 'agent' | 'google' {
  if (e.from === 'google') return 'google'
  if (e.item.workflowId || e.item.memberId) return 'agent'
  return e.item.ticketId ? 'tickets' : 'personal'
}

/** The list name and tags. */
export const groupsOf = (x: ScheduleItem): string[] => [
  ...(x.list ? [x.list] : []),
  ...(x.tags ?? []).map((tag) => `#${tag}`),
]

const entryText = (e: Entry): string =>
  e.from === 'google' ? `${e.event.title} ${e.event.note}` : [e.item.title, e.item.note, ...groupsOf(e.item)].join(' ')

export function filterEntries(all: Entry[], filter: Filter, query: string): Entry[] {
  const term = query.trim().toLocaleLowerCase()
  return all.filter((e) => {
    const kind = entryKind(e)
    // Google events are treated as personal events.
    const fits = filter === 'all' || kind === filter || (filter === 'personal' && kind === 'google')
    return fits && entryText(e).toLocaleLowerCase().includes(term)
  })
}

export const onDay = (e: Entry, day: string): boolean =>
  e.from === 'google' ? e.event.date <= day && day <= e.event.lastDate : occurs(e.item, day)

/** The start time on that day. From the second day of a multi-day event, it counts as all-day. */
export const startOn = (e: Entry, day: string): string =>
  e.from === 'pitter' ? e.item.time : day === e.event.date ? e.event.time : ''

export const dayEntries = (all: Entry[], day: string): Entry[] =>
  all.filter((e) => onDay(e, day)).sort((a, b) => startOn(a, day).localeCompare(startOn(b, day)))

/** One-time events whose day has passed without being done. */
export const overdue = (all: Entry[], today: string): ScheduleItem[] =>
  all
    .flatMap((e) => (e.from === 'pitter' ? [e.item] : []))
    .filter((x) => x.repeat === 'once' && x.date < today && !x.done.includes(x.date))
    .sort((a, b) => a.date.localeCompare(b.date))

/** Events found and their dates. A repeating event uses its next occurrence. Upcoming ones come first, then past ones from the most recent. */
export function foundDays(all: Entry[], today: string): { entry: Entry; day: string }[] {
  const next = (e: Entry): string => {
    if (e.from === 'google') return e.event.date < today && today <= e.event.lastDate ? today : e.event.date
    if (e.item.repeat === 'once' || e.item.date > today) return e.item.date
    for (let i = 0; i <= 366; i++) if (occurs(e.item, shiftDate(today, i))) return shiftDate(today, i)
    return e.item.date
  }
  const found = all.map((entry) => ({ entry, day: next(entry) }))
  const order = (a: (typeof found)[number], b: (typeof found)[number]) =>
    a.day.localeCompare(b.day) || startOn(a.entry, a.day).localeCompare(startOn(b.entry, b.day))
  return [
    ...found.filter((f) => f.day >= today).sort(order),
    ...found.filter((f) => f.day < today).sort((a, b) => order(b, a)),
  ]
}

export type DailyJob = { id: string; workflow: Workflow; time: string }
/** The times enabled workflows start by themselves each day. */
export const dailyJobs = (l: Lists): DailyJob[] =>
  (l.workflows?.workflows ?? [])
    .filter((w) => w.on)
    .flatMap((workflow) =>
      workflow.nodes.flatMap((n) =>
        n.kind === 'trigger.schedule' && typeof n.config.daily === 'string'
          ? [{ id: `${workflow.id}:${n.id}`, workflow, time: n.config.daily }]
          : [],
      ),
    )
    .sort((a, b) => a.time.localeCompare(b.time))

/** The runs this event started. Most recent first. */
export const runsFor = (l: Lists, id: string): WorkflowRun[] =>
  (l.workflows?.runs ?? []).filter((r) => r.trigger === `Calendar ${id}`).sort((a, b) => b.startedAt - a.startedAt)

/** The runs on that day. */
export const ranOn = (runs: WorkflowRun[], day: string, zone: string): WorkflowRun | undefined =>
  runs.find((r) => dayIn(r.startedAt, zone) === day)

/** Reads bare digits as a time too. 930 is 09:30 and 15 is 15:00. undefined if it cannot be read. */
export function readTime(text: string): string | undefined {
  const s = text.trim()
  if (!s) return ''
  const m = /^(\d{1,2})(?::?(\d{2}))?$/.exec(s)
  if (!m) return undefined
  const [hour, minute] = [Number(m[1]), Number(m[2] ?? 0)]
  if (hour > 23 || minute > 59) return undefined
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** The fields of the edit screen. target is the job to start at the start time (empty if none, `member:<id>` or `flow:<id>`). */
export type EventForm = {
  title: string
  date: string
  time: string
  end: string
  repeat: ScheduleItem['repeat']
  note: string
  alert: boolean
  ticketId: string
  target: string
  list: string
  tags: string
}

export const blankForm = (date: string): EventForm => ({
  title: '',
  date,
  time: '',
  end: '',
  repeat: 'once',
  note: '',
  alert: false,
  ticketId: '',
  target: '',
  list: '',
  tags: '',
})

export function formOfEntry(e: Entry): EventForm {
  if (e.from === 'google') {
    const { title, date, time, end, note, repeat } = e.event
    return { ...blankForm(date), title, time, end, note, repeat }
  }
  const x = e.item
  return {
    title: x.title,
    date: x.date,
    time: x.time,
    end: x.end,
    repeat: x.repeat,
    note: x.note,
    alert: x.alert,
    ticketId: x.ticketId,
    target: x.memberId ? `member:${x.memberId}` : x.workflowId ? `flow:${x.workflowId}` : '',
    list: x.list ?? '',
    tags: (x.tags ?? []).join(', '),
  }
}

export const readTags = (text: string): string[] => [
  ...new Set(
    text
      .split(',')
      .map((v) => v.trim().replace(/^#/, ''))
      .filter(Boolean),
  ),
]

export type FormProblem = 'title' | 'time' | 'order' | 'noTime' | 'target' | 'tags' | 'googleEnd' | 'long'

/** Why it cannot be saved. Reports in advance what the server would refuse. */
export function eventProblem(f: EventForm, google: boolean, workflows: Workflow[]): FormProblem | undefined {
  if (!f.title.trim()) return 'title'
  if (f.title.trim().length > 200 || f.note.length > 4000 || f.list.trim().length > 40) return 'long'
  const [time, end] = [readTime(f.time), readTime(f.end)]
  if (time === undefined || end === undefined) return 'time'
  if (google) return time && end <= time ? 'googleEnd' : end && !time ? 'noTime' : undefined
  if (!time && (end || f.target)) return 'noTime'
  if (end && end <= time) return 'order'
  return targetProblem(f, time, workflows) ?? tagProblem(f)
}

function targetProblem(f: EventForm, time: string, workflows: Workflow[]): FormProblem | undefined {
  if (!f.target.startsWith('flow:')) return undefined
  const w = workflows.find((x) => x.id === f.target.slice(5))
  return w && calendarTrigger(w, f.ticketId, time) ? undefined : 'target'
}

function tagProblem(f: EventForm): FormProblem | undefined {
  const tags = readTags(f.tags)
  return tags.length > 12 || tags.some((x) => x.length > 32) ? 'tags' : undefined
}

/** The event to save. base is the one before editing, and values without a field (days marked done) are kept. */
export function itemOf(f: EventForm, base?: ScheduleItem): ScheduleItem {
  const time = readTime(f.time) ?? ''
  // If a one-time event is moved while marked done, it counts as done on the new day.
  const done = base?.done ?? []
  const moved = f.repeat === 'once' && done.length > 0 ? [f.date] : done
  return {
    ...(base?.id ? { id: base.id } : {}),
    title: f.title.trim(),
    date: f.date,
    time,
    end: readTime(f.end) ?? '',
    repeat: f.repeat,
    note: f.note,
    alert: f.alert && time !== '',
    ticketId: f.ticketId,
    done: moved,
    list: f.list.trim(),
    tags: readTags(f.tags),
    memberId: f.target.startsWith('member:') ? f.target.slice(7) : '',
    workflowId: f.target.startsWith('flow:') ? f.target.slice(5) : '',
  }
}

export const calendarFieldsOf = (f: EventForm): CalendarFields => ({
  title: f.title.trim(),
  date: f.date,
  time: readTime(f.time) ?? '',
  end: readTime(f.end) ?? '',
  note: f.note,
  repeat: f.repeat,
})

/** Marks that day done, or undoes it. */
export const toggled = (x: ScheduleItem, day: string): ScheduleItem => ({
  ...x,
  done: x.done.includes(day) ? x.done.filter((d) => d !== day) : [...x.done, day],
})

/** The name of the job to start. Absent if deleted or turned off. */
export function targetName(l: Lists, x: Pick<ScheduleItem, 'memberId' | 'workflowId'>): string | undefined {
  if (x.memberId)
    return (
      l.teams?.members.find((m) => m.id === x.memberId)?.name ??
      l.teams?.teams.find((v) => `team:${v.id}` === x.memberId)?.name
    )
  return l.workflows?.workflows.find((w) => w.id === x.workflowId && w.on)?.name
}

export type Option = { id: string; label: string; help?: string; disabled?: boolean }

/** What can be started at the start time: Bots, teams with a lead, and enabled workflows. */
export function targetOptions(l: Lists): Option[] {
  const members = l.teams?.members ?? []
  return [
    ...members.map((m) => ({ id: `member:${m.id}`, label: m.name, ...(m.role ? { help: m.role } : {}) })),
    ...(l.teams?.teams ?? []).map((v) => {
      const lead = members.find((m) => m.id === v.leadId)
      return { id: `member:team:${v.id}`, label: v.name, ...(lead ? { help: lead.name } : { disabled: true }) }
    }),
    ...(l.workflows?.workflows ?? []).filter((w) => w.on).map((w) => ({ id: `flow:${w.id}`, label: w.name })),
  ]
}

export const ticketOptions = (l: Lists): Option[] =>
  (l.tickets ?? []).map((x) => ({ id: x.id, label: x.title, help: ticketKey(x) }))

/** The route to the schedule and Google Calendar. */
export type AgendaIo = {
  list(): Promise<ScheduleSnapshot>
  save(change: ScheduleChange): Promise<ScheduleSnapshot | 'conflict'>
}

const POLL_MS = 30_000

/** Holds the server's schedule. Changes are not announced, so it asks again now and then while being viewed. */
export class Agenda {
  state: ScheduleSnapshot | undefined
  private readonly listeners = new Set<() => void>()
  private watchers = 0
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(private readonly io: AgendaIo) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  get = (): ScheduleSnapshot | undefined => this.state

  /** Called while a screen is viewing. Returns whether the first read succeeded. */
  watch(failed: (e: unknown) => void, ok: () => void): () => void {
    const read = () => void this.reload().then(ok, failed)
    this.watchers++
    read()
    this.timer ??= setInterval(read, POLL_MS)
    return () => {
      if (--this.watchers > 0) return
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  async reload(): Promise<ScheduleSnapshot> {
    return this.accept(await this.io.list())
  }

  /**
   * Sends a change made against the current event. If another device changed it meanwhile, fetches it and makes the change once more.
   * Stops if make returns undefined (the event being edited was changed or deleted).
   */
  async change(make: (s: ScheduleSnapshot) => ScheduleItem | { remove: string } | undefined) {
    let now = this.state ?? (await this.reload())
    for (let i = 0; i < 3; i++) {
      const to = make(now)
      if (!to) return 'stale' as const
      const { revision } = now
      const next = await this.io.save('remove' in to ? { revision, remove: to.remove } : { revision, item: to })
      if (next !== 'conflict') {
        this.accept(next)
        return 'saved' as const
      }
      now = await this.reload()
    }
    return 'stale' as const
  }

  private accept(next: ScheduleSnapshot): ScheduleSnapshot {
    // Keep an old reply that arrives late from overwriting the new state.
    if (this.state && next.revision < this.state.revision) return this.state
    this.state = next
    for (const fn of this.listeners) fn()
    return next
  }
}

/** Whether the event being edited is still the same. If another device changed it, it is not overwritten. */
export const sameItem = (a: ScheduleItem | undefined, b: ScheduleItem): boolean =>
  !!a && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
