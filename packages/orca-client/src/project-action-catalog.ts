import { ActionModel, type ActionMenu, type ActionCatalogQuery } from '@pitter/protocol'
import * as z from 'zod'
import { listWorktrees } from './listing.js'
import { orcaLaunchPreferences } from './launch-preferences.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const level = z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i), label: z.string().min(1).max(256) })
const response = z.discriminatedUnion('success', [
  z.object({ success: z.literal(false) }),
  z.object({
    success: z.literal(true),
    capability: z.object({ id: z.string() }),
    catalogOrigin: z.enum(['spec', 'probe']).optional(),
    defaultModelId: z.string().optional(),
    models: z
      .array(
        z.object({
          id: z.string(),
          label: z.string().min(1).max(512),
          thinkingLevels: z.array(level).max(64).optional(),
          isDefault: z.boolean().optional(),
        }),
      )
      .max(4096),
  }),
])

export async function discoverActionMenu(
  conn: OrcaConnection,
  query: ActionCatalogQuery,
  base: ActionMenu,
  thinking: Record<string, string> | undefined,
): Promise<ActionMenu> {
  const { agent, id } = query
  if (!base.dynamic || base.agent !== agent) throw new Error('This agent does not support querying the device.')
  const { agents } = await orcaLaunchPreferences.get(conn)
  if (!agents.some((a) => a.enabled && a.id === agent)) throw new Error('This agent cannot be used on the device.')
  const { worktrees } = await listWorktrees(conn, id)
  const candidates = worktrees.filter((w) => w.repoId === id && w.id)
  const target = candidates.find((w) => w.isMain) ?? candidates[0]
  if (!target || worktrees.filter((w) => w.id === target.id).length !== 1)
    throw new Error('Check the workspace of the project.')
  const reply = await callOrca(
    conn,
    'git.discoverCommitMessageModels',
    { worktree: 'id:' + target.id, agentId: agent },
    response,
    { timeoutMs: 75000 },
  )
  if (!reply.success || reply.capability.id !== agent) throw new Error('Could not get the model list from the device.')
  if (reply.catalogOrigin !== 'probe') return { ...base, origin: 'spec' }
  const ids = new Set<string>()
  const models = reply.models.flatMap((m) => {
    if (!ActionModel.safeParse({ id: m.id }).success || ids.has(m.id)) return []
    ids.add(m.id)
    const levels = m.thinkingLevels ?? []
    return [
      {
        id: m.id,
        label: m.label,
        levels,
        effort: levels.find((l) => l.id === thinking?.[m.id])?.id ?? null,
        preferred: m.isDefault === true || m.id === reply.defaultModelId,
      },
    ]
  })
  if (!models.length) throw new Error('No selectable model was found on the device.')
  return { ...base, origin: 'probe', models }
}
