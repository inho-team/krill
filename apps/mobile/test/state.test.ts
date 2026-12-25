import { DEFAULT_ASSISTANT, type AssistantBot, type ServerMessage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { applyMessage, applyTree, BadMessage, EMPTY, type Lists } from '../src/state/lists'
import { assistantBot, botsView, spacesView, ticketsView, whoIs, workRows } from '../src/state/views'
import { jumpItems } from '../src/state/jump'
import { greeting, hosts, sessions, trees } from './fixture'

const full = (): Lists =>
  Object.entries(trees).reduce((l, [id, repos]) => applyTree(l, id, repos), greeting().reduce(applyMessage, EMPTY))

test('답이 필요한 묶음을 앞에 두고 나머지 순서는 지킨다', () => {
  const v = botsView(full())
  expect(v.needs).toBe(1)
  expect(v.assistant?.text).toBe('서하가 릴리스 노트를 쓰고 있어요.')
  expect(v.sections.map((s) => [s.kind, s.rows.map((r) => `${r.name}:${r.status}`)])).toEqual([
    ['loose', ['Fix flaky upload test:need']],
    ['team', ['서하:work', '태오:done', '하린:idle']],
    ['teamless', ['민재:idle']],
  ])
  const seoha = v.sections[1]!.rows[0]!
  expect(seoha).toMatchObject({ lead: true, host: '노트북', branch: 'docs/release-0.3.1-result' })
  expect(v.sections[1]!.rows[2]).toMatchObject({ role: '배포 담당' })
})

test('팀에 묶인 세션과 비서는 Bot 없는 세션에 다시 나오지 않는다', () => {
  const names = botsView(full()).sections.flatMap((s) => s.rows.map((r) => r.name))
  expect(names).not.toContain('Pitter')
  expect(new Set(names).size).toBe(names.length)
})

test('컴퓨터가 끊기면 그 세션 상태를 지우고 저장소 목록은 남긴다', () => {
  const cut = hosts.map((h) => (h.id === 'pc' ? { ...h, state: 'disconnected' as const } : h))
  const l = applyMessage(full(), { v: 1, type: 'hosts.changed', hosts: cut })
  expect(l.sessions).not.toHaveProperty('pc')
  expect(l.trees['pc']?.repos).toHaveLength(1)
  expect(botsView(l).needs).toBe(0)
})

test('지운 컴퓨터는 모두 지운다', () => {
  const l = applyMessage(full(), { v: 1, type: 'hosts.changed', hosts: [hosts[0]!] })
  expect(Object.keys(l.trees)).toEqual(['laptop'])
  expect(Object.keys(l.sessions)).toEqual(['laptop'])
})

test('다시 붙은 서버의 목록으로 바꾼다', () => {
  const l = applyMessage(full(), { v: 1, type: 'agents.changed', hostId: 'pc', sessions: [], available: [] })
  expect(l.sessions['pc']).toEqual([])
  expect(l.sessions['laptop']).toEqual(sessions()['laptop'])
})

test('모르는 메시지는 넘기고, 아는 메시지의 모양이 다르면 종류만 담아 알린다', () => {
  const l = full()
  expect(applyMessage(l, { v: 1, type: 'future.thing' } as unknown as ServerMessage)).toBe(l)
  const bad = { v: 1, type: 'tickets.changed', tickets: '비밀' } as unknown as ServerMessage
  expect(() => applyMessage(l, bad)).toThrow(BadMessage)
  expect(() => applyMessage(l, bad)).not.toThrow(/비밀/)
})

test('스페이스는 워크트리마다 세션 상태를 모은다', () => {
  const [laptop, pc, server] = spacesView(full())
  expect(laptop!.repos[0]!.worktrees.map((w) => [w.branch, w.status, w.sessions.length])).toEqual([
    ['main', 'idle', 1],
    ['docs/release-0.3.1-result', 'work', 1],
    ['feat/desktop-tabs', undefined, 0],
  ])
  // 태오가 맡은 세션이다. Bots 탭과 같은 '끝남'이어야 한다.
  expect(pc!.repos[0]!.worktrees.map((w) => w.status)).toEqual(['done', 'need'])
  expect(server).toMatchObject({ loading: false, error: false, repos: [] })
})

test('저장소 목록을 읽지 못하면 마지막 목록을 남기고 오류를 표시한다', () => {
  const l = applyTree(full(), 'laptop', undefined)
  expect(spacesView(l)[0]).toMatchObject({ error: true })
  expect(spacesView(l)[0]!.repos).toHaveLength(1)
})

test('티켓은 진행 중인 것부터 묶는다', () => {
  expect(ticketsView(full()).map((g) => [g.status, g.rows.map((r) => [r.key, r.assignee])])).toEqual([
    ['progress', [['KRL-40', '서하']]],
    ['todo', [['KRL-41', undefined]]],
    ['review', [['KRL-46', '민재']]],
    ['done', [['KRL-39', '태오']]],
  ])
})

test('비서 설정은 옛 서버면 없고, 짓지 않은 이름은 이름으로 치지 않는다', () => {
  const of = (bot?: AssistantBot) =>
    applyMessage(EMPTY, { v: 1, type: 'teams.changed', teams: [], members: [], ...(bot ? { assistantBot: bot } : {}) })
  expect(assistantBot(of())).toEqual({})
  expect(assistantBot(of(DEFAULT_ASSISTANT))).toEqual({ bot: DEFAULT_ASSISTANT })
  expect(assistantBot(of({ ...DEFAULT_ASSISTANT, name: '하루' })).name).toBe('하루')
})

test('Bot 목록에 든 비서는 맨 위에만 보이고, 고르는 곳에서는 이름으로 찾는다', () => {
  const l = full()
  const teams = l.teams!
  const team = { ...teams.teams[0]!, memberIds: [...teams.teams[0]!.memberIds, 'assistant'] }
  const next: Lists = { ...l, teams: { ...teams, teams: [team], members: [...teams.members, DEFAULT_ASSISTANT] } }
  expect(
    botsView(next)
      .sections.flatMap((s) => s.rows)
      .some((r) => r.memberId === 'assistant'),
  ).toBe(false)
  expect(jumpItems(next, '비서').some((x) => x.id === 'bot/assistant')).toBe(false)
  const ticket = { ...l.tickets![0]!, assigneeId: 'assistant' }
  expect(JSON.stringify(ticketsView({ ...next, tickets: [ticket] }))).toContain('Pitter')
})

test('맡은 일의 대화는 Bot의 것으로 보이고 메인 대화를 밀어내지 않는다', () => {
  const l = full()
  const loose = botsView(l).sections.find((s) => s.kind === 'loose')!.rows[0]!.session!
  const teams = l.teams!
  const work = { ...loose, worktreeId: 'w' }
  const members = teams.members.map((m) => (m.name === '서하' ? { ...m, works: [work] } : m))
  const next: Lists = { ...l, teams: { ...teams, members } }
  const v = botsView(next)
  expect(v.sections.some((s) => s.kind === 'loose')).toBe(false)
  const seoha = v.sections.flatMap((s) => s.rows).find((r) => r.name === '서하')!
  // 맡은 일이 답을 기다리면 그 대화를 연다.
  expect(seoha).toMatchObject({ status: 'need', session: loose })
  expect(whoIs(next, loose).name).toBe('서하')
  expect(workRows(next, seoha.memberId!)).toMatchObject([{ status: 'need', session: loose }])
  const calm = l.sessions[loose.hostId]!.map((s) => (s.sessionId === loose.sessionId ? { ...s, status: 'idle' } : s))
  const later = { ...next, sessions: { ...l.sessions, [loose.hostId]: calm } } as Lists
  const main = teams.members.find((m) => m.name === '서하')!.session!
  expect(
    botsView(later)
      .sections.flatMap((s) => s.rows)
      .find((r) => r.name === '서하')!.session,
  ).toEqual({ hostId: main.hostId, sessionId: main.sessionId })
})
