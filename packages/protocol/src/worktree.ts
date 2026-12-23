import * as z from 'zod'
import { gitName } from './cli-task.js'

/** 새 워크트리가 갈라질 기준. defaultRef가 null이면 사용자가 골라야 한다. */
export type BaseRefs = { defaultRef: string | null; refs: string[] }

export const CreateWorktree = z
  .object({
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
