import { describe, expect, test } from 'vitest'
import {
  ClientMessage,
  botIcon,
  BOT_ICON_COUNT,
  memberLabel,
  composeFirstMessage,
  DEFAULT_PERSONALITY,
  MemberInput,
  MemberPatch,
  memberOf,
  memberSession,
  memberStatus,
  TeamInput,
  type AgentSummary,
  type Member,
} from '../src/index.js'

const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: 'Seoha',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: { tone: 'polite', reporting: 'brief', whenStuck: 'ask', workStyle: 35, traits: ['Thorough'] },
  instructions: 'You are Seoha.',
  createdAt: 1,
  ...over,
})
const session = (status: AgentSummary['status']): AgentSummary => ({
  hostId: 'h',
  sessionId: 's',
  worktreeId: 'w',
  agent: 'claude',
  status,
  title: 't',
  updatedAt: 1,
})

describe('team and member input', () => {
  test('a team name is 1–64 characters, allows Hangul and emoji, and unknown fields are rejected', () => {
    expect(TeamInput.safeParse({ name: 'QA 팀 🚀', color: 'purple' }).success).toBe(true)
    expect(TeamInput.safeParse({ name: '  ', color: 'purple' }).success).toBe(false)
    expect(TeamInput.safeParse({ name: 'x'.repeat(65), color: 'purple' }).success).toBe(false)
    expect(TeamInput.safeParse({ name: 'QA', color: 'pink' }).success).toBe(false)
    expect(TeamInput.safeParse({ name: 'QA', color: 'blue', extra: 1 }).success).toBe(false)
  })

  test('member input and partial edits', () => {
    expect(MemberInput.safeParse({ name: 'Doyun', engine: 'codex' }).success).toBe(true)
    expect(MemberInput.safeParse({ name: '', engine: 'codex' }).success).toBe(false)
    expect(MemberInput.safeParse({ name: 'Doyun', engine: 'gpt' }).success).toBe(false)
    expect(MemberPatch.safeParse({ personality: { workStyle: 80 } }).success).toBe(true)
    expect(MemberPatch.safeParse({ personality: { workStyle: 101 } }).success).toBe(false)
  })

  test('agent.create can carry a memberId', () => {
    const m = { v: 1, type: 'agent.create', reqId: 'r', hostId: 'h', worktreeId: 'w', agent: 'claude', text: 'hi' }
    expect(ClientMessage.safeParse({ ...m, memberId: 'm1' }).success).toBe(true)
  })
})

describe('member status', () => {
  test('computed from the status of the bound session', () => {
    const bound = member({ session: { hostId: 'h', worktreeId: 'w', sessionId: 's' } })
    expect(memberStatus(member(), {})).toBe('idle')
    expect(memberStatus(bound, { h: [session('attention')] })).toBe('need')
    expect(memberStatus(bound, { h: [session('working')] })).toBe('work')
    expect(memberStatus(bound, { h: [session('idle')] })).toBe('done')
    expect(memberStatus(bound, { h: [session('unknown')] })).toBe('unknown')
    expect(memberStatus(bound, { h: [] })).toBe('idle')
    expect(memberSession(bound, { h: [session('idle')] })?.sessionId).toBe('s')
    expect(memberSession(bound, {})).toBeUndefined()
  })

  test('includes sessions of assigned work in the status and picks the one waiting for an answer first', () => {
    const at = (sessionId: string) => ({ hostId: 'h', worktreeId: 'w', sessionId })
    const named = (sessionId: string, status: AgentSummary['status']) => ({ ...session(status), sessionId })
    const m = member({ session: at('main'), works: [at('new'), at('old')] })
    const pick = (...all: AgentSummary[]) => [memberStatus(m, { h: all }), memberSession(m, { h: all })?.sessionId]
    expect(pick(named('main', 'idle'), named('new', 'working'))).toEqual(['work', 'main'])
    expect(pick(named('main', 'working'), named('old', 'attention'))).toEqual(['need', 'old'])
    expect(pick(named('new', 'idle'), named('old', 'working'))).toEqual(['work', 'old'])
    expect(pick(named('other', 'working'))).toEqual(['idle', undefined])
    expect(memberOf([m], at('old'))).toBe(m)
    expect(memberOf([m], { ...at('old'), hostId: 'h2' })).toBeUndefined()
    expect(memberOf([m], { hostId: 'h', sessionId: undefined })).toBeUndefined()
  })

  test("the first message has the user's text after the instructions", () => {
    const style = [
      '- Use a polite tone.',
      '- Keep reports short.',
      '- If you get stuck or go out of scope, stop and ask first.',
      '- Prefer small, careful changes over large refactors.',
      '- Working traits: Thorough, Test first.',
    ].join('\n')
    const bot = (instructions: string) => ({ instructions, personality: DEFAULT_PERSONALITY })
    expect(composeFirstMessage(bot('You are Seoha.'), 'Start')).toBe(`You are Seoha.\n\n${style}\n\nStart`)
    expect(composeFirstMessage(bot('  '), 'Start')).toBe(`${style}\n\nStart`)
    const other = { tone: 'casual', reporting: 'detailed', whenStuck: 'autonomous', workStyle: 90, traits: [] } as const
    expect(composeFirstMessage({ instructions: '', personality: { ...other, traits: [] } }, 'Start')).toBe(
      [
        '- Use a casual, friendly tone.',
        '- Report in detail: what you did, why, and what is left.',
        '- If you get stuck, decide and move on by yourself, then report what you decided.',
        '- Refactor boldly when it makes the code better.',
        '',
        'Start',
      ].join('\n'),
    )
  })
})

test('봇 이름 뒤에는 비어 있지 않은 역할만 표시한다', () => {
  expect(memberLabel({ name: '홍길동', role: '영상 제작' })).toBe('홍길동 - 영상 제작')
  expect(memberLabel({ name: '홍길동', role: ' ' })).toBe('홍길동')
})

test('기본 아이콘 100개와 추가 배색이 서로 다르다', () => {
  expect(BOT_ICON_COUNT).toBe(100)
  const drawings = Array.from({ length: 200 }, (_, i) => JSON.stringify(botIcon(i)))
  expect(new Set(drawings).size).toBe(200)
})

test('아이콘은 전신 캐릭터의 얼굴 영역을 그대로 쓴다', () => {
  for (let i = 0; i < BOT_ICON_COUNT; i++) {
    const full = botIcon(i, 'full')
    const face = botIcon(i)
    expect(full).toContain('viewBox="0 0 128 212"')
    expect(face).toContain('viewBox="4 0 120 120"')
    expect(face).toContain(full.slice(full.indexOf('<g id="character">'), -6))
  }
})
