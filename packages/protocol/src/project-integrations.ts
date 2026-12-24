import * as z from 'zod'
const text = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((s) => !/[\n\r\0]/.test(s))
const host = text.toLowerCase().regex(/^[a-z0-9][a-z0-9.-]*(?::\d+)?$/)
export const ProjectAccount = z.strictObject({ host, user: text.max(255).regex(/^\S+$/) })
export type ProjectAccount = z.infer<typeof ProjectAccount>
export const JiraReference = z.strictObject({ id: text, siteId: text, key: text, name: text })
export type JiraReference = z.infer<typeof JiraReference>
export const ProjectRemote = z.strictObject({ host: host.optional(), owner: text, repo: text })
export type ProjectRemote = z.infer<typeof ProjectRemote>
export const IntegrationQuery = z.strictObject({ id: z.string().min(1).max(4096), refresh: z.boolean().optional() })
export type IntegrationQuery = z.infer<typeof IntegrationQuery>
export type ProjectIntegrations = {
  ghAccount: ProjectAccount | null
  defaultJiraProject: JiraReference | null
  upstream: ProjectRemote | null
  issueSource?: ProjectRemote | null
  accounts?: {
    capability: 'supported' | 'unsupported' | 'unknown'
    items: (ProjectAccount & { active: boolean; source: 'env' | 'keyring' })[]
  }
  jira?: { connected: boolean; items: (JiraReference & { siteName?: string | undefined })[] }
}
const target = IntegrationQuery.omit({ refresh: true }).extend({ confirmed: z.literal(true) })
export const BindingEdit = z.discriminatedUnion('key', [
  target.extend({ key: z.literal('ghAccount'), previous: ProjectAccount.nullable(), value: ProjectAccount.nullable() }),
  target.extend({
    key: z.literal('defaultJiraProject'),
    previous: JiraReference.nullable(),
    value: JiraReference.nullable(),
  }),
])
export type BindingEdit = z.infer<typeof BindingEdit>
export const SyncProjectFork = target.extend({ upstream: ProjectRemote })
export type SyncProjectFork = z.infer<typeof SyncProjectFork>
export const ProjectSyncResult = z.object({
  status: z.enum(['synced', 'up-to-date', 'blocked']),
  reason: z
    .enum([
      'missing-origin',
      'missing-upstream',
      'upstream-mismatch',
      'missing-upstream-default-branch',
      'missing-origin-branch',
      'diverged',
    ])
    .optional(),
  branchName: text.optional(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
})
export type ProjectSyncResult = z.infer<typeof ProjectSyncResult>
