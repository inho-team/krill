import { test, expect, vi } from 'vitest'
import { CleanupRules } from '@pitter/protocol'
import { orcaCleanupRules } from '../src/cleanup-rules.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const before: CleanupRules = {
  merged: { enabled: false },
  automationRuns: { enabled: false },
  orchestrationWorkers: { enabled: false },
  inactive: { enabled: false, action: 'delete', afterDays: 30 },
  unchanged: { enabled: false, afterDays: 1 },
  keepWhen: 'any-local-files',
}
const rules = { ...before, merged: { enabled: true } }
const conn = {} as OrcaConnection
const rpc = vi.mocked(callOrca)
const current = { settings: { workspaceCleanupPolicy: before } }
test('does not overwrite if the rules changed or have unsupported fields', async () => {
  expect(CleanupRules.safeParse({ ...before, unchanged: { enabled: true, afterDays: 0 } }).success).toBe(false)
  rpc.mockResolvedValueOnce({ settings: { workspaceCleanupPolicy: rules } })
  await expect(orcaCleanupRules.save(conn, { before, rules })).rejects.toThrow()
  await expect(
    orcaCleanupRules.save(conn, { before, rules: { ...rules, botWorkspaces: { enabled: true } } }),
  ).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
})
test('previewing and saving do not run the cleanup right away', async () => {
  rpc.mockClear()
  rpc.mockResolvedValueOnce(current).mockResolvedValueOnce({
    rows: [{ repoName: 'demo', displayName: 'branch', path: 'private', evaluation: { action: 'delete' } }],
  })
  expect(await orcaCleanupRules.preview(conn, { before, rules })).toEqual({
    kept: 0,
    remove: [{ project: 'demo', workspace: 'branch' }],
  })
  rpc
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ settings: {} })
    .mockResolvedValueOnce({ settings: { workspaceCleanupPolicy: rules } })
  expect(await orcaCleanupRules.save(conn, { before, rules })).toEqual(rules)
  expect(rpc.mock.calls.map((c) => c[1])).toEqual([
    'settings.get',
    'workspaceCleanup.preview',
    'settings.get',
    'settings.update',
    'settings.get',
  ])
})

