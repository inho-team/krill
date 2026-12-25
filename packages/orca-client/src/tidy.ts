import type { TidyCandidate } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

/**
 * 병합된 것만 묻는 가정 규칙. preview는 이 규칙을 저장하지도, 지우지도 않는다.
 * orca의 자동 정리 설정과 따로 쓴다. 프로젝트별 규칙이 있는 저장소는 orca가 그 규칙으로 답한다.
 */
const MERGED_ONLY = {
  botWorkspaces: { enabled: false },
  merged: { enabled: true },
  unchanged: { enabled: false, afterDays: 1 },
  inactive: { enabled: false, afterDays: 30, action: 'delete' },
  automationRuns: { enabled: false },
  orchestrationWorkers: { enabled: false },
  // 이 폴더에만 있는 파일은 Pitter가 지우기 전에 따로 보여 준다.
  keepWhen: 'uncommitted',
} as const

const Shape = z.object({
  rows: z.array(
    z
      .object({
        worktreeId: z.string(),
        repoName: z.string(),
        displayName: z.string(),
        branch: z.string(),
        prNumber: z.number().optional(),
        sizeBytes: z.number().optional(),
        evaluation: z.object({ action: z.enum(['keep', 'delete', 'archive']), reason: z.string().optional() }),
      })
      .passthrough(),
  ),
})

/** 병합이 끝났고 orca가 지워도 된다고 본 워크트리. 실행 중인 에이전트·터미널, 커밋 안 한 변경이 있으면 빠진다. */
export async function mergedWorktrees(conn: OrcaConnection): Promise<TidyCandidate[]> {
  const { rows } = await callOrca(conn, 'workspaceCleanup.preview', { rules: MERGED_ONLY }, Shape, {
    timeoutMs: 120_000,
  })
  return rows
    .filter((r) => r.evaluation.action === 'delete' && r.evaluation.reason === 'merged')
    .map((r) => ({
      worktreeId: r.worktreeId,
      repo: r.repoName,
      name: r.displayName,
      branch: r.branch.replace(/^refs\/heads\//, ''),
      ...(r.prNumber === undefined ? {} : { pr: r.prNumber }),
      ...(r.sizeBytes === undefined ? {} : { bytes: r.sizeBytes }),
    }))
}
