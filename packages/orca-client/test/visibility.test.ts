import { test, expect, vi } from 'vitest'
import type { OrcaConnection } from '../src/rpc.js'
import { orcaProjectPreferences as api } from '../src/project-preferences.js'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({
  callOrca: async (_: unknown, m: string, p: unknown, s: { parse(v: unknown): unknown }, o: unknown) =>
    s.parse(await rpc(m, p, o)),
}))
const conn = {} as OrcaConnection
const sources = [{ id: 'dev', rootPath: '/work/trees' }]
function setup() {
  let device: unknown = { external: 'show', customSources: sources, sourcePreferences: { custom: { dev: 'show' } } }
  let repo = { id: 'a', agentWorktreeVisibility: 'hide', secret: 'private' }
  rpc.mockReset().mockImplementation((m, p) => {
    if (m === 'repo.list') return { repos: [repo] }
    if (m === 'repo.update') {
      repo = { ...repo, ...p.updates }
      return { repo }
    }
    if (m === 'settings.update') device = p.worktreeVisibilityDefaults
    return { settings: { worktreeVisibilityDefaults: device, token: 'private' } }
  })
}
test('기기 기본값과 프로젝트 예외를 분리하고 기기 응답에서 필요한 값만 반환한다', async () => {
  setup()
  const device = await api.visibility(conn)
  const state = await api.visibility(conn, 'a')
  expect(state.defaults).toEqual(device.fields)
  expect(JSON.stringify(state)).not.toContain('private')
  expect(state.agent).toBe('hide')
  const fields = { sources: [], builtIn: { gsd: 'show' }, custom: { dev: 'hide' } } as const
  const edit = { revision: state.revision, id: 'a', fields: { ...fields, sources: [] } }
  expect((await api.changeVisibility(conn, edit)).fields).toEqual(edit.fields)
  expect(await api.visibility(conn)).toEqual(device)
  expect(rpc.mock.calls.every((c) => c[2].capabilities.includes('worktree.visibility-source-defaults.v1'))).toBe(true)
  await expect(api.changeVisibility(conn, edit)).rejects.toThrow()
  expect(rpc.mock.calls.filter((c) => c[0] === 'repo.update')).toHaveLength(1)
})
test('기기 규칙 저장 시 외부 워크트리 기본값을 보존하고 중복 폴더와 알 수 없는 ID를 거부한다', async () => {
  setup()
  const { revision, fields } = await api.visibility(conn)
  await expect(
    api.changeVisibility(conn, {
      revision,
      fields: { ...fields, sources: [...sources, { id: 'other', rootPath: '/work/trees/' }] },
    }),
  ).rejects.toThrow()
  await expect(
    api.changeVisibility(conn, { revision, fields: { ...fields, custom: { unknown: 'show' } } }),
  ).rejects.toThrow()
  expect(rpc.mock.calls.some((c) => c[0] === 'settings.update')).toBe(false)
  const saved = await api.changeVisibility(conn, { revision, fields: { ...fields, builtIn: { claude: 'show' } } })
  expect(saved.fields.custom).toEqual({ dev: 'show' })
  expect(rpc.mock.calls.find((c) => c[0] === 'settings.update')?.[1].worktreeVisibilityDefaults.external).toBe('show')
})
test('기기가 저장한 값을 읽어 변경이 반영되지 않으면 실패한다', async () => {
  setup()
  const { revision, fields } = await api.visibility(conn, 'a')
  const original = rpc.getMockImplementation()!
  rpc.mockImplementation((m, p) => (m === 'repo.update' ? { repo: {} } : original(m, p)))
  await expect(
    api.changeVisibility(conn, { id: 'a', revision, fields: { ...fields, custom: { dev: 'hide' } } }),
  ).rejects.toThrow('저장 결과')
})
