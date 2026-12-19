import type { FileContent, FileEntry } from '@krill/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const DirShape = z.array(z.object({ name: z.string(), isDirectory: z.boolean(), isSymlink: z.boolean() }).passthrough())
const ReadShape = z
  .object({ relativePath: z.string(), content: z.string(), truncated: z.boolean(), byteLength: z.number() })
  .passthrough()

/** 워크트리 파일 읽기(읽기 전용). orca의 쓰기 RPC는 실행 호스트 id를 요구해 이번 묶음에서는 쓰지 않는다. */
export const orcaFiles = {
  list: async (conn: OrcaConnection, worktreeId: string, path: string): Promise<FileEntry[]> =>
    (await callOrca(conn, 'files.readDir', { worktree: `id:${worktreeId}`, relativePath: path }, DirShape)).map(
      (e) => ({ name: e.name, dir: e.isDirectory, link: e.isSymlink }),
    ),
  read: async (conn: OrcaConnection, worktreeId: string, path: string): Promise<FileContent> => {
    const r = await callOrca(conn, 'files.read', { worktree: `id:${worktreeId}`, relativePath: path }, ReadShape)
    return { path: r.relativePath, content: r.content, truncated: r.truncated, size: r.byteLength }
  },
}
export type OrcaFiles = typeof orcaFiles
