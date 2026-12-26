import { emptyChannels, applyChannelAction, type ChannelRun, type ChannelSnapshot } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { besideDm, dmChoices, dmPlace, dmRoom, dmSections, threadPlace, withDm } from '../src/state/dms'
import { jumpItems } from '../src/state/jump'
import type { Lists } from '../src/state/lists'
import { roomLines } from '../src/state/rooms'
import { botsView } from '../src/state/views'
import { assistant, hosts, members, sessions, teams, trees } from './fixture'

const lists = (): Lists => ({
  hosts,
  sessions: sessions(1_000_000),
  trees: Object.fromEntries(Object.entries(trees).map(([id, repos]) => [id, { repos }])),
  teams: { teams, members, assistant },
  available: {},
})
const RELEASE = { hostId: 'laptop', worktreeId: 'release' }
const UPLOAD = { hostId: 'pc', worktreeId: 'upload' }

/** 서버와 같은 규칙으로 DM에 말을 올린다. */
function say(s: ChannelSnapshot, member: string, id: string, text: string, more: object = {}): ChannelRun {
  applyChannelAction(s, { kind: 'post', id, roomId: dmRoom(member), text, ...more }, members)
  return s.runs.at(-1)!
}
/** Bot이 답한다. */
function answer(s: ChannelSnapshot, run: ChannelRun, id: string, text: string) {
  const asked = s.messages.find((m) => m.id === run.messageId)!
  run.state = 'done'
  s.messages.push({ ...asked, id, author: run.memberId, name: '', text, targets: [], runId: run.id })
}
/** DM의 스레드가 세션을 열어 돈다. */
function open(s: ChannelSnapshot, run: ChannelRun, sessionId: string, state: ChannelRun['state']) {
  const { roomId, threadId } = s.messages.find((m) => m.id === run.messageId)!
  Object.assign(run, { sessionId, state })
  s.sessions.push({ ...run.ref!, sessionId, memberId: run.memberId, roomId, threadId, agent: 'claude' })
}
const row = (s: ChannelSnapshot, id: string, l = lists()) =>
  dmSections(botsView(l).sections, s)
    .flatMap((x) => x.rows)
    .find((r) => r.memberId === id)!

test('DM에는 첫 말과 바로 온 답을 이어 보이고, 스레드로 가는 단추는 마지막 줄에만 둔다', () => {
  const s = emptyChannels()
  answer(s, say(s, 'harin', 'm1', '배포해 줘'), 'a1', '했어요')
  answer(s, say(s, 'harin', 'm2', '확인도 했어?', { threadId: 'm1' }), 'a2', '네')
  say(s, 'harin', 'm3', '다음 일')
  const lines = roomLines(s, dmRoom('harin'), undefined, members, true)
  expect(lines.map((l) => [l.message.id, l.replies])).toEqual([
    ['m1', undefined],
    // a1은 이미 보이므로 스레드에서만 볼 수 있는 m2와 a2를 센다.
    ['a1', 2],
    ['m3', 0],
  ])
  expect(roomLines(s, dmRoom('harin'), 'm1', members, true).map((l) => l.message.id)).toEqual(['m1', 'a1', 'm2', 'a2'])
})

test('새 말은 마지막 스레드가 일한 곳, 처음이면 Bot이 일하던 곳으로 간다', () => {
  const s = emptyChannels()
  expect(dmPlace(lists(), s, 'seoha')).toMatchObject(RELEASE)
  expect(dmPlace(lists(), s, 'harin')).toBeUndefined()
  say(s, 'seoha', 'm1', '이 곳에서', { dmRef: UPLOAD })
  expect(dmPlace(lists(), s, 'seoha')).toEqual(UPLOAD)
  // 워크트리 없이 한 말 다음에는 Bot이 일하던 곳으로 돌아가지 않는다.
  say(s, 'seoha', 'm2', '대화만')
  expect(dmPlace(lists(), s, 'seoha')).toBeUndefined()
  expect([threadPlace(s, 'm1'), threadPlace(s, 'm2')]).toEqual([UPLOAD, undefined])
})

