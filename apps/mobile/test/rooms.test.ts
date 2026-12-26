import {
  applyChannelAction,
  ChannelAction,
  DEFAULT_ASSISTANT,
  emptyChannels,
  type ChannelSnapshot,
} from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  newId,
  originalRecipient,
  roomInput,
  roomLines,
  roomRows,
  roomTargets,
  Rooms,
  splitCalls,
} from '../src/state/rooms'
import { members, teams } from './fixture'

const [lead, other] = members
const snapshot = (): ChannelSnapshot => ({
  ...emptyChannels(),
  revision: 3,
  rooms: [
    {
      id: 'r1',
      name: '릴리스',
      leadId: lead!.id,
      participants: [
        { memberId: lead!.id, ref: { hostId: 'laptop', worktreeId: 'release' } },
        { memberId: other!.id, ref: null },
      ],
    },
    { id: 'r2', name: '잡담', leadId: lead!.id, participants: [{ memberId: lead!.id, ref: null }] },
  ],
  messages: [
    { id: 'm1', roomId: 'r1', threadId: 'm1', author: null, name: '', text: '노트 써 줘', at: 1, targets: [lead!.id] },
    {
      id: 'm2',
      roomId: 'r1',
      threadId: 'm1',
      author: lead!.id,
      name: lead!.name,
      text: '다 썼어요',
      at: 2,
      targets: [],
      runId: 'run1',
    },
    { id: 'm3', roomId: 'r1', threadId: 'm3', author: null, name: '', text: '배포할까?', at: 3, targets: [lead!.id] },
    { id: 'm4', roomId: 'r2', threadId: 'm4', author: null, name: '', text: '안녕', at: 4, targets: [lead!.id] },
  ],
  runs: [
    {
      id: 'run1',
      messageId: 'm1',
      origin: 'm1',
      memberId: lead!.id,
      ref: { hostId: 'laptop', worktreeId: 'release' },
      sessionId: 's1',
      state: 'done',
    },
    { id: 'run2', messageId: 'm3', origin: 'm3', memberId: lead!.id, ref: null, state: 'waiting', reason: '확인 필요' },
    { id: 'run3', messageId: 'm4', origin: 'm4', memberId: lead!.id, ref: null, state: 'running' },
  ],
})

test('답을 기다리는 채널과 일하는 채널을 구분한다', () => {
  expect(roomRows(snapshot())).toEqual([
    {
      id: 'r1',
      name: '릴리스',
      people: 2,
      waits: 1,
      working: false,
      asked: { text: snapshot().messages.find((m) => m.id === 'm3')!.text, choose: false },
    },
    { id: 'r2', name: '잡담', people: 1, waits: 0, working: true },
  ])
})

test('채널에는 스레드의 첫 말만 보이고 답글 수를 센다', () => {
  const lines = roomLines(snapshot(), 'r1', undefined, members)
  expect(lines.map((l) => [l.message.id, l.mine, l.replies])).toEqual([
    ['m1', true, 1],
    ['m3', true, 0],
  ])
  // Only a message with replies has repliers and a last time.
  const reply = snapshot().messages.find((m) => m.id === 'm2')!
  expect(lines.map((l) => [l.repliers, l.repliedAt])).toEqual([
    [[lead!.id], reply.at],
    [undefined, undefined],
  ])
  // 끝난 일은 답글로 보이므로 줄에 남기지 않는다.
  expect(lines[0]!.runs).toEqual([])
  expect(lines[1]!.runs.map((r) => [r.status, r.who, r.run.reason])).toEqual([['need', lead!.name, '확인 필요']])
})

test('이미 이어 보인 답은 답글 수에 세지 않는다', () => {
  const lines = roomLines(snapshot(), 'r1', undefined, members, true)
  expect(lines.map((l) => [l.message.id, l.replies])).toEqual([
    ['m1', undefined],
    ['m2', 0],
    ['m3', 0],
  ])
})

test('스레드에는 그 안의 말이 모두 보이고 Bot의 답에서 세션을 연다', () => {
  const lines = roomLines(snapshot(), 'r1', 'm1', members)
  expect(lines.map((l) => l.message.id)).toEqual(['m1', 'm2'])
  expect(lines[1]).toMatchObject({
    mine: false,
    author: { id: lead!.id },
    session: { hostId: 'laptop', sessionId: 's1' },
  })
})

