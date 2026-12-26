import { ProjectIcon } from './project-icon.js'
import * as z from 'zod'

export const TreeTerminal = z.object({
  id: z.string(),
  title: z.string(),
  paneTitle: z.string().optional(),
  /** The shell ended and only the last screen remains (Pitter daemon terminals). */
  ended: z.literal(true).optional(),
})
/** An issue or PR linked to the worktree in orca. key is a short name such as `#12` or `ENG-3`. */
export const TreeLink = z.object({
  kind: z.enum(['issue', 'pr']),
  key: z.string(),
  url: z.string(),
  title: z.string().optional(),
})
export type TreeLink = z.infer<typeof TreeLink>
export const TreeWorktree = z.object({
  id: z.string(),
  rootPath: z.string().optional(),
  branch: z.string(),
  /** Decides the default line ending of new files without exposing the original path. */
  windowsPath: z.literal(true).optional(),
  isMain: z.boolean(),
  displayName: z.string(),
  /** The parent that created this worktree (only relations recorded in orca). It may be in another repository on the same device, or not in the list. */
  parentId: z.string().optional(),
  /** Pinned as a favorite in orca. */
  pinned: z.literal(true).optional(),
  links: z.array(TreeLink).optional(),
  terminals: z.array(TreeTerminal),
})
export function groupOf(
  groups: readonly { id: string; name: string; parentId?: string }[],
  id: string | undefined,
): Pick<TreeRepo, 'group'> {
  const path: string[] = []
  const seen = new Set<string>()
  for (let at = groups.find((g) => g.id === id); at && !seen.has(at.id);) {
    seen.add(at.id)
    path.unshift(at.name)
    const { parentId } = at
    at = groups.find((g) => g.id === parentId)
  }
  return id && path.length ? { group: { id, name: path.join(' / ') } } : {}
}
export const TreeRepo = z.object({
  repoIcon: ProjectIcon.optional(),
  badgeColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
  id: z.string(),
  name: z.string(),
  /** Not a repository, but a bundle of Pitter daemon terminals whose worktree was not found in the current list. */
  kind: z.literal('krill').optional(),
  /** Git commands are not sent to plain folders. */
  folderOnly: z.literal(true).optional(),
  /** Repository group in orca. */
  group: z.object({ id: z.string(), name: z.string() }).optional(),
  worktrees: z.array(TreeWorktree),
})
export type TreeTerminal = z.infer<typeof TreeTerminal>
export type TreeWorktree = z.infer<typeof TreeWorktree>
export type TreeRepo = z.infer<typeof TreeRepo>
