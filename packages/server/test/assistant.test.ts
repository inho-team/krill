import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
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
    expect(restored.snapshot()).toEqual({ teams: [], members: [], assistant: main })
    await expect(restored.assistant.start(async () => main)).rejects.toThrow('비서')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
