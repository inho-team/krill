import type { ProjectCleanup } from './cleanup-rules.js'
import * as z from 'zod'

const visibility = z.enum(['show', 'hide']).nullable()
export const ProjectValues = z.object({
  browserProfileId: z.string().min(1).max(4096).nullable().optional(),
  displayName: z.string().trim().min(1).max(256),
  badgeColor: z.string().regex(/^#[a-f0-9]{6}$/i),
  setupAgentStartupPolicy: z.enum(['start-immediately', 'wait-for-setup']),
  issueSourcePreference: z.enum(['auto', 'upstream', 'origin']),
  forkSyncMode: z.enum(['ask', 'safe-auto', 'off']),
  externalWorktreeVisibility: visibility,
  agentWorktreeVisibility: visibility,
})
export type ProjectValues = z.infer<typeof ProjectValues>
export type ProjectPreferences = { id: string; git: boolean; cleanup?: ProjectCleanup; values: ProjectValues }
export const ProjectChange = z
  .object({
    id: z.string().min(1),
    updates: ProjectValues.partial()
      .strict()
      .refine((v) => Object.keys(v).length === 1 && Object.values(v)[0] !== undefined),
  })
  .strict()
export type ProjectChange = z.infer<typeof ProjectChange>