test('DM 줄에는 DM의 마지막 말이 보이고, 답을 기다리는 다른 대화는 가리지 않는다', () => {
  const s = emptyChannels()
  const run = say(s, 'taeo', 'm1', '확인해 줘', { dmRef: UPLOAD })
  expect(row(s, 'taeo')).toMatchObject({ text: '확인해 줘', status: 'work' })
  expect(row(s, 'taeo').host).toBeUndefined()
  open(s, run, 'dm-1', 'waiting')
  expect(row(s, 'taeo')).toMatchObject({ status: 'need', session: { hostId: 'pc', sessionId: 'dm-1' } })
  // 말한 적 없는 Bot의 줄에 메인 대화의 말을 보이지 않는다.
  expect(row(emptyChannels(), 'seoha').text).toBeUndefined()
  const need = { key: 'k', memberId: 'taeo', name: '태오', lead: false, status: 'need' as const, text: '고를까요?' }
  expect(withDm(need, s)).toBe(need)
})

test('DM의 스레드가 연 세션은 Bot 없는 대화로 다시 보이지 않는다', () => {
  const s = emptyChannels()
  open(s, say(s, 'taeo', 'm1', '확인해 줘', { dmRef: UPLOAD }), 'upload', 'waiting')
  const loose = (x: ChannelSnapshot, l = lists()) =>
    dmSections(botsView(l).sections, x)
      .filter((v) => v.kind === 'loose')
      .flatMap((v) => v.rows.map((r) => r.session!.sessionId))
  expect(loose(emptyChannels())).toContain('upload')
  expect(loose(s)).toEqual([])
  // Bot의 다른 대화도 답을 기다리면 줄 하나로 둘을 대신할 수 없어 남긴다.
  const busy = lists()
  busy.sessions['pc']!.find((x) => x.sessionId === 'setup')!.status = 'attention'
  expect(loose(s, busy)).toEqual(['upload'])
})

test('업무 절차를 골라야 하는 DM을 활동에 모은다', () => {
  const s = emptyChannels()
  const run = say(s, 'harin', 'm1', '배포해 줘')
  expect(dmChoices(s, members)).toEqual([])
  Object.assign(run, { state: 'waiting', choices: [{ id: 'w', name: '배포', updatedAt: 0, approval: true }] })
  expect(dmChoices(s, members).map((m) => m.id)).toEqual(['harin'])
})

test('DM 위에는 답을 기다리는 대화, 메인 대화, 맡은 일의 차례로 하나를 보인다', () => {
  const l = lists()
  const seoha = members.find((m) => m.id === 'seoha')!
  expect(besideDm(l, seoha)).toMatchObject({ kind: 'main', session: { sessionId: 'release' } })
  expect(besideDm(l, { ...seoha, works: [{ ...UPLOAD, sessionId: 'upload' }] })).toMatchObject({
    kind: 'need',
    session: { sessionId: 'upload' },
  })
  expect(
    besideDm(
      l,
      members.find((m) => m.id === 'harin')!,
    ),
  ).toBeUndefined()
})

test('빠른 이동은 DM을 아는 컴퓨터에서 메인 대화가 있는 Bot도 보인다', () => {
  const bots = (dms: boolean) => jumpItems(lists(), '비서', dms).filter((x) => x.group === 'bots')
  expect(bots(false).map((x) => x.title)).toEqual(['하린', '민재'])
  expect(bots(true).map((x) => x.title)).toEqual(['서하', '태오', '하린', '민재'])
})

test('a DM row keeps the character icon of its Bot', () => {
  const l = lists()
  l.teams!.members = members.map((m, i) => ({ ...m, iconId: i }))
  expect(row(emptyChannels(), members[0]!.id, l).iconId).toBe(0)
  expect(row(emptyChannels(), members[1]!.id, l).iconId).toBe(1)
})
