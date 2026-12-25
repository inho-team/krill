import { ProjectIcon } from './project-icon.js'
import { FilePath } from './files.js'
import { gitName } from './cli-task.js'
import type { ProjectCleanup } from './cleanup-rules.js'
import * as z from 'zod'

const visibility = z.enum(['show', 'hide']).nullable()
const inherited = z.boolean().nullable().optional()
export const projectReviewKeys = [
  'sourceControlAiEnabled',
  'draft',
  'useTemplate',
  'generateDetailsOnOpen',
  'openAfterCreate',
] as const
export type ProjectReviewKey = (typeof projectReviewKeys)[number]
export const EditorFormatter = z
  .object({
    command: z
      .string()
      .max(4096)
      .refine((v) => !/[\r\n\0]/.test(v)),
    include: z
      .array(
        z
          .string()
          .min(1)
          .max(512)
          .refine((v) => !/[\r\n\0]/.test(v)),
      )
      .max(32),
  })
  .strict()
export type EditorFormatter = z.infer<typeof EditorFormatter>
export const WorkspacePath = z
  .string()
  .max(4096)
  .refine((p) => p === p.trim() && !/[\r\n\0]/.test(p))
const links = z
  .array(
    FilePath.refine(
      (p) => p.trim() === p && !/[\r\n\\]/.test(p) && !p.split('/').some((s) => s.toLowerCase() === '.git'),
    ),
  )
  .max(500)
  .refine((paths) => {
    const names = paths.map((p) => p.normalize().toLowerCase())
    const all = new Set(names)
    return (
      all.size === paths.length &&
      names.every((p) => !p.split('/').some((_, i, a) => i > 0 && all.has(a.slice(0, i).join('/'))))
    )
  })
const word = z
  .string()
  .min(1)
  .max(100)
  .refine((w) => w === w.trim() && !/[\r\n\0]/.test(w))
export const ProjectTerms = z
  .array(z.object({ term: word, heardAs: word.optional() }).strict())
  .max(500)
  .refine((rows) => new Set(rows.map((r) => r.term + '\0' + (r.heardAs ?? ''))).size === rows.length)
export type ProjectTerms = z.infer<typeof ProjectTerms>
export const ProjectValues = z.object({
  worktreeBaseRef: z.union([gitName, z.literal('')]).optional(),
  worktreeBasePath: WorkspacePath.optional(),
  dictationTerms: ProjectTerms.optional(),
  symlinkPaths: links.optional(),
  editorFormatter: EditorFormatter.optional(),
  sourceControlAiEnabled: inherited,
  draft: inherited,
  useTemplate: inherited,
  generateDetailsOnOpen: inherited,
  openAfterCreate: inherited,
  browserProfileId: z.string().min(1).max(4096).nullable().optional(),
  displayName: z.string().trim().min(1).max(256),
  repoIcon: ProjectIcon.nullable().optional(),
  badgeColor: z.string().regex(/^#[a-f0-9]{6}$/i),
  setupAgentStartupPolicy: z.enum(['start-immediately', 'wait-for-setup']),
  issueSourcePreference: z.enum(['auto', 'upstream', 'origin']),
  forkSyncMode: z.enum(['ask', 'safe-auto', 'off']),
  externalWorktreeVisibility: visibility,
  agentWorktreeVisibility: visibility,
})
export type ProjectValues = z.infer<typeof ProjectValues>
export type ProjectPreferences = {
  id: string
  git: boolean
  groupId?: string
  groupName?: string
  order?: number
  formatterAvailable?: true
  cleanup?: ProjectCleanup
  values: ProjectValues
}
export const ProjectChange = z
  .object({
    id: z.string().min(1),
    previousTerms: ProjectTerms.optional(),
    previousLinks: links.optional(),
    updates: ProjectValues.extend({
      repoIcon: ProjectIcon.refine(
        (icon) => icon.type !== 'image' || (icon.source === 'upload' && icon.src.startsWith('data:image/png;base64,')),
      ).nullable(),
      worktreeBaseRef: gitName,
      editorFormatter: EditorFormatter.refine((f) => !/(?:^|\s)["']?(?:--write|-w)["']?(?:\s|$)/.test(f.command)),
    })
      .partial()
      .strict()
      .refine((v) => Object.keys(v).length === 1 && Object.values(v)[0] !== undefined),
  })
  .strict()
  .refine((v) => (v.updates.dictationTerms !== undefined) === (v.previousTerms !== undefined))
  .refine((v) => (v.updates.symlinkPaths !== undefined) === (v.previousLinks !== undefined))
export type ProjectChange = z.infer<typeof ProjectChange>
