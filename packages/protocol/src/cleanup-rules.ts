import * as z from 'zod'

const flag = z.strictObject({ enabled: z.boolean() })
const timed = flag.extend({ afterDays: z.number().int().min(1).max(3650) })
export const CleanupRules = z.strictObject({
  botWorkspaces: flag.optional(),
  merged: flag,
  unchanged: timed,
  inactive: timed.extend({ action: z.enum(['delete', 'archive']) }),
  automationRuns: flag,
  orchestrationWorkers: flag,
  keepWhen: z.enum(['uncommitted', 'any-local-files']),
})
export type CleanupRules = z.infer<typeof CleanupRules>
export const CleanupDraft = z.strictObject({ before: CleanupRules, rules: CleanupRules })
export type CleanupDraft = z.infer<typeof CleanupDraft>
export type CleanupPreview = { kept: number; remove: { project: string; workspace: string }[] }
