import { DEFAULT_ASSISTANT, type AssistantBot, type ServerMessage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { applyMessage, applyTree, BadMessage, EMPTY, type Lists } from '../src/state/lists'
import { assistantBot, botsView, spacesView, ticketsView, whoIs, workRows } from '../src/state/views'
import { jumpItems } from '../src/state/jump'
import { greeting, hosts, sessions, trees } from './fixture'

const full = (): Lists =>
  Object.entries(trees).reduce((l, [id, repos]) => applyTree(l, id, repos), greeting().reduce(applyMessage, EMPTY))

test('puts the group that needs an answer first and keeps the rest in order', () => {
  const v = botsView(full())
  expect(v.needs).toBe(1)
  expect(v.assistant?.text).toBe('서하 is writing the release notes.')
  expect(v.sections.map((s) => [s.kind, s.rows.map((r) => `${r.name}:${r.status}`)])).toEqual([
    ['loose', ['Fix flaky upload test:need']],
    ['team', ['서하:work', '태오:done', '하린:idle']],
    ['teamless', ['민재:idle']],
  ])
  const seoha = v.sections[1]!.rows[0]!
  expect(seoha).toMatchObject({ lead: true, host: '노트북', branch: 'docs/release-0.3.1-result' })
  expect(v.sections[1]!.rows[2]).toMatchObject({ role: 'Deployment' })
})

test('sessions bound to a team and the assistant do not appear again under sessions without a Bot', () => {
  const names = botsView(full()).sections.flatMap((s) => s.rows.map((r) => r.name))
  expect(names).not.toContain('Pitter')
  expect(new Set(names).size).toBe(names.length)
})

test('when a computer disconnects, clears its session states and keeps its repository list', () => {
  const cut = hosts.map((h) => (h.id === 'pc' ? { ...h, state: 'disconnected' as const } : h))
  const l = applyMessage(full(), { v: 1, type: 'hosts.changed', hosts: cut })
  expect(l.sessions).not.toHaveProperty('pc')
  expect(l.trees['pc']?.repos).toHaveLength(1)
  expect(botsView(l).needs).toBe(0)
})

test('clears everything of a deleted computer', () => {
  const l = applyMessage(full(), { v: 1, type: 'hosts.changed', hosts: [hosts[0]!] })
  expect(Object.keys(l.trees)).toEqual(['laptop'])
  expect(Object.keys(l.sessions)).toEqual(['laptop'])
})

test('switches to the lists of a reconnected server', () => {
  const l = applyMessage(full(), { v: 1, type: 'agents.changed', hostId: 'pc', sessions: [], available: [] })
  expect(l.sessions['pc']).toEqual([])
  expect(l.sessions['laptop']).toEqual(sessions()['laptop'])
})

test('passes over unknown messages, and for a known message with a different shape reports only its type', () => {
  const l = full()
  expect(applyMessage(l, { v: 1, type: 'future.thing' } as unknown as ServerMessage)).toBe(l)
  const bad = { v: 1, type: 'tickets.changed', tickets: 'secret' } as unknown as ServerMessage
  expect(() => applyMessage(l, bad)).toThrow(BadMessage)
  expect(() => applyMessage(l, bad)).not.toThrow(/secret/)
})

test('a space gathers session states per worktree', () => {
  const [laptop, pc, server] = spacesView(full())
  expect(laptop!.repos[0]!.worktrees.map((w) => [w.branch, w.status, w.sessions.length])).toEqual([
    ['main', 'idle', 1],
    ['docs/release-0.3.1-result', 'work', 1],
    ['feat/desktop-tabs', undefined, 0],
  ])
  // A session assigned to the member taeo. It must be 'done', the same as on the Bots tab.
  expect(pc!.repos[0]!.worktrees.map((w) => w.status)).toEqual(['done', 'need'])
  expect(server).toMatchObject({ loading: false, error: false, repos: [] })
})

test('if the repository list cannot be read, keeps the last list and marks the error', () => {
  const l = applyTree(full(), 'laptop', undefined)
  expect(spacesView(l)[0]).toMatchObject({ error: true })
  expect(spacesView(l)[0]!.repos).toHaveLength(1)
})

test('groups tickets starting with those in progress', () => {
  expect(ticketsView(full()).map((g) => [g.status, g.rows.map((r) => [r.key, r.assignee])])).toEqual([
    ['progress', [['PIT-40', '서하']]],
    ['todo', [['PIT-41', undefined]]],
    ['review', [['PIT-46', '민재']]],
    ['done', [['PIT-39', '태오']]],
  ])
})

test('the assistant settings are absent on an old server, and a name not chosen by the user does not count as one', () => {
  const of = (bot?: AssistantBot) =>
    applyMessage(EMPTY, { v: 1, type: 'teams.changed', teams: [], members: [], ...(bot ? { assistantBot: bot } : {}) })
  expect(assistantBot(of())).toEqual({})
  expect(assistantBot(of(DEFAULT_ASSISTANT))).toEqual({ bot: DEFAULT_ASSISTANT })
  expect(assistantBot(of({ ...DEFAULT_ASSISTANT, name: 'Haru' })).name).toBe('Haru')
})

test('an assistant in the Bot list shows only at the top, and pickers find it by name', () => {
  const l = full()
  const teams = l.teams!
  const team = { ...teams.teams[0]!, memberIds: [...teams.teams[0]!.memberIds, 'assistant'] }
  const next: Lists = { ...l, teams: { ...teams, teams: [team], members: [...teams.members, DEFAULT_ASSISTANT] } }
  expect(
    botsView(next)
      .sections.flatMap((s) => s.rows)
      .some((r) => r.memberId === 'assistant'),
  ).toBe(false)
  expect(jumpItems(next, 'Assistant').some((x) => x.id === 'bot/assistant')).toBe(false)
  const ticket = { ...l.tickets![0]!, assigneeId: 'assistant' }
  expect(JSON.stringify(ticketsView({ ...next, tickets: [ticket] }))).toContain('Pitter')
})

test("chats for assigned work show as the Bot's and do not push out the main chat", () => {
  const l = full()
  const loose = botsView(l).sections.find((s) => s.kind === 'loose')!.rows[0]!.session!
  const teams = l.teams!
  const work = { ...loose, worktreeId: 'w' }
  const members = teams.members.map((m) => (m.name === '서하' ? { ...m, works: [work] } : m))
  const next: Lists = { ...l, teams: { ...teams, members } }
  const v = botsView(next)
  expect(v.sections.some((s) => s.kind === 'loose')).toBe(false)
  const seoha = v.sections.flatMap((s) => s.rows).find((r) => r.name === '서하')!
  // If the assigned work waits for an answer, open that chat.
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
