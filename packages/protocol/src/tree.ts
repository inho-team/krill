import * as z from 'zod'

export const TreeTerminal = z.object({
  id: z.string(),
  title: z.string(),
  /** 셸이 끝나 마지막 화면만 남았다(krill 데몬 터미널). */
  ended: z.literal(true).optional(),
})
export const TreeWorktree = z.object({
  id: z.string(),
  branch: z.string(),
  isMain: z.boolean(),
  displayName: z.string(),
  terminals: z.array(TreeTerminal),
})
export const TreeRepo = z.object({
  id: z.string(),
  name: z.string(),
  /** 저장소가 아니라, 지금 목록에서 워크트리를 찾지 못한 krill 데몬 터미널 묶음이다. */
  kind: z.literal('krill').optional(),
  worktrees: z.array(TreeWorktree),
})
export type TreeTerminal = z.infer<typeof TreeTerminal>
export type TreeWorktree = z.infer<typeof TreeWorktree>
export type TreeRepo = z.infer<typeof TreeRepo>
