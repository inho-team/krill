import * as z from 'zod'
import { gitName } from './cli-task.js'
import type { ApiError } from './errors.js'

export const PinWorktree = z.strictObject({ worktree: z.string().min(1).max(4096), pinned: z.boolean() })
export const SetupQuery = z.strictObject({ id: z.string().min(1).max(4096), baseBranch: gitName })
export type SetupQuery = z.infer<typeof SetupQuery>
export type SetupPreview = { command: string; revision: string; approvedSetupHash: string }
export const SetupChoice = z.union([
  z.literal('skip'),
  z.strictObject({
    decision: z.literal('run'),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    approvedSetupHash: z.union([z.literal('local-only'), z.string().regex(/^[a-f0-9]{64}$/)]),
  }),
])
export type SetupChoice = z.infer<typeof SetupChoice>
/** 새 워크트리가 갈라질 기준. defaultRef가 null이면 사용자가 골라야 한다. */
export type BaseRefs = {
  setupPolicy?: 'ask' | 'skip-by-default' | 'run-by-default'
  projectRef?: string
  defaultRef: string | null
  refs: string[]
}

export const CreateWorktree = z
  .object({
    setup: SetupChoice.optional(),
    requestId: z.uuid(),
    repoId: z.string().min(1),
    name: gitName,
    baseBranch: gitName,
    /** 같은 요청이 이미 만들었는지만 확인하고 새로 만들지 않는다. */
    replay: z.boolean().optional(),
  })
  .strict()
export type CreateWorktree = z.infer<typeof CreateWorktree>

export type CreatedWorktree = {
  worktreeId: string
  branch: string
  /** 저장소의 준비 스크립트를 건너뛰었다. */
  setupSkipped: boolean
  /** 고른 기준이 아닌 곳에서 갈라졌다. */
  baseChanged: boolean
}

/** 만들기에 쓸 수 있는 이름인지. */
export const isWorktreeName = (name: string): boolean => gitName.safeParse(name).success

/** 지우기 전에 서버가 읽은 상태. 화면은 이것을 보여 주고 확인받는다. */
export type RemovalCheck = {
  name: string
  /** null이면 HEAD가 분리돼 있어 커밋이 어느 브랜치에도 없을 수 있다. */
  branch: string | null
  /** 커밋하지 않은 파일. */
  changes: number
  /** 푸시하지 않은 커밋. 업스트림이 없으면 null이다. */
  unpushed: number | null
  /** git이 무시하는 파일 가운데 이 폴더에만 있는 것(.env 등). 확인하지 못했으면 null이다. */
  localOnly: { count: number; samples: string[]; complete: boolean } | null
  /** changes가 전부인지. */
  complete: boolean
  sessions: number
  terminals: number
  /** 이 폴더에서 떠 있는 서버(열린 포트)의 수. 지울 때 함께 끝낸다. 읽지 못했으면 없다. */
  servers?: number
  /** 본 상태를 묶은 값. 지울 때 서버가 다시 읽어 비교한다. */
  token: string
}

/**
 * 돌이킬 수 없이 잃을 것이 있거나 확인하지 못한 것이 있으면 참. 화면과 서버가 함께 쓴다.
 * 커밋은 브랜치를 남기면 잃지 않으므로 브랜치도 지우거나 HEAD가 분리됐을 때만 센다.
 * merged면 브랜치를 지워도 커밋을 세지 않는다. 병합된 것을 확인하지 못한 브랜치는 orca가 남긴다.
 */
export function needsForce(c: Omit<RemovalCheck, 'token'>, deleteBranch: boolean, merged = false): boolean {
  const commits = ((deleteBranch && !merged) || c.branch === null) && c.unpushed !== 0
  return c.changes > 0 || !c.complete || !c.localOnly || c.localOnly.count > 0 || !c.localOnly.complete || commits
}

export const RemoveWorktree = z
  .object({
    worktree: z.string().min(1),
    token: z.string().min(1),
    deleteBranch: z.boolean(),
    force: z.boolean(),
    /** 병합된 작업의 마무리. 커밋하지 않은 변경이 있으면 force여도 지우지 않는다. */
    merged: z.boolean().optional(),
  })
  .strict()
export type RemoveWorktree = z.infer<typeof RemoveWorktree>

export type RemovedWorktree = {
  /** removing: 기기가 받았지만 아직 지우는 중이다. */
  state: 'removed' | 'removing'
  branch: 'deleted' | 'kept' | 'unknown'
  /** 저장소의 정리 스크립트를 실행하지 않았다. */
  scriptSkipped: boolean
  warning?: string
  /** 끝내지 못한 서버의 포트. */
  portsLeft?: number[]
}

/** 병합이 끝나 정리할 수 있는 워크트리. */
export type TidyCandidate = {
  worktreeId: string
  repo: string
  name: string
  branch: string
  pr?: number
  /** orca가 마지막으로 잰 크기. */
  bytes?: number
}
/** 확인한 뒤 상태가 바뀌어 지우지 않았다(409). */
export type RemovalChanged = ApiError & { check: RemovalCheck }