test('말에 붙이는 id는 uuid 모양이다', () => {
  expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(newId()).not.toBe(newId())
})

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('바뀐 것만 받고, 늦게 온 옛 답은 버린다', async () => {
  const rooms = new Rooms()
  const asked: number[] = []
  let next: ChannelSnapshot | null = snapshot()
  rooms.start({
    list: async (revision) => (asked.push(revision), next),
    act: async () => ({ ...snapshot(), revision: 2 }),
    skills: async () => [],
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(rooms.state.phase).toBe('ready')
  expect(rooms.state.data.revision).toBe(3)
  next = null
  await vi.advanceTimersByTimeAsync(2000)
  // 처음에는 전부를, 다음부터는 받은 판 뒤의 것만 묻는다.
  expect(asked).toEqual([-1, 3])
  await rooms.act({ kind: 'post', id: newId(), roomId: 'r1', text: '안녕' })
  expect(rooms.state.data.revision).toBe(3)
  rooms.stop()
})

test('채널을 모르는 컴퓨터에는 자주 묻지 않는다', async () => {
  const rooms = new Rooms()
  let asked = 0
  rooms.start({ list: async () => (asked++, 'unsupported'), act: async () => snapshot(), skills: async () => [] })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(rooms.state.phase).toBe('unsupported')
  expect(asked).toBe(1)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(asked).toBe(2)
  rooms.stop()
})

test('닿지 않는 동안에는 마지막으로 받은 것을 둔다', async () => {
  const rooms = new Rooms()
  let fail = false
  rooms.start({
    list: async () => {
      if (fail) throw new Error('unreachable')
      return snapshot()
    },
    act: async () => snapshot(),
    skills: async () => [],
  })
  await vi.advanceTimersByTimeAsync(0)
  fail = true
  await vi.advanceTimersByTimeAsync(4000)
  expect(rooms.state.data.rooms).toHaveLength(2)
  rooms.stop()
  await expect(rooms.act({ kind: 'post', id: newId(), roomId: 'r1', text: '안녕' })).rejects.toThrow()
})

test('팀 선택 기록이 있으면 해당 팀만 부르고 참여하지 않은 Bot은 후보와 팀 설명에서 뺀다', () => {
  const room = snapshot().rooms[0]!
  const overlapping = [...teams, { ...teams[0]!, id: 'other', name: 'Other' }]
  const targets = roomTargets({ ...room, teamIds: ['release'] }, overlapping, members)
  expect(targets.map((x) => x.name)).toEqual(['Release', '서하', '태오'])
  expect(targets[0]?.detail).toBe('서하, 태오')
  expect(roomTargets({ ...room, teamIds: [] }, overlapping, members).map((x) => x.name)).toEqual(['서하', '태오'])
  expect(roomTargets(room, overlapping, members).map((x) => x.name)).toEqual(['Release', 'Other', '서하', '태오'])
})

test('팀과 Bot을 함께 선택하면 중복 없이 기본 작업 공간을 담아 저장하고 새 채널을 받는다', async () => {
  const defaultSpace = { hostId: 'pc', worktreeId: 'upload' }
  const groups = [
    { ...teams[0]!, defaultSpace },
    { ...teams[0]!, id: 'other', name: 'Other', memberIds: ['taeo'] },
  ]
  const room = roomInput('  검토  ', ['release', 'other', 'gone'], ['taeo', 'minjae', 'gone'], groups, members)
  expect(room).toMatchObject({
    name: '검토',
    teamIds: ['release', 'other'],
    botIds: ['taeo', 'minjae'],
    leadId: 'seoha',
  })
  expect(room.participants.map((p) => p.memberId)).toEqual(['seoha', 'taeo', 'harin', 'minjae'])
  expect(room.participants[0]?.ref).toEqual(defaultSpace)
  const rooms = new Rooms()
  rooms.start({
    list: async () => snapshot(),
    skills: async () => [],
    act: async (action) => {
      const next = snapshot()
      applyChannelAction(next, ChannelAction.parse(action), members, groups)
      return next
    },
  })
  await rooms.act({ kind: 'room', room })
  expect(rooms.state.data.rooms.find((r) => r.name === room.name)).toMatchObject({ ...room, id: expect.any(String) })
  rooms.stop()
})

test('기본 Pitter만 있어도 작업 공간 없이 대화할 채널을 만든다', () => {
  const room = roomInput('대화', [], [DEFAULT_ASSISTANT.id], [], [DEFAULT_ASSISTANT])
  expect(room.leadId).toBe(DEFAULT_ASSISTANT.id)
  expect(room.participants).toEqual([{ memberId: DEFAULT_ASSISTANT.id, ref: null }])
  expect(ChannelAction.safeParse({ kind: 'room', room }).success).toBe(true)
})

test('첫 메시지를 한 명이 받았고 아직 채널에 있을 때만 답글 안내에 그 이름을 쓴다', () => {
  const room = snapshot().rooms[0]!
  const first = snapshot().messages[0]!
  expect(originalRecipient(room, undefined, members)).toBeUndefined()
  expect(originalRecipient(room, { ...first, targets: ['taeo'] }, members)).toBe('태오')
  expect(originalRecipient(room, { ...first, targets: ['taeo', 'seoha'] }, members)).toBeUndefined()
  expect(originalRecipient(room, { ...first, targets: ['harin'] }, members)).toBeUndefined()
})

test('splits out only the called names', () => {
  expect(splitCalls('@서하 와 @서하린, @all 확인', ['서하', '서하린', 'all'])).toEqual([
    { text: '@서하', call: true },
    { text: ' 와 ', call: false },
    { text: '@서하린', call: true },
    { text: ', ', call: false },
    { text: '@all', call: true },
    { text: ' 확인', call: false },
  ])
  expect(splitCalls('a@b.c', ['(x)'])).toEqual([{ text: 'a@b.c', call: false }])
  expect(splitCalls('안녕', [])).toEqual([{ text: '안녕', call: false }])
})
