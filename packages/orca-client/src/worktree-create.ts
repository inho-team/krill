import type { SetupChoice } from '@pitter/protocol'
import * as z from 'zod'
import { transportError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

export type NewWorktree = {
  id: string
  branch: string
  path: string
  /** 준비 스크립트를 건너뛰었다. 실행했다는 사실은 orca가 알려 주지 않는다. */
  setupSkipped: boolean
  /** 요청한 기준 대신 다른 기준에서 갈라졌다. */
  baseChanged: boolean
}

/** 큰 저장소의 내려받기를 기다릴 만큼 길게 잡는다. */
const CREATE_MS = 200_000

const Shape = z.object({
  worktree: z.object({ id: z.string().min(1), branch: z.string(), path: z.string() }),
  warning: z.string().optional(),
  setupTrustMismatch: z.unknown().optional(),
  baseFallback: z.unknown().optional(),
})

/**
 * 새 워크트리와 브랜치를 만든다. orca는 만든 기록을 20분 동안 들고 있다.
 * replay면 그 기록만 확인하고 새로 만들지 않는다(없으면 retry_not_replayable).
 */
export async function createWorktree(
  conn: OrcaConnection,
  a: { setup?: SetupChoice; repoId: string; name: string; baseBranch: string; requestId: string; replay: boolean },
): Promise<NewWorktree> {
  const method = 'worktree.create'
  const params = {
    repo: `id:${a.repoId}`,
    name: a.name,
    baseBranch: a.baseBranch,
    ...(a.setup === 'skip'
      ? { setupDecision: 'skip' }
      : a.setup
        ? { setupDecision: 'run', approvedSetupHash: a.setup.approvedSetupHash }
        : {}),
    clientMutationId: a.requestId,
    ...(a.replay ? { clientMutationReplayOnly: true } : {}),
  }
  const response = await callOrcaRaw(conn, method, params, { timeoutMs: CREATE_MS }).catch((e: unknown) => {
    throw transportError(method, e)
  })
  const r = expectShape(method, resultOf(method, response), Shape)
  return {
    id: r.worktree.id,
    branch: r.worktree.branch.replace(/^refs\/heads\//, ''),
    path: r.worktree.path,
    // 승인한 내용과 다르면 setupTrustMismatch로, 설정 때문에 건너뛰면 경고 글로만 온다.
    setupSkipped: Boolean(r.setupTrustMismatch) || /setup (hook )?skipped|setup did not run/i.test(r.warning ?? ''),
    baseChanged: Boolean(r.baseFallback),
  }
}
