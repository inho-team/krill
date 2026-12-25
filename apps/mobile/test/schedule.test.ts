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
  title: '회의',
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
  title: '출장',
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

test('컴퓨터의 시간대로 오늘을 정한다', () => {
  const at = Date.UTC(2026, 11, 31, 20)
  expect(dayIn(at, 'Asia/Seoul')).toBe('2027-01-01')
  expect(dayIn(at, 'America/New_York')).toBe('2026-12-31')
})

test('달력은 일요일부터 여섯 주를 담고 달을 넘긴다', () => {
  const days = monthDays('2026-12-25')
  expect([days[0], days[2], days.length]).toEqual(['2026-11-29', '2026-12-01', 42])
  // 31일에서 넘겨도 짧은 달을 건너뛰지 않는다.
  expect([jumpMonth('2027-01-31', 1), jumpMonth('2027-01-31', -1)]).toEqual(['2027-02-01', '2026-12-01'])
})

test('그날의 일정을 시각 순서로 놓고 여러 날에 걸친 것을 담는다', () => {
  const all: Entry[] = [mine(item()), { from: 'google', event: google }, mine(item({ id: 'b', time: '08:00' }))]
  // 둘째 날부터는 종일이라 맨 앞이다.
  expect(dayEntries(all, '2026-12-25').map((e) => (e.from === 'google' ? 'g' : e.item.id))).toEqual(['g', 'b', 'a'])
  expect(dayEntries(all, '2026-12-27')).toEqual([])
})

test('종류와 찾는 말로 거른다', () => {
  const all: Entry[] = [
    mine(item()),
    mine(item({ id: 'b', ticketId: 't1' })),
    mine(item({ id: 'c', memberId: 'm', tags: ['기획'] })),
    { from: 'google', event: google },
  ]
  expect(all.map(entryKind)).toEqual(['personal', 'tickets', 'agent', 'google'])
  expect(filterEntries(all, 'personal', '')).toHaveLength(2)
  expect(filterEntries(all, 'agent', '#기획')).toHaveLength(1)
  expect(filterEntries(all, 'tickets', '없는 말')).toEqual([])
})

test('찾은 일정은 다음 차례의 날짜로 놓고 지난 것은 뒤에 둔다', () => {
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

test('한 번뿐인데 끝내지 않은 것만 지났다고 본다', () => {
  const old = { date: '2026-12-20' }
  const all = [
    mine(item(old)),
    mine(item({ ...old, id: 'b', done: ['2026-12-20'] })),
    mine(item({ ...old, id: 'c', repeat: 'daily' })),
    mine(item({ id: 'd' })),
  ]
  expect(overdue(all, '2026-12-25').map((x) => x.id)).toEqual(['a'])
})

test('숫자만 친 시각을 읽는다', () => {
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

test('저장하지 못할 까닭을 먼저 알린다', () => {
  const form = { ...blankForm('2026-12-25'), title: '회의' }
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
  // Google 일정은 시작 시각이 있으면 끝도 있어야 한다.
  expect(why({ time: '15' }, true)).toBe('googleEnd')
  expect(why({ time: '15', end: '16' }, true)).toBeUndefined()
})

test('고친 칸을 일정으로 되돌리며 칸에 없는 값을 지킨다', () => {
  const base = item({
    list: '일',
    tags: ['기획', '회의'],
    alert: true,
    memberId: 'team:t',
    repeat: 'weekly',
    done: ['x'],
  })
  const form = formOfEntry(mine(base))
  expect(form.target).toBe('member:team:t')
  expect(itemOf(form, base)).toEqual({ ...base, workflowId: '' })
  // 시각을 지우면 알림도 끈다.
  expect(itemOf({ ...form, time: '', target: '' }, base)).toMatchObject({ alert: false, memberId: '', time: '' })
  expect(readTags(' #기획, 회의,, 기획')).toEqual(['기획', '회의'])
})

test('끝낸 채로 날을 옮기면 옮긴 날에 끝낸 것이 된다', () => {
  const base = item({ done: ['2026-12-25'] })
  expect(itemOf({ ...formOfEntry(mine(base)), date: '2026-12-28' }, base).done).toEqual(['2026-12-28'])
  expect(toggled(base, '2026-12-25').done).toEqual([])
  expect(toggled(base, '2026-12-26').done).toEqual(['2026-12-25', '2026-12-26'])
})

test('시킬 수 있는 것과 그 이름을 준다', () => {
  const l: Lists = {
    ...EMPTY,
    teams: {
      members: [{ id: 'm', name: '서하', role: '' }],
      teams: [
        { id: 't', name: '릴리스', leadId: 'm' },
        { id: 'u', name: '빈 팀', leadId: null },
      ],
    } as never,
    workflows: { workflows: [flow({ name: '점검' }), flow({ id: 'off', on: false })], runs: [] },
  }
  expect(targetOptions(l)).toEqual([
    { id: 'member:m', label: '서하' },
    { id: 'member:team:t', label: '릴리스', help: '서하' },
    { id: 'member:team:u', label: '빈 팀', disabled: true },
    { id: 'flow:w', label: '점검' },
  ])
  expect(targetName(l, { memberId: 'team:t' })).toBe('릴리스')
  expect(targetName(l, { workflowId: 'off' })).toBeUndefined()
})

test('켜 둔 워크플로의 날마다 시작을 시각 순서로 준다', () => {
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

/** 서버의 규칙 그대로 답하는 일정. */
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

test('다른 기기가 다른 일정을 바꿨으면 새로 받아 이어서 저장한다', async () => {
  const s = fakeServer([item(), item({ id: 'b' })])
  const agenda = new Agenda(s.io)
  await agenda.reload()
  s.save({ revision: 1, item: item({ id: 'b', title: '바뀐 회의' }) })
  const base = item()
  const done = await agenda.change((x) =>
    sameItem(
      x.items.find((i) => i.id === 'a'),
      base,
    )
      ? { ...base, title: '내가 고침' }
      : undefined,
  )
  expect(done).toBe('saved')
  expect(s.now().items.map((x) => x.title)).toEqual(['내가 고침', '바뀐 회의'])
  expect(agenda.state).toEqual(s.now())
})

test('고치던 일정이 바뀌었으면 덮어쓰지 않는다', async () => {
  const s = fakeServer([item()])
  const agenda = new Agenda(s.io)
  await agenda.reload()
  s.save({ revision: 1, item: item({ title: '다른 기기가 고침' }) })
  const base = item()
  const done = await agenda.change((x) => (sameItem(x.items[0], base) ? { ...base, title: '내가 고침' } : undefined))
  expect(done).toBe('stale')
  expect(s.now().items[0]?.title).toBe('다른 기기가 고침')
  // 새로 받은 것을 보여 준다.
  expect(agenda.state?.items[0]?.title).toBe('다른 기기가 고침')
})