const repo = { id: 'p1', displayName: 'P', badgeColor: '#ffffff' }
const project = { id: 'p1', before: null, mode: 'custom' as const }
test('a project preview allows only that repository, and the rules are read again after saving', async () => {
  rpc.mockClear()
  const data = { before, rules, project }
  const policy = { mode: 'custom', rules }
  rpc
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({
      rows: [{ repoId: 'p2', repoName: 'Other', displayName: 'x', evaluation: { action: 'delete' } }],
    })
  await expect(orcaCleanupRules.preview(conn, data)).rejects.toThrow('preview range')
  expect(rpc.mock.calls[2]?.[2]).toEqual({ repoOverride: { repoId: repo.id, policy } })
  rpc
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({ repo })
    .mockResolvedValueOnce({ repos: [{ ...repo, workspaceCleanupPolicy: policy }] })
  expect(await orcaCleanupRules.save(conn, data)).toEqual(rules)
  expect(rpc.mock.calls[5]?.slice(1, 3)).toEqual([
    'repo.update',
    { repo: 'id:p1', updates: { workspaceCleanupPolicy: policy } },
  ])
  expect(rpc.mock.calls.map((c) => c[1])).toEqual([
    'settings.get',
    'repo.list',
    'workspaceCleanup.preview',
    'settings.get',
    'repo.list',
    'repo.update',
    'repo.list',
  ])
})
test('restoring the device default sends null, and rules changed elsewhere or projects outside the target are not overwritten', async () => {
  rpc.mockClear()
  const off = { ...repo, workspaceCleanupPolicy: { mode: 'off' } }
  for (const row of [
    off,
    { ...repo, kind: 'folder' },
    { ...repo, executionHostId: 'ssh:other' },
    { ...repo, workspaceCleanupPolicy: { mode: 'future' } },
  ]) {
    rpc.mockResolvedValueOnce(current).mockResolvedValueOnce({ repos: [row] })
    await expect(orcaCleanupRules.save(conn, { before, rules, project })).rejects.toThrow()
  }
  expect(rpc.mock.calls.some((c) => c[1] === 'repo.update')).toBe(false)
  rpc
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ repos: [off] })
    .mockResolvedValueOnce({ repo })
    .mockResolvedValueOnce({ repos: [repo] })
  await orcaCleanupRules.save(conn, {
    before,
    rules: before,
    project: { id: 'p1', before: { mode: 'off' }, mode: 'inherit' },
  })
  expect(rpc.mock.calls.at(-2)?.[2]).toEqual({ repo: 'id:p1', updates: { workspaceCleanupPolicy: null } })
})
test("the profile to link to a project must be in the device's latest list and not be managed", async () => {
  const { orcaProjectPreferences } = await import('../src/project-preferences.js')
  const input = { id: repo.id, updates: { browserProfileId: 'isolated' } }
  const standard = { id: 'default', label: 'Default', scope: 'default' }
  const profile = { id: 'isolated', label: 'Work', scope: 'isolated' }
  for (const profiles of [[standard], [profile], [standard, { ...profile, owner: {} }], [standard, profile, profile]]) {
    rpc.mockResolvedValueOnce({ repos: [repo] }).mockResolvedValueOnce({ profiles })
    await expect(orcaProjectPreferences.change(conn, input)).rejects.toThrow('profile')
  }
  rpc
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({ profiles: [standard, profile] })
    .mockResolvedValueOnce({ repo: { ...repo, browserProfileId: 'isolated' } })
  const saved = await orcaProjectPreferences.change(conn, input)
  expect(saved.values.browserProfileId).toBe('isolated')
})
test("when changing a project's PR settings, keeps other commands and models without sending them to the screen", async () => {
  const { orcaProjectPreferences } = await import('../src/project-preferences.js')
  const sourceControlAi = {
    enabled: false,
    customAgentCommand: 'private command',
    modelOverridesByOperation: { commit: { selectedModelByAgent: { claude: 'private model' } } },
    prCreationDefaults: { draft: false, useTemplate: true },
  }
  const next = { ...sourceControlAi, prCreationDefaults: { ...sourceControlAi.prCreationDefaults, draft: true } }
  rpc
    .mockResolvedValueOnce({ repos: [{ ...repo, sourceControlAi }] })
    .mockResolvedValueOnce({ repo: { ...repo, sourceControlAi: next } })
  const updated = await orcaProjectPreferences.change(conn, { id: repo.id, updates: { draft: true } })
  expect(updated.values).toMatchObject({
    sourceControlAiEnabled: false,
    draft: true,
    useTemplate: true,
    openAfterCreate: null,
  })
  expect(JSON.stringify(updated)).not.toContain('private')
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:p1', updates: { sourceControlAi: next } })
  rpc
    .mockResolvedValueOnce({ repos: [{ ...repo, sourceControlAi: { prCreationDefaults: { draft: true } } }] })
    .mockResolvedValueOnce({ repo })
  await orcaProjectPreferences.change(conn, { id: repo.id, updates: { draft: null } })
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:p1', updates: { sourceControlAi: null } })
})

test('saves a formatter only for projects local to the device, and compares the command and patterns in the response too', async () => {
  const { orcaProjectPreferences } = await import('../src/project-preferences.js')
  const editorFormatter = { command: 'taplo format -', include: ['**/*.toml'] }
  const input = { id: repo.id, updates: { editorFormatter } }
  rpc.mockClear()
  rpc.mockResolvedValueOnce({ repos: [{ ...repo, executionHostId: 'ssh:other' }] })
  await expect(orcaProjectPreferences.change(conn, input)).rejects.toThrow()
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['repo.list'])
  rpc
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({ repo: { ...repo, editorFormatter: { ...editorFormatter, include: [] } } })
  await expect(orcaProjectPreferences.change(conn, input)).rejects.toThrow('confirm the change')
  rpc
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({ repo: { ...repo, editorFormatter: structuredClone(editorFormatter) } })
  expect((await orcaProjectPreferences.change(conn, input)).values.editorFormatter).toEqual(editorFormatter)
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:p1', updates: { editorFormatter } })
})
