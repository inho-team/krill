import * as z from 'zod'
import { LaunchAgent } from './launch-preferences.js'

export const projectActions = [
  'commitMessage',
  'pullRequest',
  'branchName',
  'fixCommitFailure',
  'fixPushFailure',
  'fixChecks',
  'resolveConflicts',
  'resolveComments',
] as const
export const ProjectActionQuery = z.strictObject({ id: z.string().min(1).max(4096), action: z.enum(projectActions) })
export type ProjectActionQuery = z.infer<typeof ProjectActionQuery>
export const isLaunchAction = (action: ProjectActionQuery['action']) =>
  !['commitMessage', 'pullRequest', 'branchName'].includes(action)
export const ActionFields = z.strictObject({
  agentId: LaunchAgent.nullable().optional(),
  commandInputTemplate: z
    .string()
    .max(65536)
    .refine((s) => !!s.trim() && !s.includes('\0'))
    .optional(),
  agentArgs: z
    .string()
    .max(8192)
    .refine((s) => !s.includes('\0'))
    .nullable()
    .optional(),
  surface: z.enum(['chat', 'terminal']).optional(),
})
export type ActionFields = z.infer<typeof ActionFields>
export type ActionMenu = {
  agent: string
  origin?: 'spec' | 'probe'
  dynamic: boolean
  current: string | null
  models: {
    preferred?: boolean
    id: string
    label: string
    levels: { id: string; label: string }[]
    effort: string | null
  }[]
}
export const ActionModel = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._:/-]{0,127}$/i)
    .refine((s) => !['constructor', 'prototype'].includes(s))
    .nullable(),
  effort: z.string().max(64).nullable().optional(),
})
export type ActionModel = z.infer<typeof ActionModel>
export type ProjectActionState = {
  catalog?: ActionMenu
  menus?: ActionMenu[]
  revision: string
  fields: ActionFields
  boundAgent: boolean
  boundArgs: boolean
}
export const ActionCatalogQuery = ProjectActionQuery.extend({
  agent: LaunchAgent,
  revision: z.string().regex(/^[0-9a-f]{64}$/),
}).refine((q) => !isLaunchAction(q.action))
export type ActionCatalogQuery = z.infer<typeof ActionCatalogQuery>
export const ProjectActionEdit = ProjectActionQuery.extend({
  revision: z.string().regex(/^[0-9a-f]{64}$/),
  verifyCatalog: z.literal(true).optional(),
  model: ActionModel.optional(),
  fields: ActionFields,
  confirmed: z.literal(true),
})
  .refine((e) => !e.verifyCatalog || !!e.model?.id)
  .refine((e) =>
    isLaunchAction(e.action)
      ? !e.model
      : !e.fields.surface && (!e.model || (!!e.fields.agentId && (!!e.model.id || e.model.effort === undefined))),
  )
export type ProjectActionEdit = z.infer<typeof ProjectActionEdit>

export const GitDefaultsQuery = z.strictObject({ action: z.enum(projectActions).refine(isLaunchAction).optional() })
export type GitDefaultsQuery = z.infer<typeof GitDefaultsQuery>
export type GitDefaults = {
  enabled: boolean | null
  fields?: ActionFields
  permission?: import('./launch-preferences.js').LaunchPermission
  model?: string
}
