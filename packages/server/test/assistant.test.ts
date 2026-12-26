import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { AssistantPatch, DEFAULT_ASSISTANT } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { TeamsService } from '../src/teams/teams.js'

test('a server restart and deleting a team do not change the independent assistant connection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  let db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const main = { hostId: 'local', worktreeId: 'private', sessionId: 'main' }
    const team = teams.createTeam({ name: 'Test', color: 'green' }).teams[0]!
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
    await expect(restored.assistant.start(async () => main)).rejects.toThrow('assistant')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('assistant settings apply from the next conversation and survive a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  let db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    expect(teams.assistant.first('hello')).toMatchObject({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' })
    teams.patchAssistant({ name: 'Haru', instructions: 'Answer in tables.', personality: { reporting: 'detailed' } })
    const text = teams.assistant.first('hello').text
    expect(text).toMatch(/^당신은 Pitter의 개인 비서입니다\./)
    expect(text).toContain('"Haru"')
    expect(text.indexOf('Answer in tables.')).toBeLessThan(text.indexOf('\n[Pitter 사용자 요청]\nhello'))
    expect(text).toContain('Report in detail')
    // Changing the agent does not carry over the previous agent's model and effort.
    teams.patchAssistant({ engine: 'claude' })
    db.close()
    db = openStore(dir)
    const again = new TeamsService(db).assistant
    expect(again.bot).toMatchObject({ name: 'Haru', engine: 'claude', personality: { tone: 'polite' } })
    expect(again.first('x')).toEqual({ agent: 'claude', text: expect.any(String) })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('starting a new conversation remembers the previous one, and it cannot change while preparing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  const db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const at = (sessionId: string) => ({ hostId: 'local', worktreeId: 'private', sessionId })
    // If it never started, nothing changes.
    expect(teams.renewAssistant().assistantPast).toBeUndefined()
    await teams.assistant.start(async () => {
      expect(() => teams.renewAssistant()).toThrow('prepar')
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

test('the assistant can be chosen as a member and team lead, but cannot be deleted or have its main conversation changed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-main-'))
  const db = openStore(dir)
  try {
    const teams = new TeamsService(db)
    const main = { hostId: 'local', worktreeId: 'private', sessionId: 'main' }
    await teams.assistant.start(async () => main)
    const snap = teams.createTeam({ name: 't', color: 'blue', memberIds: ['assistant'], leadId: 'assistant' })
    expect(snap.teams[0]).toMatchObject({ memberIds: ['assistant'], leadId: 'assistant' })
    // So that handed-out work does not flow into the main conversation, no bundle is included and it is not switched to the session of that work.
    expect(snap.members).toEqual([DEFAULT_ASSISTANT])
    expect(teams.bindSession('assistant', { ...main, sessionId: 'work' }).assistant).toEqual(main)
    expect(() => teams.deleteMember('assistant')).toThrow('cannot be deleted')
    expect(teams.patchMember('assistant', { name: 'Haru', teamIds: [] })).toMatchObject({
      teams: [{ memberIds: [], leadId: null }],
      assistantBot: { name: 'Haru' },
    })
    expect(AssistantPatch.safeParse({ teamIds: [] }).success).toBe(false)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
