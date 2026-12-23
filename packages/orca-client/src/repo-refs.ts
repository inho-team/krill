import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const DefaultShape = z.object({ defaultBaseRef: z.string().nullable() })
const SearchShape = z.object({ refs: z.array(z.string()) })

/** 화면에 보이는 이름이자 만들 때 넘기는 기준. */
const short = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '')

/** 새 워크트리가 갈라질 기준의 기본값. 저장소에서 정하지 못하면 null이다. */
export async function defaultBaseRef(conn: OrcaConnection, repoId: string): Promise<string | null> {
  const r = await callOrca(conn, 'repo.baseRefDefault', { repo: `id:${repoId}` }, DefaultShape)
  return r.defaultBaseRef && short(r.defaultBaseRef)
}

export async function searchBaseRefs(conn: OrcaConnection, repoId: string, query: string): Promise<string[]> {
  const r = await callOrca(conn, 'repo.searchRefs', { repo: `id:${repoId}`, query, limit: 50 }, SearchShape)
  return [...new Set(r.refs.map(short))]
}
