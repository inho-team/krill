import * as z from 'zod'
import { OrcaRpcError, transportError } from './errors.js'
import { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
import { callOrca, callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

export type WorktreeRemoval = {
  /** removing: 기기가 받았지만 아직 지우는 중이다. */
  state: 'removed' | 'removing'
  branch: 'deleted' | 'kept' | 'unknown'
  /** 저장소의 정리 스크립트가 있지만 실행하지 않았다. orca 앱은 실행 전에 믿을지 묻는데 Pitter에는 그 확인이 없다. */
  scriptSkipped: boolean
  warning?: string
}

/** 큰 폴더를 지우고, 기기가 앞서 받은 지우기를 마칠 때까지 기다린다(orca 앱과 같다). */
const REMOVE_MS = 180_000

const Shape = z.object({
  removed: z.boolean().optional(),
  removing: z.literal(true).optional(),
  branchDeleteOutcome: z.enum(['deleted', 'skipped', 'preserved', 'checked-out', 'not-found', 'detached']).optional(),
  archiveHookSkipped: z.unknown().optional(),
  warning: z.string().optional(),
})
const Refused = z.object({ refused: z.unknown(), message: z.string() })

/**
 * 워크트리를 지운다. force가 없으면 커밋하지 않은 변경이 있을 때 orca가 거절한다.
 * 터미널을 멈추지 못했다는 거절을 넘기는 allowUnverifiedPtyStop은 보내지 않는다.
 */
export async function removeWorktree(
  conn: OrcaConnection,
  a: { worktreeId: string; deleteBranch: boolean; force: boolean },
): Promise<WorktreeRemoval> {
  const method = 'worktree.rm'
  const params = {
    worktree: `id:${a.worktreeId}`,
    force: a.force,
    deleteBranch: a.deleteBranch,
    waitForBackgroundRemoval: true,
  }
  const response = await callOrcaRaw(conn, method, params, { timeoutMs: REMOVE_MS }).catch((e: unknown) => {
    throw transportError(method, e)
  })
  const result = resultOf(method, response)
  const refused = Refused.safeParse(result)
  if (refused.success) throw new OrcaRpcError(method, 'refused', refused.data.message, refused.data.refused)
  const r = expectShape(method, result, Shape)
  if (!r.removed && !r.removing)
    throw new UnexpectedOrcaResponse(method, result, [
      { code: 'custom', path: ['removed'], message: '지웠는지 알 수 없다', input: r.removed },
    ])
  const outcome = r.branchDeleteOutcome
  return {
    state: r.removing ? 'removing' : 'removed',
    branch: outcome === undefined ? 'unknown' : outcome === 'deleted' || outcome === 'not-found' ? 'deleted' : 'kept',
    scriptSkipped: r.archiveHookSkipped !== undefined,
    ...(r.warning ? { warning: r.warning } : {}),
  }
}

export type AtRiskFiles = { count: number; samples: string[]; paths: string[]; complete: boolean }

const AtRiskShape = z.object({
  count: z.number(),
  samplePaths: z.array(z.string()),
  paths: z.array(z.string()).optional(),
  complete: z.boolean(),
})

/** git이 무시하는 파일 가운데 이 폴더에만 있어 함께 사라질 것(.env 등). */
export async function atRiskFiles(conn: OrcaConnection, worktreeId: string): Promise<AtRiskFiles> {
  const r = await callOrca(conn, 'git.atRiskLocalFiles', { worktree: `id:${worktreeId}` }, AtRiskShape, {
    timeoutMs: 30_000,
  })
  return {
    count: r.count,
    samples: r.samplePaths,
    paths: r.paths ?? r.samplePaths,
    // 목록이 빠졌으면 다시 확인할 때 바뀐 것을 알 수 없다.
    complete: r.complete && (r.paths?.length ?? 0) === r.count,
  }
}
