import { GitDefaultsQuery, LaunchPermission, type GitDefaults } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const projection = z.object({
  enabled: z.boolean().optional(),
  actions: z.record(z.string(), z.unknown()).optional(),
})
const modelId = z.string().min(1).max(256)
const recipe = z.object({
  agentId: z.string().max(128).nullable().optional(),
  surface: z.enum(['chat', 'terminal']).optional(),
  agentArgs: z.string().max(8192).optional(),
  commandInputTemplate: z.string().max(65536).optional(),
  launchPreferences: z
    .object({
      agentId: z.string(),
      model: modelId.optional(),
      permissionMode: LaunchPermission.optional(),
      modelSelection: z
        .object({ model: z.object({ agentId: z.string(), value: modelId.nullable() }).optional() })
        .optional(),
    })
    .optional(),
})

// Device settings also contain commands of other projects and agents. Returns only the fields to show for the chosen action.
export async function gitDefaults(conn: OrcaConnection, input: GitDefaultsQuery): Promise<GitDefaults> {
  const { action } = GitDefaultsQuery.parse(input)
  const { settings } = await callOrca(
    conn,
    'settings.get',
    undefined,
    z.object({ settings: z.object({ sourceControlAi: projection.optional() }) }),
  )
  const source = settings.sourceControlAi
  const enabled = source?.enabled ?? null
  if (!action || !source?.actions) return { enabled }
  const { launchPreferences: p, ...fields } = recipe.parse(source.actions[action] ?? {})
  const bound = p && p.agentId === fields.agentId ? p : undefined
  const selection = bound?.modelSelection?.model
  const model = selection ? (selection.agentId === fields.agentId ? selection.value : null) : bound?.model
  return {
    enabled,
    fields,
    ...(model ? { model } : {}),
    ...(bound?.permissionMode ? { permission: bound.permissionMode } : {}),
  }
}
