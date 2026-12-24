import { describe, expect, test } from 'vitest'
import {
  ClientMessage,
  composeFirstMessage,
  DEFAULT_PERSONALITY,
  MemberInput,
  MemberPatch,
  memberSession,
  memberStatus,
  TeamInput,
  type AgentSummary,
  type Member,
} from '../src/index.js'

const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: '서하',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: { tone: 'polite', reporting: 'brief', whenStuck: 'ask', workStyle: 35, traits: ['Thorough'] },
  instructions: 'You are 서하.',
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

describe('팀·팀원 입력', () => {
  test('팀 이름은 1–64자, 한글·이모지 허용, 모르는 필드 거절', () => {
    expect(TeamInput.safeParse({ name: 'QA 팀 🚀', color: 'purple' }).success).toBe(true)
    expect(TeamInput.safeParse({ name: '  ', color: 'purple' }).success).toBe(false)
    expect(TeamInput.safeParse({ name: 'x'.repeat(65), color: 'purple' }).success).toBe(false)
    expect(TeamInput.safeParse({ name: 'QA', color: 'pink' }).success).toBe(false)
    expect(TeamInput.safeParse({ name: 'QA', color: 'blue', extra: 1 }).success).toBe(false)
  })

  test('팀원 입력과 부분 수정', () => {
    expect(MemberInput.safeParse({ name: '도윤', engine: 'codex' }).success).toBe(true)
    expect(MemberInput.safeParse({ name: '', engine: 'codex' }).success).toBe(false)
    expect(MemberInput.safeParse({ name: '도윤', engine: 'gpt' }).success).toBe(false)
    expect(MemberPatch.safeParse({ personality: { workStyle: 80 } }).success).toBe(true)
    expect(MemberPatch.safeParse({ personality: { workStyle: 101 } }).success).toBe(false)
  })

  test('agent.create는 memberId를 실을 수 있다', () => {
    const m = { v: 1, type: 'agent.create', reqId: 'r', hostId: 'h', worktreeId: 'w', agent: 'claude', text: 'hi' }
    expect(ClientMessage.safeParse({ ...m, memberId: 'm1' }).success).toBe(true)
  })
})

describe('팀원 상태', () => {
  test('묶인 세션 상태로 계산한다', () => {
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

  test('첫 메시지는 지시문 뒤에 사용자 글', () => {
    const style = [
      '- Use a polite tone.',
      '- Keep reports short.',
      '- If you get stuck or go out of scope, stop and ask first.',
      '- Prefer small, careful changes over large refactors.',
      '- Working traits: Thorough, Test first.',
    ].join('\n')
    const bot = (instructions: string) => ({ instructions, personality: DEFAULT_PERSONALITY })
    expect(composeFirstMessage(bot('You are 서하.'), '시작해')).toBe(`You are 서하.\n\n${style}\n\n시작해`)
    expect(composeFirstMessage(bot('  '), '시작해')).toBe(`${style}\n\n시작해`)
    const other = { tone: 'casual', reporting: 'detailed', whenStuck: 'autonomous', workStyle: 90, traits: [] } as const
    expect(composeFirstMessage({ instructions: '', personality: { ...other, traits: [] } }, '시작해')).toBe(
      [
        '- Use a casual, friendly tone.',
        '- Report in detail: what you did, why, and what is left.',
        '- If you get stuck, decide and move on by yourself, then report what you decided.',
        '- Refactor boldly when it makes the code better.',
        '',
        '시작해',
      ].join('\n'),
    )
  })
})
