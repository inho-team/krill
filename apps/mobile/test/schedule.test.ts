import {
  changeSchedule,
  workflowTemplate,
  type CalendarEvent,
  type ScheduleChange,
  type ScheduleItem,
  type ScheduleSnapshot,
  type Workflow,
} from '@pitter/protocol'
import { expect, test } from 'vitest'
import { EMPTY, type Lists } from '../src/state/lists'
import {
  Agenda,
  blankForm,
  dailyJobs,
  dayEntries,
  dayIn,
  entryKind,
  eventProblem,
  filterEntries,
  formOfEntry,
  foundDays,
  itemOf,
  jumpMonth,
  monthDays,
  overdue,
  readTags,
  readTime,
  sameItem,
  targetName,
  targetOptions,
  toggled,
  type Entry,
} from '../src/state/schedule'

const item = (over: Partial<ScheduleItem> = {}): ScheduleItem => ({
  id: 'a',
  title: 'Meeting',
  date: '2026-12-25',
  time: '15:00',
  end: '',
  repeat: 'once',
  note: '',
  ticketId: '',
  alert: false,
  done: [],
  ...over,
})
const google: CalendarEvent = {
  id: 'g',
  version: '1',
  locked: false,
  recurring: false,
  title: 'Business trip',
  date: '2026-12-24',
  lastDate: '2026-12-26',
  time: '09:00',
  end: '18:00',
  note: '',
  repeat: 'once',
}
const mine = (x: ScheduleItem): Entry => ({ from: 'pitter', item: x })
const flow = (over: Partial<Workflow> = {}): Workflow => ({
  id: 'w',
  scope: 'team',
  ownerId: 't',
  on: true,
  updatedAt: 0,
  ...workflowTemplate('team', 'blank', []),
  ...over,
})

test('decides today by the time zone of the computer', () => {
  const at = Date.UTC(2026, 11, 31, 20)
  expect(dayIn(at, 'Asia/Seoul')).toBe('2027-01-01')
  expect(dayIn(at, 'America/New_York')).toBe('2026-12-31')
})

test('the calendar holds six weeks from Sunday and moves between months', () => {
  const days = monthDays('2026-12-25')
  expect([days[0], days[2], days.length]).toEqual(['2026-11-29', '2026-12-01', 42])
  // Moving on from the 31st does not skip a short month.
  expect([jumpMonth('2027-01-31', 1), jumpMonth('2027-01-31', -1)]).toEqual(['2027-02-01', '2026-12-01'])
})

test('orders the events of a day by time and includes multi-day ones', () => {
  const all: Entry[] = [mine(item()), { from: 'google', event: google }, mine(item({ id: 'b', time: '08:00' }))]
  // From the second day it is all-day, so it comes first.
  expect(dayEntries(all, '2026-12-25').map((e) => (e.from === 'google' ? 'g' : e.item.id))).toEqual(['g', 'b', 'a'])
  expect(dayEntries(all, '2026-12-27')).toEqual([])
})

test('filters by kind and search text', () => {
  const all: Entry[] = [
    mine(item()),
    mine(item({ id: 'b', ticketId: 't1' })),
    mine(item({ id: 'c', memberId: 'm', tags: ['planning'] })),
    { from: 'google', event: google },
  ]
  expect(all.map(entryKind)).toEqual(['personal', 'tickets', 'agent', 'google'])
  expect(filterEntries(all, 'personal', '')).toHaveLength(2)
  expect(filterEntries(all, 'agent', '#planning')).toHaveLength(1)
  expect(filterEntries(all, 'tickets', 'no match')).toEqual([])
})

test('places found events on their next occurrence and past ones last', () => {
  const all = [
    mine(item({ id: 'old', date: '2026-12-01' })),
    mine(item({ id: 'last', date: '2026-12-20' })),
    mine(item({ id: 'far', date: '2027-01-03' })),
    mine(item({ id: 'week', date: '2026-12-02', repeat: 'weekly' })),
    mine(item({ id: 'now' })),
  ]
  expect(foundDays(all, '2026-12-25').map((f) => [f.entry.from === 'pitter' && f.entry.item.id, f.day])).toEqual([
    ['now', '2026-12-25'],
    ['week', '2026-12-30'],
    ['far', '2027-01-03'],
    ['last', '2026-12-20'],
    ['old', '2026-12-01'],
  ])
})

test('only one-time events that are not done count as overdue', () => {
  const old = { date: '2026-12-20' }
  const all = [
    mine(item(old)),
    mine(item({ ...old, id: 'b', done: ['2026-12-20'] })),
    mine(item({ ...old, id: 'c', repeat: 'daily' })),
    mine(item({ id: 'd' })),
  ]
  expect(overdue(all, '2026-12-25').map((x) => x.id)).toEqual(['a'])
})

test('reads a time typed as digits only', () => {
  expect(['', '930', '0930', '15', '9:05', '23:59'].map(readTime)).toEqual([
    '',
    '09:30',
    '09:30',
    '15:00',
    '09:05',
    '23:59',
  ])
  expect(['24', '1260', '9시', '9:5'].map(readTime)).toEqual([undefined, undefined, undefined, undefined])
})

