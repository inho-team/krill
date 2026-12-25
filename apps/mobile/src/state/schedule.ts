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

/** 그 시간대의 날짜(YYYY-MM-DD). */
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

/** 그 달을 담은 6주. 일요일부터다. */
export function monthDays(day: string): string[] {
  const first = `${day.slice(0, 8)}01`
  const start = shiftDate(first, -new Date(first).getUTCDay())
  return Array.from({ length: 42 }, (_, i) => shiftDate(start, i))
}

/** 몇 달 뒤의 첫날. */
export const jumpMonth = (day: string, n: number): string => {
  const d = new Date(day)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10)
}

/** 목록에 함께 놓는 일정 하나. Google 일정은 여러 날에 걸칠 수 있다. */
export type Entry = { from: 'pitter'; item: ScheduleItem } | { from: 'google'; event: CalendarEvent }
export type Filter = 'all' | 'personal' | 'tickets' | 'agent'
export const FILTERS: readonly Filter[] = ['all', 'personal', 'tickets', 'agent']

/** 점의 색을 정하는 종류. */
export function entryKind(e: Entry): 'personal' | 'tickets' | 'agent' | 'google' {
  if (e.from === 'google') return 'google'
  if (e.item.workflowId || e.item.memberId) return 'agent'
  return e.item.ticketId ? 'tickets' : 'personal'
}

/** 목록 이름과 태그. */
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
    // Google 일정은 개인 일정으로 본다.
    const fits = filter === 'all' || kind === filter || (filter === 'personal' && kind === 'google')
    return fits && entryText(e).toLocaleLowerCase().includes(term)
  })
}

export const onDay = (e: Entry, day: string): boolean =>
  e.from === 'google' ? e.event.date <= day && day <= e.event.lastDate : occurs(e.item, day)

/** 그날의 시작 시각. 여러 날짜 일정의 둘째 날부터는 종일로 본다. */
export const startOn = (e: Entry, day: string): string =>
  e.from === 'pitter' ? e.item.time : day === e.event.date ? e.event.time : ''

export const dayEntries = (all: Entry[], day: string): Entry[] =>
  all.filter((e) => onDay(e, day)).sort((a, b) => startOn(a, day).localeCompare(startOn(b, day)))

/** 한 번뿐인 일정 가운데 날이 지났는데 끝내지 않은 것. */
export const overdue = (all: Entry[], today: string): ScheduleItem[] =>
  all
    .flatMap((e) => (e.from === 'pitter' ? [e.item] : []))
    .filter((x) => x.repeat === 'once' && x.date < today && !x.done.includes(x.date))
    .sort((a, b) => a.date.localeCompare(b.date))

/** 찾은 일정과 그 날짜. 되풀이하는 일정은 다음 차례를 잡는다. 다가오는 것부터 놓고 지난 것은 최근 것부터 놓는다. */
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
/** 켜 둔 워크플로가 날마다 스스로 시작하는 시각. */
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

/** 이 일정이 시킨 실행. 최근 것이 앞이다. */
export const runsFor = (l: Lists, id: string): WorkflowRun[] =>
  (l.workflows?.runs ?? []).filter((r) => r.trigger === `Calendar ${id}`).sort((a, b) => b.startedAt - a.startedAt)

/** 그날 돈 실행. */
export const ranOn = (runs: WorkflowRun[], day: string, zone: string): WorkflowRun | undefined =>
  runs.find((r) => dayIn(r.startedAt, zone) === day)

/** 숫자만 쳐도 시각으로 읽는다. 930은 09:30, 15는 15:00이다. 읽지 못하면 undefined다. */
export function readTime(text: string): string | undefined {
  const s = text.trim()
  if (!s) return ''
  const m = /^(\d{1,2})(?::?(\d{2}))?$/.exec(s)
  if (!m) return undefined
  const [hour, minute] = [Number(m[1]), Number(m[2] ?? 0)]
  if (hour > 23 || minute > 59) return undefined
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** 고치는 화면의 칸. target은 시작 시각에 시킬 일이다(없으면 빈 글, `member:<id>`나 `flow:<id>`). */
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

/** 저장할 수 없는 까닭. 서버가 거절할 것을 먼저 알린다. */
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

/** 저장할 일정. base는 고치기 전의 것이고, 칸에 없는 값(끝낸 날)을 지킨다. */
export function itemOf(f: EventForm, base?: ScheduleItem): ScheduleItem {
  const time = readTime(f.time) ?? ''
  // 한 번뿐인 일정을 끝낸 채로 옮기면 옮긴 날에 끝낸 것으로 본다.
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

/** 그날을 끝냈다고 적거나 되돌린다. */
export const toggled = (x: ScheduleItem, day: string): ScheduleItem => ({
  ...x,
  done: x.done.includes(day) ? x.done.filter((d) => d !== day) : [...x.done, day],
})

/** 시킬 일의 이름. 지워졌거나 꺼졌으면 없다. */
export function targetName(l: Lists, x: Pick<ScheduleItem, 'memberId' | 'workflowId'>): string | undefined {
  if (x.memberId)
    return (
      l.teams?.members.find((m) => m.id === x.memberId)?.name ??
      l.teams?.teams.find((v) => `team:${v.id}` === x.memberId)?.name
    )
  return l.workflows?.workflows.find((w) => w.id === x.workflowId && w.on)?.name
}

export type Option = { id: string; label: string; help?: string; disabled?: boolean }

/** 시작 시각에 시킬 수 있는 것: Bot, 팀장이 있는 팀, 켜 둔 워크플로. */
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

/** 일정과 Google 캘린더에 닿는 길. */
export type AgendaIo = {
  list(): Promise<ScheduleSnapshot>
  save(change: ScheduleChange): Promise<ScheduleSnapshot | 'conflict'>
}

const POLL_MS = 30_000

/** 서버의 일정을 받아 둔다. 바뀜을 알려 주지 않으므로 보는 동안 가끔 다시 묻는다. */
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

  /** 화면이 보는 동안 부른다. 첫 읽기의 성패를 돌려준다. */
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
   * 지금 일정에 맞춰 만든 변경을 보낸다. 그사이 다른 기기가 바꿨으면 새로 받아 한 번 더 만든다.
   * make가 undefined를 주면 그만둔다(고치던 일정이 바뀌었거나 지워졌다).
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
    // 늦게 온 옛 답이 새 상태를 덮지 않게 한다.
    if (this.state && next.revision < this.state.revision) return this.state
    this.state = next
    for (const fn of this.listeners) fn()
    return next
  }
}

/** 고치던 일정이 그대로인가. 다른 기기가 바꿨으면 덮어쓰지 않는다. */
export const sameItem = (a: ScheduleItem | undefined, b: ScheduleItem): boolean =>
  !!a && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
