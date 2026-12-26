import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const DefaultShape = z.object({ defaultBaseRef: z.string().nullable() })
const SearchShape = z.object({ refs: z.array(z.string()) })

/** The name shown on screen, and the base passed when creating. */
const short = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '')

/** Default base for a new worktree to branch from. null if the repository cannot determine it. */
export async function defaultBaseRef(conn: OrcaConnection, repoId: string): Promise<string | null> {
  const r = await callOrca(conn, 'repo.baseRefDefault', { repo: `id:${repoId}` }, DefaultShape)
  return r.defaultBaseRef && short(r.defaultBaseRef)
}

export async function searchBaseRefs(conn: OrcaConnection, repoId: string, query: string): Promise<string[]> {
  const r = await callOrca(conn, 'repo.searchRefs', { repo: `id:${repoId}`, query, limit: 50 }, SearchShape)
  return [...new Set(r.refs.map(short))]
}
