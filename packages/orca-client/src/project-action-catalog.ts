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
  if (!base.dynamic || base.agent !== agent) throw new Error('기기 조회를 지원하지 않는 에이전트입니다.')
  const { agents } = await orcaLaunchPreferences.get(conn)
  if (!agents.some((a) => a.enabled && a.id === agent)) throw new Error('기기에서 사용할 수 없는 에이전트입니다.')
  const { worktrees } = await listWorktrees(conn, id)
  const candidates = worktrees.filter((w) => w.repoId === id && w.id)
  const target = candidates.find((w) => w.isMain) ?? candidates[0]
  if (!target || worktrees.filter((w) => w.id === target.id).length !== 1)
    throw new Error('프로젝트의 작업 공간을 확인하세요.')
  const reply = await callOrca(
    conn,
    'git.discoverCommitMessageModels',
    { worktree: 'id:' + target.id, agentId: agent },
    response,
    { timeoutMs: 75000 },
  )
  if (!reply.success || reply.capability.id !== agent) throw new Error('기기에서 모델 목록을 확인하지 못했습니다.')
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
  if (!models.length) throw new Error('기기에서 선택 가능한 모델을 찾지 못했습니다.')
  return { ...base, origin: 'probe', models }
}
