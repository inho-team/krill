import { createHash } from 'node:crypto'
import { test, expect, vi, beforeEach } from 'vitest'
import { orcaProjectPreferences as api } from '../src/project-preferences.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
import { parseRepos } from '../src/listing.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const conn = {} as OrcaConnection
const rpc = vi.mocked(callOrca)
const settings = {
  mode: 'override',
  setupRunPolicy: 'ask',
  setupAgentStartupPolicy: 'wait-for-setup',
  scripts: { setup: 'private', archive: 'archive', future: 'keep' },
  other: 5,
}
const row = { id: 'one', displayName: 'one', path: '/tmp/project', badgeColor: '#123456', hookSettings: settings }
beforeEach(() => {
  rpc.mockReset()
})
async function open() {
  rpc.mockResolvedValueOnce({ repos: [row] }).mockResolvedValueOnce({ hasHooksFile: true })
  return api.hooks(conn, row.id)
}
test("the list has only the run policy, and the editor reads only the chosen project's local scripts", async () => {
  const listed = parseRepos({ repos: [row] })
  expect(listed[0]?.setupPolicy).toBe('ask')
  expect(JSON.stringify(listed)).not.toContain('private')
  const state = await open()
  expect(state).toMatchObject({
    fields: { setup: 'private', archive: 'archive', commandSourcePolicy: 'auto' },
    sharedFile: true,
  })
  expect(JSON.stringify(state)).not.toContain('future')
  const fields = { ...state.fields, setup: 'echo new', commandSourcePolicy: 'run-both' as const }
  const next = { ...settings, commandSourcePolicy: 'run-both', scripts: { ...settings.scripts, setup: 'echo new' } }
  rpc.mockResolvedValueOnce({ repos: [row] }).mockResolvedValueOnce({ repo: { ...row, hookSettings: next } })
  const saved = await api.changeHooks(conn, { id: 'one', revision: state.revision, confirmed: true, fields })
  expect(saved.fields).toEqual(fields)
  expect(saved.revision).not.toBe(state.revision)
  expect(rpc.mock.calls.at(-1)?.slice(1, 3)).toEqual([
    'repo.update',
    { repo: 'id:one', updates: { hookSettings: next } },
  ])
})
test("does not overwrite duplicates, hidden ones, remote devices, corrupted ones or another editor's changes", async () => {
  const state = await open()
  for (const repos of [
    [row, row],
    [{ ...row, hiddenAt: 1 }],
    [{ ...row, executionHostId: 'remote' }],
    [{ ...row, connectionId: 'ssh' }],
    [{ ...row, hookSettings: { scripts: 42 } }],
    [{ ...row, hookSettings: { ...settings, other: 6 } }],
  ]) {
    rpc.mockResolvedValueOnce({ repos })
    await expect(
      api.changeHooks(conn, { id: row.id, fields: state.fields, confirmed: true, revision: state.revision }),
    ).rejects.toThrow()
  }
  expect(rpc.mock.calls.some((c) => c[1] === 'repo.update')).toBe(false)
})
test('checks the base branch and shared commands, and refuses unrelated commands or invalid approval values', async () => {
  const command = 'echo shared'
  const hash = createHash('sha256').update(command).digest('hex')
  const preview = async (scriptContent: string, contentHash: string) => {
    rpc
      .mockResolvedValueOnce({ repos: [row] })
      .mockResolvedValueOnce({ setupConfig: { command, source: 'yaml' }, setupTrust: { scriptContent, contentHash } })
    return api.setupPreview(conn, { id: row.id, baseBranch: 'main' })
  }
  expect(await preview(command, hash)).toMatchObject({ command, approvedSetupHash: hash })
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:one', createSource: { kind: 'base', baseBranch: 'main' } })
  await expect(preview(command, 'a'.repeat(64))).rejects.toThrow()
  await expect(preview('other', hash)).rejects.toThrow()
})
