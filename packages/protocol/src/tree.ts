import * as z from 'zod'

export const TreeTerminal = z.object({ id: z.string(), title: z.string() })
export const TreeWorktree = z.object({
  id: z.string(),
  branch: z.string(),
  isMain: z.boolean(),
  displayName: z.string(),
  terminals: z.array(TreeTerminal),
})
export const TreeRepo = z.object({ id: z.string(), name: z.string(), worktrees: z.array(TreeWorktree) })
export type TreeTerminal = z.infer<typeof TreeTerminal>
export type TreeWorktree = z.infer<typeof TreeWorktree>
export type TreeRepo = z.infer<typeof TreeRepo>
