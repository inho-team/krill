import * as z from 'zod'
const id = z.string().min(1).max(512)
const ref = { id, updatedAt: z.number().int() }
const timezone = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value })
      return true
    } catch {
      return false
    }
  })
const timing = {
  name: z.string().trim().min(1).max(256),
  timezone,
  rrule: z.string().trim().min(1).max(1024),
  missedRunGraceMinutes: z.number().int().positive(),
}
const prompt = z
  .string()
  .max(64000)
  .refine((value) => value.trim().length > 0 && !value.includes('\0'))
export const AutomationTiming = z.strictObject(timing)
export type AutomationTiming = z.infer<typeof AutomationTiming>
export const AutomationDraft = z.strictObject({
  ...timing,
  prompt,
  agentId: id,
  repoId: id,
  enabled: z.boolean(),
  dtstart: z.number().int().min(0).max(8640000000000000),
  workspace: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('existing'), id, reuseSession: z.boolean() }),
    z.strictObject({
      mode: z.literal('new_per_run'),
      baseBranch: z.string().trim().min(1).max(512).optional(),
      setupDecision: z.enum(['inherit', 'skip']),
    }),
  ]),
})
export type AutomationDraft = z.infer<typeof AutomationDraft>
export const automationChanges = [
  z.strictObject({ kind: z.literal('scheduleNew') }),
  z.strictObject({ kind: z.literal('scheduleCreate'), creationKey: z.uuid(), draft: AutomationDraft }),
  z.strictObject({ kind: z.literal('scheduleUpdate'), ...ref, timing: AutomationTiming, prompt: prompt.optional() }),
  z.strictObject({ kind: z.literal('scheduleRuns'), ...ref, cursor: z.string().min(1).max(4096).optional() }),
  z.strictObject({ kind: z.literal('scheduleDelete'), ...ref }),
  z.strictObject({ kind: z.literal('schedule'), ...ref, enabled: z.boolean() }),
] as const

export type AutomationOptions = {
  projects: { id: string; name: string; folder: boolean; workspaces: { id: string; name: string }[] }[]
  agents: { id: string; name: string }[]
  truncated: boolean
}
export const AutomationRun = z.object({
  id,
  automationId: id,
  scheduledFor: z.number(),
  trigger: z.enum(['scheduled', 'manual', 'event']),
  status: z.enum([
    'pending',
    'dispatching',
    'dispatched',
    'completed',
    'skipped_precheck',
    'skipped_missed',
    'skipped_unavailable',
    'skipped_needs_interactive_auth',
    'dispatch_failed',
  ]),
  workspaceDisplayName: z.string().nullish(),
  waiting: z.object({ on: z.enum(['permission', 'question', 'quiet']) }).nullish(),
})
export type AutomationItem = {
  id: string
  name: string
  enabled: boolean
  updatedAt: number
  nextRunAt: number | null
  timezone: string
  agentId: string
  locked: boolean
  timing?: AutomationTiming
}
export type AutomationPage = {
  page: 'automations'
  items: AutomationItem[]
  options?: AutomationOptions
  history?: { id: string; runs: z.infer<typeof AutomationRun>[]; nextCursor?: string | null | undefined }
  invalidRule?: true
}
