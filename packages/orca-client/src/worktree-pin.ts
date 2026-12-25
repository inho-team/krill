import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

export async function pinWorktree(conn: OrcaConnection, id: string, pinned: boolean) {
  await callOrca(
    conn,
    'worktree.set',
    { worktree: 'id:' + id, isPinned: pinned },
    z.object({ worktree: z.object({ id: z.literal(id), isPinned: z.literal(pinned) }) }),
  )
}
