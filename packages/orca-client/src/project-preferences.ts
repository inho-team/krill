import { orcaDeviceTools } from './device-tools.js'
import { ProjectCleanup, ProjectChange, ProjectValues, type ProjectPreferences } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const row = z.object({
  id: z.string(),
  hiddenAt: z.number().nullish(),
  kind: z.string().optional(),
  connectionId: z.string().nullish(),
  executionHostId: z.string().nullish(),
  workspaceCleanupPolicy: z.unknown().optional(),
  hookSettings: z.object({ setupAgentStartupPolicy: ProjectValues.shape.setupAgentStartupPolicy.optional() }).nullish(),
  ...ProjectValues.omit({ setupAgentStartupPolicy: true }).partial().shape,
})
export function projectRows(input: unknown[]): ProjectPreferences[] {
  const rows = input.map((r) => row.safeParse(r)).flatMap((r) => (r.success ? [r.data] : []))
  const ids = new Set<string>()
  const duplicates = new Set<string>()
  for (const r of rows) {
    if (ids.has(r.id)) duplicates.add(r.id)
    ids.add(r.id)
  }
  return rows.flatMap((r) => {
    if (r.hiddenAt != null || duplicates.has(r.id) || !r.displayName || !r.badgeColor) return []
    const policy = ProjectCleanup.safeParse(r.workspaceCleanupPolicy ?? null)
    const localGit = r.kind !== 'folder' && !r.connectionId && (!r.executionHostId || r.executionHostId === 'local')
    return [
      {
        ...(policy.success && localGit ? { cleanup: policy.data } : {}),
        id: r.id,
        git: r.kind !== 'folder',
        values: {
          browserProfileId: r.browserProfileId ?? null,
          displayName: r.displayName,
          badgeColor: r.badgeColor,
          setupAgentStartupPolicy: r.hookSettings?.setupAgentStartupPolicy ?? 'start-immediately',
          issueSourcePreference: r.issueSourcePreference ?? 'auto',
          forkSyncMode: r.forkSyncMode ?? 'ask',
          externalWorktreeVisibility: r.externalWorktreeVisibility ?? null,
          agentWorktreeVisibility: r.agentWorktreeVisibility ?? null,
        },
      },
    ]
  })
}
async function list(conn: OrcaConnection) {
  return projectRows((await callOrca(conn, 'repo.list', {}, z.object({ repos: z.array(z.unknown()) }))).repos)
}
export const orcaProjectPreferences = {
  list,
  async change(conn: OrcaConnection, input: ProjectChange) {
    const { id, updates } = ProjectChange.parse(input)
    const key = Object.keys(updates)[0] as keyof ProjectValues
    const current = (await list(conn)).find((r) => r.id === id)
    if (
      !current ||
      (!current.git && !['badgeColor', 'displayName', 'setupAgentStartupPolicy', 'browserProfileId'].includes(key))
    )
      throw new Error('이 프로젝트에서는 해당 설정을 바꿀 수 없습니다.')
    if (key === 'browserProfileId' && updates.browserProfileId !== null) {
      const profiles = await orcaDeviceTools.get(conn, 'profiles')
      if (
        profiles.page !== 'profiles' ||
        !profiles.items.some((p) => p.id === 'default') ||
        profiles.items.filter((p) => p.id === updates.browserProfileId).length !== 1 ||
        !profiles.items.some((p) => p.id === updates.browserProfileId && !p.managed)
      )
        throw new Error('이 기기에서 선택할 수 없는 브라우저 프로필입니다.')
    }
    const result = await callOrca(conn, 'repo.update', { repo: 'id:' + id, updates }, z.object({ repo: z.unknown() }))
    const saved = projectRows([result.repo])[0]
    if (!saved || saved.id !== id || saved.values[key] !== updates[key])
      throw new Error('기기에서 변경 결과를 확인하지 못했습니다. 프로젝트 설정을 다시 불러오세요.')
    return saved
  },
}
