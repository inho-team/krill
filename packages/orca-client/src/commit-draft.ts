import type { CommitDraft } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const enabled = z.object({ enabled: z.boolean().optional() })
const response = z.discriminatedUnion('success', [
  z.object({
    success: z.literal(true),
    message: z.string().trim().min(1).max(65536),
    agentLabel: z.string().max(256).optional(),
  }),
  z.object({ success: z.literal(false), canceled: z.boolean().optional() }),
])

/** Orca's generate RPC does not check whether the feature is enabled, so the project and device settings are checked first. */
export async function commitDraft(conn: OrcaConnection, worktreeId: string): Promise<CommitDraft> {
  const worktree = 'id:' + worktreeId
  const shown = await callOrca(
    conn,
    'worktree.show',
    { worktree },
    z.object({
      worktree: z.object({ id: z.literal(worktreeId), repoId: z.string().min(1), isArchived: z.boolean().optional() }),
    }),
  )
  const { repoId, isArchived } = shown.worktree
  if (isArchived) return { kind: 'unavailable' }
  const { repo } = await callOrca(
    conn,
    'repo.show',
    { repo: 'id:' + repoId },
    z.object({
      repo: z.object({
        id: z.literal(repoId),
        kind: z.string().optional(),
        connectionId: z.string().nullish(),
        hiddenAt: z.number().nullish(),
        sourceControlAi: enabled.nullish(),
      }),
    }),
  )
  if (repo.kind === 'folder' || repo.hiddenAt != null || repo.connectionId) return { kind: 'unavailable' }
  const active =
    repo.sourceControlAi?.enabled ??
    (
      await callOrca(
        conn,
        'settings.get',
        undefined,
        z.object({ settings: z.object({ sourceControlAi: enabled.optional() }) }),
      )
    ).settings.sourceControlAi?.enabled
  if (active === false) return { kind: 'disabled' }
  // The prompt, model and command come only from the host's settings.
  const result = await callOrca(conn, 'git.generateCommitMessage', { worktree }, response, { timeoutMs: 75000 })
  if (!result.success) return { kind: result.canceled ? 'canceled' : 'failed' }
  const [title, ...body] = result.message.replace(/\r\n?/g, '\n').split('\n')
  return {
    kind: 'ready',
    title: title!.trim(),
    description: body.join('\n').trim(),
    ...(result.agentLabel ? { agent: result.agentLabel } : {}),
  }
}
