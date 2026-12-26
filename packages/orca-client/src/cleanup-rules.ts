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
    throw new Error('The cleanup rules of this project cannot be changed on this device.')
  return current.cleanup
}
function samePolicy(a: ProjectCleanup, b: ProjectCleanup) {
  return JSON.stringify(ProjectCleanup.parse(a)) === JSON.stringify(ProjectCleanup.parse(b))
}
export async function checkDraft(conn: OrcaConnection, input: CleanupDraft) {
  const { before, rules, project } = CleanupDraft.parse(input)
  if (!!rules.botWorkspaces !== !!before.botWorkspaces || rules.inactive.action !== before.inactive.action)
    throw new Error('The device does not support these cleanup rules.')
  if (!equal(await get(conn), before)) throw new Error('The cleanup rules on the device have changed. Reload them.')
  if (!project) return { rules }
  if (!samePolicy(await currentPolicy(conn, project.id), project.before))
    throw new Error('The cleanup rules of the project have changed. Reload them.')
  if (project.mode !== 'custom' && !equal(before, rules)) throw new Error('Check the default rules again.')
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
      throw new Error('Could not confirm the per-project preview range.')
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
        throw new Error('Could not confirm the cleanup rules saved for the project.')
      return input.rules
    }
    const { rules } = params
    // Changes only the scheduled policy. Does not call applyRules or runNow, which delete right away.
    await callOrca(conn, 'settings.update', { workspaceCleanupPolicy: rules }, z.object({ settings: z.unknown() }))
    const saved = await get(conn)
    if (!equal(saved, rules)) throw new Error('Could not confirm the cleanup rules on the device.')
    return saved
  },
}
