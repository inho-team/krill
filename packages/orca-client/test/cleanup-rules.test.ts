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
test('규칙이 변경되었거나 지원하지 않는 필드가 있으면 덮어쓰지 않는다', async () => {
  expect(CleanupRules.safeParse({ ...before, unchanged: { enabled: true, afterDays: 0 } }).success).toBe(false)
  rpc.mockResolvedValueOnce({ settings: { workspaceCleanupPolicy: rules } })
  await expect(orcaCleanupRules.save(conn, { before, rules })).rejects.toThrow()
  await expect(
    orcaCleanupRules.save(conn, { before, rules: { ...rules, botWorkspaces: { enabled: true } } }),
  ).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
})
test('미리보기와 저장은 즉시 정리를 실행하지 않는다', async () => {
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
