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
export const ProjectCleanup = z
  .discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('off') }),
    z.strictObject({ mode: z.literal('custom'), rules: CleanupRules }),
  ])
  .nullable()
export type ProjectCleanup = z.infer<typeof ProjectCleanup>
export const CleanupDraft = z.strictObject({
  before: CleanupRules,
  rules: CleanupRules,
  project: z
    .strictObject({
      id: z.string().min(1).max(4096),
      before: ProjectCleanup,
      mode: z.enum(['inherit', 'off', 'custom']),
    })
    .optional(),
})
const count = z.number().int().nonnegative()
const outcomes = ['removed', 'archived', 'kept', 'failed'] as const
export const CleanupReport = z.object({
  running: z.boolean(),
  nextRunAt: count.nullable(),
  runs: z.array(
    z.object({
      trigger: z.enum(['startup', 'hourly', 'settings', 'run-now', 'cli']),
      startedAt: count,
      finishedAt: count,
      freedBytes: count,
      counts: z.object({ removed: count, archived: count, kept: count, failed: count }),
      chatHistory: z.object({ deleted: count, failed: count, freedBytes: count }).optional(),
      rows: z.array(z.object({ repoName: z.string(), displayName: z.string(), outcome: z.enum(outcomes) })),
      error: z
        .string()
        .optional()
        .transform((v) => !!v),
    }),
  ),
})
export type CleanupReport = z.infer<typeof CleanupReport>
export type CleanupDraft = z.infer<typeof CleanupDraft>
export type CleanupPreview = { kept: number; remove: { project: string; workspace: string }[] }
