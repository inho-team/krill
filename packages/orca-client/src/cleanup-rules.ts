import { CleanupDraft, CleanupRules, type CleanupPreview } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const settings = z.object({ settings: z.object({ workspaceCleanupPolicy: CleanupRules }) })
const preview = z.object({
  rows: z.array(
    z.object({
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
export async function checkDraft(conn: OrcaConnection, input: CleanupDraft) {
  const { before, rules } = CleanupDraft.parse(input)
  if (!!rules.botWorkspaces !== !!before.botWorkspaces || rules.inactive.action !== before.inactive.action)
    throw new Error('기기가 지원하지 않는 정리 규칙입니다.')
  if (!equal(await get(conn), before)) throw new Error('기기의 정리 규칙이 달라졌습니다. 다시 불러오세요.')
  return rules
}
export const orcaCleanupRules = {
  get,
  async preview(conn: OrcaConnection, input: CleanupDraft): Promise<CleanupPreview> {
    const rules = await checkDraft(conn, input)
    const { rows } = await callOrca(conn, 'workspaceCleanup.preview', { rules }, preview, { timeoutMs: 60000 })
    return {
      kept: rows.filter((r) => r.evaluation.action === 'keep').length,
      remove: rows.flatMap((r) =>
        r.evaluation.action === 'delete' ? [{ project: r.repoName, workspace: r.displayName }] : [],
      ),
    }
  },
  async save(conn: OrcaConnection, input: CleanupDraft) {
    const rules = await checkDraft(conn, input)
    // 예약 정책만 바꾼다. 즉시 삭제를 실행하는 applyRules와 runNow는 호출하지 않는다.
    await callOrca(conn, 'settings.update', { workspaceCleanupPolicy: rules }, z.object({ settings: z.unknown() }))
    const saved = await get(conn)
    if (!equal(saved, rules)) throw new Error('기기에서 정리 규칙을 확인하지 못했습니다.')
    return saved
  },
}