test('reports first why it cannot be saved', () => {
  const form = { ...blankForm('2026-12-25'), title: 'Meeting' }
  const why = (over: object, onGoogle = false) => eventProblem({ ...form, ...over }, onGoogle, [flow()])
  expect(why({})).toBeUndefined()
  expect(why({ title: ' ' })).toBe('title')
  expect(why({ time: '25' })).toBe('time')
  expect(why({ time: '15', end: '14' })).toBe('order')
  expect(why({ end: '14' })).toBe('noTime')
  expect(why({ target: 'member:m' })).toBe('noTime')
  expect(why({ time: '15', target: 'flow:w' })).toBeUndefined()
  expect(why({ time: '15', target: 'flow:gone' })).toBe('target')
  expect(why({ tags: Array.from({ length: 13 }, (_, i) => i).join(',') })).toBe('tags')
  // A Google event with a start time also needs an end.
  expect(why({ time: '15' }, true)).toBe('googleEnd')
  expect(why({ time: '15', end: '16' }, true)).toBeUndefined()
})

test('turns edited fields back into an event and keeps values without a field', () => {
  const base = item({
    list: 'Work',
    tags: ['planning', 'meeting'],
    alert: true,
    memberId: 'team:t',
    repeat: 'weekly',
    done: ['x'],
  })
  const form = formOfEntry(mine(base))
  expect(form.target).toBe('member:team:t')
  expect(itemOf(form, base)).toEqual({ ...base, workflowId: '' })
  // Clearing the time also turns off the reminder.
  expect(itemOf({ ...form, time: '', target: '' }, base)).toMatchObject({ alert: false, memberId: '', time: '' })
  expect(readTags(' #planning, meeting,, planning')).toEqual(['planning', 'meeting'])
})

test('moving a done event to another day makes it done on the new day', () => {
  const base = item({ done: ['2026-12-25'] })
  expect(itemOf({ ...formOfEntry(mine(base)), date: '2026-12-28' }, base).done).toEqual(['2026-12-28'])
  expect(toggled(base, '2026-12-25').done).toEqual([])
  expect(toggled(base, '2026-12-26').done).toEqual(['2026-12-25', '2026-12-26'])
})

test('returns what can be started and its name', () => {
  const l: Lists = {
    ...EMPTY,
    teams: {
      members: [{ id: 'm', name: 'Seoha', role: '' }],
      teams: [
        { id: 't', name: 'Release', leadId: 'm' },
        { id: 'u', name: 'Empty team', leadId: null },
      ],
    } as never,
    workflows: { workflows: [flow({ name: 'Check' }), flow({ id: 'off', on: false })], runs: [] },
  }
  expect(targetOptions(l)).toEqual([
    { id: 'member:m', label: 'Seoha' },
    { id: 'member:team:t', label: 'Release', help: 'Seoha' },
    { id: 'member:team:u', label: 'Empty team', disabled: true },
    { id: 'flow:w', label: 'Check' },
  ])
  expect(targetName(l, { memberId: 'team:t' })).toBe('Release')
  expect(targetName(l, { workflowId: 'off' })).toBeUndefined()
})

test('returns the daily starts of enabled workflows in time order', () => {
  const daily = (id: string, time: string, on = true) =>
    flow({
      id,
      on,
      nodes: [{ id: 'n', kind: 'trigger.schedule', title: '', sub: '', x: 0, y: 0, config: { daily: time } }],
    })
  const l: Lists = {
    ...EMPTY,
    workflows: { workflows: [daily('late', '18:00'), daily('early', '09:00'), daily('off', '07:00', false)], runs: [] },
  }
  expect(dailyJobs(l).map((j) => [j.workflow.id, j.time])).toEqual([
    ['early', '09:00'],
    ['late', '18:00'],
  ])
})

/** A schedule that answers by the server's own rules. */
const fakeServer = (first: ScheduleItem[]) => {
  let state: ScheduleSnapshot = { revision: 1, items: first, zone: 'Asia/Seoul' }
  let n = 0
  const save = (change: ScheduleChange) => {
    const next = changeSchedule(state, change, () => `new${++n}`)
    if (next) state = next
    return next ? state : ('conflict' as const)
  }
  return {
    now: () => state,
    save,
    io: { list: () => Promise.resolve(state), save: (c: ScheduleChange) => Promise.resolve(save(c)) },
  }
}

test('if another device changed a different event, fetches it and goes on to save', async () => {
  const s = fakeServer([item(), item({ id: 'b' })])
  const agenda = new Agenda(s.io)
  await agenda.reload()
  s.save({ revision: 1, item: item({ id: 'b', title: 'Changed meeting' }) })
  const base = item()
  const done = await agenda.change((x) =>
    sameItem(
      x.items.find((i) => i.id === 'a'),
      base,
    )
      ? { ...base, title: 'Edited by me' }
      : undefined,
  )
  expect(done).toBe('saved')
  expect(s.now().items.map((x) => x.title)).toEqual(['Edited by me', 'Changed meeting'])
  expect(agenda.state).toEqual(s.now())
})

test('does not overwrite if the event being edited was changed', async () => {
  const s = fakeServer([item()])
  const agenda = new Agenda(s.io)
  await agenda.reload()
  s.save({ revision: 1, item: item({ title: 'Edited by another device' }) })
  const base = item()
  const done = await agenda.change((x) => (sameItem(x.items[0], base) ? { ...base, title: 'Edited by me' } : undefined))
  expect(done).toBe('stale')
  expect(s.now().items[0]?.title).toBe('Edited by another device')
  // Shows the newly fetched one.
  expect(agenda.state?.items[0]?.title).toBe('Edited by another device')
})
