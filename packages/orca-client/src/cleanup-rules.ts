import { orcaProjectPreferences } from './project-preferences.js'
import { CleanupReport, ProjectCleanup, CleanupDraft, CleanupRules, type CleanupPreview } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const settings = z.object({ settings: z.object({ workspaceCleanupPolicy: CleanupRules }) })
const preview = z.object({
  rows: z.array(
    z.object({
      repoId: z.string().optional(),
      repoName: z.string(),
      displayName: z.string(),
      evaluation: z.object({ action: z.enum(['keep', 'delete', 'archive']) }),
    }),
  ),
})
async function get(conn: OrcaConnection) {
  return (await callOrca(conn, 'settings.get', undefined, settings)).settings.workspaceCleanupPolicy
}
function equal(a: CleanupRules, b: CleanupRules) {
  return JSON.stringify(CleanupRules.parse(a)) === JSON.stringify(CleanupRules.parse(b))
}
async function currentPolicy(conn: OrcaConnection, id: string) {
  const current = (await orcaProjectPreferences.list(conn)).find((p) => p.id === id)
  if (!current || current.cleanup === undefined)
    throw new Error('이 기기에서 정리 규칙을 변경할 수 없는 프로젝트입니다.')
  return current.cleanup
}
function samePolicy(a: ProjectCleanup, b: ProjectCleanup) {
  return JSON.stringify(ProjectCleanup.parse(a)) === JSON.stringify(ProjectCleanup.parse(b))
}
export async function checkDraft(conn: OrcaConnection, input: CleanupDraft) {
  const { before, rules, project } = CleanupDraft.parse(input)
  if (!!rules.botWorkspaces !== !!before.botWorkspaces || rules.inactive.action !== before.inactive.action)
    throw new Error('기기가 지원하지 않는 정리 규칙입니다.')
  if (!equal(await get(conn), before)) throw new Error('기기의 정리 규칙이 달라졌습니다. 다시 불러오세요.')
  if (!project) return { rules }
  if (!samePolicy(await currentPolicy(conn, project.id), project.before))
    throw new Error('프로젝트의 정리 규칙이 달라졌습니다. 다시 불러오세요.')
  if (project.mode !== 'custom' && !equal(before, rules)) throw new Error('기본 규칙을 다시 확인하세요.')
  const policy: ProjectCleanup =
    project.mode === 'inherit' ? null : project.mode === 'off' ? { mode: 'off' } : { mode: 'custom', rules }
  return { repoOverride: { repoId: project.id, policy } }
}
export const orcaCleanupRules = {
  get,
  report: (conn: OrcaConnection) => callOrca(conn, 'workspaceCleanup.report', undefined, CleanupReport),
  async preview(conn: OrcaConnection, input: CleanupDraft): Promise<CleanupPreview> {
    const params = await checkDraft(conn, input)
    const { rows } = await callOrca(conn, 'workspaceCleanup.preview', params, preview, { timeoutMs: 60000 })
    if (params.repoOverride && rows.some((r) => r.repoId !== params.repoOverride?.repoId))
      throw new Error('프로젝트별 미리보기 범위를 확인하지 못했습니다.')
    return {
      kept: rows.filter((r) => r.evaluation.action === 'keep').length,
      remove: rows.flatMap((r) =>
        r.evaluation.action === 'delete' ? [{ project: r.repoName, workspace: r.displayName }] : [],
      ),
    }
  },
  async save(conn: OrcaConnection, input: CleanupDraft) {
    const params = await checkDraft(conn, input)
    if (params.repoOverride) {
      const { repoId, policy } = params.repoOverride
      await callOrca(
        conn,
        'repo.update',
        { repo: 'id:' + repoId, updates: { workspaceCleanupPolicy: policy } },
        z.object({ repo: z.unknown() }),
      )
      if (!samePolicy(await currentPolicy(conn, repoId), policy))
        throw new Error('프로젝트에 저장된 정리 규칙을 확인하지 못했습니다.')
      return input.rules
    }
    const { rules } = params
    // 예약 정책만 바꾼다. 즉시 삭제를 실행하는 applyRules와 runNow는 호출하지 않는다.
    await callOrca(conn, 'settings.update', { workspaceCleanupPolicy: rules }, z.object({ settings: z.unknown() }))
    const saved = await get(conn)
    if (!equal(saved, rules)) throw new Error('기기에서 정리 규칙을 확인하지 못했습니다.')
    return saved
  },
}
