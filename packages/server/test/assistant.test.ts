import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { AssistantPatch, DEFAULT_ASSISTANT } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { TeamsService } from '../src/teams/teams.js'

test('서버 재시작과 팀 삭제가 독립적인 비서 연결을 바꾸지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  let db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const main = { hostId: 'local', worktreeId: 'private', sessionId: 'main' }
    const team = teams.createTeam({ name: '테스트', color: 'green' }).teams[0]!
    let home = ''
    await expect(
      teams.assistant.start(async (name) => {
        home = name
        throw new Error('offline')
      }),
    ).rejects.toThrow('offline')
    await teams.assistant.start(async (name) => {
      expect(name).toBe(home)
      return main
    })
    teams.deleteTeam(team.id)
    db.close()
    db = openStore(dir)
    const restored = new TeamsService(db)
    expect(restored.snapshot()).toEqual({
      teams: [],
      members: [DEFAULT_ASSISTANT],
      assistant: main,
      assistantBot: DEFAULT_ASSISTANT,
    })
    await expect(restored.assistant.start(async () => main)).rejects.toThrow('비서')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('비서 설정은 다음 대화부터 쓰고 재시작해도 남는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  let db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    expect(teams.assistant.first('안녕')).toMatchObject({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' })
    teams.patchAssistant({ name: '하루', instructions: '표로 답한다.', personality: { reporting: 'detailed' } })
    const text = teams.assistant.first('안녕').text
    expect(text).toMatch(/^당신은 Pitter의 개인 비서입니다\./)
    expect(text).toContain('"하루"')
    expect(text.indexOf('표로 답한다.')).toBeLessThan(text.indexOf('\n[Pitter 사용자 요청]\n안녕'))
    expect(text).toContain('Report in detail')
    // 에이전트를 바꾸면 앞 에이전트의 모델과 강도를 넘기지 않는다.
    teams.patchAssistant({ engine: 'claude' })
    db.close()
    db = openStore(dir)
    const again = new TeamsService(db).assistant
    expect(again.bot).toMatchObject({ name: '하루', engine: 'claude', personality: { tone: 'polite' } })
    expect(again.first('x')).toEqual({ agent: 'claude', text: expect.any(String) })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('새 대화로 시작하면 앞 대화를 기억하고, 준비 중에는 바꾸지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  const db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const at = (sessionId: string) => ({ hostId: 'local', worktreeId: 'private', sessionId })
    // 시작한 적이 없으면 바뀌는 것이 없다.
    expect(teams.renewAssistant().assistantPast).toBeUndefined()
    await teams.assistant.start(async () => {
      expect(() => teams.renewAssistant()).toThrow('준비')
      return at('one')
    })
    const snap = teams.renewAssistant()
    expect(snap.assistant).toBeUndefined()
    expect(snap.assistantPast).toEqual([at('one')])
    expect(teams.assistant.matches('local', 'one')).toBe(false)
    await teams.assistant.start(async () => at('two'))
    expect(new TeamsService(db).snapshot()).toMatchObject({ assistant: at('two'), assistantPast: [at('one')] })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('비서도 팀과 팀장으로 고르지만 지우거나 메인 대화를 바꿀 수 없다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  const db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const main = { hostId: 'local', worktreeId: 'private', sessionId: 'main' }
    await teams.assistant.start(async () => main)
    const snap = teams.createTeam({ name: 't', color: 'blue', memberIds: ['assistant'], leadId: 'assistant' })
    expect(snap.teams[0]).toMatchObject({ memberIds: ['assistant'], leadId: 'assistant' })
    // 맡은 일이 메인 대화로 이어지지 않게 묶음을 싣지 않고, 맡은 일의 세션으로 바꾸지도 않는다.
    expect(snap.members).toEqual([DEFAULT_ASSISTANT])
    expect(teams.bindSession('assistant', { ...main, sessionId: 'work' }).assistant).toEqual(main)
    expect(() => teams.deleteMember('assistant')).toThrow('지울 수 없습니다')
    expect(teams.patchMember('assistant', { name: '하루', teamIds: [] })).toMatchObject({
      teams: [{ memberIds: [], leadId: null }],
      assistantBot: { name: '하루' },
    })
    expect(AssistantPatch.safeParse({ teamIds: [] }).success).toBe(false)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
